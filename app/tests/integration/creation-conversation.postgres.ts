import { STORY_DOCTOR_DIMENSIONS } from "@/lib/screenplay/contracts";
import { stableHash } from "@/lib/stable-hash";
import { writingRequestMessages } from "@/lib/creation-conversation";
import { approveWritingDraft } from "../fixtures/screenplay-requirements";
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
import type { CreationBrief } from "@/lib/creation-agent";
import {
  acknowledgeWritingUnknown,
  buildWritingGenerationContext,
  computeWritingDependencies,
  readWritingExecution,
  readWritingWorkspace,
  startWritingJob,
} from "@/services/screenplay/store";
import { preflightWritingGeneration } from "@/services/screenplay/generation";
import { TruncatedOutputError } from "@/services/ai/errors";
import {
  runOneWritingJob,
  claimWritingJob,
  commitWritingResult,
} from "@/services/screenplay/worker";
import { planCreationAssets } from "@/services/agents/asset-extraction-agent";
import { persistCreationArtifacts } from "@/services/creation-agent-artifacts";
import {
  readCreationConversation,
  submitCreationTurn,
  submitTaskMessage,
} from "@/services/creation-conversation";

const classify = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test" }),
  getUserImageConfig: async () => ({
    model: "gpt-image-2",
    protocol: "openai",
    apiKey: "mock",
    baseUrl: "https://model.invalid",
  }),
}));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: classify,
}));
afterAll(() => prisma.$disconnect());

it("同账号新项目采纳建议时只提交本剧上下文，完整风格说明随需求入库", async () => {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const provider = await prisma.aIProvider.create({
    data: { name: "test", slug: randomUUID(), category: "LLM", models: [] },
  });
  await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      testStatus: "SUCCESS",
      selectedModel: "test",
    },
  });
  const thread = "new-" + randomUUID();
  const oldThread = "new-" + randomUUID();
  const base = { kind: "creation_conversation_turn", userId };
  const answer = "建议把码头重逢写成一部单集短剧。";
  const style = "仿真人漫剧，" + "侧光呈现表情，保持空间连贯。".repeat(9);
  await prisma.generationTask.createMany({
    data: [thread, oldThread].map((id) => ({
      type: "SCRIPT_PARSE" as const,
      status: "COMPLETED" as const,
      input: {
        ...base,
        thread: id,
        requestId: randomUUID(),
        message: id === thread ? "保留码头" : "旧剧选择",
        choiceReply: { turnId: randomUUID(), answers: [0] },
      },
      output:
        id === thread
          ? { receipt: { text: answer } }
          : {
              receipt: { text: "旧剧对白" },
              brief: { title: "旧剧标题", style: "旧剧风格" },
            },
    })),
  });
  registeredGoal.mockResolvedValueOnce({
    mode: "execute",
    scope: "writing",
    doneWhen: "提交写作任务或展示决定卡",
  });
  classify.mockClear();
  classify
    .mockResolvedValueOnce(
      JSON.stringify({ intent: "write_screenplay", confidence: 0.99 })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        brief: {
          title: "重逢",
          requirements: "姐妹分别多年，终于在码头重逢。",
          style,
        },
      })
    );
  const input = {
    thread,
    message: "听你的，就这么写吧",
    requestId: randomUUID(),
  };
  const sent = await submitCreationTurn(userId, input);
  const read = () => readCreationConversation(userId, thread);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status)
    .toBe("ready");
  expect(await submitCreationTurn(userId, input)).toEqual(sent);
  expect(classify).toHaveBeenCalledTimes(2);
  const prompts = classify.mock.calls.map(([messages]) => messages[1].content);
  expect(prompts.join("")).not.toContain("旧剧");
  expect(JSON.parse(prompts[0])).toMatchObject({
    currentProject: null,
    authorChoices: ["保留码头"],
  });
  expect(JSON.parse(prompts[1]).messages).toEqual([
    { role: "user", content: "保留码头" },
    { role: "assistant", content: answer },
    { role: "user", content: input.message },
  ]);
  const view = await read();
  expect(view.run?.brief.style).toBe("仿真人漫剧");
  const workspaces = await prisma.writingWorkspace.findMany({
    where: { userId },
  });
  expect(workspaces).toMatchObject([
    {
      id: view.run?.writingWorkspaceId,
      settings: {
        style: "仿真人漫剧",
        requirements: expect.stringContaining(style),
      },
    },
  ]);
  const old = await readCreationConversation(userId, oldThread);
  expect(old.run).toBeNull();
  expect(old.turns[0].receipt?.text).toBe("旧剧对白");
});

it("同项目的会话分开读取，旧会话超过一页仍可访问，其他账号不可见", async () => {
  const userId = randomUUID();
  const thread = "new-" + randomUUID();
  const sessionId = randomUUID();
  const otherId = randomUUID();
  const start = Date.now() - 60_000;
  const base = { kind: "creation_conversation_turn", userId, thread };
  const first = { requestId: randomUUID(), message: "第一句话", sessionId };
  await prisma.generationTask.createMany({
    data: [
      { ...base, ...first },
      { ...base, requestId: randomUUID(), message: "原会话最后一句" },
      ...Array.from({ length: 52 }, (_, index) => ({
        ...base,
        sessionId: otherId,
        message: "另一会话" + index,
        requestId: randomUUID(),
      })),
    ].map((input, index) => ({
      type: "SCRIPT_PARSE" as const,
      status: "COMPLETED" as const,
      input,
      createdAt: new Date(start + index * 500),
      output: { receipt: { text: "已收到" } },
    })),
  });
  const read = (id?: string) => readCreationConversation(userId, thread, id);
  const view = await read(sessionId);
  expect(view.turns.map((t) => t.message)).toEqual(["第一句话"]);
  expect(view.sessions).toEqual(
    expect.arrayContaining([
      { id: sessionId, label: "第一句话" },
      { id: otherId, label: "另一会话0" },
    ])
  );
  expect((await read()).turns.map((t) => t.message)).toEqual([
    "原会话最后一句",
  ]);
  expect((await read(otherId)).turns).toHaveLength(50);
  expect((await read(randomUUID())).turns).toEqual([]);
  expect(
    await readCreationConversation(randomUUID(), thread, sessionId)
  ).toMatchObject({
    sessions: [],
    turns: [],
  });
  await expect(
    submitCreationTurn(userId, { thread, ...first, sessionId: otherId })
  ).rejects.toThrow("同一请求编号");
});

