import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import type { DirectorSession } from "@/lib/director";

const mocks = vi.hoisted(() => ({
  turn: vi.fn(),
  history: vi.fn(),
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
  assetPlan: vi.fn(),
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
      findMany: mocks.history,
      findFirst: async () => null,
    },
    userAIConfig: {
      findFirst: async () => ({ id: "config", selectedModel: "model" }),
    },
    writingArtifact: { findMany: mocks.scripts },
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "model" }),
}));
vi.mock("@/services/ai", () => ({ chatCompletion: mocks.chat }));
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
import { runCreationTurn } from "@/services/creation-conversation";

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
  mocks.write.mockResolvedValue({ count: 1 });
  mocks.readRun.mockResolvedValue(ready);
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
  it("重写前只要方案时只做导演分析，不创建任何任务", async () => {
    const turn = await send("重新创作整部剧本，保留人物关系，先给我执行计划");
    expect(turn.receipt.text).toContain("仅列方案");
    expect(turn.director?.dispatch?.focus).toBe("G5");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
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
