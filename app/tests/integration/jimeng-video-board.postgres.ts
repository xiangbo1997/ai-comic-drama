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
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { emptyVideoBoardDocument } from "@/lib/video-board";
import { saveVideoBoardWorkspace } from "@/services/video-board-store";
import {
  listVideoBoardGenerations,
  resumeVideoBoardResult,
  retryVideoBoardResult,
  runOneVideoBoardGeneration,
  submitVideoBoardGeneration,
} from "@/services/video-board-generation";
import { generatePrivateShotVideo } from "@/services/assets/shot-video";

const control = vi.hoisted(() => ({
  config: {
    apiKey: "",
    baseUrl: "",
    model: "seedance2.0_fast_vision",
    protocol: "jimeng-cli",
    configOwnerId: "",
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserVideoConfig: vi.fn(async () => control.config),
}));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: vi.fn(async () => ({ safe: true })),
}));
vi.mock("@/lib/system-config", () => ({
  getVideoTierCosts: vi.fn(async () => ({})),
}));
vi.mock("@/services/generation/video-segmenter", () => ({
  estimateVideoCost: vi.fn(() => 10),
}));
vi.mock("@/services/assets/shot-video", async (original) => {
  const real = await original<typeof import("@/services/assets/shot-video")>();
  return { ...real, generatePrivateShotVideo: vi.fn() };
});

let userId: string;
let otherId: string;
let projectId: string;
const taskId = (suffix: string) =>
  "jm1." +
  Buffer.from(
    JSON.stringify({
      threadId: `thread-${suffix}`,
      runId: `run-${suffix}`,
      teamId: "0",
    })
  ).toString("base64url");
const output = () => ({
  media: {
    objectKey: "derived/mock-jimeng-only",
    contentHash: "mock-video-hash",
    mimeType: "video/mp4",
    byteSize: 16,
  },
  duration: 8,
  firstFrameHash: undefined,
});
async function submit() {
  return submitVideoBoardGeneration(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: 1,
    cardIds: ["card"],
  });
}
async function candidate(id: string) {
  return (
    await prisma.$queryRaw<
      Array<{
        id: string;
        status: string;
        upstreamTaskId: string | null;
        charged: boolean;
        attemptNumber: number;
      }>
    >`SELECT * FROM "VideoBoardCandidate" WHERE id=${id}`
  )[0];
}
async function balance() {
  return (await prisma.user.findUniqueOrThrow({ where: { id: userId } }))
    .credits;
}

