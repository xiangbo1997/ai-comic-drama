import { openEpisodeWorkbench } from "@/services/episode-workbench";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import {
  runOneVideoBoardGeneration,
  listVideoBoardGenerations,
} from "@/services/video-board-generation";
import { generatePrivateShotVideo } from "@/services/assets/shot-video";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { performCreationCommand } from "@/services/creation-conversation-production";
const registeredGoal = vi.hoisted(() =>
  vi.fn(async () => ({
    mode: "discuss",
    scope: "other",
    doneWhen: "回答作者问题",
  }))
);
vi.mock("@/services/director/turn-goal", async (original) => ({
  ...(await original<typeof import("@/services/director/turn-goal")>()),
  judgeTurnGoal: registeredGoal,
}));
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  submitCreationTurn,
  saveCreationClipLimit,
  readCreationConversation,
  runCreationTurn,
} from "@/services/creation-conversation";
import { chatCompletion } from "@/services/ai";
import { TruncatedOutputError } from "@/services/ai/errors";
import {
  createCreationRun,
  readCreationRun,
  retryCreationRun,
} from "@/services/creation-agent";
import {
  runSerialTask,
  saveSerialDrafts,
  initialSerialState,
} from "@/services/creation-serial";
import {
  claimWritingJob,
  commitWritingResult,
} from "@/services/screenplay/worker";
import { readWritingWorkspace } from "@/services/screenplay/store";
import { CreationBriefZ } from "@/lib/creation-agent";
import { directEpisodeVideo } from "@/services/creation-episode-video";
import { CREATION_PICTURE_ONLY } from "@/services/creation-picture-only";
import { silentBatch } from "@/services/creation-episode-retake";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "@/services/video-board-store";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { timedDocumentSchema } from "@/lib/timed-storyboard";

vi.mock("@/services/assets/shot-video", async (original) => ({
  ...(await original<typeof import("@/services/assets/shot-video")>()),
  generatePrivateShotVideo: vi.fn(async () => ({
    media: {
      objectKey: "test-only",
      contentHash: "test",
      mimeType: "video/mp4",
      byteSize: 10,
    },
    duration: 8,
  })),
}));
vi.mock("@/lib/ai-config", () => ({
  getUserVideoConfig: vi.fn(async () => ({
    model: "muse-video-2.0",
    protocol: "muse2api",
    baseUrl: "https://provider.example",
    apiKey: "test",
  })),
  getUserLLMConfig: vi.fn(async () => ({ model: "test-model" })),
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
afterAll(() => prisma.$disconnect());

it("连续写作失败日志记录安全阶段、错误类别、重试次数和保存集数", async () => {
  const owner = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const id = randomUUID();
  const claimToken = randomUUID();
  const brief = {
    title: "她的钥匙",
    requirements: "退休教师拒绝出售自己的房子。",
    episodeCount: 10,
    seconds: 75,
    style: "现实家庭伦理",
    audience: "中老年女性",
    aspectRatio: "9:16" as const,
  };
  await prisma.generationTask.create({
    data: {
      id,
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: { kind: "creation_agent", userId: owner.id },
      output: {
        status: "writing",
        workflow: "screenplay",
        claimToken,
        serial: initialSerialState(),
      },
    },
  });
  vi.mocked(chatCompletion).mockRejectedValue(
    new Error("provider timeout with private request details")
  );
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await runSerialTask(
      id,
      claimToken,
      { userId: owner.id, configId: "config", modelId: "test-model" },
      brief,
      "private screenplay source",
      initialSerialState()
    );
    const records = [...warn.mock.calls, ...error.mock.calls]
      .flatMap((args) => args)
      .filter(
        (value): value is Record<string, unknown> =>
          !!value && typeof value === "object"
      );
    expect(records).toContainEqual(
      expect.objectContaining({
        phase: "planning",
        errorCategory: "timeout",
        attempt: 1,
        retryScheduled: true,
        savedEpisodes: 0,
        totalEpisodes: 10,
      })
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        phase: "planning",
        errorCategory: "timeout",
        attempts: 2,
        retryCount: 1,
        retryScheduled: false,
        savedEpisodes: 0,
        totalEpisodes: 10,
      })
    );
    expect(
      JSON.stringify([...warn.mock.calls, ...error.mock.calls])
    ).not.toContain("private request details");
    expect(
      JSON.stringify([...warn.mock.calls, ...error.mock.calls])
    ).not.toContain("private screenplay source");
  } finally {
    warn.mockRestore();
    error.mockRestore();
  }
});

