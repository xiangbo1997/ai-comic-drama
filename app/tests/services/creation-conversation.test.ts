import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import type { DirectorSession } from "@/lib/director";

const mocks = vi.hoisted(() => ({
  turn: vi.fn(),
  history: vi.fn(),
  projectRows: vi.fn(),
  workspace: vi.fn(),
  write: vi.fn(),
  scripts: vi.fn(),
  readRun: vi.fn(),
  createRun: vi.fn(),
  retry: vi.fn(),
  brief: vi.fn(),
  series: vi.fn(),
  readSeries: vi.fn(),
  single: vi.fn(),
  chat: vi.fn(),
  resolveConfig: vi.fn(),
  searchConfig: vi.fn(),
  search: vi.fn(),
  assetPlan: vi.fn(),
}));
vi.mock("@/services/drama-market-research", () => ({
  getUserDramaSearchConfig: mocks.searchConfig,
}));
vi.mock("@/services/ai/web-search", () => ({
  searchWebWithModel: mocks.search,
}));
vi.mock("@/services/director-context", async () => {
  const { orchestrate } = await import("@/services/director-pipeline");
  return {
    directorContext: async (
      _userId: string,
      target: { message: string; episode?: number }
    ) => ({
      report: orchestrate({
        scope: "thread",
        scopeId: "run",
        title: "修表师",
        message: target.message,
        episode: target.episode,
      }),
    }),
  };
});
vi.mock("@/lib/prisma", () => ({
  prisma: {
    generationTask: {
      updateMany: mocks.write,
      findUniqueOrThrow: mocks.turn,
      findMany: (query: {
        where: { AND?: { input?: { equals?: string } }[] };
      }) =>
        query.where.AND?.some((c) => c.input?.equals === "creation_agent")
          ? mocks.projectRows(query)
          : mocks.history(query),
      findFirst: async () => null,
    },
    userAIConfig: {
      findFirst: async () => ({ id: "config", selectedModel: "model" }),
    },
    writingArtifact: { findMany: mocks.scripts },
    writingWorkspace: { findFirst: mocks.workspace },
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: mocks.resolveConfig,
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: mocks.chat,
  LONG_FORM_LLM_TIMEOUT_MS: 300_000,
}));
vi.mock("@/services/creation-agent", () => ({
  chatCreation: mocks.brief,
  readCreationRun: mocks.readRun,
  createCreationRun: mocks.createRun,
  retryCreationRun: mocks.retry,
}));
vi.mock("@/services/creation-series", () => ({
  performSeriesCommand: mocks.series,
  readSeriesReceipt: mocks.readSeries,
}));
vi.mock("@/services/agents/asset-extraction-agent", () => ({
  planCreationAssets: mocks.assetPlan,
}));
vi.mock("@/services/creation-conversation-production", () => ({
  performCreationCommand: mocks.single,
}));
vi.mock("@/services/assistant-execution/store", () => ({}));
import {
  readCreationConversation,
  runCreationTurn,
} from "@/services/creation-conversation";

const brief = {
  title: "修表师",
  episodeCount: 1,
  requirements: "修表师追查一封失踪的信。",
};
const writing = { id: "run", brief, status: "writing" };
const ready = {
  ...writing,
  status: "ready",
  result: { screenplayId: "script", episodes: [{ projectId: "origin" }] },
};
const current = {
  text: "请核对第1集。",
  series: {
    id: "series",
    status: "blocked",
    completed: 0,
    total: 1,
    credits: 40,
    episodes: [
      {
        episode: 1,
        status: "待核对",
        stage: "audit",
        detail: "音轨缺失",
        projectId: "copy",
        href: "/editor/copy",
      },
    ],
  },
};

async function send(message: string, extra = {}) {
  mocks.turn.mockResolvedValue({
    input: {
      userId: "owner",
      requestId: "op",
      thread: "run",
      message,
      ...extra,
    },
  });
  await runCreationTurn("turn");
  const { data } = mocks.write.mock.calls.at(-1)![0];
  expect(data.status).toBe("COMPLETED");
  return data.output as {
    receipt: CreationReceipt;
    goal?: CreationIntent;
    director?: DirectorSession;
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.history.mockResolvedValue([]);
  mocks.projectRows.mockResolvedValue([]);
  mocks.write.mockResolvedValue({ count: 1 });
  mocks.readRun.mockResolvedValue(ready);
  mocks.resolveConfig.mockResolvedValue({ model: "model" });
  mocks.readSeries.mockResolvedValue(current);
  mocks.series.mockResolvedValue({ text: "已受理" });
  mocks.single.mockResolvedValue({ text: "单集" });
  mocks.assetPlan.mockResolvedValue({
    summary: "保留林桂芳，略过纸杯。",
    decisions: [
      {
        id: "decision-character",
        assetId: "asset-character",
        kind: "character",
        name: "林桂芳",
        selected: true,
        score: 90,
        occurrences: 3,
        shots: ["1-1"],
        reason: "跨多个镜头复用",
      },
      {
        id: "decision-prop",
        assetId: "asset-prop",
        kind: "prop",
        name: "纸杯",
        selected: false,
        score: 0,
        occurrences: 1,
        shots: ["1-2"],
        reason: "一次性普通物件",
      },
    ],
    selectedAssetIds: ["asset-character"],
  });
});

describe("主 Agent 对话衔接", () => {
  it("原会话讨论和打开完整剧本都读取已保存的全剧，制作仍绑定原项目", async () => {
    mocks.readSeries.mockResolvedValue(undefined);
    mocks.projectRows.mockResolvedValue([
      {
        id: "rewritten",
        input: {
          userId: "owner",
          serialSource: JSON.stringify({ originalWorkspaceId: "script" }),
        },
        output: {
          status: "ready",
          writingWorkspaceId: "whole",
          brief: { title: "整剧", episodeCount: 20 },
        },
      },
    ]);
    const units = Array.from({ length: 20 }, (_, i) => ({
      order: i + 1,
      key: "episode-" + (i + 1),
    }));
    const artifacts = units.map(({ key }) => ({
      unitKey: key,
      currentRevision: { number: 1, text: "正文" + key },
    }));
    mocks.workspace.mockResolvedValue({
      id: "whole",
      title: "整剧",
      units,
      artifacts,
    });
    mocks.scripts.mockResolvedValue(artifacts);
    mocks.chat.mockResolvedValue("已核对全剧。");
    await send("请讨论一下人物关系");
    const payload = JSON.parse(mocks.chat.mock.calls[0][0][1].content);
    expect(payload.brief.episodeCount).toBe(20);
    expect(payload.scripts).toHaveLength(20);
    expect(mocks.scripts.mock.calls[0][0].where.workspaceId).toBe("whole");
    const { receipt } = await send("打开完整剧本");
    expect(receipt.href).toBe("/screenplays/whole?stage=script");
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("建项前新会话也能继续早期提出的需求，旧制作目标不会自动执行", async () => {
    mocks.history.mockResolvedValue(
      Array.from({ length: 7 }, (_, index) => ({
        status: "COMPLETED",
        input: { message: "约束" + index },
        output: {
          brief,
          goal: { command: "series" },
          receipt: { text: "已记录" },
        },
      }))
    );
    mocks.brief.mockResolvedValue({ brief, question: "需要几集？" });
    const result = await send("准备继续构思", {
      thread: "new",
      sessionId: "separate",
    });
    expect(mocks.brief.mock.calls[0][1][0].content).toBe("约束6");
    expect(result.goal).toBeUndefined();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("主模型上下文跨页读取完整问答，超出容量时提示缺失范围", async () => {
    const pair = (message: string) => ({
      input: { message },
      status: "COMPLETED",
      id: message,
      createdAt: new Date(),
      output: { receipt: { text: "答复" } },
    });
    mocks.history
      .mockResolvedValueOnce(
        Array.from({ length: 24 }, (_, i) => pair("提问" + i))
      )
      .mockResolvedValueOnce([pair("最初的要求"), pair("过长".repeat(24000))]);
    mocks.chat.mockResolvedValue("已核对。");
    mocks.scripts.mockResolvedValue([]);
    const { receipt } = await send("讨论现在的大纲");
    const payload = JSON.parse(mocks.chat.mock.calls[0][0][1].content);
    expect(payload.history).toHaveLength(25);
    expect(payload.history[0].question).toBe("最初的要求");
    expect(receipt.text).toContain("省略了较早的对话");
  });
  it("新会话主模型读取早期约束、完整正文和跨会话讨论，搜索模型不接收会话资料", async () => {
    const message = "早期的要求".repeat(240) + "结尾不要大团圆";
    const text = "旧稿内容".repeat(730) + "最后一场";
    mocks.history.mockResolvedValue(
      Array.from({ length: 8 }, (_, index) => ({
        status: "COMPLETED",
        input: { message: index === 7 ? message : "上回的要求" },
        output: { receipt: { text: "原对话答复" + index } },
      }))
    );
    mocks.scripts.mockResolvedValue([
      { unitKey: "episode-1", currentRevision: { number: 3, text } },
    ]);
    mocks.searchConfig.mockResolvedValue({ model: "light" });
    mocks.search.mockResolvedValue({ answer: "公开报道", sources: [] });
    mocks.chat.mockResolvedValue("我会保留结尾。");
    await send("搜索一下微信视频号最热话题", { sessionId: "new-chat" });
    const data = JSON.parse(mocks.chat.mock.calls[0][0][1].content);
    expect(data.history).toHaveLength(8);
    expect(data.history[0]).toMatchObject({
      question: message,
      answer: "原对话答复7",
    });
    expect(data.scripts[0].excerpt).toBe(text);
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search.mock.calls[0][1]).not.toMatch(
      /旧稿内容|原对话|大团圆/u
    );
  });
  it("新会话的确认不会沿用其他会话的制作报价", async () => {
    mocks.readSeries.mockResolvedValue(undefined);
    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "做第一集视频" },
        output: {
          receipt: { pending: { command: "video", episode: 1, budget: 20 } },
        },
      },
    ]);
    await send("确认", { sessionId: "new-chat" });
    expect(mocks.single.mock.calls[0][2]).toMatchObject({ command: "status" });
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("委托导演接着讨论时保留最近大纲的结尾，允许慢推理完成且不启动制作", async () => {
    const answer = "候选大纲".repeat(480) + "第20集收回备用钥匙";
    mocks.history.mockResolvedValue([
      { status: "FAILED", input: { message: "上一次超时" } },
      {
        status: "COMPLETED",
        input: { message: "先讨论大纲" },
        output: { receipt: { text: answer } },
      },
    ]);
    mocks.resolveConfig.mockResolvedValue({
      model: "current",
      protocol: "openai",
    });
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("我建议先解决动机。");
    await send("继续吧，你是专业的导演，你决定吧");
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    const [messages, options] = mocks.chat.mock.calls[0];
    expect(options).toMatchObject({
      model: "current",
      timeoutMs: 300_000,
      stream: true,
      redactObservability: true,
    });
    expect(JSON.parse(messages[1].content).history).toEqual([
      { question: "先讨论大纲", answer },
    ]);
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });

  it("超时后保留原问题，提示编辑重试，不重发请求", async () => {
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockRejectedValue(
      new Error("LLM chatCompletion timeout (300000ms)")
    );
    mocks.turn.mockResolvedValue({
      input: {
        userId: "owner",
        requestId: "op",
        thread: "run",
        message: "讨论大纲",
      },
    });
    await runCreationTurn("turn");
    const { data } = mocks.write.mock.calls.at(-1)![0];
    expect(data.status).toBe("FAILED");
    expect(data.output.receipt.text).toMatch(/超时.*编辑并重试/u);
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.createRun).not.toHaveBeenCalled();
  });

  it("刷新后可见长等待提示，历史超时用中文显示，保留原始记录", async () => {
    const input = { requestId: "old", message: "讨论大纲" };
    const receipt = { text: "LLM chatCompletion timeout (120000ms)" };
    mocks.history.mockResolvedValueOnce([
      {
        status: "PROCESSING",
        input: { ...input, requestId: "new" },
        startedAt: new Date(Date.now() - 125_000),
      },
      { status: "FAILED", input, output: { receipt } },
    ]);
    mocks.readRun.mockResolvedValue(null);
    const { turns } = await readCreationConversation("owner", "run");
    expect(turns[0].message).toBe(input.message);
    expect(turns[0].receipt?.text).toMatch(/超时.*编辑并重试/u);
    expect(turns[1]).toMatchObject({ status: "processing", longRunning: true });
    expect(receipt.text).toContain("120000ms");
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("用户明确要热点时用联网配置检索公开词，主模型结合证据推理", async () => {
    mocks.scripts.mockResolvedValue([]);
    mocks.searchConfig.mockResolvedValue({ model: "light" });
    mocks.search.mockResolvedValue({
      answer: "公开报道",
      sources: [{ title: "出处", url: "https://example.com/news" }],
    });
    mocks.chat.mockResolvedValue("建议讨论老人住房。");
    const { receipt } = await send(
      "我在写桂芳的故事，微信视频号中老年家庭伦理短剧，可以搜索一下最热的话题"
    );
    expect(mocks.searchConfig).toHaveBeenCalledWith("owner");
    expect(mocks.search).toHaveBeenCalledWith(
      { model: "light" },
      expect.stringContaining("微信视频号")
    );
    expect(mocks.search.mock.calls[0][1]).not.toContain("桂芳");
    expect(mocks.chat.mock.calls[0][1].model).toBe("model");
    expect(mocks.chat.mock.calls[0][0][1].content).toContain("公开报道");
    expect(receipt.text).toContain("https://example.com/news");
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it.each([
    "不要联网搜索热点，只讨论原稿",
    "应该可以配置搜索模型吧",
    "搜索模型不用那么强大的模型，推理模型可以用那个大的",
  ])("不会误触搜索 %s", async (message) => {
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("建议。");
    await send(message);
    expect(mocks.searchConfig).not.toHaveBeenCalled();
    expect(mocks.search).not.toHaveBeenCalled();
  });
  it("补充开场和钩子时使用实际解析的模型，不把旧项目模型传给上游", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      configId: "channel",
      modelId: "retired",
    });
    mocks.resolveConfig.mockResolvedValue({ model: "current" });
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("讨论开场和钩子");
    const result = await send(
      "要开头三秒吸引人，结尾要有钩子，剧情要有冲突点。"
    );
    expect(mocks.resolveConfig).toHaveBeenCalledWith(
      "owner",
      "channel",
      undefined,
      { projectModel: "retired" }
    );
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.chat.mock.calls[0][1].model).toBe("current");
    expect(result.receipt.text).toContain("讨论开场和钩子");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("手选对话通道不继承项目模型，意图和讨论均使用有效模型", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      configId: "channel",
      modelId: "retired",
    });
    mocks.resolveConfig.mockResolvedValue({ model: "chosen" });
    mocks.scripts.mockResolvedValue([]);
    mocks.chat
      .mockResolvedValueOnce('{"command":"none"}')
      .mockResolvedValueOnce("先讨论");
    await send("这个版本我不满意，保留人物关系和核心冲突，换一种写法再来一版", {
      configId: "other",
      modelId: "chosen",
    });
    expect(mocks.resolveConfig).toHaveBeenCalledWith(
      "owner",
      "other",
      "chosen",
      undefined
    );
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    expect(
      mocks.chat.mock.calls.every(([, opts]) => opts.model === "chosen")
    ).toBe(true);
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("剧本撰写入口只创建正式工作区，不启动旧的成片制作", async () => {
    mocks.readRun.mockResolvedValue(null);
    mocks.brief.mockResolvedValue({ brief });
    mocks.createRun.mockResolvedValue({
      ...writing,
      status: "ready",
      writingWorkspaceId: "workspace",
      workflow: "screenplay",
    });
    const result = await send("只写第一集剧本", { thread: "new" });
    expect(mocks.createRun).toHaveBeenCalledWith(
      "owner",
      brief,
      "config",
      "model",
      "op",
      "new",
      "screenplay"
    );
    expect(result.receipt.href).toBe(
      "/screenplays/workspace?stage=requirements"
    );
    expect(result.receipt.suggestions).toContainEqual({
      label: "打开完整剧本",
      href: "/screenplays/workspace?stage=requirements",
    });
    expect(result.receipt.suggestions).toContainEqual({
      label: "骨架与人物",
      href: "/screenplays/workspace?stage=skeleton",
    });
    expect(result.receipt.suggestions).toContainEqual({
      label: "审阅与下载",
      href: "/screenplays/workspace?stage=review",
    });
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
  });

  it("正式剧本工作区的重写请求回到模块审核流程，不启动旧成片编排", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      writingWorkspaceId: "workspace",
    });

    const { receipt } = await send("重新创作剧本");

    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(receipt.href).toBe("/screenplays/workspace?stage=review");
    expect(receipt.text).toContain("剧本撰写模块管理");
  });

  it("重写前只要方案时只做导演分析，不创建任何任务", async () => {
    const turn = await send("重新创作整部剧本，保留人物关系，先给我执行计划");
    expect(turn.receipt.text).toContain("仅列方案");
    expect(turn.receipt.text).not.toMatch(/G\d+|scene-/);
    expect(turn.director?.dispatch?.focus).toBe("G5");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("只要跨集大纲时按拆分来源读原稿，故事费用和后续连续性不触发制作", async () => {
    const original = "原稿".repeat(2100) + "原稿收尾";
    mocks.scripts.mockResolvedValue([
      { unitKey: "episode-1", currentRevision: { number: 1, text: original } },
    ]);
    mocks.chat.mockResolvedValue("三集大纲和待确认的逻辑问题");
    const question = [
      "进行一次三集结构重组。将现有第一集素材拆分为连续三集，每集适合视频号。",
      "核对医疗费用、家庭费用责任确认书，未知情况等我确认。",
      "第1集、第2集、第3集。后续要审核分镜和 AI 生成连续性。",
      "先给我三集故事大纲和逻辑问题清单，不要直接生成完整分镜剧本。",
    ].join("\n");
    const result = await send(question);
    expect(result.director?.request.mode).toBe("plan");
    expect(result.director?.dispatch?.focus).toBe("G2");
    expect(result.director?.plan.toolCalls).toEqual([]);
    expect(result.receipt.text).toContain("三集大纲和待确认的逻辑问题");
    expect(mocks.scripts).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workspaceId: "script",
          unitKey: "episode-1",
        }),
      })
    );
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.chat.mock.calls[0][0][0].content).toContain(
      "先给出用户本轮要求的结果"
    );
    const payload = JSON.parse(mocks.chat.mock.calls[0][0][1].content);
    expect(payload.question).toBe(question);
    expect(payload.scripts[0].excerpt).toBe(original);
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.assetPlan).not.toHaveBeenCalled();
  });
  it("先给单集故事大纲走大纲讨论，同一消息指定导演阶段时保留选择", async () => {
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("请核对候选。");
    const result = await send("先给我第2集故事大纲");
    expect(result.director?.dispatch?.focus).toBe("G3");
    const selected = await send("G4 先给我三集故事大纲和节奏说明");
    expect(selected.director?.dispatch?.focus).toBe("G4");
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it("明确的制作报价请求仍按原计划核对，不调用大纲讨论", async () => {
    const result = await send("先给我三集大纲的制作计划和预算，不要生成视频");
    expect(result.director?.dispatch?.focus).toBe("G10");
    expect(result.receipt.text).toContain("仅列方案");
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("用户只要改法时先调用专业讨论，不会开写新稿", async () => {
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("把反转提前到第一场。");
    const result = await send("第1集节奏太慢，先分析原因，给我三个改法");
    expect(result.receipt.text).toContain("把反转提前");
    expect(result.director?.dispatch?.focus).toBe("G4");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it("非固定句式也能进入只读专业讨论并引用证据", async () => {
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("请检查这一镜的视线。");
    const turn = await send("第1集镜头轴线怪怪的，帮我看看");
    expect(turn.director?.dispatch?.focus).toBe("G8");
    expect(turn.receipt.text).toContain("仅讨论");
    expect(mocks.chat.mock.calls.at(-1)?.[0][1].content).toContain(
      "分镜导演与场记"
    );
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it("每轮创作对话持久化主导演阶段和计划状态", async () => {
    mocks.createRun.mockResolvedValue({ ...writing, status: "queued" });
    const output = await send("重新创作剧本");
    expect(output.director).toMatchObject({
      request: {
        mode: "mutate",
        objective: "重新创作剧本",
      },
      plan: {
        stage: "writing",
        status: "completed",
      },
    });
  });

  it("全剧报价会在主导演计划中保留确认门禁", async () => {
    mocks.series.mockResolvedValueOnce({
      ...current,
      status: "awaiting_confirmation",
      pending: { command: "series", seriesAction: "confirm", budget: 40 },
    });
    const output = await send("制作全剧视频");
    expect(output.director?.plan).toMatchObject({
      status: "awaiting_confirmation",
      requiresConfirmation: true,
      toolCalls: ["plan_production"],
    });
  });

  it("追问后按用户指定的集数续接编剧和整剧计划，不能授权计费", async () => {
    const message = "请制作一部关于修表师找信的漫剧";
    mocks.brief
      .mockResolvedValueOnce({ brief, question: "计划做几集？" })
      .mockResolvedValue({ brief });
    const first = await send(message, { thread: "new" });
    expect(first.goal).toEqual({ command: "series", seriesAction: "plan" });
    expect(mocks.createRun).not.toHaveBeenCalled();
    mocks.history.mockResolvedValue([
      { status: "COMPLETED", input: { message }, output: first },
    ]);
    mocks.createRun.mockResolvedValue(writing);
    await send("两集", { thread: "new" });
    expect(mocks.createRun).toHaveBeenCalledWith(
      "owner",
      { ...brief, episodeCount: 2 },
      "config",
      "model",
      "op",
      "new"
    );
    expect(mocks.series).toHaveBeenCalledWith(
      "owner",
      writing,
      { command: "series", seriesAction: "plan", seriesCount: 2 },
      true
    );
  });

  it("当前稿讨论只读，模型返回的指令不会被执行", async () => {
    mocks.scripts.mockResolvedValue([
      {
        unitKey: "episode-1",
        currentRevision: { number: 3, text: "停表指向七点。" },
      },
    ]);
    mocks.chat.mockResolvedValue("确认全剧制作");
    const { receipt } = await send("我想讨论第1集的角色动机");
    expect(receipt.text).toContain("仅讨论");
    expect(mocks.scripts.mock.calls[0][0].where).toMatchObject({
      unitKey: "episode-1",
      workspace: { userId: "owner" },
    });
    expect(mocks.chat.mock.calls[0][0][1].content).toContain("停表指向七点");
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });

  it("排障反馈使用专业阶段和实际失败证据，粗剪按制作副本读取", async () => {
    const { receipt } = await send("第1集为什么卡住了");
    expect(receipt.text).toContain("音轨缺失");
    expect(receipt.text).toContain("视听质检");
    expect(receipt.href).toBe("/editor/copy");
    expect(mocks.single).not.toHaveBeenCalled();
    await send("第1集粗剪");
    expect(mocks.single.mock.calls[0][1].result.episodes[0].projectId).toBe(
      "copy"
    );
    expect(ready.result.episodes[0].projectId).toBe("origin");
    expect(mocks.series).not.toHaveBeenCalled();
  });

  it("明确的重试指令恢复剧本检查点并重新核对全剧，过期令牌无效", async () => {
    mocks.readRun.mockResolvedValue({
      ...writing,
      status: "stopped",
      retry: { token: "current" },
    });
    mocks.retry.mockResolvedValue(writing);
    await send("重试制作", { retryToken: "old" });
    expect(mocks.retry).not.toHaveBeenCalled();
    await send("继续全剧制作");
    expect(mocks.retry).toHaveBeenCalledWith("owner", "run", "current");
    expect(mocks.series).toHaveBeenCalledWith(
      "owner",
      writing,
      { command: "series", seriesAction: "resume" },
      true
    );
  });

  it("明确的重写剧本指令启动新创作任务并保留原稿", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      configId: "config",
      modelId: "model",
      writingWorkspaceId: "workspace",
    });
    mocks.createRun.mockResolvedValue({
      ...writing,
      id: "new-run",
      status: "queued",
    });

    const { receipt } = await send("重新创作剧本");

    expect(mocks.createRun).toHaveBeenCalledWith(
      "owner",
      ready.brief,
      "config",
      "model",
      "op",
      "run"
    );
    expect(receipt.text).toContain("已开始重新创作");
    expect(receipt.text).toContain("原稿和历史版本已保留");
  });

  it("自然语言表达不满意时由主 Agent 解析为重写意图", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      configId: "config",
      modelId: "model",
      writingWorkspaceId: "workspace",
    });
    mocks.chat.mockResolvedValue('{"command":"rewrite_script","episode":null}');
    mocks.createRun.mockResolvedValue({
      ...writing,
      id: "new-run",
      status: "queued",
    });

    const { receipt } = await send(
      "这个版本我不满意，保留人物关系和核心冲突，换一种写法再来一版"
    );

    expect(mocks.chat).toHaveBeenCalled();
    expect(mocks.createRun).toHaveBeenCalledWith(
      "owner",
      {
        ...ready.brief,
        requirements: expect.stringContaining("保留人物关系和核心冲突"),
      },
      "config",
      "model",
      "op",
      "run"
    );
    expect(receipt.text).toContain("已开始重新创作");
  });

  it("重写指定单集时给出可执行范围提示，不静默改写全剧", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      writingWorkspaceId: "workspace",
    });

    const { receipt } = await send("第3集重新创作剧本");

    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(receipt.text).toContain("暂时只支持整部剧重新创作");
    expect(receipt.suggestions).toEqual([
      { label: "打开剧本撰写", href: "/screenplays/workspace" },
    ]);
  });

  it("只确认用户看到的当前计划，拒绝手工遗漏 ID、过期确认和并发单集提交", async () => {
    const pending = {
      command: "series",
      seriesAction: "confirm",
      seriesId: "series",
      budget: 40,
    };
    mocks.readSeries.mockResolvedValue({
      ...current,
      series: { ...current.series, status: "awaiting_confirmation" },
      pending,
    });
    await send("确认全剧制作");
    await send("确认全剧制作", { seriesId: "old" });
    await send("制作第1集视频，预算40积分");
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    await send("确认全剧制作", { seriesId: "series" });
    expect(mocks.series).toHaveBeenCalledExactlyOnceWith(
      "owner",
      ready,
      pending
    );
  });

  it("失败消息隔断更早的待确认报价", async () => {
    mocks.readSeries.mockResolvedValue(undefined);
    mocks.history.mockResolvedValue([
      { status: "FAILED" },
      {
        status: "COMPLETED",
        output: {
          receipt: { pending: { command: "video", budget: 20, episode: 1 } },
        },
      },
    ]);
    await send("确认");
    expect(mocks.single.mock.calls[0][2]).toMatchObject({ command: "status" });
  });

  it("资产提取只读显示方案，不建档不扣费，随后生图只提交保留 ID", async () => {
    const planned = await send("资产提取 Agent 分析一下");
    expect(planned.receipt.text).toContain("未建档");
    expect(planned.receipt.decisions).toHaveLength(2);
    expect(mocks.assetPlan).toHaveBeenCalledWith("owner", ready);
    expect(mocks.single).not.toHaveBeenCalled();

    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "资产提取 Agent 分析一下" },
        output: planned,
      },
    ]);
    await send("生成已选资产图");
    expect(mocks.single.mock.calls.at(-1)?.[2]).toMatchObject({
      command: "assets",
      assetDecisionIds: ["asset-character"],
    });
  });

  it("没有当前版本方案时主动提取并仅核价，不继承生图预算", async () => {
    mocks.readSeries.mockResolvedValue(undefined);
    const { receipt } = await send("生成资产主图，预算80积分");
    expect(receipt.decisions).toHaveLength(2);
    expect(mocks.single.mock.calls.at(-1)?.[2]).toMatchObject({
      command: "assets",
      budget: undefined,
      assetDecisionIds: ["asset-character"],
    });
  });
});

