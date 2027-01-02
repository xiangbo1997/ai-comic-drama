import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { clipAnswer } from "@/lib/segment-planning";
import {
  writingRequestMessages,
  type AgentWritingRequest,
} from "@/lib/creation-conversation";
import { readEpisodeSource } from "@/services/assets/episode-source";
import { episodeList, judgeEpisode } from "@/services/assets/episode-list";
import { queueAssetMainImage } from "@/services/assets/generation";
import {
  createAsset,
  readAsset,
  reviewAssetMedia,
  selectAssetMedia,
} from "@/services/assets/store";
import { runOneAssetJob } from "@/services/assets/worker";
import { TruncatedOutputError } from "@/services/ai/errors";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { readJimengCanvas } from "@/services/jimeng-canvas/import";
import { callDirectorTool } from "@/services/director/gateway";
import { observationVersion } from "@/services/director/runtime";
import { startGoal } from "@/services/director/goal";
import { recordWritingEvent } from "@/services/director/plan";
import { watchWriting } from "@/services/director/writing-continue";
import { deliverWritingReport } from "@/services/director/writing-report";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import type { WritingStopCode } from "@/lib/screenplay/stop-reason";
import {
  computeWritingDependencies,
  readWritingWorkspace,
  writingJson,
} from "@/services/screenplay/store";
import { recordWritingStop } from "@/services/screenplay/stop-record";
import { directScene, project } from "./director-goal-fixture";
import { closeDirectorLeftovers } from "./director-leftovers";

const chat = vi.hoisted(() => vi.fn());
const picture = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test", configId: "test" }),
  getUserImageConfig: async () => ({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "gpt-image-2",
    protocol: "openai",
  }),
  getUserVideoConfig: async () => null,
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: chat,
}));
vi.mock("@/lib/url-guard", async (original) => ({
  ...(await original<typeof import("@/lib/url-guard")>()),
  safeFetch: picture,
}));

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "storyboard-continue-"));
  for (const [key, value] of Object.entries({
    SCREENPLAY_WRITING_ENABLED: "true",
    UNIFIED_ASSETS_ENABLED: "true",
    ASSET_PRIVATE_MEDIA_DIR: root,
    LOCAL_STORAGE_DIR: path.join(root, "public"),
  }))
    vi.stubEnv(key, value);
  const png = await sharp({
    create: { width: 1536, height: 1024, channels: 3, background: "gray" },
  })
    .png()
    .toBuffer();
  picture.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }),
        { headers: { "content-type": "application/json" } }
      )
  );
});
beforeEach(async () => {
  chat.mockReset();
  await closeDirectorLeftovers();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
  await prisma.$disconnect();
});