it("20集分批保存，失败从缺集重试，按全剧引文修一集再审，保留旧稿和人工操作", async () => {
  const owner = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const model = { userId: owner.id, configId: "config", modelId: "test-model" };
  const operation = randomUUID();
  const original = randomUUID();
  const oldRun = randomUUID();
  const brief = {
    title: "她的门",
    requirements: "退休教师拒绝出售自己的房子。",
    episodeCount: 20,
    seconds: 75,
    secondsRange: { min: 60, max: 90 },
    style: "都市",
    audience: "家庭",
    aspectRatio: "9:16" as const,
  };
  let blocked = true;
  let reviews = 0;
  const scoredGroups: string[] = [];
  let reviewBlocked = true;
  const writes: number[][] = [];
  const planBudgets: number[] = [];
  const writingBudgets: number[] = [];
  vi.mocked(chatCompletion).mockImplementation(async (messages, options) => {
    const data = JSON.parse(String(messages[1].content));
    if (data.source) {
      planBudgets.push(options?.maxTokens ?? 0);
      if (planBudgets.length === 1)
        throw new TruncatedOutputError({
          finishReason: "length",
          requestedMaxTokens: options?.maxTokens,
          partialContent: "第1集 残缺规划",
        });
      return Array.from(
        { length: 20 },
        (_, i) => "第" + (i + 1) + "集 拿回钥匙"
      ).join("\n");
    }
    if (data.rules) {
      scoredGroups.push(Object.keys(data.rules)[0]);
      if (reviewBlocked && data.rules.rhythm) throw Error("模拟单组中断");
      return JSON.stringify({
        ratings: Object.keys(data.rules).map((key) => ({
          key,
          score: 9,
          episode: 4,
          related: { episode: 1, line: 2 },
          line: 2,
          reason: "人物敲门带动争执",
          improve: "",
        })),
      });
    }
    if (data.drafts) {
      reviews++;
      return JSON.stringify({
        items: data.drafts.map((d: { episode: number }) => ({
          episode: d.episode,
          line: 3,
          verdict: "开门争执得到兑现",
          fix: reviews === 1 && d.episode === 4 ? "加上敲门" : "",
        })),
      });
    }
    const ns = data.numbers as number[];
    writingBudgets.push(options?.maxTokens ?? 0);
    if (ns[0] === 4 && blocked) throw Error("timeout");
    writes.push(ns);
    if (data.feedback)
      return JSON.stringify({
        edits: [{ episode: 4, line: 2, text: "△ 她敲门进屋，取出第4张照片。" }],
      });
    return ns
      .map(
        (n) =>
          `第${n}集《她的门》\n内景 家中 日\n△ 她${data.feedback ? "敲门" : "推门"}进屋，取出第${n}张照片。\n母亲：这房子留给我自己住。`
      )
      .join("\n");
  });
  expect(CreationBriefZ.parse(brief).episodeCount).toBe(20);
  const start = () =>
    createCreationRun(
      owner.id,
      brief,
      "config",
      "test-model",
      operation,
      undefined,
      "screenplay",
      "原稿",
      original
    );
  const run = await start();
  const read = () => readCreationRun(owner.id, run.id);
  await expect
    .poll(async () => (await read())?.status, { timeout: 8000 })
    .toBe("failed");
  const failed = await read();
  expect(planBudgets).toEqual([32768, 65536]);
  expect(writingBudgets[0]).toBe(8192);
  expect(failed?.completedEpisodes).toBe(3);
  expect((await start()).id).toBe(run.id);
  blocked = false;
  await retryCreationRun(owner.id, run.id, failed!.retry!.token);
  await expect
    .poll(async () => (await read())?.status, { timeout: 15000 })
    .toBe("failed");
  const interrupted = await read();
  expect(interrupted?.error).toContain("已保留同一稿");
  expect(interrupted?.completedEpisodes).toBe(20);
  expect(interrupted?.serialReview).toBeUndefined();
  expect(scoredGroups).toHaveLength(4);
  reviewBlocked = false;
  await retryCreationRun(owner.id, run.id, interrupted!.retry!.token);
  await expect
    .poll(async () => (await read())?.status, { timeout: 15000 })
    .toBe("ready");
  const done = await read();
  expect(scoredGroups).toHaveLength(5);
  expect(scoredGroups.slice(-2)).toEqual(["completeness", "completeness"]);
  expect(done).toMatchObject({
    completedEpisodes: 20,
    workflow: "screenplay",
    result: { episodes: [] },
  });
  expect(done?.serialReview?.total).toBe(90);
  expect(done?.serialReview?.ratings).toHaveLength(10);
  expect(done?.serialReview?.items).toHaveLength(20);
  expect(reviews).toBe(2);
  expect(writes.flat()).toEqual([
    ...Array.from({ length: 20 }, (_, i) => i + 1),
    4,
  ]);
  const workspace = await prisma.writingWorkspace.findUniqueOrThrow({
    where: { id: done!.writingWorkspaceId },
    include: {
      artifacts: {
        where: { kind: "script" },
        include: { currentRevision: true, revisions: true },
      },
    },
  });
  expect(workspace.artifacts).toHaveLength(20);
  await prisma.writingWorkspace.create({
    data: {
      id: original,
      userId: owner.id,
      operationId: "creation:" + oldRun,
      settings: {},
      title: "首集拍摄版",
    },
  });
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      id: oldRun,
      status: "COMPLETED",
      input: { kind: "creation_agent", userId: owner.id },
      output: {
        writingWorkspaceId: original,
        status: "ready",
        brief: { ...brief, episodeCount: 1 },
        result: {
          screenplayId: original,
          storyboardId: "screenplay:" + original,
          episodes: [{ projectId: randomUUID() }],
        },
      },
    },
  });
  const oldChat = () => readCreationConversation(owner.id, oldRun);
  const chat = await oldChat();
  expect(chat.nodes.filter((n) => n.type === "script")).toMatchObject([
    {
      title: "完整剧本",
      detail: "20 集正文",
      href: "/screenplays/" + workspace.id + "?stage=script&view=full",
    },
    { title: "首集拍摄版", href: "/screenplays/" + original + "?stage=script" },
  ]);
  expect(chat.run?.id).toBe(oldRun);
  expect(
    (await readCreationConversation(owner.id, run.id)).nodes.filter(
      (n) => n.type === "script"
    )
  ).toHaveLength(1);
  expect((await readCreationConversation(randomUUID(), oldRun)).nodes).toEqual(
    []
  );
  const script = workspace.artifacts.find((a) => a.unitKey === "episode-4")!;
  expect(script.revisions).toHaveLength(2);
  expect(script.currentRevision!.text).toContain("敲门");
  expect(script.confirmed).toBe(false);
  expect(await readCreationRun(randomUUID(), run.id)).toBeNull();
  // 已通过分集审核，作者尚未确认交接。分镜只能落在当前正文的独立工作区。
  const boardCommand = (episode?: number) =>
    performCreationCommand(
      owner.id,
      done!,
      { command: "storyboard", episode },
      randomUUID()
    );
  expect((await boardCommand()).pending?.command).toBe("storyboard");
  expect((await boardCommand(21)).text).toContain("20 集");
  const scope = "standalone:script-" + script.currentRevisionId;
  const revisions = () =>
    prisma.timedStoryboardRevision.findMany({
      where: { userId: owner.id, scope },
      orderBy: { version: "desc" },
    });
  await expect(boardCommand(4)).rejects.toThrow("审核通过或人工确认");
  expect(await revisions()).toEqual([]);
  const revision = script.currentRevision!;
  await prisma.writingReview.create({
    data: {
      revisionId: revision.id,
      contentHash: revision.contentHash,
      dependenciesHash: revision.dependenciesHash,
      status: "pass",
      report: {
        readManifest: [
          { id: revision.id, hash: revision.contentHash, scope: "full" },
        ],
        issues: [],
        dimensions: [],
      },
    },
  });
  const directing = vi.mocked(chatCompletion);
  directing.mockClear();
  directing
    .mockResolvedValueOnce('{"scenes":[]}')
    .mockResolvedValueOnce('{"scenes":[]}');
  await expect(boardCommand(4)).rejects.toThrow(/第 4 集.*未保存/);
  const empty = (await revisions())[0];
  expect(empty.document).toMatchObject({
    options: { minSec: 60, maxSec: 90 },
    boards: [],
  });
  // 复现旧版在设计失败后留下的空白工作区，重试时应沿用作者给的区间。
  await prisma.timedStoryboardRevision.update({
    where: { id: empty.id },
    data: {
      document: JSON.parse(
        JSON.stringify(empty.document, (key, value) =>
          key === "minSec" ? 68 : key === "maxSec" ? 83 : value
        )
      ),
    },
  });
  expect(await saveCreationClipLimit(randomUUID(), run.id, 25, 15)).toBe(false);
  expect(await saveCreationClipLimit(owner.id, run.id, 25, 15)).toBe(true);
  expect(await saveCreationClipLimit(owner.id, run.id, 30, 15)).toBe(false);
  expect(
    (await readCreationConversation(owner.id, run.id, randomUUID())).run
      ?.clipSec
  ).toBe(25);
  directing.mockResolvedValueOnce(
    '{"intent":"storyboard","episode":4,"confidence":1}'
  );
  const turnId = randomUUID();
  const ask = await submitCreationTurn(owner.id, {
    thread: run.id,
    requestId: turnId,
    message: "给第四集排一下机位，门边的光再暗一点。",
  });
  await runCreationTurn(ask.id);
  const latest = async () =>
    (await readCreationConversation(owner.id, run.id)).turns.at(-1);
  await expect.poll(async () => (await latest())?.status).toBe("ready");
  expect((await latest())?.receipt?.clipQuestion).toMatchObject({
    episode: 4,
    suggested: 25,
    sourceId: script.currentRevisionId,
  });
  expect(await revisions()).toHaveLength(1);
  const answer = {
    thread: run.id,
    requestId: randomUUID(),
    message: "这集每个生成段最多 30 秒，按这个上限生成分镜。",
    clipSelection: { turnId, clipSec: 30 },
  };
  await expect(
    submitCreationTurn(owner.id, { ...answer, sessionId: randomUUID() })
  ).rejects.toThrow("失效");
  await expect(
    submitCreationTurn(owner.id, {
      ...answer,
      control: "confirm_quote",
      quoteTurnId: turnId,
    })
  ).rejects.toThrow("失效");
  // 先登记本作品的角色和地点，参考图仍在作者选图步骤才创建。
  const id = randomUUID(),
    revisionId = randomUUID();
  await prisma.libraryAsset.create({
    data: {
      id,
      userId: owner.id,
      kind: "character",
      name: "母亲",
      currentRevisionId: revisionId,
      operationId: randomUUID(),
      revisions: {
        create: {
          id: revisionId,
          number: 1,
          definition: {},
          source: { runId: run.id },
          contentHash: "test",
        },
      },
    },
  });

  const placeId = randomUUID(),
    placeRevision = randomUUID();
  await prisma.libraryAsset.create({
    data: {
      id: placeId,
      userId: owner.id,
      kind: "location",
      name: "家中",
      currentRevisionId: placeRevision,
      operationId: randomUUID(),
      revisions: {
        create: {
          id: placeRevision,
          number: 1,
          definition: {},
          source: { runId: run.id },
          contentHash: "place",
        },
      },
    },
  });
  const plannedState = {
    continuityGroupId: "室内",
    background: "家中",
    light: "日光",
    props: [],
    characters: [
      {
        name: "母亲",
        anchorId: "木门",
        leftHand: [],
        rightHand: "指尖收紧",
        position: "门右",
        screenSide: "right",
        pose: "站立",
        facing: "向左",
        gaze: "门口",
      },
    ],
  };
  directing.mockImplementationOnce(async (messages) => {
    const request = JSON.parse(String(messages[1].content));
    expect(request).toMatchObject({ minSec: 60, maxSec: 90, clipSec: 30 });
    expect(request.preferences).toContain("门边的光");
    expect(request.scenes).toHaveLength(1);
    expect(JSON.stringify(request.scenes)).toContain("敲门");
    expect(JSON.stringify(request.scenes)).not.toContain("第5张照片");
    const scene = request.scenes[0];
    return JSON.stringify({
      scenes: [
        {
          id: scene.id,
          anchor: "木门在画左，照片在右手",
          axis: "门外朝内",
          shots: scene.units.map((unit: { id: string }) => ({
            units: [unit.id],
            visual: "手指贴在照片边缘，目光移向门外。",
            shotSize: "近景",
            camera: "门侧固定",
            lighting: "室内日光",
            sound: "敲门声",
            continuity: "照片在右手",
            stateBefore: plannedState,
            stateAfter: plannedState,
            direction: {
              intent: "确认来人",
              focus: "指尖",
              framingReason: "观察紧张",
              cameraPosition: "门边",
              lens: "50mm",
              composition: "右前景",
              axisSide: "A",
              performance: "手指收紧",
              cut: "抬眼时切",
              role: "action",
              characters: [{ name: "母亲", framing: "右前景" }],
              props: [],
              performanceMs: 1500,
              pauseMs: 200,
              speechRate: 4,
            },
          })),
        },
      ],
    });
  });
  const answered = await submitCreationTurn(owner.id, answer);
  await runCreationTurn(answered.id);
  await expect.poll(async () => (await latest())?.status).toBe("ready");
  const saved = (await latest())!.receipt!;
  await expect(
    submitCreationTurn(owner.id, { ...answer, requestId: randomUUID() })
  ).rejects.toThrow("失效");
  expect((await readCreationRun(owner.id, run.id))?.clipSec).toBe(25);
  expect(saved.href).toBe(
    "/storyboards?board=script-" + script.currentRevisionId + "&episodeId=4"
  );
  expect(saved.text).toContain("镜");
  const existing = await revisions();
  expect(existing[0].document).toMatchObject({
    options: { minSec: 60, maxSec: 90 },
    boards: [{ options: { minSec: 60, maxSec: 90, clipSec: 30 } }],
    screenplay: {
      revisionId: script.currentRevisionId,
      workspaceId: workspace.id,
      unitKey: "episode-4",
    },
  });
  expect(JSON.stringify(existing[0].document)).toContain("手指贴在照片边缘");
  expect((await boardCommand(4)).href).toBe(saved.href);
  expect(directing).toHaveBeenCalledTimes(4);
  expect(await revisions()).toEqual(existing);
  const refreshed = await readCreationConversation(owner.id, run.id);
  expect(refreshed.nodes.filter((n) => n.type === "storyboard")).toMatchObject([
    { id: "storyboard:4", episode: 4, href: saved.href },
  ]);
  expect(refreshed.nodes.some((n) => n.type === "video")).toBe(false);
  for (const file of [
    "migrations/20261209060000_video_board/migration.sql",
    "sql/video-board-generation.sql",
    "sql/video-quality.sql",
    "sql/video-board-voice.sql",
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
  const videoTurn = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PENDING",
      input: {
        kind: "creation_conversation_turn",
        userId: owner.id,
        thread: run.id,
        requestId: randomUUID(),
        message: "就照第四集这组镜头做成片，先告诉我缺什么",
      },
    },
  });
  directing.mockResolvedValueOnce(
    '{"intent":"export","episode":4,"confidence":1}'
  );
  await runCreationTurn(videoTurn.id);
  const videoResponse = (
    await readCreationConversation(owner.id, run.id)
  ).turns.at(-1);
  expect(videoResponse?.receipt?.text).toContain("参考图");
  expect(videoResponse?.receipt?.pending?.budget).toBeUndefined();
  expect(await prisma.project.count({ where: { userId: owner.id } })).toBe(0);
  directing.mockClear();
  directing.mockImplementationOnce(async (messages) => {
    const { selected } = JSON.parse(messages[1].content);
    return JSON.stringify({
      shots: [{ id: selected[0].shot.id, visual: "特写门锁。" }],
    });
  });
  // 改完另外核对一次，没改到位的写在候选说明里。
  directing.mockResolvedValueOnce('{"done":false,"problem":"没写门锁换过"}');
  const edited = await performCreationCommand(
    owner.id,
    done!,
    {
      command: "edit_storyboard",
      episode: 4,
      edit: { shot: 1, field: "visual", value: "特写门锁。" },
    },
    randomUUID()
  );
  expect(edited.href).toBe(saved.href);
  expect(directing).toHaveBeenCalledTimes(2);
  expect(edited.text).toContain("没写门锁换过");
  expect(edited.shotEdit?.status).toBe("candidate");
  expect(await revisions()).toEqual(existing);
  const { resolveShots } = await import("@/services/storyboard/shot-edit");
  await resolveShots(owner.id, {
    jobId: edited.shotEdit!.jobId,
    action: "choose",
    accept: [0],
  });
  const dialogue = await performCreationCommand(
    owner.id,
    done!,
    {
      command: "edit_storyboard",
      episode: 4,
      edit: { shot: 1, field: "dialogue", value: "另写对白。" },
    },
    randomUUID()
  );
  expect(dialogue.text).toContain("正文");
  expect(dialogue.href).toContain("/screenplays/");
  expect((await revisions())[0].version).toBe(existing[0].version + 1);
  expect(
    await prisma.writingHandoff.count({ where: { workspaceId: workspace.id } })
  ).toBe(0);
  expect(await prisma.project.count({ where: { userId: owner.id } })).toBe(0);
  expect(
    (
      await prisma.writingArtifact.findUniqueOrThrow({
        where: { id: script.id },
      })
    ).confirmed
  ).toBe(false);
  // 用真实分镜与临时媒体走对话，不连接视频服务。选图只确认素材，费用必须绑定紧邻报价。
  const root = await mkdtemp(join(tmpdir(), "agent-video-"));
  vi.stubEnv("ASSET_PRIVATE_MEDIA_DIR", root);
  try {
    const userId = owner.id;
    const image = await savePrivateAssetImage(
      userId,
      await sharp({
        create: { width: 128, height: 128, channels: 3, background: "white" },
      })
        .png()
        .toBuffer()
    );
    const variant = await prisma.libraryAssetVariant.create({
      data: {
        userId,
        assetId: id,
        revisionId,
        name: "主参考",
        role: "base",
        axes: {},
      },
    });
    const media = await prisma.libraryAssetMedia.create({
      data: { ...image, userId, variantId: variant.id, source: "generated" },
    });
    const send = async (control?: string, quoteTurnId?: string) => {
      if (!control)
        directing.mockResolvedValueOnce(
          '{"intent":"export","episode":4,"confidence":1}'
        );
      const row = await prisma.generationTask.create({
        data: {
          type: "SCRIPT_PARSE",
          status: "PENDING",
          input: {
            kind: "creation_conversation_turn",
            userId,
            thread: run.id,
            requestId: randomUUID(),
            message: control
              ? "确认"
              : "用刚才第四集的分镜做成片，人物图也带上",
            ...(control && { control, quoteTurnId }),
          },
        },
      });
      await runCreationTurn(row.id);
      return (await readCreationConversation(userId, run.id)).turns.at(-1)!;
    };
    const balance = async () =>
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits;
    const before = await balance();
    // 作者先从分镜打开过画板，未选主图。同一账号另一作品有同名素材。
    const otherId = randomUUID(),
      otherRev = randomUUID();
    await prisma.libraryAsset.create({
      data: {
        id: otherId,
        userId,
        kind: "character",
        name: "母亲",
        currentRevisionId: otherRev,
        operationId: randomUUID(),
        revisions: {
          create: {
            id: otherRev,
            number: 1,
            definition: {},
            source: { runId: randomUUID() },
            contentHash: "other",
          },
        },
      },
    });
    const first = (await revisions())[0];
    const { readEpisodeSource } =
      await import("@/services/assets/episode-source");
    const { judgeEpisode } = await import("@/services/assets/episode-list");
    const basis = await readEpisodeSource(userId, workspace.id, 4);
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({
        items: [
          {
            name: "母亲",
            kind: "character",
            method: "image",
            reason: "前后保持身份",
            appearances: [
              {
                shot: basis.shots.find((s) => s.visible.includes("母亲"))?.key,
                quote: "母亲",
              },
            ],
          },
        ],
      })
    );
    expect((await judgeEpisode(userId, basis)).status).toBe("ready");
    const imported = await openEpisodeWorkbench(
      userId,
      "standalone:script-" + script.currentRevisionId,
      { episodeId: "4", expectedVersion: first.version }
    );
    const empty = await readVideoBoardWorkspace(userId, imported.projectId);
    expect(empty.document.cards.every((c) => !c.references.length)).toBe(true);
    const offer = await send();
    expect(offer.receipt?.episodeImages, offer.receipt?.text).toMatchObject([
      { name: "母亲", image: "/api/asset-media/" + media.id + "/content" },
    ]);
    expect(offer.receipt?.pending?.budget).toBeUndefined();
    await send("confirm_episode_assets", randomUUID());
    expect(await prisma.libraryAssetReview.count({ where: { userId } })).toBe(
      0
    );
    expect(
      (await readVideoBoardWorkspace(userId, imported.projectId)).version
    ).toBe(1);
    const current = await send();
    const quote = await send("confirm_episode_assets", current.id);
    expect(
      quote.receipt?.pending?.episodeVideoHash,
      quote.receipt?.text
    ).toBeTruthy();
    expect(quote.receipt?.pending?.budget).toBeGreaterThan(0);
    const repaired = await readVideoBoardWorkspace(userId, imported.projectId);
    expect(repaired.version).toBe(2);
    expect(empty.episodeSource?.warnings.some((w) => w.name === "母亲")).toBe(
      true
    );
    expect(
      repaired.episodeSource?.warnings.some((w) => w.name === "母亲")
    ).toBe(false);
    expect(repaired.document.cards.map((c) => c.id)).toEqual(
      empty.document.cards.map((c) => c.id)
    );
    expect(
      repaired.document.cards.every((c) =>
        c.references.some((r) => r.assetId === id)
      )
    ).toBe(true);
    expect(
      repaired.document.cards.every((c) => c.prompt.includes("原生音轨"))
    ).toBe(true);
    expect(repaired.history.map((h) => h.version)).toEqual([2, 1]);
    expect(await balance()).toBe(before);
    expect(await prisma.libraryAssetReview.count({ where: { userId } })).toBe(
      1
    );
    await send("confirm_quote", current.id);
    expect(await balance()).toBe(before);
    const again = await send();
    const result = await send("confirm_quote", again.id);
    expect(result.receipt?.text).toContain("视频已提交");
    const after = before - again.receipt!.pending!.budget!;
    expect(await balance()).toBe(after);
    await send("confirm_quote", again.id);
    await send();
    expect(await balance()).toBe(after);
    expect(await prisma.project.count({ where: { userId } })).toBe(1);
    const projectId = result.receipt!.episodeBoard!.projectId;
    const { groups } = await listVideoBoardGenerations(userId, projectId);
    for (const group of groups) {
      expect(group.references.map((r) => r.name)).toContain("母亲");
      expect(group.soundStrategy).toBe("native");
      expect(group.compiledPrompt).toContain("原生音轨");
      expect(group.sourcePrompt).toContain("本镜资产：@母亲-常态");
      expect(group.compiledPrompt).toContain("本镜资产：@Image1");
      expect(group.compiledPrompt).not.toContain("仅生成无声画面");
      await runOneVideoBoardGeneration({ projectId });
    }
    expect(generatePrivateShotVideo).toHaveBeenCalledTimes(groups.length);
    expect(
      (await listVideoBoardGenerations(userId, projectId)).groups.every(
        (g) => g.status === "COMPLETED"
      )
    ).toBe(true);
    const refreshedVideo = (
      await readCreationConversation(userId, run.id)
    ).nodes.find((n) => n.type === "video");
    expect(refreshedVideo?.detail).toContain("请核对候选");
    const unreviewed = await send();
    expect(unreviewed.receipt?.text).toContain("整集尚未合成");
    expect(unreviewed.receipt?.exportTaskId).toBeUndefined();
    expect(await balance()).toBe(after);
    // 隔离库还原旧版 Agent 的无声订单。旧片和原始输入要继续可查，改版与扣费必须一起成功。
    const currentBoard = await readVideoBoardWorkspace(userId, projectId);
    const originalCards = storyboardVideoCards(
      timedDocumentSchema.parse((await revisions())[0].document),
      currentBoard.document.defaults
    );
    const legacy = await saveVideoBoardWorkspace(userId, projectId, {
      expectedVersion: currentBoard.version,
      operationId: randomUUID(),
      document: {
        ...currentBoard.document,
        cards: currentBoard.document.cards.map((c, i) => ({
          ...c,
          prompt: originalCards[i].prompt + "\n" + CREATION_PICTURE_ONLY,
          direction: {
            shots: originalCards[i].direction!.shots.map((shot, j) => ({
              ...shot,
              continuityPlan: c.direction!.shots[j].continuityPlan,
              referenceIds: c.direction!.shots[j].referenceIds,
            })),
          },
        })),
      },
    });
    for (const card of legacy.document.cards) {
      await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET "cardVersion"=${card.version}, snapshot=snapshot || ${JSON.stringify({ card, soundStrategy: "picture-only", boardVersion: legacy.version })}::jsonb WHERE "projectId"=${projectId} AND "cardId"=${card.id}`;
    }
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview"(id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status)
      SELECT gen_random_uuid()::text,g."userId",g."projectId",'candidate',c.id,'auto:'||c.id,g.snapshot->>'inputHash',c."contentHash",'completed' FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id WHERE g."projectId"=${projectId}`;
    const reprice = () =>
      directEpisodeVideo(
        userId,
        done!,
        { command: "video", episode: 4 },
        randomUUID()
      );
    expect(
      await silentBatch(
        prisma,
        userId,
        projectId,
        legacy.document,
        legacy.version
      )
    ).toBeTruthy();
    const plan = await reprice();
    expect(plan.pending?.episodeVideoHash, plan.text).toBeTruthy();
    expect(plan.text).toContain("新增费用");
    expect(plan.text).toContain("@母亲-常态");
    expect((await readVideoBoardWorkspace(userId, projectId)).version).toBe(
      legacy.version
    );
    await directEpisodeVideo(
      userId,
      done!,
      { ...plan.pending!, budget: 0 },
      randomUUID()
    );
    expect(await balance()).toBe(after);
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET decision='{"approved":true}'::jsonb WHERE "projectId"=${projectId}`;
    expect((await reprice()).pending).toBeUndefined();
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET decision=NULL WHERE "projectId"=${projectId}`;
    const rerun = await directEpisodeVideo(
      userId,
      done!,
      plan.pending!,
      randomUUID()
    );
    expect(rerun.text).toContain("视频已提交");
    const updated = await readVideoBoardWorkspace(userId, projectId);
    expect(updated.version).toBe(legacy.version + 1);
    expect(updated.document.cards[0].prompt).toContain("原生音轨");
    expect(updated.document.cards[0].prompt).toContain("本镜资产：@母亲-常态");
    expect(updated.document.cards[0].references).toEqual(
      legacy.document.cards[0].references
    );
    await directEpisodeVideo(userId, done!, plan.pending!, randomUUID());
    expect(await balance()).toBe(after - plan.pending!.budget!);
    const history = await listVideoBoardGenerations(userId, projectId);
    expect(
      history.groups.filter((g) => g.soundStrategy === "picture-only")
    ).toHaveLength(groups.length);
    expect(
      history.groups.filter((g) => g.soundStrategy === "native")
    ).toHaveLength(groups.length);
    for (let i = 0; i < groups.length; i++)
      expect(await runOneVideoBoardGeneration({ projectId })).toBe(true);
    expect(
      await prisma.writingHandoff.count({
        where: { workspaceId: workspace.id },
      })
    ).toBe(0);
  } finally {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  }
  await prisma.writingWorkspace.update({
    where: { id: workspace.id },
    data: { version: { increment: 1 } },
  });
  await expect(boardCommand(4)).rejects.toThrow("版本已变化");
  const stale = await read();
  expect(stale?.serialReview).toBeUndefined();
  expect(stale?.serialProgress).toContain("版本已变化");
  const prior = {
    ...initialSerialState(),
    workspaceVersion: workspace.version - 1,
  };
  await expect(
    prisma.$transaction((tx) =>
      saveSerialDrafts(tx, model, run.id, brief, prior, prior, workspace.id)
    )
  ).rejects.toThrow("已另行修改");
  await prisma.writingArtifact.update({
    where: { id: script.id },
    data: { currentRevisionId: null },
  });
  expect(
    (await oldChat()).nodes.some((n) => n.href?.includes(workspace.id))
  ).toBe(false);
});