it("从当前制作副本重新提取。只有绑定计划编号的核价操作才能替换计划", async () => {
  mocks.readSeries.mockResolvedValue({
    ...current,
    series: {
      ...current.series,
      status: "awaiting_confirmation",
      assetDecisions: [],
    },
  });
  await send("确认，但是是不是资产太多了，能重新提取一下资产吗");
  expect(mocks.assetPlan).toHaveBeenCalledWith("owner", ready, ["copy"]);
  expect(mocks.series).not.toHaveBeenCalled();
  await send("重新提取资产并核价", { seriesId: "series" });
  expect(mocks.series).toHaveBeenCalledExactlyOnceWith("owner", ready, {
    command: "series",
    seriesAction: "reextract",
    seriesId: "series",
  });
  expect(mocks.single).not.toHaveBeenCalled();
});

it("原项目明确写完20集时进入独立的连续写作，不走整剧制作或单次对话", async () => {
  mocks.readRun.mockResolvedValue({
    ...ready,
    configId: "config",
    modelId: "old",
  });
  mocks.scripts.mockResolvedValue([
    { unitKey: "episode-1", currentRevision: { text: "不能删的原作结局" } },
  ]);
  mocks.createRun.mockResolvedValue({
    ...writing,
    id: "draft",
    brief: { ...brief, episodeCount: 20 },
  });
  const { receipt } = await send("可以，开始把20集全部创作完剧本吧");
  expect(mocks.chat).not.toHaveBeenCalled();
  expect(mocks.series).not.toHaveBeenCalled();
  expect(mocks.createRun).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({ episodeCount: 20 }),
    "config",
    "model",
    "op",
    "run",
    "screenplay",
    expect.stringContaining("不能删的原作结局"),
    "script"
  );
  expect(receipt.text).toContain("20 集");
});
it("主 Agent 受众检索只发送公开口径并附来源，按受众完善现有全剧保留原稿", async () => {
  mocks.readRun.mockResolvedValue({
    ...ready,
    configId: "config",
    brief: {
      ...brief,
      episodeCount: 20,
      audience: "微信视频号中老年女性，县城家庭伦理",
    },
  });
  mocks.scripts.mockResolvedValue([
    { unitKey: "episode-1", currentRevision: { text: "桂芳的旧账本" } },
  ]);
  mocks.chat.mockResolvedValue("先写夫妻家事。");
  mocks.searchConfig.mockResolvedValue({ model: "light" });
  mocks.search.mockResolvedValue({
    answer: "追看访谈",
    sources: [{ title: "调查", url: "https://example.com/study" }],
  });
  const result = await send(
    "你先搜索吧，要符合中老年人喜好，微信视频号，女频，家庭伦理，下沉剧"
  );
  expect(mocks.search).toHaveBeenCalledTimes(1);
  const query = mocks.search.mock.calls[0][1];
  expect(query).toContain("微信视频号");
  expect(query).toContain("偏好");
  expect(query).not.toMatch(/桂芳|旧账本|修表师/);
  expect(result.receipt.text).toContain("https://example.com/study");
  expect(mocks.createRun).not.toHaveBeenCalled();
  mocks.createRun.mockResolvedValue(writing);
  await send("按受众喜好完善全剧剧本");
  expect(mocks.createRun).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({ episodeCount: 20 }),
    "config",
    "model",
    "op",
    "run",
    "screenplay",
    expect.stringContaining("桂芳的旧账本"),
    "script"
  );
});
it("主 Agent 面向视频号家庭剧先独立检索再制定规划，素材和故事不进入搜索", async () => {
  const { nextSerialStep } =
    await import("@/services/agents/serial-screenplay");
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 2,
    audience: "微信视频号中老年女频家庭伦理",
    seconds: 70,
    aspectRatio: "9:16" as const,
    style: "真人",
  };
  mocks.searchConfig.mockResolvedValue({ model: "light" });
  mocks.search.mockResolvedValue({
    answer: "调研和采访",
    toolCalls: 2,
    sources: [{ title: "协会", url: "https://example.com/study" }],
  });
  mocks.chat.mockResolvedValue("第1集 互相瞒着\n第2集 和好");
  const empty = { drafts: [], pending: [], reports: [], plan: "" };
  const researched = await nextSerialStep(model, context, "两人争吵", empty);
  expect(mocks.search).toHaveBeenCalledTimes(1);
  expect(mocks.search.mock.calls[0][1]).not.toMatch(/争吵|修表师/);
  expect(mocks.chat).not.toHaveBeenCalled();
  await nextSerialStep(model, context, "两人争吵", researched);
  expect(mocks.chat.mock.calls[0][0][1].content).toContain("调研和采访");
  expect(mocks.chat.mock.calls[0][0][1].content).toContain(
    "wechat-older-women-family"
  );
  await nextSerialStep(
    model,
    { ...context, requirements: "不联网搜索" },
    "两人争吵",
    empty
  );
  expect(mocks.search).toHaveBeenCalledTimes(1);
});
it("作者最后一次明确的联网选择优先，未启用搜索时不虚构来源", async () => {
  const { audienceSearchMode } = await import("@/services/creation-audience");
  expect(audienceSearchMode("先搜索\n不要联网")).toBe("off");
  expect(audienceSearchMode("先不要搜索\n请重新联网搜索偏好")).toBe("required");
  const { nextSerialStep } =
    await import("@/services/agents/serial-screenplay");
  const args = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 2,
    seconds: 75,
    style: "真人",
    aspectRatio: "9:16" as const,
    audience: "微信视频号中老年女频家庭伦理",
  };
  const state = { drafts: [], pending: [], reports: [], plan: "" };
  mocks.searchConfig.mockResolvedValue(null);
  mocks.chat.mockResolvedValue("第1集 互相瞒着\n第2集 和好");
  const plan = await nextSerialStep(args, context, "资料", state);
  expect(plan.plan).toContain("和好");
  expect(mocks.search).not.toHaveBeenCalled();
  await expect(
    nextSerialStep(
      args,
      { ...context, requirements: "先搜索受众偏好" },
      "资料",
      state
    )
  ).rejects.toThrow("启用并测试");
});
it("已完成的独立候选查进度不进入视频制作", async () => {
  mocks.readSeries.mockResolvedValue(undefined);
  mocks.readRun.mockResolvedValue({
    ...ready,
    serialProgress: "20 集已完成审读",
    workflow: "screenplay",
  });
  const result = await send("查看进度");
  expect(result.receipt.text).toContain("20 集已完成审读");
  expect(mocks.single).not.toHaveBeenCalled();
  expect(mocks.series).not.toHaveBeenCalled();
});

