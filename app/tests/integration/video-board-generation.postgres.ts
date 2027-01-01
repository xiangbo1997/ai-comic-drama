import { MUSE_ACCOUNT_UNAVAILABLE } from "@/lib/muse2api-settings";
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
import { execFileSync } from "node:child_process";
import { uploadMuseReference } from "@/services/video-board-muse";
import { randomUUID } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import {
  assetSetMemberCandidates,
  allocateVideoBoardReference,
} from "@/lib/video-board-references";
import { validateVideoBoardReferences } from "@/services/video-board-store";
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
  // 空白验收库通过 Prisma schema 初始化时，手写的画板历史表仍需单独创建。
  for (const file of [
    "migrations/20261209060000_video_board/migration.sql",
    "sql/video-board-generation.sql",
    "sql/video-quality.sql",
  ]) {
    const sql = await readFile(
      new URL("../../prisma/" + file, import.meta.url),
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
  const shotSources = [
    {
      episodeId: "1",
      sceneId: "1-4",
      segmentId: "G2",
      shotId: "1-4/S9",
      startMs: 0,
      endMs: 8000,
    },
  ];
  function plannedCard(number: number, position: string): VideoBoardCard {
    const ref = image();
    const space = { locationId: "ward", continuityGroupId: "ward-day" };
    const state = {
      ...space,
      light: "日光",
      background: "病房",
      characters: [],
      props: [
        {
          name: "缴费单",
          instanceId: "bill",
          holder: null,
          hand: "none" as const,
          position,
          state: "平放",
        },
      ],
    };
    return {
      id: "card-" + number,
      title: "票据" + number,
      prompt: ref.alias,
      references: [ref],
      duration: 8,
      aspectRatio: "9:16",
      sourceSceneIds: [],
      shotSources: [
        {
          ...shotSources[0],
          shotId: "1-4/S" + number,
          segmentId: "G" + number,
          startMs: (number - 1) * 8000,
          endMs: number * 8000,
        },
      ],
      direction: {
        shots: [
          {
            axis: "A",
            seconds: 8,
            stateBefore: state,
            stateAfter: state,
            continuityPlan: {
              version: 1,
              cast: [],
              visible: [],
              props: ["缴费单"],
              ...space,
              ...(number > 1 && { previousShotId: "1-4/S" + (number - 1) }),
            },
          },
        ],
      },
    };
  }
  it("单独提交与重试按冻结的跨卡前镜检查，未选中的冲突不误伤本卡", async () => {
    await setup([
      plannedCard(1, "床头"),
      plannedCard(2, "床头"),
      plannedCard(3, "门边"),
    ]);
    await expect(submit(["card-3"])).rejects.toThrow("缴费单");
    expect(await balance()).toBe(1000);
    const group = (await submit(["card-2"])).groups[0];
    vi.mocked(generatePrivateShotVideo).mockRejectedValueOnce(
      new Error("HTTP 402")
    );
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    expect(
      (await listVideoBoardGenerations(userId, projectId)).groups[0].retryIssue
    ).toBeNull();
    await retryVideoBoardResult(
      userId,
      projectId,
      group.results[0].id,
      randomUUID()
    );
    await runOneVideoBoardGeneration();
    expect((await candidate(group.results[0].id)).status).toBe("COMPLETED");
    expect(await balance()).toBe(990);
  });
  it("固定的 Muse 账号不可用时退款并写明原因，作者确认后只有那一次允许换号", async () => {
    await setup();
    const id = (await submit()).groups[0].results[0].id;
    const retry = (switchAccount?: boolean) =>
      retryVideoBoardResult(userId, projectId, id, randomUUID(), switchAccount);
    const fail = async (message: string) => {
      vi.mocked(generatePrivateShotVideo).mockRejectedValueOnce(
        new Error(message)
      );
      await runOneVideoBoardGeneration();
      await runOneVideoBoardGeneration();
    };
    const last = () =>
      vi.mocked(generatePrivateShotVideo).mock.calls.at(-1)![0];
    await fail("HTTP 402");
    await expect(retry(true)).rejects.toMatchObject({ status: 409 });
    await retry();
    const blocked =
      "Muse 视频任务已结束（failed）。" + MUSE_ACCOUNT_UNAVAILABLE;
    await fail(blocked);
    expect(last()).toMatchObject({ projectId, allowAccountSwitch: false });
    expect(await candidate(id)).toMatchObject({
      status: "FAILED",
      error: blocked,
    });
    expect(await balance()).toBe(1000);
    await retry(true);
    await fail(blocked);
    expect(last().allowAccountSwitch).toBe(true);
    // 再次普通重试时，上次的同意不再有效。
    await retry();
    await runOneVideoBoardGeneration();
    expect(last().allowAccountSwitch).toBe(false);
    expect((await candidate(id)).status).toBe("COMPLETED");
  });
  it("浏览器不能删改导演执行依据或原镜号，状态修改和旧版读取仍可用", async () => {
    const ref = image();
    const first = await setup([
      {
        id: "card",
        title: "病房",
        prompt: ref.alias,
        references: [ref],
        duration: 8,
        aspectRatio: "9:16",
        sourceSceneIds: [],
        shotSources,
        direction: {
          shots: [
            {
              continuityPlan: { version: 1, cast: [], visible: [], props: [] },
            },
          ],
        },
      },
    ]);
    const card = first.document.cards[0];
    const save = (changed: VideoBoardCard) =>
      saveVideoBoardWorkspace(userId, projectId, {
        expectedVersion: first.version,
        operationId: randomUUID(),
        document: { ...first.document, cards: [changed] },
      });
    for (const patch of [
      { shotSources: undefined },
      { shotSources: [{ ...shotSources[0], shotId: "S-other" }] },
      { direction: undefined },
      { direction: { shots: [{}] } },
    ])
      await expect(save({ ...card, ...patch })).rejects.toMatchObject({
        status: 409,
      });
    const state = {
      light: "日光",
      background: "病房",
      characters: [],
      props: [],
    };
    const saved = await save({
      ...card,
      direction: {
        shots: [
          {
            ...card.direction!.shots[0],
            stateBefore: state,
            stateAfter: state,
          },
        ],
      },
    });
    expect(saved.version).toBe(2);
    const reports = await prisma.$queryRaw<
      { report: unknown }[]
    >`SELECT receipt->'continuityReview' AS report FROM "VideoBoardOperation" WHERE "boardId"=${projectId} AND receipt->>'version'='2'`;
    expect(reports[0].report).toMatchObject({
      previousVersion: 1,
      boardVersion: 2,
      shots: [
        { shotId: "1-4/S9", status: "PENDING", issues: expect.any(Array) },
      ],
    });
    expect(saved.document.cards[0].direction?.shots[0].stateAfter).toEqual(
      state
    );
    expect(
      first.document.cards[0].direction?.shots[0].stateAfter
    ).toBeUndefined();
    const archived = await saveVideoBoardWorkspace(userId, projectId, {
      expectedVersion: saved.version,
      operationId: randomUUID(),
      document: { ...saved.document, cards: [] },
    });
    await expect(
      saveVideoBoardWorkspace(userId, projectId, {
        expectedVersion: archived.version,
        operationId: randomUUID(),
        document: {
          ...saved.document,
          cards: [{ ...card, shotSources: undefined, direction: undefined }],
        },
      })
    ).rejects.toMatchObject({ status: 409 });
    const restored = await saveVideoBoardWorkspace(userId, projectId, {
      action: "restore",
      expectedVersion: archived.version,
      operationId: randomUUID(),
      version: saved.version,
    });
    expect(restored.document.cards[0].direction).toEqual(
      saved.document.cards[0].direction
    );
  });
  it("旧失败回执按当时的分镜重新核对，缺依据不重扣，历史仍可查看", async () => {
    const board = await setup();
    const { groups } = await submit();
    const group = groups[0],
      id = group.results[0].id;
    vi.mocked(generatePrivateShotVideo).mockRejectedValueOnce(
      new Error("HTTP 402")
    );
    await runOneVideoBoardGeneration();
    await runOneVideoBoardGeneration();
    expect((await candidate(id)).status).toBe("FAILED");
    // 模拟升级前冻结的有来源旧稿。当前草稿无来源，不能用当前草稿替换当时的校验依据。
    const prior = {
      ...board.document,
      cards: [{ ...board.document.cards[0], shotSources }],
    };
    await prisma.$executeRaw`UPDATE "VideoBoardRevision" SET document=${JSON.stringify(prior)}::jsonb WHERE "boardId"=${projectId} AND version=1`;
    await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=jsonb_set(snapshot,'{card,shotSources}',${JSON.stringify(shotSources)}::jsonb) WHERE id=${group.id}`;
    expect(
      (await listVideoBoardGenerations(userId, projectId)).groups[0].retryIssue
    ).toBeTruthy();
    const before = await balance();
    await expect(
      retryVideoBoardResult(userId, projectId, id, randomUUID())
    ).rejects.toMatchObject({ status: 409 });
    expect(await balance()).toBe(before);
    expect((await candidate(id)).attemptNumber).toBe(1);
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(1);
  });
  it("按当前审核只补一条，限制积分，重复提交不再扣费，不改画板原稿", async () => {
    await setup();
    const initial = (await submit()).groups[0];
    await runOneVideoBoardGeneration();
    const result = await readVideoBoardResult(userId, initial.results[0].id);
    expect(result.snapshot.qualityPolicy).toBe("v1");
    const reviewId = randomUUID();
    const report = {
      findings: [
        { code: "FREEZE", startMs: 300, endMs: 1800, suggestion: "调整" },
      ],
    };
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status,report) VALUES (${reviewId},${userId},${projectId},'candidate',${result.id},${randomUUID()},${result.snapshot.inputHash},${result.contentHash},'completed',${JSON.stringify(report)}::jsonb)`;
    const request = {
      operationId: "repair-" + reviewId,
      expectedVersion: 1,
      cardIds: ["card"],
      repair: { reviewId, maxCost: result.cost },
    };
    const before = await balance();
    await expect(
      submitVideoBoardGeneration(userId, projectId, {
        ...request,
        repair: { reviewId, maxCost: 0 },
      })
    ).rejects.toThrow(/报价/);
    await submitVideoBoardGeneration(userId, projectId, request);
    const { groups } = await submitVideoBoardGeneration(
      userId,
      projectId,
      request
    );
    expect(groups).toHaveLength(2);
    const revision = groups.find((g) => g.repair?.originalId === result.id)!;
    expect(revision.results).toHaveLength(1);
    expect(revision.compiledPrompt).toContain("呼吸");
    expect(
      (await readVideoBoardWorkspace(userId, projectId)).document.cards[0]
        .prompt
    ).toBe(result.snapshot.card.prompt);
    expect(await balance()).toBe(before - result.cost);
    await runOneVideoBoardGeneration();
    expect((await candidate(revision.results[0].id)).status).toBe("COMPLETED");
    await expect(
      submitVideoBoardGeneration(userId, projectId, {
        ...request,
        operationId: randomUUID(),
      })
    ).rejects.toThrow(/已为本次审核/);
  });
  it("独立画板保留本人的已审角色、项目场景和关联道具，按镜头导演设置提交并拦截失效引用", async () => {
    const root = await mkdtemp(join(tmpdir(), "board-references-"));
    vi.stubEnv("ASSET_PRIVATE_MEDIA_DIR", root);
    try {
      userId = (
        await prisma.user.create({
          data: { email: randomUUID() + "@board.test", credits: 1000 },
        })
      ).id;
      projectId = "video-generation-" + randomUUID();
      const other = (
        await prisma.project.create({ data: { userId, title: "另一剧" } })
      ).id;
      await prisma.project.create({
        data: { id: projectId, userId, title: "第一集" },
      });
      async function createAsset(
        kind: string,
        name: string,
        parent: string | null,
        background: string
      ) {
        const id = randomUUID(),
          revision = randomUUID(),
          variant = randomUUID(),
          media = randomUUID();
        const image = await savePrivateAssetImage(
          userId,
          await sharp({
            create: { width: 256, height: 256, channels: 3, background },
          })
            .png()
            .toBuffer()
        );
        await prisma.libraryAsset.create({
          data: {
            id,
            userId,
            projectId: parent,
            kind,
            name,
            currentRevisionId: revision,
            operationId: randomUUID(),
            revisions: {
              create: {
                id: revision,
                number: 1,
                definition: { privateText: "原稿" },
                source: {},
                contentHash: "revision",
                variants: {
                  create: {
                    id: variant,
                    assetId: id,
                    userId,
                    name: "主图",
                    role: "base",
                    axes: {},
                    selectedMediaId: media,
                    media: {
                      create: {
                        id: media,
                        userId,
                        ...image,
                        source: "upload",
                        reviews: {
                          create: {
                            userId,
                            scope: { purpose: "主图" },
                            contentHash: image.contentHash,
                            status: "approved",
                            note: "已核对",
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        });
        return { id, variant, media, revision };
      }
      const actor = await createAsset("character", "桂芳", null, "red");
      const location = await createAsset("location", "店门", projectId, "blue");
      const prop = await createAsset("prop", "房产证", other, "green");
      const hidden = await createAsset("prop", "别剧道具", other, "white");
      await prisma.libraryAssetInstance.create({
        data: {
          userId,
          projectId,
          assetId: prop.id,
          revisionId: prop.revision,
          name: "证件",
          operationId: randomUUID(),
        },
      });
      const pool = (await readVideoBoardWorkspace(userId, projectId)).assets;
      expect(pool).toHaveLength(3);
      expect(pool.some((a) => a.assetId === hidden.id)).toBe(false);
      expect(
        pool.every((a) => a.images[0]?.autoBind && !a.definition.privateText)
      ).toBe(true);
      const candidates = assetSetMemberCandidates(pool);
      const refs = [actor, location, prop].map((a) =>
        allocateVideoBoardReference(
          [],
          candidates.find((c) => c.assetId === a.id)!
        )
      );
      const card: VideoBoardCard = {
        id: "card",
        title: "出示房产证",
        prompt: refs.map((r) => r.alias).join(" "),
        duration: 8,
        aspectRatio: "9:16",
        references: refs,
        sourceSceneIds: [],
        direction: {
          shots: [
            {
              seconds: 8,
              referenceIds: refs.map((r) => r.id),
              blocking: "桂芳在门左侧",
              size: "特写",
              movement: "缓慢推近",
            },
          ],
        },
      };
      const document = { ...emptyVideoBoardDocument(), cards: [card] };
      const request = {
        operationId: randomUUID(),
        expectedVersion: 0,
        document,
      };
      const save = () => saveVideoBoardWorkspace(userId, projectId, request);
      expect((await save()).assets).toEqual(pool);
      expect((await save()).assets).toEqual(pool);
      expect(
        (await readVideoBoardWorkspace(userId, projectId)).document.cards[0]
          .direction
      ).toEqual(card.direction);
      await expect(
        validateVideoBoardReferences(userId, projectId, {
          ...document,
          cards: [{ ...card, sourceSceneIds: ["external"] }],
        })
      ).rejects.toMatchObject({ status: 422 });
      const group = (await submit()).groups[0];
      await runOneVideoBoardGeneration();
      expect((await candidate(group.results[0].id)).status).toBe("COMPLETED");
      const [sent] = vi.mocked(generatePrivateShotVideo).mock.calls[0];
      expect(sent.references).toMatchObject([
        { kind: "character", id: actor.media },
        { kind: "location", id: location.media },
        { kind: "prop", id: prop.media },
      ]);
      for (const detail of [
        "桂芳在门左侧",
        "特写",
        "缓慢推近",
        "场景参考",
        "道具参考",
      ])
        expect(sent.prompt).toContain(detail);
      await prisma.libraryAssetInstance.deleteMany({
        where: { userId, projectId, assetId: prop.id },
      });
      await expect(
        validateVideoBoardReferences(userId, projectId, document)
      ).rejects.toMatchObject({ status: 403 });
      await prisma.project.update({
        where: { id: projectId },
        data: { generationParams: { assetIds: [prop.id] } },
      });
      expect(
        await validateVideoBoardReferences(userId, projectId, document)
      ).toEqual([]);
      await prisma.libraryAssetReview.updateMany({
        where: { mediaId: prop.media },
        data: { revokedAt: new Date() },
      });
      await expect(
        validateVideoBoardReferences(userId, projectId, document)
      ).rejects.toMatchObject({ status: 409 });
      expect(
        (await save()).assets.find((a) => a.assetId === prop.id)?.images
      ).toEqual([]);
      await prisma.libraryAssetVariant.update({
        where: { id: actor.variant },
        data: { selectedMediaId: null },
      });
      await expect(
        validateVideoBoardReferences(userId, projectId, document)
      ).rejects.toThrow("版本");
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });
  it("授权音视频按实际轨道、项目与摘要核验，编辑可仅上传原片，后台按冻结槽位发送", async () => {
    const root = await mkdtemp(join(tmpdir(), "test-muse-"));
    vi.stubEnv("ASSET_PRIVATE_DERIVED_DIR", root);
    try {
      await setup([]);
      const video = join(root, "v.mp4");
      const audio = join(root, "a.wav");
      const fixture = (source: string, path: string) =>
        execFileSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          source,
          "-t",
          "1",
          "-threads",
          "1",
          path,
        ]);
      fixture("color=size=32x32:rate=1", video);
      fixture("anullsrc=r=8000:cl=mono", audio);
      const file = async (path: string, name: string) =>
        new File([new Uint8Array(await readFile(path))], name);
      await expect(
        uploadMuseReference(userId, projectId, await file(audio, "伪装.mp4"))
      ).rejects.toThrow();
      const a = await uploadMuseReference(
        userId,
        projectId,
        await file(audio, "声音.wav")
      );
      const v = await uploadMuseReference(
        userId,
        projectId,
        await file(video, "视频.mp4")
      );
      const media = [{ ...a.media, role: "小雨" }, v.media];
      const card: VideoBoardCard = {
        id: "card",
        title: "编辑",
        duration: 30,
        prompt: "@Video1 沿用动作，@Audio1 对应小雨",
        aspectRatio: "9:16",
        references: [],
        muse: { mode: "edit", media },
        sourceSceneIds: [],
      };
      const save = () =>
        saveVideoBoardWorkspace(userId, projectId, {
          operationId: randomUUID(),
          expectedVersion: 1,
          document: { ...emptyVideoBoardDocument(), cards: [card] },
        });
      const other = await prisma.project.create({
        data: { userId, title: "其他项目" },
      });
      await expect(
        validateVideoBoardReferences(userId, other.id, {
          ...emptyVideoBoardDocument(),
          cards: [card],
        })
      ).rejects.toThrow("无权");
      const hash = media[0].contentHash;
      media[0].contentHash = "a".repeat(64);
      await expect(save()).rejects.toThrow("已变化");
      media[0].contentHash = hash;
      await save();
      const submitted = await submitVideoBoardGeneration(userId, projectId, {
        operationId: randomUUID(),
        expectedVersion: 2,
        cardIds: ["card"],
      });
      const result = submitted.groups[0].results[0];
      await runOneVideoBoardGeneration();
      expect(await candidate(result.id)).toMatchObject({ status: "COMPLETED" });
      const input = vi.mocked(generatePrivateShotVideo).mock.calls[0][0];
      expect(input.muse).toMatchObject({
        mode: "edit",
        audios: [expect.stringMatching(/^data:audio\/wav/)],
        videos: [expect.stringMatching(/^data:video\/mp4/)],
      });
      expect(input.prompt).toContain("角色「小雨」");
      expect(JSON.stringify(submitted)).not.toContain("base64,");
    } finally {
      vi.unstubAllEnvs();
      await rm(root, { recursive: true, force: true });
    }
  });
  it("十张图再接尾帧会阻断整批；原草稿和余额不变", async () => {
    const references = Array.from({ length: 10 }, image);
    const parent: VideoBoardCard = {
      id: "first",
      title: "灯塔",
      prompt: "塔灯亮起。",
      duration: 8,
      aspectRatio: "9:16",
      sourceSceneIds: [],
      references: references.slice(0, 1),
    };
    await setup([
      parent,
      { ...parent, id: "second", predecessorCardId: parent.id, references },
    ]);
    await expect(submit(["first", "second"])).rejects.toThrow("移除 1 张图片");
    expect(await balance()).toBe(1000);
    expect(
      (await listVideoBoardGenerations(userId, projectId)).groups
    ).toHaveLength(0);
    const board = await readVideoBoardWorkspace(userId, projectId);
    expect(board.document.cards[1].references).toEqual(references);
    expect(generatePrivateShotVideo).not.toHaveBeenCalled();
  });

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
      await expect(submit()).rejects.toThrow("开场画面");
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
  it("旧有来源任务回执未知时只续查原编号，不因升级缺少状态而重投", async () => {
    await setup();
    const group = (await submit()).groups[0];
    const resultId = group.results[0].id;
    // 模拟升级前已经发单、尚待续查的未知回执。
    await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=jsonb_set(snapshot,'{card,shotSources}',${JSON.stringify(shotSources)}::jsonb) WHERE id=${group.id}`;
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='UNKNOWN',"upstreamTaskId"='legacy-task' WHERE id=${resultId}`;
    await expect(
      retryVideoBoardResult(userId, projectId, resultId, randomUUID())
    ).rejects.toMatchObject({ status: 409 });
    await resumeVideoBoardResult(userId, projectId, resultId);
    await runOneVideoBoardGeneration();
    expect(generatePrivateShotVideo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ resumeTaskId: "legacy-task" })
    );
    expect(await balance()).toBe(990);
    expect((await candidate(resultId)).status).toBe("COMPLETED");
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

it("仅允许已全额退款且未送达通道的同批九镜按新报价整体重试", async () => {
  const { readPilotFailure, requeuePilot } =
    await import("@/services/muse-pilot-recovery");
  await setup();
  const shots = Array.from({ length: 9 }, (_, i) => ({
    episodeId: "1",
    sceneId: "1-1",
    shotId: "1-1/S" + (i + 1),
  }));
  const cards = [shots.slice(0, 4), shots.slice(4)].map((shotSources, i) => ({
    id: "card-" + i,
    version: 1,
    shotSources,
  }));
  const prepared: Array<Parameters<typeof requeuePilot>[5][number]> = [];
  for (const card of cards) {
    const group = randomUUID(),
      candidateId = randomUUID();
    const snapshot = {
      card,
      boardVersion: 1,
      protocol: "muse2api",
      pilotEvidence: {},
      inputHash: randomUUID(),
      configIdentity: "config",
      submissionPrompt: "原文",
      museRequestSeconds: 6,
    };
    prepared.push({ card, snapshot, cost: 10 });
    await prisma.$executeRaw`INSERT INTO "VideoBoardGeneration" (id,"userId","projectId","operationId","requestHash","cardId","cardVersion",snapshot) VALUES (${group},${userId},${projectId},'creation:order','test',${card.id},1,${JSON.stringify(snapshot)}::jsonb)`;
    await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,cost,charged,status,error) VALUES (${candidateId},${group},0,10,false,'FAILED','导演状态或参考图已变化，请重新应用 Muse 编排后核对。')`;
    const base = {
      userId,
      source: "video-board",
      sourceId: candidateId + ":attempt:1",
      balanceAfter: 1000,
    };
    await prisma.creditTransaction.createMany({
      data: [
        { ...base, type: "GENERATE_VIDEO", delta: -10 },
        { ...base, type: "REFUND", delta: 10 },
      ],
    });
  }
  const read = () => readPilotFailure(prisma, userId, projectId);
  expect(
    await readPilotFailure(prisma, "another-user", projectId)
  ).toBeUndefined();
  const failure = await read();
  expect(failure?.text).toContain("已退回 20 积分");
  const token = failure!.key!;
  expect(token).toBeTruthy();
  const id = failure!.rows[0].id;
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "upstreamTaskId"='upstream' WHERE id=${id}`;
  expect((await read())?.key).toBeUndefined();
  const otherId = failure!.rows[1].id;
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET error='作者已在创作会话要求停止，本段在提交 Muse 前取消。' WHERE id=${otherId}`;
  const stopped = await read();
  expect(stopped?.text).toContain("已停止");
  expect(stopped?.text).toContain("已退回 20 积分");
  expect(stopped?.key).toBeUndefined();
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=true WHERE id=${otherId}`;
  expect((await read())?.text).toContain("退款尚未核实");
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=false,error='导演状态或参考图已变化，请重新应用 Muse 编排后核对。' WHERE id=${otherId}`;
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET "upstreamTaskId"=null,charged=true WHERE id=${id}`;
  expect((await read())?.key).toBeUndefined();
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=false WHERE id=${id}`;
  const attempt = (data: typeof prepared) =>
    prisma.$transaction((db) =>
      requeuePilot(db, userId, projectId, "creation:retry", token, data)
    );
  await expect(attempt(prepared.slice(1))).rejects.toThrow();
  await expect(
    attempt(prepared.map((p) => ({ ...p, cost: 30 })))
  ).rejects.toThrow();
  await expect(
    attempt(
      prepared.map((p) => ({
        ...p,
        snapshot: { ...p.snapshot, submissionPrompt: "已改" },
      }))
    )
  ).rejects.toThrow();
  expect(await balance()).toBe(1000);
  await prisma.user.update({ where: { id: userId }, data: { credits: 15 } });
  await expect(attempt(prepared)).rejects.toThrow();
  expect(await balance()).toBe(15);
  expect((await candidate(id)).attemptNumber).toBe(1);
  await prisma.user.update({ where: { id: userId }, data: { credits: 1000 } });
  await attempt(prepared);
  expect(await balance()).toBe(980);
  expect((await candidate(id)).attemptNumber).toBe(2);
  expect((await read())?.key).toBeUndefined();
  await expect(attempt(prepared)).rejects.toThrow();
  expect(await balance()).toBe(980);
  expect(generatePrivateShotVideo).not.toHaveBeenCalled();
});