it("从第9集分镜承接10集，持久回读正文绑定、画布资产及作品归属", async () => {
  const owner = await prisma.user.create({
    data: { email: "agent-" + randomUUID() + "@example.test" },
  });
  const stranger = await prisma.user.create({
    data: { email: "agent-" + randomUUID() + "@example.test" },
  });
  const brief: CreationBrief = {
    title: "房本上的名字",
    requirements: "林桂芳守住自己的房子并重建家庭边界。",
    audience: "都市短剧",
    style: "国产都市写实",
    aspectRatio: "9:16",
    seconds: 30,
    episodeCount: 10,
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_agent",
        userId: owner.id,
        brief,
        configId: "config",
        modelId: "model",
      },
    },
  });
  const result = await prisma.$transaction((tx) =>
    persistCreationArtifacts(tx, owner.id, row.id, brief, {
      episodes: Array.from({ length: 10 }, (_, index) => ({
        title: `第${index + 1}集`,
        shots: [
          {
            heading: `${index + 1}-1 内 日 调解室`,
            location: "调解室",
            description: "林桂芳在调解室签字。",
            speaker: "林桂芳",
            dialogue: "我亲手收回钥匙。",
            duration: 30,
            cameraMovement: "固定",
            characters: ["林桂芳"],
          },
        ],
      })),
      assets: [
        { kind: "character", name: "林桂芳", description: "独居母亲" },
        { kind: "location", name: "调解室", description: "社区调解室" },
      ],
    })
  );
  const writing = await prisma.writingWorkspace.findMany({
    where: { userId: owner.id },
    include: { units: true, artifacts: true },
  });
  expect(writing).toEqual([
    expect.objectContaining({
      id: result.screenplayId,
      operationId: `creation:${row.id}`,
      settings: expect.objectContaining({ requirements: brief.requirements }),
      units: expect.arrayContaining([
        expect.objectContaining({ key: "episode-10" }),
      ]),
    }),
  ]);
  expect(
    writing[0].artifacts.filter(({ kind }) => kind === "script")
  ).toHaveLength(10);

  await prisma.generationTask.update({
    where: { id: row.id },
    data: { output: { status: "ready", brief, result } },
  });

  const first = {
    thread: row.id,
    requestId: randomUUID(),
    message: "第9集分镜",
  };
  for (const decision of [
    { intent: "storyboard", episode: 9 },
    { intent: "storyboard", episode: 10 },
    {
      intent: "edit_storyboard",
      episode: 10,
      edit: { shot: 1, field: "dialogue", value: "七天后，我收房。" },
    },
    { intent: "production_status", episode: 10, view: "rough-cut" },
  ])
    classify.mockResolvedValueOnce(
      JSON.stringify({ ...decision, confidence: 0.99 })
    );
  const [sent, duplicate] = await Promise.all([
    submitCreationTurn(owner.id, first),
    submitCreationTurn(owner.id, first),
  ]);
  expect(duplicate.id).toBe(sent.id);
  await expect(submitCreationTurn(stranger.id, first)).rejects.toThrow(
    "项目不存在"
  );
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.at(-1)?.status
    )
    .toBe("ready");
  await submitCreationTurn(owner.id, {
    thread: row.id,
    requestId: randomUUID(),
    message: "10集",
  });
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.at(-1)?.status
    )
    .toBe("ready");

  const snapshot = await readCreationConversation(owner.id, row.id);
  expect(snapshot.turns.at(-1)?.director?.dispatch).toMatchObject({
    episode: 10,
  });
  const { directorContext } = await import("@/services/director-context");
  const data = await directorContext(owner.id, {
    thread: row.id,
    run: snapshot.run!,
    episode: 10,
    message: "分镜",
  });
  expect(snapshot.nodes.find(({ id }) => id === "storyboard:1")?.detail).toBe(
    "2 镜 · 初稿"
  );
  expect(data?.report.stages[0].state).toBe("skipped");
  expect(data?.report.next).toBe("G5");
  expect(data?.report.stages[7].detail).toContain("当前正文分镜");
  expect(data?.report.stages[7].detail).toContain("2 镜");
  expect(
    data?.report.knowledge.some(
      (k) => k.gate === "G6" && k.source === "revision"
    )
  ).toBeTruthy();
  expect(snapshot.turns.map((turn) => turn.receipt?.nodeId)).toEqual([
    "storyboard:9",
    "storyboard:10",
  ]);
  expect(snapshot.nodes.find(({ id }) => id === "storyboard:10")).toMatchObject(
    {
      detail: "已保存当前分镜",
      dependsOn: ["script", ...result.assetIds!.map((id) => "asset:" + id)],
    }
  );
  const script = await prisma.writingArtifact.findFirstOrThrow({
    where: {
      workspaceId: result.screenplayId,
      unitKey: "episode-10",
      kind: "script",
    },
  });
  const linked = await prisma.timedStoryboardRevision.findFirstOrThrow({
    where: { scope: "standalone:script-" + script.currentRevisionId },
  });
  expect(linked.document).toMatchObject({
    screenplay: {
      workspaceId: result.screenplayId,
      revisionId: script.currentRevisionId,
      unitKey: "episode-10",
    },
    boards: [
      {
        episodeId: "10",
        options: { aspect: "9:16" },
        scenes: [{ assetIds: result.assetIds }],
      },
    ],
  });
  const edit = {
    thread: row.id,
    requestId: randomUUID(),
    message: "把第10集分镜第1镜台词改成「七天后，我收房。」",
  };
  await submitCreationTurn(owner.id, edit);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === edit.requestId
        )?.status
    )
    .toBe("ready");
  const history = await prisma.timedStoryboardRevision.findMany({
    where: { scope: linked.scope },
    orderBy: { version: "desc" },
  });
  expect(history).toHaveLength(1);
  expect(history[0].document).toEqual(linked.document);
  expect(
    (await readCreationConversation(owner.id, row.id)).turns.at(-1)?.receipt
      ?.text
  ).toContain("剧本正文");

  const production = result.episodes[9];
  const roughCut = {
    thread: row.id,
    requestId: randomUUID(),
    message: "第十集粗剪",
  };
  await prisma.project.update({
    where: { id: production.projectId },
    data: { inputText: "旧制作正文" },
  });
  await submitCreationTurn(owner.id, roughCut);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === roughCut.requestId
        )?.receipt
    )
    .toMatchObject({
      text: expect.stringContaining("正文已更新"),
      intent: { command: "status", episode: 10, view: "rough-cut" },
      suggestions: [
        { href: "/screenplays/" + result.screenplayId },
        { href: "/video-edit/" + production.projectId },
      ],
    });

  await prisma.user.update({ where: { id: owner.id }, data: { credits: 0 } });
  const images = await prisma.aIProvider.create({
    data: { name: "test", slug: randomUUID(), category: "IMAGE", models: [] },
  });
  await prisma.userAIConfig.create({
    data: {
      userId: owner.id,
      providerId: images.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      testStatus: "SUCCESS",
      selectedModel: "gpt-image-2",
    },
  });
  const { seedJudgment } = await import("./episode-judgment");
  for (let ep = 1; ep <= 10; ep++)
    await seedJudgment(owner.id, result.screenplayId!, ep, [
      ["character", "林桂芳", "image"],
      ["location", "调解室", "image"],
    ]);
  classify
    .mockResolvedValueOnce(
      JSON.stringify({
        intent: "asset_images",
        scope: "selected",
        confidence: 0.99,
      })
    )
    .mockResolvedValueOnce(
      JSON.stringify({ intent: "confirm_quote", confidence: 0.99 })
    );
  const assets = {
    thread: row.id,
    requestId: randomUUID(),
    message: "补齐资产主图",
  };
  await submitCreationTurn(owner.id, assets);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === assets.requestId
        )?.receipt?.pending?.command
    )
    .toBe("assets");
  const budget = (await readCreationConversation(owner.id, row.id)).turns.at(-1)
    ?.receipt?.pending?.budget;
  const approved = {
    thread: row.id,
    requestId: randomUUID(),
    message: "确认按 " + budget + " 积分执行",
  };
  await submitCreationTurn(owner.id, approved);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(owner.id, row.id)).turns.find(
          ({ id }) => id === approved.requestId
        )?.receipt?.text
    )
    .toContain("当前余额 0");
  expect(
    await prisma.libraryAssetPlan.count({ where: { userId: owner.id } })
  ).toBe(0);

  expect((await readCreationConversation(stranger.id, row.id)).nodes).toEqual(
    []
  );
  expect(
    await prisma.project.count({
      where: { userId: owner.id, seriesId: result.seriesId },
    })
  ).toBe(10);

  // 已剪好的视频可以直接关联分镜，没有助手执行单也应能按顺序播放。
  const projectId = result.episodes[0].projectId;
  await prisma.scene.updateMany({
    where: { projectId },
    data: { videoStatus: "COMPLETED", videoUrl: "/uploads/first.mp4" },
  });
  await prisma.scene.createMany({
    data: (
      [
        { order: 3, videoStatus: "COMPLETED", videoUrl: "/uploads/third.mp4" },
        { order: 2, videoStatus: "PROCESSING", videoUrl: "/uploads/old.mp4" },
        { order: 4, videoStatus: "COMPLETED", videoUrl: null },
      ] as const
    ).map((scene) => ({ ...scene, projectId, description: "片段" })),
  });
  const videos = async () =>
    (await readCreationConversation(owner.id, row.id)).nodes.filter(
      (node) => node.type === "video"
    );
  expect(await videos()).toEqual([
    expect.objectContaining({
      id: "video:1",
      dependsOn: ["storyboard:1"],
      detail: "2 / 4 个片段可播放",
      clips: [
        { order: 1, url: "/uploads/first.mp4" },
        { order: 3, url: "/uploads/third.mp4" },
      ],
    }),
  ]);
  await prisma.scene.updateMany({
    where: { projectId },
    data: { videoStatus: "FAILED" },
  });
  expect(await videos()).toEqual([]);
});

const canvasText =
  "## 第一场 雪夜\n\n售票员从窗内递出一张皱巴巴的车票。\n小雪：我不走了。";
const canvasAssets = [
  { kind: "character", name: "小雪", description: "围着红围巾" },
  { kind: "location", name: "站台", description: "候车室的窗子开着" },
  { kind: "prop", name: "车票", description: "有一道折痕" },
];
async function canvasProject() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const provider = await prisma.aIProvider.create({
    data: { name: "canvas", slug: randomUUID(), category: "LLM", models: [] },
  });
  await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      testStatus: "SUCCESS",
      selectedModel: "test",
    },
  });
  const thread = "new-" + randomUUID();
  const read = () => readCreationConversation(userId, thread);
  classify.mockReset();
  return { userId, thread, read };
}

it("画布写入：明确委托后选择文字范围，同一条任务保存单集和档案，刷新重放不重建", async () => {
  const { userId, thread, read } = await canvasProject();
  const questions = [
    { question: "希望做到哪一步？", options: ["正文和全部文字档案", "先讨论"] },
  ];
  const decision = {
    intent: "compose_canvas",
    confidence: 0.99,
    canvas: "script_assets",
  };
  const requestId = randomUUID();
  classify
    .mockResolvedValueOnce(JSON.stringify({ ...decision, questions }))
    .mockResolvedValueOnce(JSON.stringify(decision))
    .mockResolvedValueOnce(
      JSON.stringify({
        brief: {
          title: "雪夜",
          requirements: "小雪在站台决定留下来等姐姐。",
          seconds: 180,
        },
        text: canvasText,
        assets: canvasAssets,
      })
    );
  await submitCreationTurn(userId, {
    thread,
    requestId,
    message: "就按之前的雪夜来，写成单集，再把资产也列好放上去。",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.questions)
    .toEqual(questions);
  expect((await read()).nodes).toEqual([]);
  const input = {
    thread,
    requestId: randomUUID(),
    choiceReply: { turnId: requestId, answers: [0] },
    message: "我的创作选择\n希望做到哪一步？ 正文和全部文字档案",
  };
  const sent = await submitCreationTurn(userId, input);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status, { timeout: 10000 })
    .toBe("ready");
  const view = await read();
  expect(view.turns.at(-1)?.receipt?.text).toContain("3 项文字档案");
  expect(view.run).toMatchObject({
    status: "ready",
    workflow: "screenplay",
    completedEpisodes: 1,
    brief: { seconds: 180 },
  });
  expect(view.nodes.filter((n) => n.type === "asset")).toHaveLength(3);
  expect(view.nodes.find((n) => n.type === "script")).toMatchObject({
    detail: "1 集正文",
    href: expect.stringContaining("stage=script"),
  });
  expect(await submitCreationTurn(userId, input)).toEqual(sent);
  expect(classify).toHaveBeenCalledTimes(3);
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(1);
  expect(await prisma.libraryAsset.count({ where: { userId } })).toBe(3);
  expect(await prisma.libraryAssetPlan.count({ where: { userId } })).toBe(0);
  expect(await prisma.project.count({ where: { userId } })).toBe(0);
  classify.mockResolvedValueOnce(JSON.stringify(decision));
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "再保存一次",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.text)
    .toContain("已有剧本");
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(1);
});

