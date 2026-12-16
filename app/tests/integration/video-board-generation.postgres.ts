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
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runFFmpeg } from "@/services/video-synthesis/ffmpeg-run";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "@/services/assets/derived-media";
import * as reshootMedia from "@/services/video-board-reshoot";
import { prisma } from "@/lib/prisma";
import {
  emptyVideoBoardDocument,
  type VideoBoardCard,
} from "@/lib/video-board";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "@/services/video-board-store";
import {
  submitVideoBoardGeneration,
  runOneVideoBoardGeneration,
  retryVideoBoardResult,
  resumeVideoBoardResult,
  listVideoBoardGenerations,
  readVideoBoardResult,
} from "@/services/video-board-generation";
import { generatePrivateShotVideo } from "@/services/assets/shot-video";
const control = vi.hoisted(() => ({
  config: {
    apiKey: "test-key",
    baseUrl: "https://provider.example",
    model: "muse-video",
    protocol: "muse2api",
  },
  refundEntered: undefined as (() => void) | undefined,
  refundGate: undefined as Promise<void> | undefined,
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
vi.mock("@/services/assets/shot-video", () => ({
  generatePrivateShotVideo: vi.fn(),
  resolveAssetVideoModel: vi.fn((config) => config),
}));
vi.mock("@/lib/credits", async (original) => {
  const real = await original<typeof import("@/lib/credits")>();
  return {
    ...real,
    refundCredits: vi.fn(
      async (input: Parameters<typeof real.refundCredits>[0]) => {
        await real.refundCredits(input);
        control.refundEntered?.();
        await control.refundGate;
      }
    ),
  };
});
let userId: string;
let projectId: string;
let refNumber = 0;
const image = () => {
  const key = ++refNumber;
  return {
    id: "ref-" + key,
    type: "image" as const,
    alias: "@图片-" + key,
    name: "图片",
    mediaId: "upload:" + randomUUID(),
    contentHash: "hash-" + key,
    manual: true,
  };
};
async function setup(cards?: VideoBoardCard[], credits = 1000) {
  const user = await prisma.user.create({
    data: { email: randomUUID() + "@board-generation.test", credits },
  });
  userId = user.id;
  const project = await prisma.project.create({
    data: { userId, title: "生成验收" },
  });
  projectId = project.id;
  const ref = image();
  const selected = cards ?? [
    {
      id: "card",
      title: "卡片",
      prompt: ref.alias,
      references: [ref],
      duration: 8,
      aspectRatio: "9:16",
      sourceSceneIds: [],
    },
  ];
  for (const item of selected.flatMap((c) => c.references))
    await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${item.mediaId!.slice(7)},${userId},${projectId},${item.name},'fixture-only',${item.contentHash!},'image/png') ON CONFLICT DO NOTHING`;
  return saveVideoBoardWorkspace(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: 0,
    document: { ...emptyVideoBoardDocument(), cards: selected },
  });
}
async function submit(cardIds = ["card"], operationId: string = randomUUID()) {
  return submitVideoBoardGeneration(userId, projectId, {
    operationId,
    expectedVersion: 1,
    cardIds,
  });
}
async function candidate(id: string) {
  return (
    await prisma.$queryRaw<
      Array<{
        id: string;
        status: string;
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
  await prisma.$executeRawUnsafe(
    await readFile(
      new URL("../../prisma/sql/credit-idempotency-index.sql", import.meta.url),
      "utf8"
    )
  );
  for (const file of ["video-board-generation.sql"]) {
    const sql = await readFile(
      new URL("../../prisma/sql/" + file, import.meta.url),
      "utf8"
    );
    for (const statement of sql
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean))
      await prisma.$executeRawUnsafe(statement);
  }
});
beforeEach(() => {
  control.config.apiKey = "test-key";
  control.refundEntered = undefined;
  control.refundGate = undefined;
  vi.mocked(generatePrivateShotVideo)
    .mockReset()
    .mockImplementation(async (input) => {
      await input.onTaskSubmitted?.("upstream-" + randomUUID());
      return {
        media: {
          objectKey: "derived/fixture",
          contentHash: "video-hash",
          mimeType: "video/mp4",
          byteSize: 10,
        },
        duration: 8,
        firstFrameHash: undefined,
      };
    });
});
afterEach(async () => {
  control.refundGate = undefined;
  control.refundEntered = undefined;
  if (!projectId) return;
  await prisma.$executeRaw`DELETE FROM "VideoBoardRetry" WHERE "candidateId" IN (SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON c."groupId"=g.id WHERE g."projectId"=${projectId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardAttempt" WHERE "candidateId" IN (SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON c."groupId"=g.id WHERE g."projectId"=${projectId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardCandidate" WHERE "groupId" IN (SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${projectId})`;
  await prisma.$executeRaw`DELETE FROM "VideoBoardGeneration" WHERE "projectId"=${projectId}`;
});
afterAll(() => prisma.$disconnect());
describe("视频画板真实PG生成契约，供应商模拟", () => {
  it("回读四栏角色参考并以一个附件交给生成执行器", async () => {
    const sheet = {
      ...image(),
      name: "周敏",
      kind: "character" as const,
      imageLayout: "character-sheet" as const,
      purpose: "四栏视频角色参考图",
    };
    await setup([
      {
        id: "card",
        title: "周敏转身",
        prompt: `${sheet.alias}转身离开`,
        references: [sheet],
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
      },
    ]);
    const board = await readVideoBoardWorkspace(userId, projectId);
    expect(board.document.cards[0].references).toEqual([sheet]);
    const group = (await submit()).groups[0];
    await runOneVideoBoardGeneration();
    const [request] = vi.mocked(generatePrivateShotVideo).mock.calls[0];
    expect(request.image).toBeUndefined();
    expect(request.references).toMatchObject([
      { id: sheet.mediaId, kind: "character" },
    ]);
    expect(request.prompt).toContain("[图1]转身离开");
    expect(request.prompt).toContain("四栏均为同一人物");
    expect((await candidate(group.results[0].id)).status).toBe("COMPLETED");
  });
  it("保存区间片段后重试拼接，保持原候选和扣费记录", async () => {
    const board = await setup();
    const dir = await mkdtemp(join(tmpdir(), "board-reshoot-test-"));
    try {
      const original = join(dir, "original.mp4");
      const replacement = join(dir, "replacement.mp4");
      await runFFmpeg([
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=red:s=128x192:r=25:d=4",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=4",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        original,
      ]);
      await runFFmpeg([
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=blue:s=128x192:r=25:d=2",
        "-c:v",
        "libx264",
        replacement,
      ]);
      const sourceMedia = await savePrivateDerivedFile(
        userId,
        original,
        "video/mp4"
      );
      const patchMedia = await savePrivateDerivedFile(
        userId,
        replacement,
        "video/mp4"
      );
      vi.mocked(generatePrivateShotVideo)
        .mockResolvedValueOnce({
          media: sourceMedia,
          duration: 4,
          firstFrameHash: undefined,
        })
        .mockResolvedValueOnce({
          media: patchMedia,
          duration: 2,
          firstFrameHash: undefined,
        });
      const source = (
        await submitVideoBoardGeneration(userId, projectId, {
          operationId: randomUUID(),
          expectedVersion: board.version,
          cardIds: ["card"],
        })
      ).groups[0].results[0].id;
      await runOneVideoBoardGeneration({ projectId });
      const request = {
        operationId: randomUUID(),
        expectedVersion: board.version,
        cardIds: ["card"],
        reshoot: {
          sourceResultId: source,
          startMs: 1000,
          endMs: 3000,
          prompt: "改变这一段的灯光",
        },
      };
      const id = (
        await submitVideoBoardGeneration(userId, projectId, request)
      ).groups.find((group) => group.reshoot)!.results[0].id;
      await submitVideoBoardGeneration(userId, projectId, request);
      const splice = vi
        .spyOn(reshootMedia, "mergeVideoBoardReshoot")
        .mockRejectedValueOnce(new Error("模拟拼接失败"));
      await runOneVideoBoardGeneration({ projectId });
      expect(await candidate(id)).toMatchObject({
        status: "MERGE_FAILED",
        attemptNumber: 1,
      });
      const chargedBalance = await balance();
      const retryId = randomUUID();
      await retryVideoBoardResult(userId, projectId, id, retryId);
      await runOneVideoBoardGeneration({ projectId });
      await retryVideoBoardResult(userId, projectId, id, retryId);
      expect(splice).toHaveBeenCalledTimes(2);
      expect(vi.mocked(generatePrivateShotVideo)).toHaveBeenCalledTimes(2);
      expect(await balance()).toBe(chargedBalance);
      expect(await candidate(id)).toMatchObject({
        status: "COMPLETED",
        attemptNumber: 1,
      });
      const output = await readVideoBoardResult(userId, id);
      const { file } = await privateDerivedFilePath(
        userId,
        output.outputKey!,
        output.contentHash!
      );
      expect(await reshootMedia.inspectReshootVideo(file)).toMatchObject({
        durationMs: 4000,
      });
      const rgb = async (path: string, second: number) => {
        const pixels = join(dir, "frame.rgb");
        await runFFmpeg([
          "-v",
          "error",
          "-ss",
          String(second),
          "-i",
          path,
          "-frames:v",
          "1",
          "-pix_fmt",
          "rgb24",
          "-f",
          "rawvideo",
          "-y",
          pixels,
        ]);
        return [...(await readFile(pixels)).subarray(0, 3)];
      };
      expect((await rgb(file, 0.5))[0]).toBeGreaterThan(200);
      expect((await rgb(file, 2))[2]).toBeGreaterThan(200);
      expect((await rgb(file, 3.5))[0]).toBeGreaterThan(200);
      const audio = async (path: string) => {
        const file = join(dir, "audio.pcm");
        await runFFmpeg([
          "-v",
          "error",
          "-i",
          path,
          "-map",
          "0:a:0",
          "-f",
          "s16le",
          "-y",
          file,
        ]);
        return readFile(file);
      };
      expect(await audio(file)).toEqual(await audio(original));
      expect((await readVideoBoardResult(userId, source)).contentHash).toBe(
        sourceMedia.contentHash
      );
    } finally {
      vi.restoreAllMocks();
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("MiniMax H3无同步视频回执持久化UNKNOWN且不退款或重新下单", async () => {
    control.config.protocol = "minimax2api";
    control.config.model = "minimax-h3";
    try {
      await setup();
      vi.mocked(generatePrivateShotVideo).mockRejectedValue(
        new Error("MiniMax视频结果需核对，请查看网关画廊，勿重复提交。")
      );
      const resultId = (await submit()).groups[0].results[0].id;
      await runOneVideoBoardGeneration();
      expect((await candidate(resultId)).status).toBe("UNKNOWN");
      expect(await balance()).toBe(990);
      await expect(
        retryVideoBoardResult(userId, projectId, resultId, randomUUID())
      ).rejects.toThrow();
      await expect(
        resumeVideoBoardResult(userId, projectId, resultId)
      ).rejects.toThrow();
      expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
    } finally {
      control.config.protocol = "muse2api";
      control.config.model = "muse-video";
    }
  });
  it("MiniMax H3 Max缺起画图时提交前拦截且不扣费", async () => {
    control.config.protocol = "minimax2api";
    control.config.model = "minimax-h3-max";
    try {
      await setup();
      await expect(submit()).rejects.toThrow("起画图");
      expect(await balance()).toBe(1000);
      expect(generatePrivateShotVideo).not.toHaveBeenCalled();
    } finally {
      control.config.protocol = "muse2api";
      control.config.model = "muse-video";
    }
  });

  it("冻结图片用途及顺序，执行器原样消费且拒绝损坏的快照", async () => {
    const front = { ...image(), purpose: "正脸特写" };
    const back = { ...image(), purpose: "背面全身" };
    await setup([
      {
        id: "card",
        title: "独立视角",
        prompt: `${front.alias}停下，${back.alias}转身`,
        references: [front, back],
        startImageReferenceId: back.id,
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
      },
    ]);
    const group = (await submit()).groups[0];
    await runOneVideoBoardGeneration();
    expect(generatePrivateShotVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: expect.stringContaining('用途："背面全身"'),
        referencePromptCompiled: true,
        image: expect.objectContaining({ id: back.mediaId }),
        references: [expect.objectContaining({ id: front.mediaId })],
      })
    );
    expect((await candidate(group.results[0].id)).status).toBe("COMPLETED");
  });
  it("执行前发现图片用途快照损坏时不调用上游", async () => {
    await setup();
    const group = (await submit()).groups[0];
    await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=jsonb_set(snapshot,'{submissionPrompt}','"changed"'::jsonb) WHERE id=${group.id}`;
    await runOneVideoBoardGeneration();
    expect(generatePrivateShotVideo).not.toHaveBeenCalled();
    expect((await candidate(group.results[0].id)).status).toBe("FAILED");
  });
  it("新编译版本缺少用途快照时不能冒充旧任务提交", async () => {
    await setup();
    const group = (await submit()).groups[0];
    await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=snapshot-'submissionPrompt' WHERE id=${group.id}`;
    await runOneVideoBoardGeneration();
    expect(generatePrivateShotVideo).not.toHaveBeenCalled();
    expect((await candidate(group.results[0].id)).status).toBe("FAILED");
  });
  it("并发和完成后重放同操作仅建组扣费一次", async () => {
    await setup();
    const op = randomUUID();
    const results = await Promise.all([
      submit(["card"], op),
      submit(["card"], op),
    ]);
    expect(results[0].groups).toHaveLength(1);
    expect(await balance()).toBe(990);
    await runOneVideoBoardGeneration();
    await submit(["card"], op);
    expect(await balance()).toBe(990);
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
    await expect(
      submitVideoBoardGeneration(userId, projectId, {
        operationId: op,
        expectedVersion: 2,
        cardIds: ["card"],
      })
    ).rejects.toMatchObject({ status: 409 });
  });
  it("批量积分不足原子回滚", async () => {
    const ref = image();
    await setup(
      [
        {
          id: "card",
          title: "卡片",
          prompt: ref.alias,
          references: [ref],
          duration: 8,
          aspectRatio: "9:16",
          sourceSceneIds: [],
          candidateCount: 2,
        },
      ],
      15
    );
    await expect(submit()).rejects.toThrow("积分不足");
    expect(await balance()).toBe(15);
    expect(
      (await listVideoBoardGenerations(userId, projectId)).groups
    ).toHaveLength(0);
  });
  it("已提交HTTP403保留UNKNOWN并按原ID续查不重扣", async () => {
    await setup();
    const result = (await submit()).groups[0].results[0];
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(
      async (input) => {
        await input.onTaskSubmitted?.("known-upstream");
        throw new Error("HTTP 403");
      }
    );
    await runOneVideoBoardGeneration();
    expect((await candidate(result.id)).status).toBe("UNKNOWN");
    await expect(submit()).rejects.toMatchObject({ status: 409 });
    await resumeVideoBoardResult(userId, projectId, result.id);
    await runOneVideoBoardGeneration();
    expect(
      vi.mocked(generatePrivateShotVideo).mock.calls[1][0].resumeTaskId
    ).toBe("known-upstream");
    expect(await balance()).toBe(990);
    expect((await candidate(result.id)).status).toBe("COMPLETED");
  });
  it("明确失败定向重试保留attempt且不重跑成功候选", async () => {
    const ref = image();
    await setup([
      {
        id: "card",
        title: "卡片",
        prompt: ref.alias,
        references: [ref],
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
        candidateCount: 2,
      },
    ]);
    const group = (await submit()).groups[0];
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(async () => {
      throw new Error("HTTP 402");
    });
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    const failed = group.results[0];
    const op = randomUUID();
    await retryVideoBoardResult(userId, projectId, failed.id, op);
    await retryVideoBoardResult(userId, projectId, failed.id, op);
    await runOneVideoBoardGeneration();
    expect(await balance()).toBe(980);
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(3);
    expect((await candidate(failed.id)).attemptNumber).toBe(2);
    const attempts = await prisma.$queryRaw<
      Array<{ attemptNumber: number }>
    >`SELECT "attemptNumber" FROM "VideoBoardAttempt" WHERE "candidateId"=${failed.id} ORDER BY "attemptNumber"`;
    expect(attempts.map((a) => a.attemptNumber)).toEqual([1, 2]);
  });
  it("旧attempt退款回写不能清空新attempt charged", async () => {
    await setup();
    const result = (await submit()).groups[0].results[0];
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(async () => {
      throw new Error("HTTP 402");
    });
    await runOneVideoBoardGeneration();
    let release!: () => void;
    let entered!: () => void;
    const ready = new Promise<void>((r) => {
      entered = r;
    });
    control.refundGate = new Promise<void>((r) => {
      release = r;
    });
    control.refundEntered = entered;
    const worker = runOneVideoBoardGeneration();
    await ready;
    control.refundGate = undefined;
    control.refundEntered = undefined;
    await retryVideoBoardResult(userId, projectId, result.id, randomUUID());
    release();
    await worker;
    expect(await candidate(result.id)).toMatchObject({
      attemptNumber: 2,
      charged: true,
      status: "QUEUED",
    });
    expect(await balance()).toBe(990);
  });
  it("丢失lease旧工作不能写入完成或伪造attempt", async () => {
    await setup();
    const result = (await submit()).groups[0].results[0];
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(async () => {
      await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='UNKNOWN',"leaseToken"=NULL WHERE id=${result.id}`;
      return {
        media: {
          objectKey: "derived/fixture",
          contentHash: "hash",
          mimeType: "video/mp4",
          byteSize: 10,
        },
        duration: 8,
        firstFrameHash: undefined,
      };
    });
    await runOneVideoBoardGeneration();
    expect((await candidate(result.id)).status).toBe("UNKNOWN");
    const attempts = await prisma.$queryRaw<
      Array<{ id: string }>
    >`SELECT * FROM "VideoBoardAttempt" WHERE "candidateId"=${result.id}`;
    expect(attempts).toHaveLength(0);
  });
  it("后继WAITING在前驱完成后使用尾帧首槽", async () => {
    const refs = [image(), image(), image(), image()];
    const parent = {
      id: "parent",
      title: "前驱",
      prompt: refs[0].alias,
      references: [refs[0]],
      duration: 8,
      aspectRatio: "9:16" as const,
      sourceSceneIds: [],
    };
    const child = {
      ...parent,
      id: "child",
      title: "后继",
      prompt: refs.map((r) => r.alias).join("；"),
      references: refs,
      predecessorCardId: "parent",
    };
    await setup([parent, child]);
    const groups = (await submit(["parent", "child"])).groups;
    const childId = groups.find((g) => g.cardId === "child")!.results[0].id;
    expect((await candidate(childId)).status).toBe("WAITING");
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    expect((await candidate(childId)).status).toBe("COMPLETED");
    const input = vi.mocked(generatePrivateShotVideo).mock.calls[1][0];
    expect(input.previousVideo).toBeDefined();
    expect(input.references).toHaveLength(4);
    expect(input.prompt).toMatch(/^\[图2\]；\[图3\]；\[图4\]；\[图5\]/);
    expect(input.prompt).toContain("[图1] 为前卡视频的实际尾帧");
  });
  it("同批后继等待本批前驱而非复用较早完成视频", async () => {
    const ref = image();
    const parent = {
      id: "parent",
      title: "前驱",
      prompt: ref.alias,
      references: [ref],
      duration: 8,
      aspectRatio: "9:16" as const,
      sourceSceneIds: [],
    };
    const child = {
      ...parent,
      id: "child",
      title: "后继",
      predecessorCardId: "parent",
    };
    await setup([parent, child]);
    await submit(["parent"]);
    await runOneVideoBoardGeneration();
    const groups = (await submit(["parent", "child"])).groups;
    const newest = groups.filter((g) => g.cardId === "child")[0];
    expect((await candidate(newest.results[0].id)).status).toBe("WAITING");
  });
  it("前驱失败后的后继定向重试继续WAITING直到本批前驱恢复", async () => {
    const ref = image();
    const parent = {
      id: "parent",
      title: "前驱",
      prompt: ref.alias,
      references: [ref],
      duration: 8,
      aspectRatio: "9:16" as const,
      sourceSceneIds: [],
    };
    const child = {
      ...parent,
      id: "child",
      title: "后继",
      predecessorCardId: "parent",
    };
    await setup([parent, child]);
    const groups = (await submit(["parent", "child"])).groups;
    const parentId = groups.find((g) => g.cardId === "parent")!.results[0].id;
    const childId = groups.find((g) => g.cardId === "child")!.results[0].id;
    vi.mocked(generatePrivateShotVideo).mockImplementationOnce(async () => {
      throw new Error("HTTP 402");
    });
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    expect((await candidate(childId)).status).toBe("FAILED");
    await retryVideoBoardResult(userId, projectId, childId, randomUUID());
    expect((await candidate(childId)).status).toBe("WAITING");
    await retryVideoBoardResult(userId, projectId, parentId, randomUUID());
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    expect((await candidate(childId)).status).toBe("COMPLETED");
    expect(
      vi.mocked(generatePrivateShotVideo).mock.calls.at(-1)![0].previousVideo
    ).toBeDefined();
  });
  it("两个worker并发领取同一候选只发一次请求", async () => {
    await setup();
    await submit();
    await Promise.all([
      runOneVideoBoardGeneration(),
      runOneVideoBoardGeneration(),
    ]);
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
  });
  it("祖先上传失效后子结果不能绕过历史权限校验", async () => {
    const ref = image();
    const parent: VideoBoardCard = {
      id: "parent",
      title: "前驱",
      prompt: ref.alias,
      references: [ref],
      duration: 8,
      aspectRatio: "9:16",
      sourceSceneIds: [],
    };
    const childRef = image();
    const child = {
      ...parent,
      id: "child",
      predecessorCardId: "parent",
      prompt: childRef.alias,
      references: [childRef],
    };
    await setup([parent, child]);
    const groups = (await submit(["parent", "child"])).groups;
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    const resultId = groups.find((group) => group.cardId === "child")!
      .results[0].id;
    await expect(readVideoBoardResult(userId, resultId)).resolves.toMatchObject(
      { status: "COMPLETED" }
    );
    await prisma.$executeRaw`DELETE FROM "VideoBoardUpload" WHERE id=${ref.mediaId!.slice(7)}`;
    await expect(readVideoBoardResult(userId, resultId)).rejects.toMatchObject({
      status: 404,
    });
  });
  it("过期租约无任务ID时保留UNKNOWN且不能续查重投", async () => {
    await setup();
    const resultId = (await submit()).groups[0].results[0].id;
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='PROCESSING',"leaseToken"='expired',"leaseUntil"=now()-interval '1 minute' WHERE id=${resultId}`;
    await runOneVideoBoardGeneration();
    expect((await candidate(resultId)).status).toBe("UNKNOWN");
    await expect(
      resumeVideoBoardResult(userId, projectId, resultId)
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      retryVideoBoardResult(userId, projectId, resultId, randomUUID())
    ).rejects.toMatchObject({ status: 409 });
    expect(generatePrivateShotVideo).not.toHaveBeenCalled();
  });
  it("他人不能读取或恢复当前作品结果", async () => {
    await setup();
    const resultId = (await submit()).groups[0].results[0].id;
    await runOneVideoBoardGeneration();
    const other = await prisma.user.create({
      data: { email: randomUUID() + "@board-generation.test" },
    });
    await expect(
      readVideoBoardResult(other.id, resultId)
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      resumeVideoBoardResult(other.id, projectId, resultId)
    ).rejects.toMatchObject({ status: 404 });
  });
  it("通道账户变化阻止使用新账号下单", async () => {
    await setup();
    await submit();
    control.config.apiKey = "changed-key";
    await runOneVideoBoardGeneration();
    expect(generatePrivateShotVideo).not.toHaveBeenCalled();
  });
});