const SCENES = 8;
/** 和线上那部作品同等规模：1 集 8 场，正文主审核已过，独立读演没有完成。 */
async function stuck() {
  const p = await project(1, false, () =>
    [
      "第1集",
      ...Array.from({ length: SCENES }, (_, i) =>
        [
          `1-${i + 1} 内 夜 钟表店`,
          "人物：小雪",
          "△小雪拿起旧表。",
          `小雪：这是第${i + 1}次了。`,
          "△小雪把旧表贴在耳边。",
          "小雪：它还在走。",
          "△小雪放下旧表，看向门口。",
          "小雪：我再修一回。",
        ].join("\n")
      ),
    ].join("\n")
  );
  const { userId, workspaceId } = p;
  const script = p.scripts[0];
  // 需求已由作者确认过，正文才会写到这一步。
  const draft = await readWritingWorkspace(userId, workspaceId);
  const idea = draft.artifacts.find((a) => a.kind === "idea")!;
  const settings = (
    await prisma.writingWorkspace.findUniqueOrThrow({
      where: { id: workspaceId },
    })
  ).settings as object;
  await prisma.writingWorkspace.update({
    where: { id: workspaceId },
    data: {
      settings: writingJson({
        ...settings,
        requirementsBaseline: {
          revisionId: idea.revisionId,
          contentHash: idea.contentHash,
          title: draft.title,
          creativeSettings: draft.settings,
          references: [],
        },
      }),
    },
  });
  for (const kind of ["plan", "script"] as const) {
    const current = await readWritingWorkspace(userId, workspaceId);
    const artifact = current.artifacts.find((a) => a.kind === kind)!;
    const dependenciesHash = computeWritingDependencies(
      current,
      kind,
      artifact.unitKey
    );
    await prisma.writingRevision.update({
      where: { id: artifact.revisionId },
      data: { dependenciesHash },
    });
    await prisma.writingReview.updateMany({
      where: { revisionId: artifact.revisionId },
      data: { dependenciesHash },
    });
  }
  const review = await prisma.writingReview.findFirstOrThrow({
    where: { revisionId: script.id },
  });
  await prisma.writingReview.update({
    where: { id: review.id },
    data: {
      status: "unknown",
      report: writingJson({
        ...(review.report as object),
        status: "unknown",
        readthroughPending: ["pictures", "sound"],
      }),
    },
  });
  const workspace = await prisma.writingWorkspace.findUniqueOrThrow({
    where: { id: workspaceId },
  });
  const failed = await prisma.writingJob.create({
    data: {
      workspaceId,
      userId,
      idempotencyKey: randomUUID(),
      inputHash: "fixture",
      action: "review",
      artifactKind: "script",
      unitKey: script.unitKey,
      status: "FAILED_CONTENT",
      baseVersion: workspace.version,
      targetRevisionId: script.id,
      dependenciesHash: review.dependenciesHash,
      snapshot: {},
      runEpoch: workspace.runEpoch,
      error:
        "独立读演未完成：正文主审核已保存，只需重试未完成的画面或声音审读。",
      createdAt: new Date(Date.now() - 1000),
    },
  });
  await prisma.writingWorkspace.update({
    where: { id: workspaceId },
    data: { status: "needs_review" },
  });
  await prisma.$transaction(async (tx) => {
    await recordWritingStop(
      tx,
      await readWritingWorkspace(userId, workspaceId),
      failed,
      "readthrough"
    );
  });
  const read = () => readCreationConversation(userId, p.thread);
  const send = async (
    message: string,
    extra: {
      writingRequest?: AgentWritingRequest;
      clipSelection?: { turnId: string; clipSec: number; usageChecked?: true };
    } = {}
  ) => {
    const requestId = randomUUID();
    await submitCreationTurn(userId, {
      thread: p.thread,
      requestId,
      message,
      ...extra,
    });
    const turn = async () =>
      (await read()).turns.find((t) => t.id === requestId);
    await expect
      .poll(async () => (await turn())?.status, { timeout: 15000 })
      .toMatch(/ready|failed/u);
    return (await turn())!;
  };
  return { ...p, script, read, send };
}
type Stuck = Awaited<ReturnType<typeof stuck>>;
const split = (turnId: string) => ({
  clipSelection: { turnId, clipSec: 15 },
});
const part = (messages: { content: string }[]) =>
  JSON.parse(messages[1].content).scenes[0] as {
    id: string;
    units: unknown[];
  };
async function accept(p: Stuck) {
  const option = (await p.read()).writingNotice!.options!.find(
    (o) => o.request?.action === "use_script"
  )!;
  return p.send(writingRequestMessages.use_script, {
    writingRequest: option.request,
  });
}