it("审读漏报原话时也退回重排，未改好不进入下一轮，保留相邻集", async () => {
  const { nextSerialStep } =
    await import("@/services/agents/serial-screenplay");
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 2,
    seconds: 75,
    style: "真人",
    audience: "家庭",
    aspectRatio: "9:16" as const,
  };
  const drafts = [1, 2].map((episode) => ({
    episode,
    title: "家门",
    text:
      "内景 厨房 日\n△母亲先盛好第" +
      episode +
      "碗饭，放到桌上。\n母亲：今天留下吃饭吧。",
  }));
  const raw = {
    items: drafts.map((d) => ({
      episode: d.episode,
      quote: "母亲：今天留下吃饭吧。",
      verdict: "母亲主动留下儿媳",
      fix: "",
    })),
  };
  mocks.chat.mockResolvedValueOnce(JSON.stringify(raw));
  const next = await nextSerialStep(model, context, "", {
    plan: "第1集 进门\n第2集 吃饭\n【原话2】母亲：坐下吧。",
    drafts,
    pending: [],
    reports: [],
  });
  expect(next.pending).toHaveLength(1);
  expect(next.pending[0].episode).toBe(2);
  const revision =
    "第2集《家门》\n内景 厨房 日\n△母亲把那碗饭摆到儿媳身边。\n母亲：坐下吧。";
  mocks.chat.mockResolvedValueOnce(revision.replace("坐下吧", "别走"));
  await expect(nextSerialStep(model, context, "", next)).rejects.toThrow(
    "原话"
  );
  mocks.chat.mockResolvedValueOnce(revision);
  const fixed = await nextSerialStep(model, context, "", next);
  expect(fixed.pending).toEqual([]);
  expect(fixed.drafts[0]).toEqual(drafts[0]);
  expect(fixed.drafts[1].text).toContain("母亲：坐下吧。");
  expect(
    JSON.parse(mocks.chat.mock.calls.at(-1)![0][1].content).context[0]
      .previousEnding
  ).toContain("母亲：今天留下吃饭吧。");
});
it("反复返修由主 Agent 核实前后集和受众意见，不能清空编审问题或代替复审", async () => {
  const { nextSerialStep, serialProgress } =
    await import("@/services/agents/serial-screenplay");
  const { stableHash } = await import("@/lib/stable-hash");
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 2,
    seconds: 75,
    style: "真人",
    audience: "家庭",
    aspectRatio: "9:16" as const,
  };
  const drafts = [1, 2].map((episode) => ({
    episode,
    title: "家门",
    text:
      "内景 厨房 日\n△母亲先盛好第" +
      episode +
      "碗饭，放到桌上。\n母亲：今天留下吃饭吧。",
  }));
  const items = drafts.map((d) => ({
    episode: d.episode,
    quote: "母亲：今天留下吃饭吧。",
    verdict: "儿媳没有选择",
    fix: d.episode === 1 ? "留下吃饭时给儿媳一个选择。" : "",
  }));
  const state = {
    drafts,
    plan: "第1集 进门\n第2集 吃饭",
    reports: [
      { digest: "older", items },
      { digest: stableHash(drafts), items },
    ],
    pending: items.slice(0, 1),
  };
  expect(serialProgress(state, 2)).toContain("主 Agent");
  mocks.chat.mockResolvedValueOnce("保住留饭的动作，让儿媳自己决定留下。");
  const next = await nextSerialStep(model, context, "", state);
  const evidence = [{ episode: 2, line: 3, quote: "母亲：今天留下吃饭吧。" }];
  expect(
    JSON.parse(mocks.chat.mock.calls.at(-1)![0][1].content).crossEpisodeMatches
  ).toEqual(evidence);
  expect(next.drafts).toEqual(drafts);
  expect(next.pending).toEqual(state.pending);
  expect(next.reports).toEqual(state.reports);
  mocks.chat.mockResolvedValueOnce(
    "第1集《家门》\n内景 厨房 日\n△母亲把饭摆到儿媳身边。\n母亲：坐下吧。\n儿媳：我陪您吃。"
  );
  const revised = await nextSerialStep(model, context, "", next);
  expect(
    JSON.parse(mocks.chat.mock.calls.at(-1)![0][1].content).crossEpisodeMatches
  ).toEqual(evidence);
  expect(mocks.chat.mock.calls.at(-1)![0][1].content).toContain(
    "保住留饭的动作"
  );
  expect(revised.drafts[0].text).toContain("我陪您吃");
  expect(serialProgress(revised, 2)).toContain("复审");
});