it("旧选择卡的弹性范围随全十集委托进入工作区，写齐后仅返修剧情缺口并逐集复核", async () => {
  const owner = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const userId = owner.id;
  const thread = randomUUID();
  const brief = CreationBriefZ.parse({
    title: "她的钥匙",
    episodeCount: 10,
    requirements: "退休教师拒绝出售自己的房子。不联网搜索。",
    seconds: 90,
  });
  await prisma.generationTask.create({
    data: {
      id: thread,
      type: "SCRIPT_PARSE",
      status: "FAILED",
      input: {
        kind: "creation_agent",
        userId,
        brief,
        configId: "config",
        modelId: "test-model",
        workflow: "screenplay",
        serialSource: "原稿和作者选择",
      },
      output: {
        status: "failed",
        brief,
        workflow: "screenplay",
        serial: JSON.parse(JSON.stringify(initialSerialState())),
        retry: { token: randomUUID(), phase: "writing" },
      },
    },
  });
  const base = { kind: "creation_conversation_turn", userId, thread };
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        ...base,
        requestId: randomUUID(),
        message:
          "我的创作选择\n最终剧本对白怎么处理？ 适度精修（推荐）\n单集时长按什么标准控制？ 60—90秒弹性控制（推荐）",
        choiceReply: { turnId: randomUUID(), answers: [0, 0] },
      },
      output: { runId: thread, receipt: { text: "已收到。" } },
    },
  });
  const turn = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PENDING",
      input: {
        ...base,
        requestId: randomUUID(),
        message: "把整个剧本10集全部都写完，可交付",
      },
    },
  });
  const events: string[] = [];
  const guidance: boolean[] = [];
  let reviews = 0;
  registeredGoal.mockResolvedValueOnce({
    mode: "execute",
    scope: "writing",
    doneWhen: "提交写作任务或展示决定卡",
  });
  vi.mocked(chatCompletion).mockImplementation(async (messages) => {
    const data = JSON.parse(String(messages[1].content));
    if (data.currentProject && data.authorMessage)
      return JSON.stringify({
        intent: "continue_screenplay",
        episodeCount: 10,
        episode: null,
        confidence: 0.99,
      });
    guidance.push(JSON.stringify(data).includes("单集建议 60–90 秒"));
    if (data.source)
      return Array.from(
        { length: 10 },
        (_, i) => "第" + (i + 1) + "集 拿回钥匙"
      ).join("\n");
    if (data.rules) {
      events.push("评分");
      return JSON.stringify({
        ratings: Object.keys(data.rules).map((key) => ({
          key,
          score: 9,
          episode: 4,
          line: 2,
          reason: "人物敲门带动争执",
          improve: "",
        })),
      });
    }
    if (data.drafts) {
      reviews++;
      events.push("审" + data.drafts.length);
      return JSON.stringify({
        items: data.drafts.map(({ episode }: { episode: number }) => ({
          episode,
          line: 2,
          verdict: "开门争执得到兑现",
          fix: reviews === 1 && episode === 4 ? "加上敲门" : "",
        })),
      });
    }
    const ns = data.numbers as number[];
    if (data.feedback) {
      events.push("修" + ns.join(","));
      return JSON.stringify({
        edits: [{ episode: 4, line: 2, text: "△ 她敲门进屋，取出第4张照片。" }],
      });
    }
    events.push("写" + ns.join(","));
    return ns
      .map(
        (n) =>
          `第${n}集《她的门》\n内景 家中 日\n△ 她推门进屋，取出第${n}张照片。\n母亲：这房子留给我自己住。` +
          (n === 1 ? "\n母亲：" + "问".repeat(270) : "")
      )
      .join("\n");
  });
  await runCreationTurn(turn.id);
  const saved = await prisma.generationTask.findUniqueOrThrow({
    where: { id: turn.id },
  });
  expect(saved.output).toMatchObject({
    runId: thread,
    receipt: {
      text: expect.stringContaining("已从上次保存的剧本创作步骤继续"),
    },
    timing: { seconds: 75, secondsRange: { min: 60, max: 90 } },
  });
  const id = (saved.output as { runId: string }).runId;
  const current = () => readCreationRun(userId, id);
  await expect
    .poll(async () => (await current())?.status, { timeout: 12000 })
    .not.toMatch(/writing|saving|queued/);
  const result = await current();
  expect(result).toMatchObject({
    status: "ready",
    completedEpisodes: 10,
    workflow: "screenplay",
    result: { episodes: [] },
    brief: { secondsRange: { min: 60, max: 90 } },
  });
  expect(result?.serialReview?.items[0].verdict).toContain("制作前请试读核对");
  expect(events).toEqual([
    "写1,2,3",
    "写4,5,6",
    "写7,8,9",
    "写10",
    "审10",
    "修4",
    "审10",
    "评分",
  ]);
  expect(guidance.every(Boolean)).toBe(true);
  const workspace = await prisma.writingWorkspace.findUniqueOrThrow({
    where: { id: result!.writingWorkspaceId },
    include: {
      artifacts: { where: { kind: "script" }, include: { revisions: true } },
    },
  });
  expect(workspace.settings).toMatchObject({
    specification: {
      secondsRange: { min: 60, max: 90 },
      targetEpisodeSeconds: 75,
    },
  });
  expect(workspace.artifacts).toHaveLength(10);
  expect(
    workspace.artifacts
      .filter((a) => a.revisions.length > 1)
      .map((a) => a.unitKey)
  ).toEqual(["episode-4"]);
  expect(await prisma.project.count({ where: { userId } })).toBe(0);
  expect(
    await prisma.generationTask.count({
      where: { input: { path: ["userId"], equals: userId } },
    })
  ).toBe(3);

  const reply = async (message: string) => {
    const row = await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PENDING",
        input: {
          kind: "creation_conversation_turn",
          userId,
          thread,
          requestId: randomUUID(),
          message,
          control:
            message === "生成故事骨架" ? "skeleton" : "confirm_requirements",
        },
      },
    });
    await runCreationTurn(row.id);
    return readCreationConversation(userId, thread);
  };
  vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  try {
    const queued = await reply("确认");
    expect(queued.turns.at(-1)?.receipt?.text).toContain("正在审核故事需求");
    expect(queued.run?.requirementsState).toBe("reviewing");
    expect(queued.run?.serialProgress).not.toContain("版本已变化");
    await reply("确认并继续");
    const reviewing = await readWritingWorkspace(userId, workspace.id);
    expect(reviewing.jobs).toHaveLength(1);
    expect(reviewing.activeJob?.confirmRequirements).toBe(true);
    const idea = reviewing.artifacts.find((a) => a.kind === "idea")!;
    const job = (await claimWritingJob(userId))!;
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: idea.text,
      content: idea.content,
      review: {
        status: "pass",
        summary: "集数和主线一致",
        createdAt: new Date().toISOString(),
        dimensions: [],
        issues: [],
        model: "fixture",
        contentHash: idea.contentHash,
        dependenciesHash: idea.dependenciesHash,
        readManifest: [
          { id: idea.revisionId, hash: idea.contentHash, scope: "full" },
        ],
      },
    });
    const confirmed = await readWritingWorkspace(userId, workspace.id);
    expect(confirmed.requirementsBaseline?.revisionId).toBe(idea.revisionId);
    expect(confirmed.artifacts.find((a) => a.kind === "idea")?.confirmed).toBe(
      true
    );
    expect(
      confirmed.artifacts
        .filter((a) => a.kind === "script")
        .map((a) => a.revisionId)
        .sort()
    ).toEqual(workspace.artifacts.map((a) => a.currentRevisionId).sort());
    const refreshed = await readCreationConversation(userId, thread);
    expect(refreshed.run?.requirementsState).toBe("confirmed");
    expect(refreshed.turns.at(-1)?.receipt?.text).toContain("基准已经确认");
    expect(refreshed.run?.serialProgress).not.toContain("待作者确认");
    await reply("确认");
    expect(
      await prisma.writingJob.count({ where: { workspaceId: workspace.id } })
    ).toBe(1);
    const next = await reply("生成故事骨架");
    expect(next.run?.requirementsState).toBe("generating");
    expect(
      (await readWritingWorkspace(userId, workspace.id)).activeJob
    ).toMatchObject({ action: "skeleton", artifactKind: "skeleton" });
    expect(await prisma.project.count({ where: { userId } })).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