it("采用现有正文后不再带回审核，旧按钮说明现在到哪一步，继续写不会一直报已变化", async () => {
  const p = await stuck();
  const before = (await p.read()).writingNotice!;
  expect(before).toMatchObject({
    request: { action: "resume" },
    stopReason: expect.stringContaining("的检查没做成"),
  });
  const accepted = await accept(p);
  expect(accepted.receipt?.clipQuestion).toMatchObject({ episode: 1 });
  const after = (await p.read()).writingNotice!;
  expect(after.title).toBe("已采用第 1 集正文第 1 版");
  expect(after.stopReason).toBeUndefined();
  expect(after.request).toBeUndefined();
  expect(JSON.stringify(after)).not.toMatch(/未完成|没有完成/u);
  expect(after.options?.map((o) => o.label)).toEqual([
    "拆第 1 集分镜",
    "先做全剧终审",
  ]);
  // 正在问段长时点进度卡上的按钮，效果相同，不报错。
  const again = await p.send(writingRequestMessages.use_script, {
    writingRequest: after.options![0].request,
  });
  expect(again).toMatchObject({
    status: "ready",
    receipt: { clipQuestion: { sourceId: p.script.id } },
  });
  // 换个话题后再点页面上旧的“继续写”。
  await prisma.generationTask.deleteMany({
    where: { input: { path: ["requestId"], equals: again.id } },
  });
  await prisma.generationTask.deleteMany({
    where: { input: { path: ["requestId"], equals: accepted.id } },
  });
  const old = await p.send(writingRequestMessages.resume, {
    writingRequest: before.request,
  });
  expect(old.status).toBe("failed");
  expect(old.receipt?.text).toContain("拆第 1 集分镜");
  expect(chat).not.toHaveBeenCalled();
  // 直接说“继续写”时进入终审，不再卡在上次的读演。
  const run = await p.run();
  const result = await callDirectorTool(
    p.userId,
    {
      runId: run.id,
      baseVersion: await observationVersion(p.userId, run),
      operation: { name: "continue_writing" },
    },
    { thread: p.thread, executionGoal: true } as never
  ).catch((error) => error);
  expect(result).toMatchObject({ status: "queued" });
});

it("8 场的一集拆到第 6 场中断，换话题后接着拆，写不完自动切小，一直走到开始导入即梦", async () => {
  const p = await stuck();
  const { userId, workspaceId } = p;
  vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", userId);
  const question = await accept(p);
  // 第 6 场先写不完一次，切小后又遇到断线。
  let broken = true;
  chat.mockImplementation(async (messages: { content: string }[]) => {
    const scene = part(messages);
    if (scene.id === "1-6" && scene.units.length > 3)
      throw new TruncatedOutputError({
        finishReason: "length",
        partialContent: "半稿",
      });
    if (scene.id === "1-6" && broken) throw new Error("socket hang up");
    return directScene(messages);
  });
  const failed = await p.send(clipAnswer(15), split(question.id));
  expect(failed.status).toBe("failed");
  broken = false;

  // 中途改说导入即梦。直接给出接着拆的入口，保留前 5 场。
  const waiting = await p.send("导入到即梦");
  expect(waiting.receipt?.clipQuestion).toMatchObject({
    episode: 1,
    sourceId: p.script.id,
    suggested: 15,
    retained: 30,
    confirmUsage: true,
  });
  expect((await p.read()).writingNotice?.options?.[0].label).toBe("接着拆分镜");

  chat.mockClear();
  // 上次断线可能已计费，没有核对用量时不能接着拆。
  await expect(p.send(clipAnswer(15), split(waiting.id))).rejects.toThrow(
    "核对"
  );
  const done = await p.send(clipAnswer(15), {
    clipSelection: { turnId: waiting.id, clipSec: 15, usageChecked: true },
  });
  expect(done.receipt?.text).toContain("共 8 个场次");
  expect(
    new Set(chat.mock.calls.map(([messages]) => part(messages).id))
  ).toEqual(new Set(["1-6", "1-7", "1-8"]));
  expect(
    await prisma.generationTask.count({
      where: {
        AND: [
          { input: { path: ["kind"], equals: "storyboard_parts" } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
    })
  ).toBe(0);
  const again = done.receipt!.suggestions!.find(
    (s) => s.label === "导入到即梦"
  ) as { message: string };

  const arranging = await p.send(again.message);
  expect(arranging.receipt?.text).toContain("正在整理");
  const basis = await readEpisodeSource(userId, workspaceId, 1);
  const item = (name: string, kind: string, key: string) => ({
    name,
    kind,
    method: "image",
    reason: "前后一致",
    appearances: [{ shot: key, quote: name }],
  });
  chat.mockReset().mockResolvedValue(
    JSON.stringify({
      items: [
        item(
          "小雪",
          "character",
          basis.shots.find((s) => s.visible.includes("小雪"))!.key
        ),
        item(
          "钟表店",
          "location",
          basis.shots.find((s) => s.location?.includes("钟表店"))!.key
        ),
      ],
    })
  );
  await judgeEpisode(userId, basis);
  const missing = await p.send(again.message);
  expect(missing.receipt?.text).toContain("还差 2 张参考图");
  expect(missing.receipt?.suggestions?.[0].label).toBe("为缺图的资产核价");
  expect(await p.paid()).toBe(0);

  const run = await p.run();
  const provider = await prisma.aIProvider.create({
    data: {
      name: "test",
      slug: randomUUID(),
      category: "IMAGE",
      apiProtocol: "openai",
      baseUrl: "https://model.invalid",
      models: [],
    },
  });
  await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      testStatus: "SUCCESS",
      selectedModel: "gpt-image-2",
    },
  });
  const assets = await Promise.all(
    (await episodeList(userId, basis)).items.map((i) =>
      createAsset(userId, {
        kind: i.kind as "character",
        name: i.name,
        operationId: randomUUID(),
        definition: { description: i.reason },
        source: { kind: "manual", runId: run.id, workspaceId, episode: 1 },
      })
    )
  );
  await prisma.user.update({
    where: { id: userId },
    data: { credits: 1000 },
  });
  for (const { id } of assets)
    await queueAssetMainImage(userId, id, {
      expectedVersion: (await readAsset(userId, id)).version,
      operationId: randomUUID(),
    });
  while (await runOneAssetJob(userId));
  for (const { id } of assets) {
    const [base] = (await readAsset(userId, id)).revision.variants;
    await selectAssetMedia(userId, id, {
      variantId: base.id,
      mediaId: base.media[0].id,
      expectedSelectionVersion: base.selectionVersion,
    });
    await reviewAssetMedia(userId, id, {
      mediaId: base.media[0].id,
      scope: { purpose: base.name },
      status: "approved",
      viewed: true,
      note: "页面确认",
    });
  }
  const importing = await p.send(again.message);
  expect(importing.receipt?.jimengImport?.episode).toBe(1);
  expect(importing.receipt?.text).toContain("开始把第 1 集导入即梦画布");
  const check = await readJimengCanvas(
    userId,
    importing.receipt!.jimengImport!.projectId
  );
  expect(check).toMatchObject({
    available: true,
    ready: true,
    progress: { status: "running" },
  });
});