async function seedConversationDraft(
  userId: string,
  thread: string,
  text = canvasText
) {
  const requestId = randomUUID();
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_conversation_turn",
        userId,
        thread,
        requestId,
        message: "我的创作选择",
      },
      output: {
        screenplayIntent: "discussion",
        receipt: {
          text: [
            "仅讨论。",
            "# 《雪夜》",
            "| 剧集数量 | 单集完结 |",
            "| 预计时长 | 3分钟 |",
            "# 一、完整单集剧本",
            text,
            "---",
            "# 二、人物资产档案",
            "## R01｜小雪",
            "围着红围巾",
            "# 三、场景资产档案",
            "## S01｜站台",
            "雪夜",
            "# 四、道具资产档案",
            "## 关键道具",
            "| 编号 | 道具 | 细节 |",
            "|---|---|---|",
            "| P01 | 车票 | 有一道折痕 |",
            "# 五、资产汇总",
            "| 合计 | 3项 |",
          ].join("\n"),
        },
      },
    },
  });
  return requestId;
}
it("画布写入：原讨论稿可无模型原文保存，拒绝跨项目、跨账号、跨会话和过期稿件", async () => {
  const { userId, thread, read } = await canvasProject();
  const sourceId = await seedConversationDraft(userId, thread);
  const snapshot = await read();
  expect(snapshot.canvasDraft).toMatchObject({
    turnId: sourceId,
    title: "雪夜",
    assets: 3,
  });
  const input = {
    thread,
    requestId: randomUUID(),
    message: "保存剧本和文字档案到画布",
    control: "save_canvas" as const,
    draftKey: snapshot.canvasDraft!.key,
  };
  for (const changed of [
    { thread: "new-" + randomUUID() },
    { sessionId: randomUUID() },
    { draftKey: "0".repeat(64) },
  ]) {
    await expect(
      submitCreationTurn(userId, { ...input, ...changed })
    ).rejects.toThrow(/稿件/);
  }
  await expect(submitCreationTurn(randomUUID(), input)).rejects.toThrow(/稿件/);
  await seedConversationDraft(userId, thread);
  await expect(submitCreationTurn(userId, input)).rejects.toThrow(/稿件/);
  const fresh = { ...input, draftKey: (await read()).canvasDraft!.key };
  await submitCreationTurn(userId, fresh);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status, { timeout: 10000 })
    .toBe("ready");
  const view = await read();
  expect(view.nodes).toHaveLength(4);
  expect(view.canvasDraft).toBeUndefined();
  expect(classify).not.toHaveBeenCalled();
  const saved = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: view.run!.writingWorkspaceId, kind: "script" },
    include: { currentRevision: true },
  });
  expect(saved.currentRevision?.text).toBe(canvasText);
  const { readEpisodeSource } =
    await import("@/services/assets/episode-source");
  const source = await readEpisodeSource(
    userId,
    view.run!.writingWorkspaceId!,
    1
  );
  classify.mockResolvedValueOnce(
    JSON.stringify({
      items: [
        {
          name: "车票",
          kind: "prop",
          method: "track",
          reason: "推动剧情",
          appearances: [
            {
              shot: source.shots.find((s) => s.visible.includes("车票"))!.key,
              quote: "皱巴巴的车票",
            },
          ],
        },
      ],
    })
  );
  await planCreationAssets(userId, view.run!, undefined, { action: "judge" });
  const ticket = async () =>
    (await planCreationAssets(userId, view.run!)).decisions.find(
      (d) => d.name === "车票"
    );
  expect(await ticket()).toMatchObject({ selected: true });
  await prisma.writingRevision.update({
    where: { id: saved.currentRevision!.id },
    data: { text: "## 第一场 雪夜\n小雪：我不走了。" },
  });
  expect(await ticket()).toBeUndefined();
  expect((await planCreationAssets(userId, view.run!)).ready).toBe(false);
  expect(await prisma.libraryAssetPlan.count({ where: { userId } })).toBe(0);
});

it("画布写入：普通对话原样保存可收窄到只要剧本，不再重写或附带档案", async () => {
  const { userId, thread, read } = await canvasProject();
  await seedConversationDraft(userId, thread);
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "save_canvas",
      canvas: "script",
      confidence: 0.99,
    })
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "就刚才那份，先只把正文放到画布，档案先别动",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status, { timeout: 10000 })
    .toBe("ready");
  expect((await read()).nodes.map((n) => n.type)).toEqual(["script"]);
  expect(await prisma.libraryAsset.count({ where: { userId } })).toBe(0);
  expect(classify).toHaveBeenCalledTimes(1);
});

it("画布写入：未委托写作时，即使模型把偏好误判为写作也不得落库", async () => {
  const { userId, thread, read } = await canvasProject();
  const questions = [
    { question: "你倾向哪种？", options: ["全部档案", "先聊人物"] },
  ];
  const requestId = randomUUID();
  classify
    .mockResolvedValueOnce(
      JSON.stringify({ intent: "clarify", questions, confidence: 0.99 })
    )
    .mockResolvedValueOnce(
      JSON.stringify({
        intent: "compose_canvas",
        canvas: "script_assets",
        confidence: 0.99,
      })
    )
    .mockResolvedValueOnce("先讨论人物和道具的取舍。");
  await submitCreationTurn(userId, {
    thread,
    requestId,
    message: "要留哪些？我先看看选项",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.questions)
    .toEqual(questions);
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    choiceReply: { turnId: requestId, answers: [0] },
    message: "我的创作选择\n你倾向哪种？ 全部档案",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status)
    .toBe("ready");
  expect((await read()).turns.at(-1)?.receipt?.text).toContain("先讨论人物");
  expect((await read()).run).toBeNull();
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(0);
});

it("画布写入：文字结果不全时整轮可重试，沿用原委托上限和当前选择", async () => {
  const { userId, thread, read } = await canvasProject();
  const questions = [{ question: "需要哪些文字？", options: ["全部", "正文"] }];
  const requestId = randomUUID();
  const decision = {
    intent: "compose_canvas",
    confidence: 0.99,
    canvas: "script_assets",
  };
  const draft = {
    brief: {
      title: "雪夜",
      requirements: "小雪在站台决定留下来等姐姐。",
      seconds: 90,
    },
    text: canvasText,
  };
  classify
    .mockResolvedValueOnce(JSON.stringify({ ...decision, questions }))
    .mockResolvedValueOnce(JSON.stringify(decision))
    .mockResolvedValueOnce(JSON.stringify({ ...draft, assets: [] }))
    .mockResolvedValueOnce(JSON.stringify({ ...decision, canvas: "script" }))
    .mockResolvedValueOnce(JSON.stringify({ ...draft, assets: [] }));
  await submitCreationTurn(userId, {
    thread,
    requestId,
    message: "替我写好单集放上去，连同所有档案。",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt?.canvasGoal)
    .toBe("script_assets");
  const second = randomUUID();
  await submitCreationTurn(userId, {
    thread,
    requestId: second,
    choiceReply: { turnId: requestId, answers: [0] },
    message: "我的创作选择\n需要哪些文字？ 全部",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status)
    .toBe("failed");
  expect((await read()).run).toBeNull();
  expect(await prisma.writingWorkspace.count({ where: { userId } })).toBe(0);
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    choiceReply: { turnId: second, answers: [1] },
    message: "我的创作选择\n需要哪些文字？ 正文",
  });
  await expect
    .poll(async () => (await read()).turns.at(-1)?.status, { timeout: 10000 })
    .toBe("ready");
  expect((await read()).nodes.map((n) => n.type)).toEqual(["script"]);
});

async function directScene(messages: { content: string }[]) {
  const request = JSON.parse(messages[1].content);
  const scene = request.scenes[0];
  return JSON.stringify({
    scenes: [
      {
        id: scene.id,
        anchor: "站台入口",
        axis: "候车室朝外",
        shots: scene.units.map((unit: { id: string }) => ({
          units: [unit.id],
          visual: "逆光里，小雪抬头看售票窗。",
          shotSize: "近景",
          camera: "门侧固定",
          lighting: "站台逆光",
          sound: "风声",
          continuity: "窗在画右",
          direction: {
            intent: "决定留下",
            focus: "车票",
            framingReason: "表现迟疑",
            cameraPosition: "窗口",
            axisSide: "A",
            performance: "手指收紧",
            cut: "抬眼时切",
            role: "action",
            characters: [{ name: "小雪", framing: "右前景" }],
            props: [],
            performanceMs: 1500,
            pauseMs: 200,
            speechRate: 4,
          },
        })),
      },
    ],
  });
}

async function prepareTwoScenes() {
  const { userId, thread, read } = await canvasProject();
  await seedConversationDraft(
    userId,
    thread,
    "1-1 内 夜 站台\n△售票员递出票。\n小雪：我不走了。\n1-2 内 夜 候车室\n△小雪把车票折好。\n小雪：走吧。"
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "保存剧本和文字档案到画布",
    control: "save_canvas",
    draftKey: (await read()).canvasDraft!.key,
  });
  await expect.poll(async () => (await read()).run?.status).toBe("ready");
  const run = (await read()).run!;
  const script = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: run.writingWorkspaceId, kind: "script" },
    include: { currentRevision: true },
  });
  const rev = script.currentRevision!;
  await prisma.writingReview.create({
    data: {
      revisionId: rev.id,
      contentHash: rev.contentHash,
      dependenciesHash: rev.dependenciesHash,
      status: "pass",
      report: {
        issues: [],
        dimensions: [],
        readManifest: [{ id: rev.id, hash: rev.contentHash, scope: "full" }],
      },
    },
  });
  const latest = async () => (await read()).turns.at(-1)!;
  const questionId = randomUUID();
  classify.mockResolvedValueOnce(
    JSON.stringify({ intent: "storyboard", episode: 1, confidence: 0.99 })
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: questionId,
    message: "按第一集拆镜头，保留门口逆光。",
  });
  await expect.poll(async () => (await latest()).status).toBe("ready");
  const message = "这集每个生成段最多 30 秒，按这个上限生成分镜。";
  return { userId, thread, read, latest, rev, run, questionId, message };
}