it("长剧分组独立审读同一份全剧，拒绝漏维及重复维度", async () => {
  const { rateSerialDrafts } =
    await import("@/services/agents/serial-screenplay");
  const { readSerialRatings } = await import("@/lib/serial-screenplay");
  const context = {
    ...brief,
    episodeCount: 20,
    seconds: 75,
    style: "真人",
    audience: "家庭",
    aspectRatio: "9:16" as const,
  };
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const drafts = Array.from({ length: 20 }, (_, i) => ({
    episode: i + 1,
    title: "家门",
    text: "内景 客厅 日\n△母亲放下第" + (i + 1) + "只碗。\n母亲：坐下吧。",
  }));
  const score = () => rateSerialDrafts(model, context, drafts);
  for (const mode of ["complete", "missing", "duplicate"]) {
    for (let i = 0; i < 3; i++) {
      mocks.chat.mockImplementationOnce(async (messages) => {
        expect(messages[0].content).toContain("drama-story-doctor");
        const data = JSON.parse(messages[1].content);
        expect(data.drafts).toHaveLength(20);
        expect(data.drafts[19].lines[1]).toEqual([2, "△母亲放下第20只碗。"]);
        const keys = Object.keys(data.rules);
        if (i === 1 && mode === "missing") keys.pop();
        if (i === 1 && mode === "duplicate") keys[1] = keys[0];
        return JSON.stringify({
          ratings: keys.map((key) => ({
            key,
            episode: 1,
            line: 2,
            related: { episode: 20, line: 2 },
            score: 9,
            reason: "母亲主动摆碗，承接前文。",
            improve: "",
          })),
        });
      });
    }
    if (mode !== "complete") mocks.chat.mockResolvedValueOnce('{"ratings":[]}');
    if (mode === "complete") {
      const ratings = readSerialRatings(await score(), drafts);
      expect(new Set(ratings.map((r) => r.key)).size).toBe(10);
      expect(ratings.every((r) => r.quote === "△母亲放下第1只碗。")).toBe(true);
    } else {
      await expect(score()).rejects.toThrow("分组缺少指定维度");
    }
  }
});