it("采用现有正文后说做到分镜，不等全剧终审，也接着用已拆好的场次", async () => {
  const p = await stuck();
  await accept(p);
  let broken = true;
  chat.mockImplementation(async (messages: { content: string }[]) => {
    if (part(messages).id === "1-6" && broken)
      throw new Error("socket hang up");
    return directScene(messages);
  });
  const start = async () =>
    startGoal(p.userId, await p.run(), { thread: p.thread });
  await start();
  await p.tick();
  expect(await p.boards()).toHaveLength(0);
  broken = false;
  chat.mockClear();
  await start();
  await p.tick();
  // 超出目标时长时自动收紧一次，原版保留，不多调用模型。
  const boards = await p.boards();
  expect(boards).toHaveLength(2);
  expect(chat).toHaveBeenCalledTimes(3);
  expect(boardIn(boards[1]).durationMs).toBeLessThan(
    boardIn(boards[0]).durationMs
  );
  expect((await p.record())?.goal?.notes?.[0]).toContain("收紧到约");
});

const boardIn = (row: { document: unknown }) =>
  timedDocumentSchema.parse(row.document).boards[0];
const spoken = (row: { document: unknown }) =>
  boardIn(row).scenes.flatMap((s) =>
    s.segments.flatMap((g) => g.shots.map((x) => [x.dialogue, x.visual]))
  );