it("分镜期间问导演与补充要求独立收发，首个带入段可查，迟到不改投", async () => {
  const { userId, thread, latest, questionId, message } =
    await prepareTwoScenes();
  const turnId = randomUUID();
  const ask = {
    thread,
    requestId: randomUUID(),
    message: "这集审核怎么样？先别动稿",
    during: { turnId, mode: "ask" as const },
  };
  const note = {
    thread,
    requestId: randomUUID(),
    message: "后面都用逆光",
    during: { turnId, mode: "supplement" as const },
  };
  let release!: () => void, finish!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  classify
    .mockImplementationOnce(async (messages) => {
      await paused;
      return directScene(messages);
    })
    .mockResolvedValueOnce("当前审核通过。")
    .mockImplementationOnce(async (messages) => {
      await ending;
      return directScene(messages);
    });
  await submitCreationTurn(userId, {
    thread,
    requestId: turnId,
    message,
    clipSelection: { turnId: questionId, clipSec: 30 },
  });
  try {
    await expect
      .poll(async () => (await latest()).activity, { timeout: 9000 })
      .toContain("第 1/2 场");
    expect((await latest()).during).toEqual({ storyboardEpisode: 1 });
    await expect(submitTaskMessage(randomUUID(), note)).rejects.toThrow();
    await expect(
      submitTaskMessage(userId, { ...note, sessionId: randomUUID() })
    ).rejects.toThrow();
    await expect(
      submitTaskMessage(userId, { ...note, control: "confirm_quote" })
    ).rejects.toThrow();
    await Promise.all([
      submitTaskMessage(userId, ask),
      submitTaskMessage(userId, ask),
    ]);
    await expect
      .poll(async () => (await latest()).messages?.[0].state, { timeout: 9000 })
      .toBe("answered");
    expect((await latest()).status).toBe("processing");
    expect(
      JSON.parse(classify.mock.calls[2][0][1].content).episodes[0].review
    ).toBe("pass");
    await Promise.all([
      submitTaskMessage(userId, note),
      submitTaskMessage(userId, note),
    ]);
    await expect(
      submitTaskMessage(userId, { ...note, message: "换一个" })
    ).rejects.toThrow();
    await submitTaskMessage(userId, {
      ...note,
      requestId: randomUUID(),
      message: "改用侧光",
    });
    expect((await latest()).messages?.map((m) => m.state)).toEqual([
      "answered",
      "received",
      "received",
    ]);
    release();
    await expect
      .poll(async () => (await latest()).activity, { timeout: 9000 })
      .toContain("第 2/2 场");
    expect(JSON.parse(classify.mock.calls[1][0][1].content)).not.toHaveProperty(
      "authorNotes"
    );
    expect(
      JSON.parse(classify.mock.calls[3][0][1].content).authorNotes
    ).toEqual(["后面都用逆光", "改用侧光"]);
    await submitTaskMessage(userId, {
      ...note,
      requestId: randomUUID(),
      message: "已来不及",
    });
  } finally {
    release();
    finish();
  }
  await expect
    .poll(async () => (await latest()).status, { timeout: 9000 })
    .toBe("ready");
  const done = await latest();
  expect(done.messages?.map((m) => m.state)).toEqual([
    "answered",
    "included",
    "included",
    "unused",
  ]);
  expect(done.messages?.[1].text).toContain("第 2/2 场");
  expect(done.during).toBeUndefined();
  expect(JSON.stringify(done)).not.toContain("逆光里，小雪");
  await submitTaskMessage(userId, note);
  await expect(
    submitTaskMessage(userId, { ...note, requestId: randomUUID() })
  ).rejects.toThrow();
  await expect(
    submitCreationTurn(userId, {
      thread,
      requestId: note.requestId,
      message: note.message,
    })
  ).rejects.toThrow();
  expect(classify).toHaveBeenCalledTimes(4);
});

it("分镜中断保留已核对分段，原选择绑定当前稿和会话，接续只设计缺失的场次", async () => {
  const { userId, thread, read, latest, rev, run, questionId, message } =
    await prepareTwoScenes();
  const failedId = randomUUID();
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "FAILED",
      input: {
        kind: "creation_conversation_turn",
        userId,
        thread,
        requestId: failedId,
        message,
        clipSelection: { turnId: questionId, clipSec: 30 },
      },
      output: {
        screenplayIntent: "storyboard",
        runId: run.id,
        receipt: {
          text: "第 1 集第 2/2 场分镜未完成，第 1 镜返回格式不符，请核对场次和必填字段（scenes.0.shots.0.direction.role）。本集未保存新镜头，请点“编辑并重试”。",
        },
      },
    },
  });
  expect((await latest()).receipt?.clipQuestion).toEqual({
    episode: 1,
    sourceId: rev.id,
    suggested: 30,
  });
  expect((await latest()).receipt?.text).toContain("再次调用文字模型");
  const first = {
    thread,
    requestId: randomUUID(),
    message,
    clipSelection: { turnId: failedId, clipSec: 30 },
  };
  let proceed!: () => void;
  const paused = new Promise<void>((resolve) => {
    proceed = resolve;
  });
  classify
    .mockImplementationOnce(directScene)
    .mockImplementationOnce(async () => {
      await paused;
      return "{}";
    })
    .mockResolvedValueOnce("{}");
  await submitCreationTurn(userId, first);
  try {
    await expect
      .poll(async () => (await latest()).activity, { timeout: 7500 })
      .toContain("第 2/2 场");
    const pending = await prisma.generationTask.findFirstOrThrow({
      where: { input: { path: ["requestId"], equals: first.requestId } },
    });
    expect(pending.output).toMatchObject({
      storyboardRetry: { parts: [{ binding: expect.any(String) }] },
      storyboardTrace: { calls: 2, limit: 4 },
    });
    expect(JSON.stringify(await read())).not.toContain(
      "逆光里，小雪抬头看售票窗。"
    );
  } finally {
    proceed();
  }
  await expect
    .poll(
      async () => {
        const t = await latest();
        return t.id === first.requestId && t.status;
      },
      { timeout: 8000 }
    )
    .toBe("failed");
  const partial = await latest();
  expect(partial.receipt?.text).toContain("已保留 1 个通过核对的分段");
  expect(partial.receipt?.clipQuestion?.suggested).toBe(30);
  const failed = await prisma.generationTask.findFirstOrThrow({
    where: { input: { path: ["requestId"], equals: first.requestId } },
  });
  expect(failed.output).toMatchObject({
    storyboardTrace: {
      calls: 3,
      events: [
        { outcome: "accepted" },
        { outcome: "rejected", reason: expect.stringContaining("格式") },
        { outcome: "rejected" },
      ],
    },
  });
  expect(partial.receipt?.text).toContain("本轮已请求 3 次");
  expect(JSON.stringify(await read())).not.toContain(
    "逆光里，小雪抬头看售票窗。"
  );
  expect(classify).toHaveBeenCalledTimes(4);
  const version = await prisma.timedStoryboardRevision.findFirstOrThrow({
    where: { userId, scope: "standalone:script-" + rev.id },
  });
  expect(version.document).toMatchObject({ boards: [] });
  const resume = {
    thread,
    requestId: randomUUID(),
    message,
    clipSelection: { turnId: first.requestId, clipSec: 30 },
  };
  await expect(
    submitCreationTurn(userId, { ...resume, sessionId: randomUUID() })
  ).rejects.toThrow("失效");
  await expect(
    submitCreationTurn(userId, { ...first, requestId: randomUUID() })
  ).rejects.toThrow("失效");
  classify.mockRejectedValueOnce(
    new Error("LLM chatCompletion timeout (480000ms)")
  );
  await submitCreationTurn(userId, resume);
  await expect
    .poll(
      async () => {
        const t = await latest();
        return (
          t.id === resume.requestId && t.receipt?.clipQuestion?.confirmUsage
        );
      },
      { timeout: 8000 }
    )
    .toBe(true);
  const waiting = await latest();
  expect(waiting.receipt?.clipQuestion?.retained).toBe(2);
  const verified = {
    ...resume,
    requestId: randomUUID(),
    clipSelection: {
      turnId: resume.requestId,
      clipSec: 30,
      usageChecked: true as const,
    },
  };
  await expect(
    submitCreationTurn(userId, {
      ...verified,
      clipSelection: { turnId: resume.requestId, clipSec: 30 },
    })
  ).rejects.toThrow("核对");
  expect(classify).toHaveBeenCalledTimes(5);
  classify.mockImplementationOnce(directScene);
  await submitCreationTurn(userId, verified);
  await submitCreationTurn(userId, verified);
  await expect
    .poll(async () => (await latest()).status, { timeout: 8000 })
    .toBe("ready");
  expect((await latest()).receipt?.text).toContain("2 个场次");
  expect(classify).toHaveBeenCalledTimes(6);
  expect(JSON.parse(classify.mock.calls.at(-1)![0][1].content)).toMatchObject({
    part: "第 1 集第 2/2 场",
    clipSec: 30,
    preferences: expect.stringContaining("保留门口逆光"),
  });
  expect(
    await prisma.timedStoryboardRevision.count({ where: { userId } })
  ).toBe(2);
});