it("连写指令同时包含检索、受众和复审时保留整条委托，只启动独立剧本", async () => {
  mocks.readRun.mockResolvedValue({ ...ready, configId: "config" });
  mocks.scripts.mockResolvedValue([]);
  mocks.createRun.mockResolvedValue(writing);
  const author =
    "先搜索受众偏好，完成20集的剧本创作，微信视频号，中老年女频，家庭伦理，下沉剧，写完后复审";
  const { receipt } = await send(author);
  expect(receipt.text).toContain("20 集");
  expect(mocks.createRun).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({
      episodeCount: 20,
      audience: expect.stringContaining("下沉"),
      requirements: expect.stringContaining("先搜索受众偏好"),
    }),
    "config",
    "model",
    "op",
    "run",
    "screenplay",
    expect.stringContaining(author),
    "script"
  );
  expect(mocks.series).not.toHaveBeenCalled();
  expect(mocks.single).not.toHaveBeenCalled();
});

it.each(["漏分", "关联行越界", "低分缺修法"])(
  "长剧评分%s只重试问题组，保留有效组的低分",
  async (issue) => {
    const { rateSerialDrafts } =
      await import("@/services/agents/serial-screenplay");
    const { readSerialRatings } = await import("@/lib/serial-screenplay");
    const drafts = Array.from({ length: 20 }, (_, i) => ({
      episode: i + 1,
      title: "回家",
      text: "内景 厨房 日\n△母亲放下碗。\n母亲：几点了？",
    }));
    const groups: string[][] = [];
    mocks.chat.mockImplementation(async (messages) => {
      const keys = Object.keys(JSON.parse(messages[1].content).rules);
      groups.push(keys);
      return JSON.stringify({
        ratings: keys.map((key) => {
          const invalid = key === "rhythm" && groups.length <= 3;
          return {
            key,
            line: 2,
            episode: 20,
            score: invalid && issue === "漏分" ? undefined : 7,
            reason: "人物动机和选择之间缺少必要铺垫。",
            improve:
              invalid && issue === "低分缺修法" ? "" : "补上母亲不肯吃的原因。",
            related: {
              episode: 1,
              line: invalid && issue === "关联行越界" ? 88 : 2,
            },
          };
        }),
      });
    });
    const raw = await rateSerialDrafts(
      { userId: "owner", configId: "config", modelId: "model" },
      {
        ...brief,
        episodeCount: 20,
        seconds: 75,
        audience: "家庭",
        style: "都市",
        aspectRatio: "9:16",
      },
      drafts
    );
    expect(groups).toHaveLength(4);
    expect(groups.at(-1)).toContain("rhythm");
    expect(readSerialRatings(raw, drafts).every((r) => r.score === 7)).toBe(
      true
    );
  }
);

