import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { runOneVideoBoardGeneration } from "@/services/video-board-generation";
import { generatePrivateShotVideo } from "@/services/assets/shot-video";

const config = vi.hoisted(() => ({
  apiKey: "scope-test-key",
  baseUrl: "https://scope.example",
  model: "muse-video",
  protocol: "muse2api",
}));
vi.mock("@/lib/ai-config", () => ({
  getUserVideoConfig: vi.fn(async () => config),
}));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: vi.fn(),
}));
vi.mock("@/lib/system-config", () => ({ getVideoTierCosts: vi.fn() }));
vi.mock("@/services/assets/shot-video", () => ({
  generatePrivateShotVideo: vi.fn(),
  resolveAssetVideoModel: vi.fn(),
}));

let userId: string;
async function projects() {
  const user = await prisma.user.create({
    data: { email: randomUUID() + "@scope.test", credits: 100 },
  });
  userId = user.id;
  const own = await prisma.project.create({
    data: { userId, title: "目标作品" },
  });
  const other = await prisma.project.create({
    data: { userId, title: "其他作品" },
  });
  return { own: own.id, other: other.id };
}
function snapshot(cardId: string, extra: Record<string, unknown> = {}) {
  const image = {
    id: "reference",
    alias: "@场景-1",
    type: "image",
    name: "场景",
    mediaId: "upload:" + userId + "-" + cardId,
    contentHash: "scope-ref",
    manual: true,
  };
  return {
    card: {
      id: cardId,
      title: cardId,
      prompt: cardId,
      references: [image],
      duration: 8,
      aspectRatio: "9:16",
      sourceSceneIds: [],
    },
    sourcePrompt: cardId,
    compiledPrompt: cardId,
    compilerVersion: "video-board-mentions-v1",
    attachments: [image],
    occurrences: [],
    resolved: [],
    model: config.model,
    protocol: config.protocol,
    configIdentity: assetHash({
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      authType: undefined,
      extraConfig: undefined,
      protocol: config.protocol,
      model: config.model,
    }),
    boardVersion: 1,
    inputHash: "scope-fixture",
    soundStrategy: "picture-only",
    ...extra,
  };
}
async function group(
  projectId: string,
  cardId: string,
  extra: Record<string, unknown> = {}
) {
  const id = randomUUID();
  await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${userId + "-" + cardId},${userId},${projectId},'场景','scope-only','scope-ref','image/png')`;
  await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${id},${userId},${projectId},'scope-operation','scope-request',${cardId},1,${JSON.stringify(snapshot(cardId, extra))}::jsonb)`;
  return id;
}
async function candidate(groupId: string, status = "QUEUED", ordinal = 1) {
  const id = randomUUID();
  await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,cost,charged,status) VALUES (${id},${groupId},${ordinal},10,false,${status})`;
  return id;
}
async function result(id: string) {
  const rows = await prisma.$queryRaw<
    Array<{ status: string; charged: boolean; leaseToken: string | null }>
  >`SELECT status,charged,"leaseToken" FROM "VideoBoardCandidate" WHERE id=${id}`;
  return rows[0];
}

beforeAll(async () => {
  const sql = await readFile(
    new URL("../../prisma/sql/video-board-generation.sql", import.meta.url),
    "utf8"
  );
  for (const statement of sql
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    await prisma.$executeRawUnsafe(statement);
  }
  // 本文件验证全局最早的任务，同一测试库里其他文件留下的排队和待退款任务要先收尾
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='FAILED',charged=false WHERE status IN ('QUEUED','WAITING') OR (status='FAILED' AND charged)`;
});
beforeEach(() => {
  vi.mocked(generatePrivateShotVideo)
    .mockReset()
    .mockImplementation(async (input) => {
      await input.onTaskSubmitted?.("scope-upstream-" + randomUUID());
      return {
        media: {
          objectKey: "scope-fixture",
          contentHash: "scope-video",
          mimeType: "video/mp4",
          byteSize: 10,
        },
        duration: 8,
        firstFrameHash: undefined,
      };
    });
});
afterEach(async () => {
  if (!userId) return;
  await prisma.$executeRaw`DELETE FROM "VideoBoardUpload" WHERE "userId"=${userId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardAttempt" WHERE "candidateId" IN (SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE g."userId"=${userId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardCandidate" WHERE "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "userId"=${userId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardGeneration" WHERE "userId"=${userId}`;
});
afterAll(() => prisma.$disconnect());