it("创作 Agent 在询问分镜段长前显示本集审核，旧失败保留原选择和版本，审核不自动出图", async () => {
  const { userId, thread, read } = await canvasProject();
  await seedConversationDraft(userId, thread);
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "保存剧本和文字档案到画布",
    control: "save_canvas",
    draftKey: (await read()).canvasDraft!.key,
  });
  await expect.poll(async () => (await read()).run?.status).toBe("ready");
  const run = (await read()).run!;
  const script = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: run.writingWorkspaceId, kind: "script" },
    include: { currentRevision: true },
  });
  const rev = script.currentRevision!;
  const latest = async () => (await read()).turns.at(-1)!;
  const questionId = randomUUID();
  classify.mockResolvedValueOnce(
    JSON.stringify({ intent: "storyboard", episode: 1, confidence: 0.99 })
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: questionId,
    message: "把这一集拆成镜头，保留门口的逆光。",
  });
  await expect.poll(async () => (await latest()).status).toBe("ready");
  const ask = await latest();
  expect(ask.receipt?.clipQuestion?.sourceId).toBe(rev.id);
  expect(ask.receipt?.scriptReview).toMatchObject({
    state: "required",
    workspaceId: run.writingWorkspaceId,
    version: run.writingVersion,
  });
  expect(ask.receipt?.text).not.toContain("最长安排多少秒");
  const failedId = randomUUID();
  const answer = "这集每个生成段最多 30 秒，按这个上限生成分镜。";
  await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "FAILED",
      input: {
        kind: "creation_conversation_turn",
        userId,
        thread,
        requestId: failedId,
        message: answer,
        clipSelection: { turnId: questionId, clipSec: 30 },
      },
      output: {
        screenplayIntent: "storyboard",
        runId: run.id,
        receipt: { text: "审核通过或人工确认当前正文后可打开本集分镜。" },
      },
    },
  });
  expect((await latest()).receipt).toMatchObject({
    clipQuestion: { episode: 1, sourceId: rev.id, suggested: 30 },
    scriptReview: { state: "required" },
  });
  expect(await prisma.writingJob.count({ where: { userId } })).toBe(0);
  expect(
    await prisma.timedStoryboardRevision.count({ where: { userId } })
  ).toBe(0);
  const retry = {
    thread,
    requestId: randomUUID(),
    message: answer,
    clipSelection: { turnId: failedId, clipSec: 30 },
  };
  await expect(
    submitCreationTurn(userId, { ...retry, sessionId: randomUUID() })
  ).rejects.toThrow("失效");
  await expect(
    submitCreationTurn(userId, {
      ...retry,
      clipSelection: { turnId: questionId, clipSec: 30 },
    })
  ).rejects.toThrow("失效");
  const review = {
    revisionId: rev.id,
    contentHash: rev.contentHash,
    dependenciesHash: rev.dependenciesHash,
    report: {
      issues: [],
      dimensions: [],
      readManifest: [{ id: rev.id, hash: rev.contentHash, scope: "full" }],
    },
  };
  await prisma.writingReview.create({
    data: { ...review, status: "needs_review" },
  });
  expect((await latest()).receipt?.scriptReview?.state).toBe("blocked");
  const request = {
    action: "review" as const,
    artifactKind: "script" as const,
    unitKey: "episode-1",
    expectedVersion: run.writingVersion!,
    auto: false,
    idempotencyKey: `agent-script-review:${rev.id}:${run.writingVersion}`,
  };
  await startWritingJob(userId, run.writingWorkspaceId!, request);
  await startWritingJob(userId, run.writingWorkspaceId!, request);
  expect(await prisma.writingJob.count({ where: { userId } })).toBe(1);
  expect((await latest()).receipt?.scriptReview?.state).toBe("reviewing");
  vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  const job = (await claimWritingJob(userId).finally(() =>
    vi.unstubAllEnvs()
  ))!;
  expect(job.targetRevisionId).toBe(rev.id);
  await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    text: rev.text,
    content: rev.content as Record<string, unknown>,
    review: {
      status: "pass",
      summary: "仅测试当前正文版本",
      createdAt: new Date().toISOString(),
      dimensions: [],
      issues: [],
      model: "test",
      contentHash: rev.contentHash,
      dependenciesHash: rev.dependenciesHash,
      readManifest: [{ id: rev.id, hash: rev.contentHash, scope: "full" }],
    },
  });
  const restored = await latest();
  expect(restored.receipt?.scriptReview).toBeUndefined();
  expect(restored.receipt?.clipQuestion?.suggested).toBe(30);
  expect(classify).toHaveBeenCalledTimes(1);
  expect(
    await prisma.timedStoryboardRevision.count({ where: { userId } })
  ).toBe(0);
  classify.mockImplementationOnce(directScene);
  await submitCreationTurn(userId, retry);
  await expect
    .poll(async () => (await latest()).status, { timeout: 8000 })
    .toBe("ready");
  const receipt = (await latest()).receipt!;
  expect(receipt.href, receipt.text).toContain("script-" + rev.id);
  expect(receipt.text).toContain("上限 30 秒");
  expect(
    JSON.parse(classify.mock.calls.at(-1)![0][1].content).preferences
  ).toContain("门口的逆光");
  expect(await prisma.libraryAssetJob.count({ where: { userId } })).toBe(0);
  // 有共享资产的单集仍按当前分镜查片，不触发正式项目交接或下单。
  expect(run.result?.assetIds).toHaveLength(3);
  // 清单还没整理好，先给出参考图的入口，由它整理清单再报价。
  expect(receipt.prepareVideo).toBeUndefined();
  expect(receipt.suggestions).toContainEqual({
    label: "出参考图，先报价",
    message: "准备第 1 集的参考图，先报价",
  });
  const prepare = {
    thread,
    message: "核对第 1 集参考图并核价",
    control: "prepare_video" as const,
    quoteTurnId: (await latest()).id,
    requestId: randomUUID(),
  };
  const callsBefore = classify.mock.calls.length;
  await expect(
    submitCreationTurn(userId, { ...prepare, sessionId: randomUUID() })
  ).rejects.toThrow("会话");
  await submitCreationTurn(userId, prepare);
  await submitCreationTurn(userId, prepare);
  await expect.poll(async () => (await latest()).status).toBe("ready");
  expect(classify).toHaveBeenCalledTimes(callsBefore);
  expect((await latest()).receipt?.text).toMatch(/参考图/);
  expect((await latest()).receipt?.pending?.budget).toBeUndefined();
  await expect(
    submitCreationTurn(userId, { ...prepare, requestId: randomUUID() })
  ).rejects.toThrow("会话");
  const clarifyId = randomUUID();
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "clarify",
      confidence: 0.96,
      questions: [
        { question: "这一步做什么？", options: ["先核算本集费用", "先停下"] },
      ],
    })
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: clarifyId,
    message: "接着这版先看看要用哪些图，多少钱",
  });
  await expect.poll(async () => (await latest()).status).toBe("ready");
  expect(
    JSON.parse(classify.mock.calls.at(-1)![0][1].content).currentProject
      .storyboard
  ).toContain("秒");
  classify.mockResolvedValueOnce(
    JSON.stringify({ intent: "video", episode: 1, confidence: 0.99 })
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    choiceReply: { turnId: clarifyId, answers: [0] },
    message: "我的创作选择\n这一步做什么？ 先核算本集费用",
  });
  await expect.poll(async () => (await latest()).status).toBe("ready");
  expect((await latest()).receipt?.text).toContain("参考图");
  expect(await prisma.libraryAssetReview.count({ where: { userId } })).toBe(0);
  expect(await prisma.project.count({ where: { userId } })).toBe(0);
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "production_status",
      episode: 1,
      confidence: 0.99,
    })
  );
  await submitCreationTurn(userId, {
    thread,
    message: "看看第一集视频进度",
    requestId: randomUUID(),
  });
  await expect.poll(async () => (await latest()).status).toBe("ready");
  expect((await latest()).receipt?.text).toContain(
    "已保存分镜，尚未开始生成视频"
  );
  expect((await read()).run?.result?.episodes).toHaveLength(0);
  expect(
    (
      await prisma.writingArtifact.findUniqueOrThrow({
        where: { id: script.id },
      })
    ).confirmed
  ).toBe(false);
});

it("单集正文审核区分未知回执和截断，核对不重发，保留段长与预算", async () => {
  const { userId, thread, read } = await canvasProject();
  await seedConversationDraft(userId, thread);
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "保存剧本和文字档案到画布",
    control: "save_canvas",
    draftKey: (await read()).canvasDraft!.key,
  });
  await expect.poll(async () => (await read()).run?.status).toBe("ready");
  const run = (await read()).run!;
  const ws = run.writingWorkspaceId!;
  const latest = async () => (await read()).turns.at(-1)!.receipt!;
  classify.mockResolvedValueOnce(
    JSON.stringify({
      intent: "storyboard",
      episode: 1,
      clipSec: 30,
      confidence: 0.99,
    })
  );
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "第一集按每段三十秒拆镜头",
  });
  await expect
    .poll(async () => (await latest())?.scriptReview?.state)
    .toBe("required");
  const { clipQuestion: q } = await latest();
  expect(q?.suggested).toBe(30);
  const submit = async (version: number) =>
    startWritingJob(userId, ws, {
      action: "review",
      artifactKind: "script",
      unitKey: "episode-1",
      auto: false,
      expectedVersion: version,
      idempotencyKey: `agent-script-review:${q!.sourceId}:${version}`,
    });
  async function runJob() {
    vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
    try {
      return await runOneWritingJob(userId);
    } finally {
      vi.unstubAllEnvs();
    }
  }
  const first = await submit(run.writingVersion!);
  const jobId = first.activeJob!.id;
  classify
    .mockReset()
    .mockRejectedValueOnce(new Error("upstream connection closed"));
  expect(await runJob()).toBe(true);
  const receipt = await latest();
  expect(receipt.scriptReview).toMatchObject({
    state: "unknown",
    unknownJob: { id: jobId },
    workspaceId: ws,
  });
  expect(receipt.text).toContain("没有收到完整的审核报告");
  expect(receipt.clipQuestion).toEqual(q);
  const version = receipt.scriptReview!.version;
  const decision = {
    jobId,
    expectedVersion: version,
    decision: "retry" as const,
  };
  await expect(
    acknowledgeWritingUnknown(userId, ws, {
      ...decision,
      expectedVersion: version - 1,
    })
  ).rejects.toThrow();
  await expect(
    acknowledgeWritingUnknown(randomUUID(), ws, decision)
  ).rejects.toThrow();
  await expect(submit(version)).rejects.toThrow("结果未知");
  const allow = (await read()).writingNotice!.request!;
  expect(allow).toMatchObject({ jobId, action: "allow_retry", version });
  const requestId = randomUUID();
  await submitCreationTurn(userId, {
    thread,
    requestId,
    writingRequest: allow,
    message: writingRequestMessages.allow_retry,
  });
  await expect
    .poll(
      async () => (await read()).turns.find((t) => t.id === requestId)?.status
    )
    .toBe("ready");
  expect((await latest()).clipQuestion).toEqual(q);
  const resolved = await acknowledgeWritingUnknown(userId, ws, decision);
  expect(resolved.activeJob).toBeNull();
  expect(resolved.budgetUsed).toBe(1);
  expect((await latest()).scriptReview?.state).toBe("required");
  expect(await runJob()).toBe(false);
  expect(classify).toHaveBeenCalledTimes(1);
  for (const partialContent of ["", "未完成的报告"]) {
    const saved = await latest();
    const review = await submit(saved.scriptReview!.version);
    const truncated = new TruncatedOutputError({
      finishReason: "length",
      requestedMaxTokens: 24000,
      partialContent,
    });
    // 自动精简重试一次仍截断才停下。
    classify.mockRejectedValueOnce(truncated).mockRejectedValueOnce(truncated);
    expect(await runJob()).toBe(true);
    const attempt = await prisma.writingAttempt.findFirstOrThrow({
      where: { jobId: review.activeJob!.id },
      include: { job: true },
    });
    expect(attempt).toMatchObject({
      errorCode: "OUTPUT_TRUNCATED",
      status: "RESPONSE_SAVED",
      job: { status: "FAILED_CONTENT" },
    });
    expect(attempt.responseSavedAt).toBeTruthy();
    const stopped = await latest();
    expect(stopped.scriptReview?.state).toBe("required");
    expect(stopped.text).toContain("达到输出上限");
    expect(stopped.text).toContain("已自动精简重试一次");
    expect(stopped.clipQuestion).toEqual(q);
    expect(stopped.text).not.toContain("未完成的报告");
    expect(await runJob()).toBe(false);
  }
  expect(classify).toHaveBeenCalledTimes(5);
  expect(
    await prisma.writingReview.count({ where: { revisionId: q!.sourceId } })
  ).toBe(0);
  expect(
    await prisma.writingWorkspace.findUniqueOrThrow({ where: { id: ws } })
  ).toMatchObject({ budgetUsed: 5, activeJobId: null });
  expect(
    await prisma.timedStoryboardRevision.count({ where: { userId } })
  ).toBe(0);
});