it("非家庭题材的连续创作不套用婆媳家庭冲突", async () => {
  const { writeSerialBatch } =
    await import("@/services/agents/serial-screenplay");
  mocks.chat.mockResolvedValue("分集写作");
  await writeSerialBatch(
    { userId: "owner", configId: "config", modelId: "model" },
    "太空探险",
    [1],
    ""
  );
  expect(mocks.chat.mock.calls[0][0][1].content).not.toContain("婆媳");
});

it("首次盲评低于目标，主 Agent 可按完整原文定位真正要返修的铺垫集，原分与引文不变", async () => {
  const { nextSerialStep, serialProgress } =
    await import("@/services/agents/serial-screenplay");
  const { stableHash } = await import("@/lib/stable-hash");
  const { QUALITY_RULES } = await import("@/lib/screenplay/quality-review");
  const drafts = [1, 2].map((episode) => ({
    episode,
    title: "回家",
    text: "内景 家中 日\n△母亲摆好第" + episode + "只碗。\n母亲：留下吃饭吧。",
  }));
  const items = drafts.map((d) => ({
    episode: d.episode,
    quote: "母亲：留下吃饭吧。",
    verdict: "母亲主动挽留。",
    fix: "",
  }));
  const context = {
    ...brief,
    episodeCount: 2,
    seconds: 75,
    audience: "家庭",
    style: "都市",
    aspectRatio: "9:16" as const,
  };
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const state = {
    plan: "第1集 吃饭\n第2集 回家",
    pending: [],
    drafts,
    reports: [{ digest: stableHash(drafts), items }],
  };
  const ratings = Object.keys(QUALITY_RULES).map((key) => ({
    key,
    episode: 2,
    line: 2,
    score: key === "rhythm" ? 7 : 9,
    reason: "两次摆碗没有变化。",
    improve: "第二集增加收据。",
  }));
  mocks.chat.mockResolvedValueOnce(JSON.stringify({ ratings }));
  const scored = await nextSerialStep(model, context, "", state);
  expect(serialProgress(scored, 2)).toContain("主 Agent");
  const response = {
    instructions: "前集先埋下不愿意留下的原因。",
    revisions: [{ episode: 1, line: 2, fix: "让她第一次摆碗时遭到拒绝。" }],
  };
  for (const revisions of [
    [],
    [{ ...response.revisions[0], episode: 3 }],
    [{ ...response.revisions[0], line: 99 }],
    response.revisions.concat(response.revisions),
  ]) {
    mocks.chat.mockResolvedValueOnce(
      JSON.stringify({ ...response, revisions })
    );
    await expect(nextSerialStep(model, context, "", scored)).rejects.toThrow(
      "返修定位"
    );
  }
  mocks.chat.mockResolvedValueOnce(JSON.stringify(response));
  const next = await nextSerialStep(model, context, "", scored);
  expect(next.reports).toEqual(scored.reports);
  expect(next.drafts).toEqual(drafts);
  expect(next.pending).toMatchObject([
    { episode: 1, quote: "△母亲摆好第1只碗。", fix: response.revisions[0].fix },
  ]);
  expect(
    JSON.parse(mocks.chat.mock.calls.at(-1)![0][1].content).drafts[0].lines[1]
  ).toEqual([2, "△母亲摆好第1只碗。"]);
  expect(serialProgress(next, 2)).toContain("第 1 集");
  mocks.chat.mockResolvedValueOnce(
    JSON.stringify({
      edits: [{ episode: 1, line: 2, text: "△母亲摆碗，儿子把碗推回去。" }],
    })
  );
  const edited = await nextSerialStep(model, context, "", next);
  expect(edited.drafts[0].text).toContain("儿子把碗推回去");
  expect(edited.drafts[1]).toEqual(drafts[1]);
});