describe("定向画板runner真实隔离PG，视频供应商模拟", () => {
  it("其他作品更早排队时仍只执行目标作品", async () => {
    const { own, other } = await projects();
    const foreign = await candidate(await group(other, "foreign"));
    const selected = await candidate(await group(own, "own"));
    expect(await runOneVideoBoardGeneration({ projectId: own })).toBe(true);
    expect((await result(selected)).status).toBe("COMPLETED");
    expect((await result(foreign)).status).toBe("QUEUED");
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generatePrivateShotVideo).mock.calls[0][0].prompt).toBe(
      "own"
    );
  });
  it("目标无排队时不会回退领取其他作品", async () => {
    const { own, other } = await projects();
    const foreign = await candidate(await group(other, "foreign"));
    expect(await runOneVideoBoardGeneration({ projectId: own })).toBe(false);
    expect((await result(foreign)).status).toBe("QUEUED");
    expect(generatePrivateShotVideo).not.toHaveBeenCalled();
  });
  it("不改其他作品已过期PROCESSING租约", async () => {
    const { own, other } = await projects();
    const foreign = await candidate(
      await group(other, "expired"),
      "PROCESSING"
    );
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "leaseToken"='foreign-lease',"leaseUntil"=now()-interval '1 minute' WHERE id=${foreign}`;
    const selected = await candidate(
      await group(own, "own-expired"),
      "PROCESSING"
    );
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "leaseToken"='own-lease',"leaseUntil"=now()-interval '1 minute' WHERE id=${selected}`;
    expect(await runOneVideoBoardGeneration({ projectId: own })).toBe(true);
    expect(await result(selected)).toMatchObject({
      status: "UNKNOWN",
      leaseToken: null,
    });
    expect(await result(foreign)).toMatchObject({
      status: "PROCESSING",
      leaseToken: "foreign-lease",
    });
  });
  it("不退其他作品FAILED候选的积分", async () => {
    const { own, other } = await projects();
    const foreign = await candidate(await group(other, "failed"), "FAILED");
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=true WHERE id=${foreign}`;
    const selected = await candidate(await group(own, "own-failed"), "FAILED");
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=true WHERE id=${selected}`;
    expect(await runOneVideoBoardGeneration({ projectId: own })).toBe(true);
    expect(await result(selected)).toMatchObject({
      status: "FAILED",
      charged: false,
    });
    expect(await result(foreign)).toMatchObject({
      status: "FAILED",
      charged: true,
    });
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits
    ).toBe(110);
  });
  it("不解锁其他作品已具备前驱的WAITING卡", async () => {
    const { own, other } = await projects();
    const parentGroup = await group(other, "parent");
    await candidate(parentGroup, "COMPLETED");
    const childGroup = await group(other, "child", {
      waitingForCardId: "parent",
      predecessorHash: assetHash({
        ...snapshot("parent").card,
        version: undefined,
      }),
    });
    const child = await candidate(childGroup, "WAITING");
    const ownParentGroup = await group(own, "own-parent");
    const ownParent = await candidate(ownParentGroup, "COMPLETED");
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "outputKey"='scope-parent',"contentHash"='scope-parent-hash',"mimeType"='video/mp4',duration=8 WHERE id=${ownParent}`;
    const ownChildGroup = await group(own, "own-child", {
      waitingForCardId: "own-parent",
      predecessorHash: assetHash({
        ...snapshot("own-parent").card,
        version: undefined,
      }),
    });
    const ownChild = await candidate(ownChildGroup, "WAITING");
    expect(await runOneVideoBoardGeneration({ projectId: own })).toBe(true);
    expect((await result(ownChild)).status).toBe("COMPLETED");
    expect((await result(child)).status).toBe("WAITING");
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
    expect(vi.mocked(generatePrivateShotVideo).mock.calls[0][0].prompt).toBe(
      "own-child"
    );
  });
  it("同项目两runner只领取不同候选且保留完成租约检查", async () => {
    const { own } = await projects();
    const groupId = await group(own, "parallel");
    const first = await candidate(groupId);
    const second = await candidate(groupId, "QUEUED", 2);
    await expect(
      Promise.all([
        runOneVideoBoardGeneration({ projectId: own }),
        runOneVideoBoardGeneration({ projectId: own }),
      ])
    ).resolves.toEqual([true, true]);
    expect((await result(first)).status).toBe("COMPLETED");
    expect((await result(second)).status).toBe("COMPLETED");
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(2);
  });
  it("无参仍执行全局最早候选", async () => {
    const { own, other } = await projects();
    const foreign = await candidate(await group(other, "foreign"));
    // 创建时间只精确到毫秒，连续写入可能相同，这里明确拉开先后
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "createdAt"="createdAt" - INTERVAL '1 second' WHERE id=${foreign}`;
    const selected = await candidate(await group(own, "own"));
    await runOneVideoBoardGeneration();
    expect((await result(foreign)).status).toBe("COMPLETED");
    expect((await result(selected)).status).toBe("QUEUED");
  });
});