it("F-61 F-62 分镜做完后各处都指向参考图，超时长给两个办法", async () => {
  const p = await stuck();
  const question = await accept(p);
  chat.mockImplementation(directScene);
  const made = await p.send(clipAnswer(15), split(question.id));
  expect(made.receipt?.text).toMatch(/比本集上限 \d+ 秒长约 \d+ 秒/u);
  const message = (label: RegExp) =>
    made.receipt!.suggestions!.flatMap((s) =>
      "message" in s && label.test(s.label) ? [s.message] : []
    )[0];
  expect(message(/出参考图/u)).toBe("准备第 1 集的参考图，先报价");

  const page = await p.read();
  expect(page.currentScript?.boarded).toBe(true);
  expect(page.production?.current).not.toMatch(/故事|剧本/u);
  // 清单还在整理时，不给只会报“没有参考图”的按钮。
  expect(page.turns.at(-1)?.receipt?.prepareVideo).toBeUndefined();
  const notice = page.writingNotice!;
  expect(notice.title).toContain("第 1 集分镜已完成");
  expect(JSON.stringify(notice)).not.toMatch(/待全剧终审|拆第 1 集分镜/u);
  expect(notice.request).toBeUndefined();
  expect(notice.options?.[0].message).toBe(message(/出参考图/u));
  expect(notice.options?.at(-1)?.label).toBe("先做全剧终审");

  chat.mockClear();
  const tight = await p.send(message(/收紧节奏/u));
  expect(tight.receipt?.text).toContain("台词和画面没变");
  const [before, after] = await p.boards();
  expect(spoken(after)).toEqual(spoken(before));
  expect(boardIn(after).durationMs).toBeLessThan(boardIn(before).durationMs);
  const kept = await p.send("第 1 集就按现在的分镜时长做");
  expect(kept.receipt?.text).toMatch(/本集就按约 \d+ 秒做|没有超出上限/u);
  const last = boardIn((await p.boards()).at(-1)!);
  expect(last.durationMs).toBeLessThanOrEqual(last.options.maxSec * 1000);
  expect(chat).not.toHaveBeenCalled();
}, 60_000);

it("F-56 F-57 写作停下先自动接着做，第 3 次停在同一处才找作者并换办法，结果不明不自动", async () => {
  const p = await stuck();
  const { userId, workspaceId } = p;
  await watchWriting(userId, await p.run(), workspaceId, { thread: p.thread });
  const stop = async (code: WritingStopCode) => {
    const draft = await readWritingWorkspace(userId, workspaceId);
    const job = draft.activeJob ?? draft.jobs[0];
    if (draft.activeJob) {
      await prisma.writingJob.update({
        where: { id: job.id },
        data: {
          status: "FAILED_CONTENT",
          error:
            "独立读演未完成：正文主审核已保存，只需重试未完成的画面或声音审读。",
        },
      });
      await prisma.writingWorkspace.update({
        where: { id: workspaceId },
        data: { status: "needs_review" },
      });
    }
    await prisma.$transaction(async (tx) => {
      const row = await tx.writingJob.findUniqueOrThrow({
        where: { id: job.id },
      });
      const now = await readWritingWorkspace(userId, workspaceId);
      await recordWritingStop(tx, now, row, code);
      await recordWritingEvent(tx, userId, now, row);
    });
    while (await deliverWritingReport());
    return readWritingWorkspace(userId, workspaceId);
  };
  const told = async () =>
    (await p.read()).turns.filter((t) => t.id.startsWith("director-wake:"));
  for (const times of [1, 2]) {
    expect((await stop("readthrough")).activeJob, String(times)).toMatchObject({
      action: "review",
      artifactKind: "script",
    });
    expect(await told()).toEqual([]);
  }
  expect((await stop("readthrough")).activeJob).toBeNull();
  const [report, ...rest] = await told();
  expect(rest).toEqual([]);
  expect(report.receipt?.text).toContain("自动接着处理了 2 次");
  const notice = (await p.read()).writingNotice!;
  expect(notice.request).toBeUndefined();
  expect(notice.options?.map((o) => o.label)).toEqual([
    "就用这一版，去拆分镜",
    "换一个文字模型",
    "再试一次",
  ]);
  // 作者自己再点一次，重新计数，之后照样自动接。
  const again = notice.options!.at(-1)!.request!;
  await p.send(writingRequestMessages.resume, { writingRequest: again });
  expect((await p.record())?.auto).toBeUndefined();
  expect((await stop("budget_exhausted")).activeJob).toBeNull();
  expect(await told()).toHaveLength(2);
  expect(chat).not.toHaveBeenCalled();
}, 60_000);