it("长剧分组审读的中断可从同一稿恢复，缺组重试不丢有效分", async () => {
  const { nextSerialStep, serialProgress } =
    await import("@/services/agents/serial-screenplay");
  const { stableHash } = await import("@/lib/stable-hash");
  const drafts = Array.from({ length: 12 }, (_, i) => ({
    episode: i + 1,
    title: "回家",
    text: "内景 家中 日\n△母亲摆好第" + (i + 1) + "只碗。\n母亲：留下吃饭吧。",
  }));
  const items = drafts.map((d) => ({
    episode: d.episode,
    quote: "母亲：留下吃饭吧。",
    verdict: "母亲主动挽留。",
    fix: "",
  }));
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 12,
    seconds: 75,
    audience: "家庭",
    style: "都市",
    aspectRatio: "9:16" as const,
  };
  const state = {
    plan: "分集",
    pending: [],
    drafts,
    reports: [{ digest: stableHash(drafts), items }],
  };
  const calls: string[][] = [];
  let fail = true;
  mocks.chat.mockImplementation(async (messages) => {
    const keys = Object.keys(JSON.parse(messages[1].content).rules);
    calls.push(keys);
    if (fail && keys.includes("rhythm")) throw Error("断线");
    return JSON.stringify({
      ratings: keys.map((key) => ({
        key,
        episode: 2,
        line: 2,
        related: { episode: 1, line: 2 },
        score: fail ? 8 : 9,
        reason: "人物选择还需铺垫。",
        improve: "前集补上单独吃饭的原因。",
      })),
    });
  });
  const partial = await nextSerialStep(model, context, "", state);
  expect(calls).toHaveLength(3);
  expect(serialProgress(partial, 12)).toContain("6/10");
  expect(partial.reports).toEqual(state.reports);
  fail = false;
  const next = await nextSerialStep(
    model,
    context,
    "",
    JSON.parse(JSON.stringify(partial))
  );
  expect(calls).toHaveLength(4);
  expect(calls.at(-1)).toContain("rhythm");
  expect(next.reports[0].ratings?.filter((r) => r.score === 8)).toHaveLength(6);
  const changed = drafts.map((d) => ({ ...d, text: d.text + "\n△灯熄灭。" }));
  await nextSerialStep(model, context, "", {
    ...partial,
    drafts: changed,
    reports: [{ digest: stableHash(changed), items }],
  });
  expect(calls).toHaveLength(7);
});