it("单集画布续写按已确认需求接续，骨架审核截断可定位，刷新与重复委托不重发", async () => {
  const { userId, thread, read } = await canvasProject();
  await seedConversationDraft(userId, thread);
  await submitCreationTurn(userId, {
    thread,
    requestId: randomUUID(),
    message: "保存剧本和文字档案到画布",
    control: "save_canvas",
    draftKey: (await read()).canvasDraft!.key,
  });
  await expect.poll(async () => (await read()).run?.status).toBe("ready");
  const ws = (await read()).run!.writingWorkspaceId!;
  const state = () => readWritingWorkspace(userId, ws);
  const send = async (
    message: string,
    intent = "continue_screenplay",
    status = "ready"
  ) => {
    if (intent === "continue_screenplay")
      registeredGoal.mockResolvedValueOnce({
        mode: "execute",
        scope: "writing",
        doneWhen: "提交写作任务或展示决定卡",
      });

    classify.mockResolvedValueOnce(
      JSON.stringify({ intent, confidence: 0.99 })
    );
    const requestId = randomUUID();
    await submitCreationTurn(userId, { thread, message, requestId });
    await expect
      .poll(
        async () => (await read()).turns.find((t) => t.id === requestId)?.status
      )
      .toBe(status);
    return (await read()).turns.at(-1)!.receipt!.text;
  };
  vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  try {
    await send("把现有这部继续写到终审");
    expect((await state()).activeJob).toBeNull();
    await approveWritingDraft(userId, await state());
    await send("我想先读完整剧本", "open_screenplay");
    expect((await state()).activeJob).toBeNull();
    const text = await send("接着上次的进度做完这部剧本，审完该修的也修好");
    expect(text).toContain("骨架");
    expect((await state()).activeJob).toMatchObject({ action: "skeleton" });
    expect((await state()).runMode).toBe("auto");
    await send("把这部剧本写完");
    expect(await prisma.writingJob.count({ where: { userId } })).toBe(1);
    const job = (await claimWritingJob(userId))!;
    await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      text: "测试骨架",
      content: { title: "测试", synopsis: "测试骨架" },
      projectionStatus: "current",
    });
    expect((await state()).activeJob).toMatchObject({
      action: "review",
      artifactKind: "skeleton",
    });
    const truncated = new TruncatedOutputError({
      finishReason: "length",
      requestedMaxTokens: 24000,
      partialContent: "",
    });
    classify.mockRejectedValueOnce(truncated).mockRejectedValueOnce(truncated);
    expect(await runOneWritingJob(userId)).toBe(true);
    const after = await state();
    expect(after.status).toBe("needs_review");
    expect(after.activeJob).toBeNull();
    expect((await read()).turns.at(-1)?.receipt?.text).toContain("输出上限");
    expect(
      (await state()).artifacts.find((a) => a.kind === "script")?.text
    ).toBe(canvasText);
    expect(
      await prisma.writingAttempt.count({
        where: { job: { workspaceId: ws }, errorCode: "OUTPUT_TRUNCATED" },
      })
    ).toBe(2);
    expect(await prisma.writingJob.count({ where: { userId } })).toBe(2);
    await send("接着把剧本审修完成");
    const retryJob = (await state()).activeJob!;
    classify.mockRejectedValueOnce(new Error("connection closed"));
    expect(await runOneWritingJob(userId)).toBe(true);
    const unknown = (await read()).turns.at(-1)?.receipt;
    expect(unknown?.scriptReview).toMatchObject({
      state: "unknown",
      upstream: "skeleton",
      unknownJob: { id: retryJob.id },
    });
    expect(
      await send("把剩下的补齐", "continue_screenplay", "failed")
    ).toContain("未知");
    expect((await state()).activeJob).toBeNull();
    await acknowledgeWritingUnknown(userId, ws, {
      expectedVersion: unknown!.scriptReview!.version,
      decision: "retry",
      jobId: retryJob.id,
    });
    expect((await read()).turns.at(-1)?.receipt?.scriptReview).toBeUndefined();
    expect((await state()).activeJob).toBeNull();
    expect(await prisma.writingJob.count({ where: { userId } })).toBe(3);
    await send("请接着审核当前版本");
    const original = (await state()).artifacts.find(
      (a) => a.kind === "skeleton"
    )!;
    const reviewJob = (await claimWritingJob(userId))!;
    const report = {
      status: "needs_review" as const,
      summary: "请补充依据",
      dimensions: [],
      model: "test",
      createdAt: new Date().toISOString(),
      readManifest: [],
      contentHash: original.contentHash,
      dependenciesHash: original.dependenciesHash,
      issues: [
        {
          severity: "suggestion" as const,
          status: "INSUFFICIENT_EVIDENCE" as const,
          location: "结尾",
          message: "缺少行动依据",
          evidence: "“测试骨架”",
          proposedChange: "请作者确定动机",
        },
        {
          severity: "warning" as const,
          location: "开头",
          message: "道具跳接",
          evidence: "“测试骨架”",
          proposedChange: "补充交接",
        },
        {
          severity: "suggestion" as const,
          followUp: "production" as const,
          location: "道具",
          message: "核对表格",
          evidence: "“测试骨架”",
          proposedChange: "拍摄前核对",
        },
      ],
      quality: {
        protocol: 2 as const,
        revisionId: original.revisionId,
        version: 1,
        coveredEpisodes: [1],
        chains: [],
        counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
        keyIssueIds: [],
        repairOrder: [],
        nextStage: "repair_required" as const,
      },
    };
    await commitWritingResult(
      reviewJob.id,
      reviewJob.leaseToken!,
      reviewJob.fence,
      { text: original.text, content: original.content, review: report }
    );
    const view = await read();
    expect(view.writingNotice).toMatchObject({
      title: "骨架与人物等你选择",
      issues: [
        { label: "请你决定" },
        { label: "可自动修订" },
        { label: "制作时核对" },
      ],
      request: {
        action: "ask",
        workspaceId: ws,
        revisionId: original.revisionId,
      },
    });
    const ask = view.writingNotice!.request!;
    expect(
      (await readCreationConversation(userId, thread, randomUUID()))
        .writingNotice
    ).toEqual(view.writingNotice);
    expect(await send("上次审到哪了", "status")).toContain("缺少行动依据");
    const control = async (writingRequest: typeof ask, status = "ready") => {
      const requestId = randomUUID();
      const submitted = {
        thread,
        requestId,
        message: writingRequestMessages[writingRequest.action],
        writingRequest,
      };
      await submitCreationTurn(userId, submitted);
      await expect
        .poll(
          async () =>
            (await read()).turns.find((t) => t.id === requestId)?.status
        )
        .toBe(status);
      return submitted;
    };
    await control({ ...ask, action: "repair" }, "failed");
    await control({ ...ask, runId: "another" }, "failed");
    await control({ ...ask, version: ask.version - 1 }, "failed");
    expect((await state()).activeJob).toBeNull();
    classify.mockResolvedValueOnce(
      '请确定动机。\n<questions>[{"question":"主角为何动身？","options":["找家人","送还证件"]}]</questions>'
    );
    const question = await control(ask);
    const answers = [1];
    const selection = {
      thread,
      requestId: randomUUID(),
      message: "我的创作选择\n主角为何动身？ 送还证件",
      choiceReply: { turnId: question.requestId, answers },
    };
    await submitCreationTurn(userId, selection);
    await expect
      .poll(async () => (await read()).turns.at(-1)?.status)
      .toBe("ready");
    expect((await state()).activeJob).toBeNull();
    const notice = (await read()).writingNotice!;
    expect(notice.selection).toContain("送还证件");
    expect(notice.request).toMatchObject({
      action: "repair",
      choiceId: selection.requestId,
    });
    const repair = await control(notice.request!);
    await submitCreationTurn(userId, repair);
    await expect(
      submitCreationTurn(userId, { ...repair, writingRequest: ask })
    ).rejects.toThrow("同一请求编号");
    const repairJob = (await claimWritingJob(userId))!;
    expect(repairJob.snapshot).toMatchObject({
      agentAnswer: selection.message,
      plannedRepair: true,
    });
    const revised = "测试骨架已改";
    const candidateDraft = {
      text: revised,
      content: { title: "测试", synopsis: revised },
      skeletonRevision: {
        changes: [
          {
            issue: 1,
            section: "synopsis" as const,
            before: "测试骨架",
            after: revised,
            reason: "补充理由",
          },
        ],
        pending: [],
      },
    };
    const checking = (await commitWritingResult(
      repairJob.id,
      repairJob.leaseToken!,
      repairJob.fence,
      candidateDraft
    ))!;
    expect((await read()).writingNotice?.title).toContain("复审");
    const candidate = checking.artifacts.find(
      (a) => a.kind === "skeleton"
    )!.candidate!;
    const check = (await claimWritingJob(userId))!;
    expect(check.snapshot).toMatchObject({ agentAnswer: selection.message });
    await commitWritingResult(check.id, check.leaseToken!, check.fence, {
      ...candidateDraft,
      review: {
        ...report,
        status: "pass",
        issues: [],
        contentHash: candidate.contentHash!,
        quality: { ...report.quality, revisionId: candidate.revisionId },
      },
    });
    expect(
      (await state()).artifacts.find((a) => a.kind === "skeleton")!.revisionId
    ).toBe(original.revisionId);
    const adopt = (await read()).writingNotice!.request!;
    expect(adopt).toMatchObject({
      action: "adopt",
      candidateId: candidate.revisionId,
    });
    await control({ ...adopt, candidateId: "other" }, "failed");
    await control(adopt);
    expect(
      (await state()).artifacts.find((a) => a.kind === "skeleton")!.revisionId
    ).toBe(candidate.revisionId);
    expect((await state()).activeJob?.action).toBe("plan");
    const plan = (await state()).activeJob!;
    classify.mockRejectedValueOnce(new Error("connection closed"));
    expect(await runOneWritingJob(userId)).toBe(true);
    const pending = await read();
    const paused = await state();
    expect(pending.writingNotice).toMatchObject({
      title: "生成全剧规划 · 结果待核对",
      scriptStale: true,
      request: {
        action: "allow_retry",
        workspaceId: ws,
        version: paused.version,
        jobId: plan.id,
      },
      stop: { action: "stop_unknown", jobId: plan.id },
      call: { budgetUnits: 1 },
    });
    expect(pending.turns.at(-1)?.receipt?.text).not.toContain(
      pending.writingNotice!.title
    );
    expect((await read()).writingNotice).toEqual(pending.writingNotice);
    expect(await runOneWritingJob(userId)).toBe(false);
    const allow = pending.writingNotice!.request!;
    await control({ ...allow, jobId: "other" }, "failed");
    await control({ ...allow, version: paused.version - 1 }, "failed");
    expect((await state()).status).toBe("unknown");
    const calls = classify.mock.calls.length;
    const approval = await control(allow);
    await submitCreationTurn(userId, approval);
    await control(pending.writingNotice!.stop!, "failed");
    expect(classify.mock.calls.length).toBe(calls);
    const resolved = await state();
    expect(resolved.budgetUsed).toBe(paused.budgetUsed);
    // F-59 看过重复计费提示后点一次就接着写，不用再点第二个按钮。
    expect(resolved.jobs.find((j) => j.id === plan.id)?.status).toBe(
      "RESOLVED_RETRY"
    );
    const retry = resolved.activeJob!;
    expect(retry.id).not.toBe(plan.id);
    expect(retry.action).toBe("plan");
    const cutPlan = new TruncatedOutputError({
      finishReason: "length",
      requestedMaxTokens: 24000,
      partialContent: "残缺规划",
    });
    classify.mockRejectedValueOnce(cutPlan).mockRejectedValueOnce(cutPlan);
    expect(await runOneWritingJob(userId)).toBe(true);
    const attempt = await prisma.writingAttempt.findFirstOrThrow({
      where: { jobId: retry.id },
      include: { job: true },
    });
    expect(attempt).toMatchObject({
      status: "RESPONSE_SAVED",
      errorCode: "OUTPUT_TRUNCATED",
      response: { finishReason: "length", requestedMaxTokens: 24000 },
      job: { status: "FAILED_CONTENT" },
    });
    const stopped = await read();
    expect(stopped.writingNotice?.text).toContain("全剧规划达到输出上限");
    expect(stopped.writingNotice?.stop).toBeUndefined();
    expect(JSON.stringify(stopped)).not.toContain("残缺规划");
    expect(await runOneWritingJob(userId)).toBe(false);
    expect(
      (await state()).artifacts.find((a) => a.kind === "script")?.text
    ).toBe(canvasText);
    expect(
      (await state()).artifacts.find((a) => a.kind === "plan")?.revisionId
    ).toBeFalsy();
    await control(stopped.writingNotice!.request!);
    classify.mockRejectedValueOnce(new Error("connection lost"));
    expect(await runOneWritingJob(userId)).toBe(true);
    await control((await read()).writingNotice!.stop!);
    expect((await state()).jobs[0].status).toBe("RESOLVED_STOP");
    expect((await read()).writingNotice?.text).toContain("已停止");
    expect(await runOneWritingJob(userId)).toBe(false);
  } finally {
    vi.unstubAllEnvs();
  }
}, 30000);