beforeAll(async () => {
  // 本用例不建表、不清库。全局 worker 不得误领其他测试或人工任务。
  const actionable = await prisma.$queryRaw<
    Array<{ count: bigint }>
  >`SELECT count(*) FROM "VideoBoardCandidate" WHERE status IN ('QUEUED','PROCESSING','WAITING') OR (status='FAILED' AND charged=true)`;
  if (Number(actionable[0].count) !== 0)
    throw new Error("隔离库仍有其他可执行画板任务，拒绝运行全局worker。");
});
beforeEach(async () => {
  const user = await prisma.user.create({
    data: { email: `jimeng-${randomUUID()}@test.invalid`, credits: 1000 },
  });
  userId = user.id;
  otherId = (
    await prisma.user.create({
      data: { email: `jimeng-other-${randomUUID()}@test.invalid` },
    })
  ).id;
  projectId = (
    await prisma.project.create({
      data: { userId, title: "即梦隔离持久化验收" },
    })
  ).id;
  control.config.configOwnerId = userId;
  vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", userId);
  const uploadId = randomUUID();
  await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${uploadId},${userId},${projectId},'参考图','fixture-only','fixture-hash','image/png')`;
  const ref = {
    id: "ref",
    type: "image" as const,
    alias: "@参考图-1",
    name: "参考图",
    mediaId: `upload:${uploadId}`,
    contentHash: "fixture-hash",
    manual: true,
  };
  await saveVideoBoardWorkspace(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: 0,
    document: {
      ...emptyVideoBoardDocument(),
      cards: [
        {
          id: "card",
          title: "卡片",
          prompt: `${ref.alias}中的红球滚动。`,
          references: [ref],
          duration: 8,
          aspectRatio: "9:16",
          sourceSceneIds: [],
        },
      ],
    },
  });
  vi.mocked(generatePrivateShotVideo).mockReset().mockResolvedValue(output());
});
afterEach(async () => {
  vi.unstubAllEnvs();
  if (!projectId) return;
  // 仅删除本用例明确创建的项目、账号及其回执。
  await prisma.$executeRaw`DELETE FROM "VideoBoardRetry" WHERE "candidateId" IN (SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE g."projectId"=${projectId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardAttempt" WHERE "candidateId" IN (SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId" WHERE g."projectId"=${projectId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardCandidate" WHERE "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${projectId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardGeneration" WHERE "projectId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardUpload" WHERE "projectId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardOperation" WHERE "boardId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardRevision" WHERE "boardId"=${projectId}`;
  await prisma.$executeRaw`DELETE FROM "VideoBoard" WHERE "projectId"=${projectId}`;
  await prisma.project.delete({ where: { id: projectId } });
  await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
  projectId = "";
});
afterAll(() => prisma.$disconnect());

describe("即梦画板真实PG持久化，视频provider完全模拟", () => {
  it("保存带空间原任务，UNKNOWN禁止retry，resume仅续用同一任务且不重扣", async () => {
    const id = (await submit()).groups[0].results[0].id;
    const original = taskId("original");
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(
      async (input) => {
        await input.onTaskSubmitted?.(original);
        throw new Error("即梦原任务结果待核对，请继续查询原任务，勿重复提交。");
      }
    );
    await runOneVideoBoardGeneration();
    expect(await candidate(id)).toMatchObject({
      status: "UNKNOWN",
      upstreamTaskId: original,
      charged: true,
      attemptNumber: 1,
    });
    expect(
      JSON.parse(
        Buffer.from(
          (await candidate(id)).upstreamTaskId!.slice(4),
          "base64url"
        ).toString()
      ).teamId
    ).toBe("0");
    await expect(
      retryVideoBoardResult(userId, projectId, id, randomUUID())
    ).rejects.toMatchObject({ status: 409 });
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
    const refreshed = (await listVideoBoardGenerations(userId, projectId))
      .groups[0].results[0];
    expect(refreshed).toMatchObject({
      status: "UNKNOWN",
      canResume: true,
    });
    await resumeVideoBoardResult(userId, projectId, id);
    await runOneVideoBoardGeneration();
    const calls = vi.mocked(generatePrivateShotVideo).mock.calls;
    expect(calls[0][0].resumeTaskId).toBeUndefined();
    expect(calls[1][0]).toMatchObject({
      workflow: "video-board",
      userId,
      resumeTaskId: original,
    });
    expect(await candidate(id)).toMatchObject({
      status: "COMPLETED",
      upstreamTaskId: original,
      attemptNumber: 1,
    });
    expect(await balance()).toBe(990);
    expect(
      await prisma.creditTransaction.count({
        where: { userId, type: "GENERATE_VIDEO" },
      })
    ).toBe(1);
  });

  it("提交未知且无ID也锁定，不能resume或retry产生新单", async () => {
    const id = (await submit()).groups[0].results[0].id;
    vi.mocked(generatePrivateShotVideo).mockRejectedValueOnce(
      new Error("即梦提交结果需核对；未取得任务ID，勿重复提交。")
    );
    await runOneVideoBoardGeneration();
    expect(await candidate(id)).toMatchObject({
      status: "UNKNOWN",
      upstreamTaskId: null,
    });
    await expect(
      resumeVideoBoardResult(userId, projectId, id)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      retryVideoBoardResult(userId, projectId, id, randomUUID())
    ).rejects.toMatchObject({ status: 409 });
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
  });

  it("其他用户不能读取、续查或重试原任务", async () => {
    const id = (await submit()).groups[0].results[0].id;
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(
      async (input) => {
        await input.onTaskSubmitted?.(taskId("private"));
        throw new Error("即梦原任务结果待核对。");
      }
    );
    await runOneVideoBoardGeneration();
    await Promise.all([
      expect(
        listVideoBoardGenerations(otherId, projectId)
      ).rejects.toMatchObject({ status: 404 }),
      expect(
        resumeVideoBoardResult(otherId, projectId, id)
      ).rejects.toMatchObject({ status: 404 }),
      expect(
        retryVideoBoardResult(otherId, projectId, id, randomUUID())
      ).rejects.toMatchObject({ status: 404 }),
    ]);
    expect(await candidate(id)).toMatchObject({
      status: "UNKNOWN",
      upstreamTaskId: taskId("private"),
    });
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
  });

  it("已核实失败退款一次，用户显式新retry才清原ID并创建新attempt", async () => {
    const id = (await submit()).groups[0].results[0].id;
    const original = taskId("failed");
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(
      async (input) => {
        await input.onTaskSubmitted?.(original);
        throw new Error("即梦视频任务已结束（failed）");
      }
    );
    await runOneVideoBoardGeneration();
    expect(await candidate(id)).toMatchObject({
      status: "FAILED",
      upstreamTaskId: original,
    });
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    expect(await balance()).toBe(1000);
    expect(
      await prisma.creditTransaction.count({
        where: { userId, type: "REFUND" },
      })
    ).toBe(1);
    const operation = randomUUID();
    await retryVideoBoardResult(userId, projectId, id, operation);
    await retryVideoBoardResult(userId, projectId, id, operation);
    expect(await candidate(id)).toMatchObject({
      status: "QUEUED",
      upstreamTaskId: null,
      attemptNumber: 2,
    });
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(
      async (input) => {
        expect(input.resumeTaskId).toBeUndefined();
        await input.onTaskSubmitted?.(taskId("new"));
        return output();
      }
    );
    await runOneVideoBoardGeneration();
    expect(await candidate(id)).toMatchObject({
      status: "COMPLETED",
      upstreamTaskId: taskId("new"),
      attemptNumber: 2,
    });
    expect(await balance()).toBe(990);
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(2);
    const attempts = await prisma.$queryRaw<
      Array<{ attemptNumber: number }>
    >`SELECT "attemptNumber" FROM "VideoBoardAttempt" WHERE "candidateId"=${id} ORDER BY "attemptNumber"`;
    expect(attempts.map((row) => row.attemptNumber)).toEqual([1, 2]);
  });
});