it("返修不得把整剧回滚成已审过的旧稿后再盲评", async () => {
  const { nextSerialStep } =
    await import("@/services/agents/serial-screenplay");
  const { stableHash } = await import("@/lib/stable-hash");
  const drafts = [1, 2].map((episode) => ({
    episode,
    title: "回家",
    text: "内景 家中 日\n△母亲摆好第" + episode + "只碗。\n母亲：留下吃饭吧。",
  }));
  const earlier = [
    { ...drafts[0], text: drafts[0].text.replace("摆好", "摔碎") },
    drafts[1],
  ];
  const items = drafts.map((d) => ({
    episode: d.episode,
    quote: "母亲：留下吃饭吧。",
    verdict: "母亲主动挽留。",
    fix: d.episode === 1 ? "改变人物动作。" : "",
  }));
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 2,
    seconds: 75,
    audience: "家庭",
    style: "都市",
    aspectRatio: "9:16" as const,
  };
  const state = {
    plan: "分集",
    pending: items.slice(0, 1),
    drafts,
    reports: [
      { digest: stableHash(earlier), items },
      { digest: stableHash(drafts), items },
    ],
    repairGuidance: {
      digest: stableHash(drafts),
      instructions: "换一个行动。",
    },
  };
  mocks.chat.mockResolvedValueOnce("第1集《回家》\n" + earlier[0].text);
  await expect(nextSerialStep(model, context, "", state)).rejects.toThrow(
    "已审过"
  );
});

it("返修中的动作和对白粘连要定位集次与说话人，不能误报指定原话丢失", async () => {
  const { nextSerialStep } =
    await import("@/services/agents/serial-screenplay");
  const drafts = [1, 2].map((episode) => ({
    episode,
    title: "家人",
    text: "内景 家中 日\n△母亲摆好第" + episode + "只碗。\n母亲：吃饭。",
  }));
  const pending = [
    {
      episode: 2,
      quote: "母亲：吃饭。",
      verdict: "母亲主动挽留。",
      fix: "加一次对话。",
    },
  ];
  const model = { userId: "owner", configId: "cfg", modelId: "model" };
  const context = {
    ...brief,
    episodeCount: 2,
    seconds: 75,
    audience: "家庭",
    style: "都市",
    aspectRatio: "9:16" as const,
  };
  mocks.chat.mockResolvedValueOnce(
    JSON.stringify({
      edits: [{ episode: 2, line: 2, text: "△母亲摔下筷子。母亲：回来。" }],
    })
  );
  await expect(
    nextSerialStep(model, context, "", {
      plan: "全剧",
      drafts,
      pending,
      reports: [],
    })
  ).rejects.toThrow(/第 2 集.*母亲.*另起/);
});