it.each([
  [false, false],
  [true, false],
  [true, true],
])(
  "复用已返回稿=%s，恢复审核=%s，超限正文只能由原会话按当前审核重修，保留拒绝稿、复审新稿且刷新不重发",
  async (reuse, recover) => {
    const { userId, thread, read } = await canvasProject();
    await seedConversationDraft(userId, thread);
    await submitCreationTurn(userId, {
      thread,
      requestId: randomUUID(),
      message: "保存剧本和文字档案到画布",
      control: "save_canvas",
      draftKey: (await read()).canvasDraft!.key,
    });
    await expect.poll(async () => (await read()).run?.status).toBe("ready");
    const workspaceId = (await read()).run!.writingWorkspaceId!;
    const state = () => readWritingWorkspace(userId, workspaceId);
    await approveWritingDraft(userId, await state());
    for (const kind of [
      "skeleton",
      "plan",
      "outline",
      "beats",
      "script",
    ] as const) {
      const unitKey = ["plan", "skeleton"].includes(kind)
        ? "global"
        : "episode-1";
      const base = await state();
      const a = await prisma.writingArtifact.upsert({
        where: { workspaceId_kind_unitKey: { workspaceId, kind, unitKey } },
        create: { workspaceId, kind, unitKey },
        update: {},
      });
      const text = "1-1 内 日 站台\n△她放下车票。\n小雪：我回来拿车票。";
      const contentHash = randomUUID(),
        dependenciesHash = computeWritingDependencies(base, kind, unitKey);
      const rev = await prisma.writingRevision.create({
        data: {
          artifactId: a.id,
          number: 2,
          content: {
            title: "车票",
            text,
            ...(kind === "skeleton" ? { characters: [{ id: "x" }] } : {}),
          },
          text,
          contentHash,
          dependenciesHash,
          inputManifest: {},
          source: "ai",
        },
      });
      await prisma.writingArtifact.update({
        where: { id: a.id },
        data: {
          currentRevisionId: rev.id,
          stale: false,
          confirmed: false,
          projectionStatus: "current",
        },
      });
      await prisma.writingReview.create({
        data: {
          revisionId: rev.id,
          contentHash,
          dependenciesHash,
          status: kind === "script" ? "needs_review" : "pass",
          report: {
            summary: "审核",
            dimensions: [],
            readManifest: [{ id: rev.id, hash: contentHash, scope: "full" }],
            issues:
              kind === "script"
                ? [
                    {
                      severity: "warning",
                      dimensionKey: "rhythm",
                      evidence: "我回来拿车票。",
                      location: "时长",
                      message: "对白重复",
                      proposedChange: "精简重复对白",
                    },
                  ]
                : [],
          },
        },
      });
    }
    const base = await state();
    const script = base.artifacts.find((a) => a.kind === "script")!;
    const job = await prisma.writingJob.create({
      data: {
        userId,
        workspaceId,
        action: "revise",
        artifactKind: "script",
        unitKey: "episode-1",
        status: "FAILED_CONTENT",
        error: "正文过长",
        baseVersion: base.version - 1,
        targetRevisionId: script.revisionId,
        dependenciesHash: script.dependenciesHash,
        runEpoch: 1,
        idempotencyKey: randomUUID(),
        inputHash: randomUUID(),
        snapshot: {
          auto: true,
          directRepair: true,
          baseReviewId: script.review!.id,
        },
      },
    });
    const validText =
      "1-1 内 日 站台\n△她放下车票。\n小雪：我回来了。\n【制作注】" +
      "核对样张".repeat(48);
    const rejected = await prisma.writingRevision.create({
      data: {
        artifactId: script.id,
        number: 3,
        text: JSON.stringify({
          title: "车票",
          unitKey: "episode-1",
          text: "1-内 日 站台\n△她放下车票。\n小雪：" + "话".repeat(479),
          estimatedSeconds: 180,
          characterIds: ["x"],
          props: [],
          events: [
            {
              id: "e1",
              unitKey: "episode-1",
              actorId: "x",
              action: "放下",
              object: "车票",
              outcome: "放下",
              characterIds: ["x"],
              props: [],
              evidence: "她放下车票。",
            },
          ],
        }),
        content: {
          rejectedDraft: true,
          issues: ["正文超过限额", "口播超过限额"],
        },
        contentHash: randomUUID(),
        candidate: true,
        source: "ai",
        jobId: job.id,
        dependenciesHash: script.dependenciesHash,
        inputManifest: {
          jobId: job.id,
          automaticRevisionFailed: true,
          targetRevisionId: script.revisionId,
          baseReviewId: script.review!.id,
        },
      },
    });
    let sourceId = rejected.id;
    if (reuse) {
      const response = JSON.stringify({
        ...JSON.parse(rejected.text),
        text: validText,
        estimatedSeconds: 12,
      });
      const good = await prisma.writingRevision.update({
        where: { id: rejected.id },
        data: {
          text: response,
          contentHash: stableHash(response),
          content: { rejectedDraft: true, issues: ["正文过长"] },
        },
      });
      sourceId = good.id;
      await prisma.writingAttempt.create({
        data: {
          jobId: job.id,
          number: 1,
          fence: 1,
          status: "RESPONSE_SAVED",
          configId: "test",
          model: "test",
          inputHash: randomUUID(),
          responseSavedAt: new Date(),
          submissionIntentAt: new Date(),
          errorCode: "CONTENT_VALIDATION",
          response: { candidateText: response },
        },
      });
      const latest = await prisma.writingJob.create({
        data: {
          ...job,
          id: randomUUID(),
          createdAt: new Date(),
          idempotencyKey: randomUUID(),
          snapshot: job.snapshot!,
        },
      });
      await prisma.writingRevision.create({
        data: {
          ...rejected,
          id: randomUUID(),
          number: 4,
          createdAt: new Date(),
          jobId: latest.id,
          content: rejected.content!,
          inputManifest: {
            ...(rejected.inputManifest as object),
            jobId: latest.id,
          },
        },
      });
      await prisma.writingWorkspace.update({
        where: { id: workspaceId },
        data: { budgetLimit: 1, budgetUsed: 0 },
      });
    }
    vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
    try {
      const notice = (await read()).writingNotice!;
      if (!reuse)
        expect(notice).toMatchObject({
          title: "正文修订未通过校验",
          request: {
            action: "retry_script",
            version: base.version,
            jobId: job.id,
            reviewId: script.review!.id,
            revisionId: script.revisionId,
            candidateId: rejected.id,
          },
        });
      if (reuse) {
        expect(notice.request).toMatchObject({
          action: "reuse_script",
          candidateId: sourceId,
          jobId: job.id,
          revisionId: script.revisionId,
          reviewId: script.review!.id,
        });
        expect(notice.text).toContain("第 3 稿");
      } else expect(JSON.stringify(notice)).toContain("口播超过限额");
      expect((await read()).writingNotice).toEqual(notice);
      const command = async (
        req: NonNullable<typeof notice.request>,
        status = "ready"
      ) => {
        const input = {
          thread,
          requestId: randomUUID(),
          message: writingRequestMessages[req.action],
          writingRequest: req,
        };
        await submitCreationTurn(userId, input);
        await expect
          .poll(
            async () =>
              (await read()).turns.find((t) => t.id === input.requestId)?.status
          )
          .toBe(status);
        return input;
      };
      const req = notice.request!;
      await command({ ...req, candidateId: "other" }, "failed");
      await command({ ...req, reviewId: "other" }, "failed");
      await command({ ...req, version: req.version - 1 }, "failed");
      expect((await state()).activeJob).toBeNull();
      await prisma.writingWorkspace.update({
        where: { id: workspaceId },
        data: { budgetLimit: 1, budgetUsed: reuse ? 1 : 0 },
      });
      expect((await read()).writingNotice?.request).toBeUndefined();
      await prisma.writingWorkspace.update({
        where: { id: workspaceId },
        data: { budgetLimit: reuse ? 1 : 30, budgetUsed: 0 },
      });
      await prisma.writingArtifact.update({
        where: { id: script.id },
        data: { locked: true },
      });
      expect((await read()).writingNotice?.request).toBeUndefined();
      await prisma.writingArtifact.update({
        where: { id: script.id },
        data: { locked: false },
      });
      const input = await command(req);
      await submitCreationTurn(userId, input);
      expect((await state()).activeJob).toMatchObject({
        action: "revise",
        artifactKind: "script",
        targetRevisionId: script.revisionId,
      });
      expect((await read()).writingNotice?.running).toBe(true);
      if (reuse) {
        const task = (await state()).activeJob!;
        expect((await read()).writingNotice?.title).toContain("核验");
        expect(await runOneWritingJob(userId)).toBe(true);
        const result = await state();
        const saved = result.artifacts.find((a) => a.kind === "script")!;
        expect(saved.text).toBe(validText);
        expect(saved.revisionNumber).toBe(5);
        expect(result.activeJob).toMatchObject({
          action: "review",
          targetRevisionId: saved.revisionId,
        });
        expect(result.budgetUsed).toBe(0);
        expect(
          await prisma.writingAttempt.count({ where: { jobId: task.id } })
        ).toBe(0);
        expect(
          await prisma.writingRevision.count({
            where: { artifactId: script.id, candidate: true },
          })
        ).toBe(2);
        expect(classify).not.toHaveBeenCalled();
        if (!recover) return;
        // 模拟旧版拒收了一份结构完整的回执，使用真实任务和提交时的上下文。
        const evidence = {
          revisionId: saved.revisionId,
          episode: 1,
          quote: "她放下车票。",
        };
        const response = JSON.stringify({
          protocol: 2,
          summary: "已核对资金流",
          dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
            key,
            status: "PASS",
            score: 8,
            reason: "当前稿原文",
            evidence: [evidence],
          })),
          issues: [],
          chains: [
            {
              subject: "车票",
              kind: "finance",
              steps: [{ phase: "首次建立", summary: "出示票据", evidence }],
            },
          ],
          coveredEpisodes: [1],
        });
        classify.mockResolvedValueOnce(
          response.replace('"kind":"finance"', '"kind":"bogus"')
        );
        expect(await runOneWritingJob(userId)).toBe(true);
        expect((await state()).jobs[0].status).toBe("FAILED_CONTENT");
        expect((await read()).writingNotice?.title).toBe(
          "正文审核报告未通过校验"
        );
        const jobId = result.activeJob!.id;
        const attempt = await prisma.writingAttempt.findFirstOrThrow({
          where: { jobId },
        });
        const where = { id: attempt.id };
        await prisma.writingAttempt.update({
          where,
          data: {
            inputHash: "different",
            response: { candidateText: response },
          },
        });
        expect((await read()).writingNotice?.request).toBeUndefined();
        await prisma.writingAttempt.update({
          where,
          data: { inputHash: attempt.inputHash },
        });
        const recovery = (await read()).writingNotice!;
        expect(recovery.request).toMatchObject({
          action: "recover_review",
          jobId,
          revisionId: saved.revisionId,
        });
        expect((await read()).writingNotice).toEqual(recovery);
        const restore = recovery.request!;
        await command({ ...restore, revisionId: "old" }, "failed");
        await command({ ...restore, jobId: "other" }, "failed");
        await command({ ...restore, version: restore.version - 1 }, "failed");
        await prisma.writingArtifact.update({
          where: { id: script.id },
          data: { locked: true },
        });
        await command(restore, "failed");
        await prisma.writingArtifact.update({
          where: { id: script.id },
          data: { locked: false },
        });
        expect(
          await prisma.writingReview.count({
            where: { revisionId: saved.revisionId },
          })
        ).toBe(0);
        const submitted = await prisma.writingJob.findUniqueOrThrow({
          where: { id: jobId },
        });
        const reloaded = await buildWritingGenerationContext(
          prisma,
          userId,
          workspaceId,
          "review",
          "script",
          "episode-1",
          undefined,
          undefined,
          readWritingExecution(submitted.snapshot)
        );
        const ids = reloaded.artifacts.map((a) => a.id);
        expect(ids).toEqual([...ids].sort());
        expect(stableHash(reloaded)).toBe(attempt.inputHash);
        expect((await read()).writingNotice).toEqual(recovery);
        const restoreTurn = await command(restore);
        await submitCreationTurn(userId, restoreTurn);
        await command(restore, "failed");
        const restored = await state();
        expect(restored.budgetUsed).toBe(1);
        expect(restored.activeJob).toBeNull();
        expect(
          restored.artifacts.find((a) => a.kind === "script")
        ).toMatchObject({
          revisionId: saved.revisionId,
          text: validText,
          review: {
            status: "pass",
            action: "review",
            sourceJobId: jobId,
            sourceAttemptId: attempt.id,
            quality: { chains: [{ kind: "finance" }] },
          },
        });
        expect(
          await prisma.writingReview.count({
            where: { revisionId: saved.revisionId },
          })
        ).toBe(1);
        expect(await prisma.writingAttempt.count({ where: { jobId } })).toBe(1);
        expect(await runOneWritingJob(userId)).toBe(false);
        expect(classify).toHaveBeenCalledTimes(1);
        expect((await read()).writingNotice?.request).toBeUndefined();
        await prisma.writingWorkspace.update({
          where: { id: workspaceId },
          data: { budgetLimit: 2 },
        });
        const pending = (await read()).writingNotice!;
        expect(pending.request?.action).toBe("final_review");
        await command(pending.request!);
        expect((await state()).activeJob?.action).toBe("final_review");
        expect(classify).toHaveBeenCalledTimes(1);
        return;
      }
      expect(await prisma.writingJob.count({ where: { workspaceId } })).toBe(2);
      const task = (await claimWritingJob(userId))!;
      const context = await buildWritingGenerationContext(
        prisma,
        userId,
        workspaceId,
        "revise",
        "script",
        "episode-1"
      );
      const prompt = preflightWritingGeneration(context);
      expect(prompt.system).toContain("上次未通过");
      expect(prompt.system).toContain("场次头缺失或编号错误");
      expect(prompt.system + prompt.built.serialized).not.toContain(
        "话".repeat(479)
      );
      const text = "1-1 内 日 站台\n△她放下车票。\n小雪：我回来了。";
      const saved = (await commitWritingResult(
        task.id,
        task.leaseToken!,
        task.fence,
        { text, content: { ...script.content, text } }
      ))!;
      const next = saved.artifacts.find((a) => a.kind === "script")!;
      expect(next.text).toBe(text);
      expect(saved.activeJob).toMatchObject({
        action: "review",
        targetRevisionId: next.revisionId,
      });
      expect(
        (
          await prisma.writingRevision.findUniqueOrThrow({
            where: { id: rejected.id },
          })
        ).text
      ).toBe(rejected.text);
      expect(
        (
          await prisma.writingRevision.findUniqueOrThrow({
            where: { id: script.revisionId },
          })
        ).text
      ).toBe(script.text);
      expect(classify).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  }
);

it("任务问答只读同会话，父任务结束后仍答复，超时不重发", async () => {
  const { userId, thread } = await canvasProject();
  const sessionId = randomUUID();
  const turnId = randomUUID();
  const parent = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      startedAt: new Date(),
      input: {
        kind: "creation_conversation_turn",
        userId,
        thread,
        requestId: turnId,
        sessionId,
        message: "帮我看看这个场景",
      },
      output: { activity: "正在按原稿核对场景…", claim: randomUUID() },
    },
  });
  const last = async () =>
    (await readCreationConversation(userId, thread, sessionId)).turns.at(-1)!;
  const question = {
    thread,
    sessionId,
    requestId: randomUUID(),
    during: { turnId, mode: "ask" },
    message: "之前提到哪个场景？",
  };
  await expect(
    submitTaskMessage(userId, { ...question, sessionId: undefined })
  ).rejects.toThrow();
  await expect(
    submitTaskMessage(userId, {
      ...question,
      during: { turnId, mode: "supplement" },
    })
  ).rejects.toThrow();
  classify.mockRejectedValueOnce(
    Error("LLM chatCompletion timeout (100000ms)")
  );
  await submitTaskMessage(userId, question);
  await expect
    .poll(async () => (await last()).messages?.[0].state)
    .toBe("unknown");
  expect(classify).toHaveBeenCalledTimes(1);
  expect((await readCreationConversation(userId, thread)).turns).toHaveLength(
    0
  );
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  classify.mockImplementationOnce(async () => {
    await paused;
    return "只讨论表演。";
  });
  const followup = {
    ...question,
    message: "那先讨论表演",
    requestId: randomUUID(),
  };
  await submitTaskMessage(userId, followup);
  try {
    await expect.poll(() => classify.mock.calls.length).toBe(2);
    await expect(
      submitTaskMessage(userId, { ...followup, requestId: randomUUID() })
    ).rejects.toThrow("正在答复");
    await prisma.generationTask.update({
      where: { id: parent.id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        output: { receipt: { text: "核对完成。" } },
      },
    });
    const finished = await last();
    expect(finished.status).toBe("ready");
    expect(finished.messages?.[1].state).toBe("answering");
  } finally {
    release();
  }
  await expect
    .poll(async () => (await last()).messages?.[1].text)
    .toBe("只讨论表演。");
  await submitTaskMessage(userId, followup);
  expect(classify).toHaveBeenCalledTimes(2);
  expect((await last()).receipt?.text).toBe("核对完成。");
});

it("分镜期间上游已变但正文编号不变，不能暂存旧结果或请求下一段", async () => {
  const { userId, thread, questionId, message, latest, rev } =
    await prepareTwoScenes();
  const turnId = randomUUID();
  let release!: () => void;
  const paused = new Promise<void>((resolve) => {
    release = resolve;
  });
  classify.mockImplementationOnce(async (messages) => {
    await paused;
    return directScene(messages);
  });
  await submitCreationTurn(userId, {
    thread,
    requestId: turnId,
    message,
    clipSelection: { turnId: questionId, clipSec: 30 },
  });
  try {
    await expect
      .poll(async () => (await latest()).activity, { timeout: 9000 })
      .toContain("第 1/2 场");
    await submitTaskMessage(userId, {
      thread,
      requestId: randomUUID(),
      message: "注意手机",
      during: { turnId, mode: "supplement" },
    });
    await prisma.writingArtifact.update({
      where: { currentRevisionId: rev.id },
      data: { stale: true },
    });
  } finally {
    release();
  }
  await expect
    .poll(async () => (await latest()).status, { timeout: 9000 })
    .toBe("failed");
  expect(classify).toHaveBeenCalledTimes(2);
  expect((await latest()).messages?.[0].state).toBe("unused");
  expect(
    await prisma.generationTask.count({
      where: {
        AND: [
          { input: { path: ["kind"], equals: "storyboard_parts" } },
          { input: { path: ["sourceId"], equals: rev.id } },
        ],
      },
    })
  ).toBe(0);
});
