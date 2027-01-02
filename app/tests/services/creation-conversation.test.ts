import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import type { DirectorSession } from "@/lib/director";
import { TruncatedOutputError } from "@/services/ai/errors";

const mocks = vi.hoisted(() => ({
  turn: vi.fn(),
  history: vi.fn(),
  projectRows: vi.fn(),
  reports: vi.fn(),
  reportEvents: vi.fn(),
  workspace: vi.fn(),
  write: vi.fn(),
  scripts: vi.fn(),
  episodeKeys: vi.fn(),
  readRun: vi.fn(),
  createRun: vi.fn(),
  retry: vi.fn(),
  brief: vi.fn(),
  series: vi.fn(),
  readSeries: vi.fn(),
  single: vi.fn(),
  chat: vi.fn(),
  decision: vi.fn(),
  goal: vi.fn(),
  resolveConfig: vi.fn(),
  searchConfig: vi.fn(),
  search: vi.fn(),
  assetPlan: vi.fn(),
  assets: vi.fn(),
  variants: vi.fn(),
  plans: vi.fn(),
  readWritingWorkspace: vi.fn(),
  startWritingJob: vi.fn(),
  confirmWritingRequirements: vi.fn(),
  unknownGate: vi.fn(),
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
      target: {
        message: string;
        episode?: number;
        focus?: import("@/lib/director-stages").Gate;
      }
    ) => ({
      report:
        mocks.unknownGate() ??
        orchestrate({
          scope: "thread",
          scopeId: "run",
          title: "修表师",
          message: target.message,
          focus: target.focus,
          episode: target.episode,
        }),
    }),
  };
});
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: mocks.reportEvents,
    systemConfig: { findMany: async () => [] },
    generationTask: {
      updateMany: mocks.write,
      findUniqueOrThrow: mocks.turn,
      findMany: (query: {
        where: { AND?: { input?: { equals?: string } }[] };
      }) =>
        query.where.AND?.some((c) => c.input?.equals === "creation_agent")
          ? mocks.projectRows(query)
          : query.where.AND?.some(
                (c) => c.input?.equals === "creation_director_report"
              )
            ? mocks.reports(query)
            : mocks.history(query),
      findFirst: async () => null,
    },
    userAIConfig: {
      findFirst: async () => ({ id: "config", selectedModel: "model" }),
    },
    project: { findMany: async () => [] },
    timedStoryboardRevision: {
      findFirst: async () => null,
      findMany: async () => [],
    },
    writingUnit: { findMany: mocks.episodeKeys },
    writingArtifact: { findMany: mocks.scripts },
    writingWorkspace: { findFirst: mocks.workspace },
    libraryAssetVariant: { findMany: mocks.variants },
    libraryAssetPlan: { findMany: mocks.plans },
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: mocks.resolveConfig,
}));
vi.mock("@/services/ai", () => ({
  chatCompletion: (messages: unknown, options: { maxTokens?: number }) =>
    (messages as { content: string }[])[0].content.includes(
      "只登记本条作者消息"
    )
      ? mocks.goal()
      : (messages as { content: string }[])[0].content.includes(
            "你是这部作品的总导演。理解作者本轮"
          )
        ? mocks.decision(messages, options)
        : mocks.chat(messages, options),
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
  creationAssets: mocks.assets,
}));
vi.mock("@/services/assistant-execution/store", () => ({}));
vi.mock("@/services/screenplay/store", () => ({
  readWritingWorkspace: mocks.readWritingWorkspace,
  writingWorkflowSnapshot: (draft: unknown) => draft,
  writingFullyReviewed: (s: { status: string }) => s.status === "completed",
  startWritingJob: mocks.startWritingJob,
  confirmWritingRequirements: mocks.confirmWritingRequirements,
}));
import {
  creationConversationTaskHasStartedProduction,
  readCreationConversation,
  runCreationTurn,
  stopDisabledCreationConversationTasks,
  sweepCreationConversation,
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

function writingGoal() {
  mocks.goal.mockResolvedValue(
    JSON.stringify({
      mode: "execute",
      scope: "writing",
      doneWhen: "获得写作任务或决定卡",
    })
  );
}
function classify(intent: string, fields = {}) {
  mocks.decision.mockResolvedValueOnce(
    JSON.stringify({ intent, confidence: 0.99, ...fields })
  );
}
async function send(message: string, extra = {}, expected = "COMPLETED") {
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
  expect(data.status).toBe(expected);
  return data.output as {
    receipt: CreationReceipt;
    goal?: CreationIntent;
    director?: DirectorSession;
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.goal.mockResolvedValue(
    JSON.stringify({
      mode: "discuss",
      scope: "other",
      doneWhen: "回答作者问题",
    })
  );
  mocks.decision.mockResolvedValue('{"intent":"discussion","confidence":0.99}');
  mocks.episodeKeys.mockResolvedValue([{ order: 1, key: "episode-1" }]);
  mocks.scripts.mockResolvedValue([]);
  mocks.assets.mockResolvedValue([]);
  mocks.variants.mockResolvedValue([]);
  mocks.plans.mockResolvedValue([]);
  mocks.history.mockResolvedValue([]);
  mocks.reports.mockResolvedValue([]);
  mocks.reportEvents.mockResolvedValue([]);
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
        method: "image",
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
        method: "track",
        assetId: "asset-prop",
        kind: "prop",
        name: "纸杯",
        selected: true,
        score: 0,
        occurrences: 1,
        shots: ["1-2"],
        reason: "一次性普通物件",
      },
    ],
    selectedAssetIds: ["asset-character"],
  });
  mocks.readWritingWorkspace.mockResolvedValue(null);
  mocks.startWritingJob.mockResolvedValue({});
});

describe("主 Agent 对话衔接", () => {
  it("总开关关闭时只结束尚未启动生产的对话", () => {
    expect(
      creationConversationTaskHasStartedProduction({
        receipt: { text: "尚未提交" },
      })
    ).toBe(false);
    for (const field of ["executionId", "exportTaskId", "deliveryId"] as const)
      expect(
        creationConversationTaskHasStartedProduction({
          receipt: { text: "已提交", [field]: "task-1" },
        })
      ).toBe(true);
  });

  const reference =
    "我想创作一个微信视频号中老年女频家庭伦理下沉剧，你可以搜索最火的，\n" +
    "### 场1-1\n出场人物：林桂芳、赵强\n林桂芳：这是我的房子，你也要赶我走？\n" +
    "△ 雨水顺着箱子滴下来。\n".repeat(100) +
    "刚刚给你的这个拍成的第一集，比较火，你可以学习经验";
  const truncated = (requestedMaxTokens: number) =>
    new TruncatedOutputError({
      finishReason: "length",
      requestedMaxTokens,
      partialContent: "残缺内容，确认制作",
    });

  describe("逐集审读后的对话确认", () => {
    const reviewed = {
      ...ready,
      workflow: "screenplay",
      writingWorkspaceId: "workspace",
      writingVersion: 31,
      requirementsState: "confirm",
      serialProgress: "10 集重组稿已完成逐集审读，待作者确认。",
      serialReview: { total: 90, ratings: [], items: [], sources: [] },
    };
    const idea = {
      kind: "idea",
      revisionId: "idea-rev",
      projectionStatus: "current",
      contentHash: "h",
      dependenciesHash: "d",
    };
    const workspace = {
      id: "workspace",
      version: 31,
      budgetLimit: 300,
      activeJob: null,
      requirementsBaseline: null,
      artifacts: [idea],
      jobs: [],
    };
    beforeEach(() => {
      vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
      mocks.readRun.mockResolvedValue(reviewed);
      mocks.decision.mockResolvedValue(
        '{"intent":"confirm_requirements","confidence":0.99}'
      );
      mocks.readWritingWorkspace.mockResolvedValue(workspace);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it.each(["确认", "确认并继续", "我已经确认了。"])(
      "“%s”只提交同版故事需求审核",
      async (message) => {
        const { receipt } = await send(message);
        expect(receipt.text).toContain("正在审核故事需求");
        expect(receipt.href).toBe("/screenplays/workspace?stage=requirements");
        expect(mocks.startWritingJob).toHaveBeenCalledWith(
          "owner",
          "workspace",
          expect.objectContaining({
            action: "review",
            artifactKind: "idea",
            unitKey: "global",
            expectedVersion: 31,
            confirmRequirements: true,
          })
        );
        expect(mocks.decision).toHaveBeenCalledTimes(1);
        expect(mocks.createRun).not.toHaveBeenCalled();
        expect(mocks.series).not.toHaveBeenCalled();
      }
    );

    it("同版审核已通过时直接确认，不再重复审核", async () => {
      mocks.readWritingWorkspace.mockResolvedValue({
        ...workspace,
        artifacts: [
          {
            ...idea,
            review: { status: "pass", contentHash: "h", dependenciesHash: "d" },
          },
        ],
      });
      await send("确认");
      expect(mocks.confirmWritingRequirements).toHaveBeenCalledWith(
        "owner",
        "workspace",
        { expectedVersion: 31, revisionId: "idea-rev" }
      );
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
    });

    it("剧本还没交接制作时，不用空项目生成 0/0 集成片计划", async () => {
      mocks.readRun.mockResolvedValue({
        ...reviewed,
        completedEpisodes: 10,
        result: { episodes: [], screenplayId: "workspace" },
      });
      classify("production");
      const { receipt } = await send("规划全剧成片，每集一个 MP4");
      expect(receipt.text).toContain("已保存 10 集正文");
      expect(receipt.text).not.toContain("0/0");
      expect(mocks.series).not.toHaveBeenCalled();
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
    });

    it("旧会话里的待确认和零集回执不会继续误导已确认的作者", async () => {
      mocks.readRun.mockResolvedValue({
        ...reviewed,
        result: undefined,
        requirementsState: "confirmed",
        serialProgress: "故事需求基准已经确认。",
      });
      mocks.history.mockResolvedValue([
        {
          id: "old-confirm",
          status: "COMPLETED",
          input: { requestId: "one", message: "确认" },
          output: {
            runId: "run",
            screenplayIntent: "continue_screenplay",
            receipt: {
              text: reviewed.serialProgress + " 已保存 10/10 集正文。",
            },
          },
        },
        {
          id: "old-plan",
          status: "COMPLETED",
          input: { requestId: "two", message: "规划全剧成片" },
          output: {
            runId: "run",
            receipt: { text: "0/0 集", series: { total: 0 } },
          },
        },
      ]);
      const { turns } = await readCreationConversation("owner", "run");
      expect(turns.at(-1)?.receipt?.text).toContain("基准已经确认");
      expect(turns[0].receipt?.text).not.toContain("0/0");
      expect(mocks.write).not.toHaveBeenCalled();
    });

    it("节拍接续到正文后只折叠已处理的同版汇报，保留新失败和未核实的同文提示", async () => {
      mocks.readRun.mockResolvedValue({
        ...ready,
        workflow: "screenplay",
        writingWorkspaceId: "workspace",
        writingVersion: 90,
        result: {
          screenplayId: "workspace",
          storyboardId: "screenplay:workspace",
          episodes: [],
          assetIds: [],
        },
      });
      const job = {
        id: "script",
        action: "script",
        artifactKind: "script",
        unitKey: "e1",
        status: "FAILED_CONTENT",
        error: "第八场引文未对齐",
      };
      mocks.readWritingWorkspace.mockResolvedValue({
        ...workspace,
        version: 90,
        units: [{ key: "e1", order: 1, unitType: "episode" }],
        settings: { specification: { medium: "short_drama", episodeCount: 1 } },
        jobs: [job],
      });
      const prompt = "节拍的“故事完整性”缺少依据。请打开本版审核查看详情。";
      const failure = "正文任务已暂停。" + job.error;
      const report = (id: string, text: string) => ({
        createdAt: new Date(),
        input: {
          kind: "creation_director_report",
          requestId: "director-wake:" + id,
        },
        output: { runId: "run", receipt: { text } },
      });
      const rows = [
        report("handled", prompt),
        report("pending", prompt),
        report("foreign", prompt),
        report("recovered", failure),
        report("failed", failure),
      ];
      mocks.reports.mockResolvedValue(rows);
      const event = {
        id: "handled",
        message: prompt,
        jobId: "beats",
        artifactKind: "beats",
        action: "review",
        status: "SUCCEEDED",
        nextAction: "script",
      };
      mocks.reportEvents.mockResolvedValue([
        event,
        { ...event, id: "pending", nextAction: null },
        {
          ...job,
          id: "recovered",
          message: failure,
          jobId: "prior-script",
          nextAction: "script",
        },
        { ...job, id: "failed", message: failure, jobId: job.id },
      ]);
      const { turns } = await readCreationConversation("owner", "run");
      expect(turns.map((t) => t.id)).toEqual([
        "director-wake:pending",
        "director-wake:foreign",
        "director-wake:failed",
      ]);
      expect(turns.at(-1)?.receipt?.text).toBe(failure);
      expect(rows).toHaveLength(5);
      expect(mocks.write).not.toHaveBeenCalled();
    });

    it.each(["", "情绪与爽点"])(
      "正文复审结论不明确时单独说明待核对内容，保留补评和失败重试入口 %#",
      async (missing) => {
        const names = ["前次修订与必保设定", ...(missing ? [missing] : [])];
        mocks.readRun.mockResolvedValue({
          ...ready,
          workflow: "screenplay",
          writingWorkspaceId: workspace.id,
          writingVersion: workspace.version,
          result: {
            screenplayId: workspace.id,
            storyboardId: "screenplay:" + workspace.id,
            episodes: [],
            assetIds: [],
          },
        });
        const job = {
          id: "check-script",
          action: "review",
          artifactKind: "script",
          targetRevisionId: "script-2",
          unitKey: "e1",
          status: "SUCCEEDED",
        };
        const source = { contentHash: "h", dependenciesHash: "d" };
        const binding = {
          revisionId: job.targetRevisionId,
          reviewId: "report",
          jobId: job.id,
        };
        const supplement = { ...binding, dimensions: names, requiredBudget: 3 };
        const script = {
          ...source,
          kind: "script",
          unitKey: job.unitKey,
          text: "1-1 内 日 店里\n△姐姐交还旧表。",
          revisionId: binding.revisionId,
          projectionStatus: "current",
          content: {},
          review: {
            ...source,
            id: binding.reviewId,
            status: "unknown",
            dimensions: [],
            issues: [
              {
                followUp: "production",
                message: "拍摄时确认手位",
                proposedChange: "协调道具交接。",
              },
            ],
          },
        };
        const draft = {
          ...workspace,
          jobs: [job],
          origin: "creation_agent",
          runMode: "auto",
          status: "needs_review",
          budgetUsed: 2,
          requirementsBaseline: { revisionId: idea.revisionId },
          settings: {
            configId: "config",
            modelId: "model",
            specification: { medium: "short_drama", episodeCount: 1 },
          },
          units: [{ key: job.unitKey, order: 1, unitType: "episode" }],
          artifacts: [
            idea,
            ...["skeleton", "plan", "outline", "beats"].map((kind) => ({
              ...script,
              kind,
              revisionId: kind,
              unitKey: ["skeleton", "plan"].includes(kind)
                ? "global"
                : job.unitKey,
              review: { ...source, status: "pass" },
            })),
            script,
          ],
        };
        const read = async (state: object) => {
          mocks.readWritingWorkspace.mockResolvedValue({ ...draft, ...state });
          return (await readCreationConversation("owner", "run"))
            .writingNotice!;
        };
        const card = await read({ directorScriptSupplement: supplement });
        expect(card.request).toMatchObject({ action: "resume", ...binding });
        expect(card.text).toContain("前次修订与必保设定");
        expect(card.text).toContain("没有列出");
        expect(card.text.includes("缺少可定位的原文依据")).toBe(!!missing);
        if (missing)
          expect(card.text).toContain(missing + "缺少可定位的原文依据");
        expect(card.issues?.[0].label).toBe("制作时核对");
        // A-159、A-160 有正文时先给成果，停下时带中文原因。
        const stop = { code: "evidence_missing", stage: "script", at: "" };
        const stopped = await read({
          directorScriptSupplement: supplement,
          jobs: [{ ...job, stop }],
        });
        expect(stopped.saved).toEqual({
          text: "已写好 1/1 集正文",
          link: "看正文",
          href: "/screenplays/workspace?stage=script",
        });
        expect(stopped.stopReason).toBe("正文，检查结果没说清是哪一处");
        expect(stopped.request).toEqual(card.request);
        // 作者改过稿后，旧的停下原因不再显示。
        const edited = await read({
          directorScriptSupplement: supplement,
          status: "paused",
          jobs: [{ ...job, stop }],
        });
        expect(edited.stopReason).toBeUndefined();
        const drafted = await read({
          directorScriptSupplement: undefined,
          artifacts: draft.artifacts.filter(
            (a) => !["beats", "script"].includes((a as { kind: string }).kind)
          ),
        });
        expect(drafted.saved).toMatchObject({
          text: "已写好骨架与人物、全剧规划、分集大纲",
          link: "查看已写内容",
        });
        const active = {
          ...job,
          id: "supplement",
          status: "PROCESSING",
          scriptSupplement: true,
          scriptSupplementDimensions: names,
        };
        const waiting = await read({ activeJob: active, jobs: [active, job] });
        expect(waiting.running).toBe(true);
        expect(waiting.text).toContain("前次修订与必保设定");
        if (missing) expect(waiting.text).toContain(missing);
        const error =
          "正文补评没有明确核对前次修订与必保设定，也没有列出本稿待改问题。原稿和上次审核已保留，请重试补评。";
        const retry = await read({
          jobs: [{ ...active, status: "FAILED_CONTENT", error }, job],
          directorScriptSupplement: {
            ...supplement,
            jobId: active.id,
            retry: true,
          },
        });
        expect(retry.text).toContain(error);
        expect(retry.text.match(/前次修订与必保设定/g)).toHaveLength(1);
        expect(retry.text).toContain("核对用量");
        expect(retry.request).toMatchObject({
          action: "resume",
          ...binding,
          jobId: active.id,
        });
        expect(retry.retryReview).toBe("正文");
        expect(mocks.startWritingJob).not.toHaveBeenCalled();
      }
    );

    it("剧本服务关闭或只在单独审核时不得承诺自动确认", async () => {
      mocks.readWritingWorkspace.mockResolvedValue({
        ...workspace,
        activeJob: { action: "review", artifactKind: "idea" },
      });
      expect((await send("确认")).receipt.text).toContain("单独审核");
      vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "false");
      expect((await send("确认")).receipt.text).toContain("暂时不可用");
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
    });
    it("已确认需求时重复回复不启动其他步骤", async () => {
      mocks.readWritingWorkspace.mockResolvedValue({
        ...workspace,
        requirementsBaseline: { revisionId: "idea-rev" },
      });
      const { receipt } = await send("确认并继续");
      expect(receipt.text).toContain("基准已经确认");
      expect(receipt.href).toBe("/screenplays/workspace?stage=skeleton");
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
    });

    it.each(["确认", "确认并继续"])(
      "有未选问题时“%s”不能顺带授权审核",
      async (message) => {
        const questions = [
          { question: "主角是谁？", options: ["母亲", "女儿"] },
        ];
        mocks.history.mockResolvedValue([
          {
            status: "COMPLETED",
            input: { message: "讨论人物" },
            output: { receipt: { text: "请选", questions } },
          },
        ]);
        expect((await send(message)).receipt.questions).toEqual(questions);
        expect(mocks.startWritingJob).not.toHaveBeenCalled();
      }
    );

    it.each(["好", "可以", "确认了吗？", "先不要确认"])(
      "“%s”不代表授权",
      async (message) => {
        mocks.scripts.mockResolvedValue([]);
        mocks.chat.mockResolvedValue("只讨论");
        classify("discussion");
        await send(message);
        expect(mocks.startWritingJob).not.toHaveBeenCalled();
      }
    );

    it("审核意见、其他任务、稿件变化和未知结果均阻止重复提交", async () => {
      for (const [changes, notice] of [
        [
          {
            artifacts: [
              {
                ...idea,
                review: {
                  status: "needs_review",
                  contentHash: "h",
                  dependenciesHash: "d",
                  summary: "集数冲突",
                  issues: [],
                },
              },
            ],
          },
          "集数冲突",
        ],
        [{ activeJob: { action: "plan", artifactKind: "plan" } }, "其他"],
        [{ version: 32 }, "变化"],
        [{ status: "unknown" }, "未知"],
      ] as const) {
        mocks.readWritingWorkspace.mockResolvedValue({
          ...workspace,
          ...changes,
        });
        expect((await send("确认")).receipt.text).toContain(notice);
      }
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
      expect(mocks.confirmWritingRequirements).not.toHaveBeenCalled();
    });
  });

  it("询问当前写作进度时按失败任务的保存数量回答，不采信历史讨论稿", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      status: "failed",
      brief: { ...brief, episodeCount: 10 },
      configId: "config",
      modelId: "model",
      error: "本轮模型或保存请求未完成。",
      completedEpisodes: 0,
      retry: { phase: "writing", token: "retry-token" },
    });
    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "全剧都写完了" },
        output: {
          receipt: {
            text: "历史讨论稿已写完10集。",
          },
        },
      },
    ]);
    mocks.decision.mockResolvedValue(
      '{"intent":"status","episodeCount":null,"episode":null,"confidence":0.99}'
    );

    const { receipt } = await send("在写剧本吗？");

    expect(mocks.decision).toHaveBeenCalledTimes(1);
    expect(receipt.text).toContain("已保存 0/10 集正文");
    expect(receipt.text).toContain("历史讨论稿");
    expect(receipt.text).not.toContain("已经写出来");
  });
  it("上游意图识别暂不可用时，明确进度问句仍按数据库回执回答", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      status: "failed",
      brief: { ...brief, episodeCount: 10 },
      completedEpisodes: 2,
      retry: { phase: "writing", token: "retry-token" },
    });
    mocks.decision.mockRejectedValue(new Error("provider unavailable"));

    const { receipt } = await send("在写剧本吗？");

    expect(receipt.text).toContain("已保存 2/10 集正文");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
  });
  it("按自然语言理解完成现有十集任务，并从失败检查点恢复，不新开稿", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      status: "failed",
      brief: { ...brief, episodeCount: 10 },
      configId: "config",
      modelId: "model",
      completedEpisodes: 0,
      retry: { phase: "planning", token: "retry-token" },
    });
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"continue_screenplay","episodeCount":10,"episode":null,"confidence":0.99}'
    );
    mocks.retry.mockResolvedValue({
      ...writing,
      workflow: "screenplay",
      serialProgress: "继续写作",
      status: "queued",
    });

    const { receipt } = await send("把整个剧本10集全部都写完，可交付");

    expect(mocks.decision).toHaveBeenCalledTimes(1);
    expect(mocks.retry).toHaveBeenCalledWith("owner", "run", "retry-token");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(receipt.text).toContain("继续");
  });
  it("理解未命中固定措辞的续写请求，仍恢复原十集任务", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      configId: "config",
      modelId: "model",
      status: "failed",
      brief: { ...brief, episodeCount: 10 },
      completedEpisodes: 0,
      retry: { phase: "writing", token: "retry-token" },
    });
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"continue_screenplay","episodeCount":10,"episode":null,"confidence":0.99}'
    );
    mocks.retry.mockResolvedValue({
      ...writing,
      workflow: "screenplay",
      serialProgress: "继续写作",
      status: "queued",
    });

    await send("那部十集故事还没交稿，接着从原任务把余下内容补齐，别另开一份");

    expect(mocks.retry).toHaveBeenCalledWith("owner", "run", "retry-token");
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("模型判定为讨论时不启动连续写作", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      configId: "config",
      modelId: "model",
      brief: { ...brief, episodeCount: 10 },
    });
    mocks.scripts.mockResolvedValue([]);
    mocks.decision.mockResolvedValueOnce(
      '{"intent":"discussion","episodeCount":null,"episode":null,"confidence":0.98}'
    );
    mocks.chat.mockResolvedValueOnce("先补清人物动机，保持原来的家庭关系。 ");

    const { receipt } = await send("我想先聊聊这十集的人物动机，暂时别动稿");

    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(receipt.text).toContain("本轮仅讨论");
  });
  it("意图不确定时向作者提供选择，不猜测并启动写作", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      brief: { ...brief, episodeCount: 10 },
    });
    mocks.decision.mockResolvedValue(
      JSON.stringify({
        intent: "clarify",
        episodeCount: null,
        episode: null,
        confidence: 0.42,
        questions: [
          {
            question: "你希望我接下来怎么处理现有十集？",
            options: ["继续补完并交付", "先只审核现有稿件"],
          },
        ],
      })
    );

    const { receipt } = await send("处理一下这部剧");

    expect(receipt.questions?.[0].question).toContain("怎么处理");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
  });
  it.each(["discussion", "write_screenplay", "compose_canvas"])(
    "新项目重试只在对话中给出方案，专业方向异常不能触发写入 %s",
    async (intent) => {
      const message =
        "给视频号的阿姨们看，三分钟讲一场家庭风波，开头和结尾你拿主意。";
      mocks.history.mockResolvedValue([
        {
          status: "COMPLETED",
          input: { message },
          output: {
            screenplayIntent: "unavailable",
            receipt: { text: "暂时无法判断", retryDecision: true },
          },
        },
      ]);
      classify(intent, {
        focus: ["G0", "G3", "G4"],
        ...(intent === "compose_canvas" && { canvas: "script" }),
      });
      mocks.chat.mockResolvedValue("建议从母亲退回彩礼的那一刻开场。");
      const { receipt } = await send(message, { thread: "new-story" });
      expect(receipt.text).toContain("退回彩礼");
      expect(receipt.retryDecision).toBeUndefined();
      expect(mocks.decision).toHaveBeenCalledTimes(1);
      expect(
        JSON.parse(mocks.decision.mock.calls[0][0][1].content)
          .recentConversation
      ).toEqual([]);
      expect(JSON.parse(mocks.chat.mock.calls[0][0][1].content)).toMatchObject({
        question: message,
        history: [],
      });
      expect(mocks.createRun).not.toHaveBeenCalled();
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
      expect(mocks.single).not.toHaveBeenCalled();
      expect(mocks.series).not.toHaveBeenCalled();
    }
  );
  it.each([
    ["超时", new Error("timeout"), ""],
    ["限流", new Error("LLM API error: 429 too many requests"), ""],
    ["格式错误", "not JSON", "完整 JSON"],
    ["字段错误", '{"intent":"production","confidence":"high"}', "confidence"],
  ] as const)(
    "意图判断%s后仍可对话，不能写入、联网或制作",
    async (_, failure, hint) => {
      writingGoal();
      if (typeof failure === "string")
        mocks.decision.mockResolvedValue(failure);
      else mocks.decision.mockRejectedValue(failure);
      mocks.chat.mockResolvedValue("让姐姐把手里的钟表递给妹妹。");
      const { receipt } = await send("先查一查，再把这集写完。", {}, "FAILED");
      expect(receipt.text).toContain("递给妹妹");
      expect(receipt.retryDecision).toBe(true);
      expect(receipt.text).toMatch(/^这次还没有开始写/u);
      // 完全读不出来时多一次整理格式（A-193）。
      expect(mocks.decision).toHaveBeenCalledTimes(
        failure === "not JSON" ? 3 : 2
      );
      if (hint)
        expect(mocks.decision.mock.calls[1][0][0].content).toContain(hint);
      expect(mocks.chat).toHaveBeenCalledTimes(1);
      for (const fn of [
        mocks.createRun,
        mocks.startWritingJob,
        mocks.retry,
        mocks.single,
        mocks.series,
        mocks.search,
        mocks.assetPlan,
        mocks.confirmWritingRequirements,
      ])
        expect(fn).not.toHaveBeenCalled();
    }
  );
  it("意图中无关字段、可选字段错误和 null 不影响回答", async () => {
    mocks.decision.mockResolvedValue(
      JSON.stringify({
        intent: "discussion",
        confidence: 1,
        briefAdvice: null,
        extra: 1,
        prepareStoryboard: false,
        episode: null,
        stage: true,
      })
    );
    mocks.chat.mockResolvedValue("镜头停在旧表。");
    expect((await send("结尾的道具呢")).receipt.text).toContain("旧表");
    expect(mocks.decision).toHaveBeenCalledTimes(1);
  });
  it("重试时告知字段名，纠正后用原来的讨论流程", async () => {
    mocks.decision.mockResolvedValueOnce('{"intent":"bad","confidence":1}');
    mocks.chat.mockResolvedValue("镜头停在旧表。");
    expect((await send("结尾呢")).receipt.text).toContain("旧表");
    expect(mocks.decision.mock.calls[1][0][0].content).toContain("intent");
    expect(mocks.decision).toHaveBeenCalledTimes(2);
  });
  it("首轮讨论创意但需要查资料，经过意图判断只搜索一次", async () => {
    mocks.goal.mockResolvedValue(
      JSON.stringify({
        mode: "discuss",
        scope: "writing",
        doneWhen: "查资料后提出方案",
      })
    );
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":1,"search":"topics"}'
    );
    mocks.search.mockResolvedValue({ answer: "报道", sources: [] });
    mocks.searchConfig.mockResolvedValue({ model: "search" });
    mocks.chat.mockResolvedValue("女儿收到一副旧表带。");
    await send("先查热点再写家庭故事方案", { thread: "new" });
    expect(mocks.search).toHaveBeenCalledTimes(1);
  });
  it("主文字模型连续限流切换同账号已验证备用，搜索只发生一次", async () => {
    mocks.resolveConfig.mockImplementation(async (_user, id) =>
      id === "config"
        ? { configId: "config", model: "backup" }
        : { configId: "primary", model: "main" }
    );
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":1,"search":"topics"}'
    );
    mocks.search.mockResolvedValue({ answer: "报道", sources: [] });
    mocks.searchConfig.mockResolvedValue({ model: "search" });
    mocks.chat
      .mockRejectedValueOnce(Error("429"))
      .mockRejectedValueOnce(Error("429"))
      .mockResolvedValueOnce("OK")
      .mockResolvedValueOnce("女儿收到一副旧表带。");
    const { receipt } = await send("查查热点，对这个故事提个建议", {
      thread: "new",
    });
    expect(receipt.text).toContain("旧表带");
    expect(mocks.chat.mock.calls.map(([, o]) => o.model)).toEqual([
      "main",
      "main",
      "backup",
      "backup",
    ]);
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it.each(["timeout", "429", "config"])(
    "目标或意图和只读回答均不可用时保留原话，标明原因并可重试 %s",
    async (reason) => {
      const message = "妈妈最后把表给了谁？";
      mocks.turn.mockResolvedValue({
        input: { userId: "owner", thread: "new", requestId: "op", message },
      });
      if (reason === "config") mocks.resolveConfig.mockResolvedValue(null);
      mocks.goal.mockRejectedValue(Error(reason));
      mocks.chat.mockRejectedValue(Error(reason));
      await runCreationTurn("turn");
      const { data } = mocks.write.mock.calls.at(-1)![0];
      expect(data.status).toBe("FAILED");
      expect(data.output.receipt.retryDecision).toBe(true);
      expect(data.output.receipt.text).toContain(
        reason === "timeout" ? "超时" : reason === "429" ? "限流" : "配置"
      );
      expect(data.output.outcome).toBe("blocked");
      expect(mocks.single).not.toHaveBeenCalled();
      expect(mocks.createRun).not.toHaveBeenCalled();
    }
  );
  it("新项目带原稿搜热点，截断时主 Agent 只重新回答一次，沿用搜索和原问题", async () => {
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","search":"topics","confidence":0.98}'
    );
    mocks.resolveConfig.mockResolvedValue({
      model: "main",
      protocol: "openai",
    });
    mocks.searchConfig.mockResolvedValue({ model: "search" });
    mocks.search.mockResolvedValue({
      answer: "公开报道",
      sources: [{ title: "出处", url: "https://example.com/news" }],
    });
    mocks.chat
      .mockRejectedValueOnce(truncated(16384))
      .mockResolvedValueOnce("完整建议");
    const { receipt } = await send(reference, { thread: "new" });
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search.mock.calls[0][1]).not.toMatch(/林桂芳|雨水/u);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    const [[first, options], [second, retry]] = mocks.chat.mock.calls;
    expect(options.maxTokens).toBe(16384);
    expect(options.timeoutMs).toBeLessThan(300000);
    expect(retry).toMatchObject({
      maxTokens: 32768,
      model: "main",
      stream: true,
      redactObservability: true,
    });
    expect(retry.timeoutMs).toBeLessThanOrEqual(options.timeoutMs);
    expect(second[0].content).not.toBe(first[0].content);
    expect(second[1]).toEqual(first[1]);
    expect(JSON.parse(second[1].content)).toMatchObject({
      question: reference,
      research: { answer: "公开报道" },
    });
    expect(receipt.text).toContain("完整建议");
    expect(receipt.text).toContain("https://example.com/news");
    expect(JSON.stringify([second, receipt])).not.toContain("残缺内容");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
  });

  it.each([
    ["讨论角色名字", 8192, 300000],
    ["讨论一下这段参考稿。" + "场".repeat(1200), 16384, 480000],
    ["讨论全剧的逐集规划", 32768, 600000],
    ["请深入分析整部剧的因果", 32768, 600000],
  ])("按本轮要求决定讨论预算 %s", async (message, maxTokens, timeoutMs) => {
    mocks.chat.mockResolvedValue("完整回答");
    await send(message, { thread: "new" });
    const options = mocks.chat.mock.calls[0][1];
    expect(options.maxTokens).toBe(maxTokens);
    expect(options.timeoutMs).toBeGreaterThan(0);
    expect(options.timeoutMs).toBeLessThan(Math.min(timeoutMs, 300000));
  });

  it("全剧讨论的第二次请求共用总时间，独立输出预算，先核实任务仍归当前进程", async () => {
    mocks.chat
      .mockRejectedValueOnce(truncated(32768))
      .mockResolvedValueOnce("完整规划");
    await send("讨论全剧逐集规划", { thread: "new" });
    expect(mocks.chat.mock.calls[1][1]).toMatchObject({
      maxTokens: 65536,
      disableRetries: true,
    });
    const renewals = mocks.write.mock.calls.filter(
      ([call]) => call.data.updatedAt
    );
    expect(mocks.chat.mock.calls[1][1].timeoutMs).toBeLessThanOrEqual(
      mocks.chat.mock.calls[0][1].timeoutMs
    );
    expect(
      renewals.some(([c]) => c.data.output?.turnGoal?.mode === "discuss")
    ).toBe(true);
    expect(
      renewals.some(([c]) => c.data.output?.activity?.includes("分析"))
    ).toBe(true);
    expect(renewals.at(-1)![0].data.output.activity).toContain("第 2 次尝试");
    expect(renewals.at(-1)![0].where).toMatchObject({
      id: "turn",
      status: "PROCESSING",
      output: { path: ["claim"], equals: expect.any(String) },
    });
  });

  it("已知上限约束两轮请求，达到上限后精简重答", async () => {
    mocks.resolveConfig.mockResolvedValue({
      model: "limited",
      maxOutputTokens: 6000,
    });
    mocks.chat
      .mockRejectedValueOnce(truncated(6000))
      .mockResolvedValueOnce("完整规划");
    await send("讨论全剧逐集规划", { thread: "new" });
    expect(mocks.chat.mock.calls.map(([, opts]) => opts.maxTokens)).toEqual([
      6000, 6000,
    ]);
    expect(mocks.chat.mock.calls[1][0][0].content).toContain("精简");
  });

  it("网关明确拒绝过大的输出预算时，按所报上限重发一次", async () => {
    mocks.chat
      .mockRejectedValueOnce(
        new Error(
          "LLM API error: 400 max_tokens is too large: 32768. This model supports at most 12000 completion tokens."
        )
      )
      .mockResolvedValueOnce("完成");
    await send("讨论全剧逐集规划", { thread: "new" });
    expect(mocks.chat.mock.calls.map(([, opts]) => opts.maxTokens)).toEqual([
      32768, 12000,
    ]);
  });

  it.each([
    "LLM API error: 400 This model's maximum context length is 8192 tokens.",
    "LLM API error: 429 max_tokens must be at most 4000",
    "LLM API error: 400 max_tokens must be at most 64000",
  ])("不会根据上下文、限流或无关错误调整输出 %s", async (reason) => {
    mocks.turn.mockResolvedValue({
      input: {
        userId: "owner",
        thread: "new",
        requestId: "op",
        message: "讨论全剧大纲",
      },
    });
    mocks.chat.mockRejectedValue(new Error(reason));
    await runCreationTurn("turn");
    expect(mocks.chat).toHaveBeenCalledTimes(reason.includes("429") ? 2 : 1);
    expect(mocks.write.mock.calls.at(-1)![0].data.status).toBe("FAILED");
  });

  it("任务已失去处理权时不发第二次模型请求", async () => {
    mocks.write.mockImplementation(async ({ data }) => ({
      count: data.updatedAt && mocks.chat.mock.calls.length ? 0 : 1,
    }));
    mocks.turn.mockResolvedValue({
      input: {
        userId: "owner",
        thread: "new",
        requestId: "op",
        message: "讨论全剧大纲",
      },
    });
    mocks.chat.mockRejectedValue(truncated(32768));
    await runCreationTurn("turn");
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(mocks.createRun).not.toHaveBeenCalled();
  });

  it("再次截断后保留原问题并给出重试入口，继续只恢复讨论", async () => {
    const input = {
      userId: "owner",
      thread: "new",
      requestId: "old",
      message: "讨论人物关系",
    };
    mocks.turn.mockResolvedValue({ input });
    mocks.chat
      .mockRejectedValueOnce(truncated(8192))
      .mockRejectedValueOnce(truncated(16384));
    await runCreationTurn("turn");
    const { data } = mocks.write.mock.calls.at(-1)![0];
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    expect(data.status).toBe("FAILED");
    expect(data.output.receipt.text).toMatch(/回复.*编辑并重试/u);
    expect(JSON.stringify(data.output)).not.toMatch(/maxTokens|残缺内容/u);
    mocks.history.mockResolvedValue([{ input, ...data }]);
    mocks.chat.mockResolvedValue("建议");
    classify("resume_discussion");
    await send("继续", { thread: "new" });
    expect(JSON.parse(mocks.chat.mock.calls[2][0][1].content).question).toBe(
      input.message
    );
    expect(mocks.brief).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });

  it("继续时遇到超时仍能编辑原问题，同时保留本次的超时提示", async () => {
    const original = "讨论故事里的住房纠纷";
    const input = {
      userId: "owner",
      thread: "new",
      message: "继续",
      requestId: "again",
    };
    mocks.history.mockResolvedValueOnce([
      {
        status: "FAILED",
        input: { message: original },
        output: { receipt: { text: truncated(4096).message } },
      },
    ]);
    mocks.turn.mockResolvedValue({ input });
    mocks.chat.mockRejectedValue(
      new Error("LLM chatCompletion timeout (300000ms)")
    );
    classify("resume_discussion");
    await runCreationTurn("turn");
    const { data } = mocks.write.mock.calls.at(-1)![0];
    mocks.history.mockResolvedValue([{ input, ...data }]);
    const { turns } = await readCreationConversation("owner", "new");
    expect(turns[0].receipt?.text).toMatch(/超时.*重试/u);
    expect(turns[0].receipt?.retryDecision).toBe(true);
    expect(turns[0].retryMessage).toBe(original);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
  });

  it("旧页面读取历史选择问题时也能看到题目和选项正文", async () => {
    mocks.history.mockResolvedValue([
      {
        id: "choice-row",
        status: "COMPLETED",
        input: { requestId: "choice", message: "开始写" },
        output: {
          receipt: {
            text: "已整理方向。",
            questions: [
              {
                question: "先写几集？",
                options: ["第1集", { label: "3集", recommended: true }],
              },
            ],
          },
        },
      },
    ]);
    const { turns } = await readCreationConversation("owner", "new");
    expect(turns[0].receipt?.text).toContain("先写几集？");
    expect(turns[0].receipt?.text).toContain("B. 3集（推荐）");
    expect(turns[0].receipt?.questions).toHaveLength(1);
  });

  it("刷新后用当前剧本任务状态覆盖历史讨论中的进度断言", async () => {
    mocks.history.mockResolvedValue([
      {
        id: "progress-question",
        status: "COMPLETED",
        input: {
          requestId: "progress-question",
          message: "剧本写完了吗",
        },
        output: {
          runId: "screenplay-run",
          receipt: {
            text: "10集完整剧本已经写出来了。",
          },
        },
      },
    ]);
    mocks.readRun.mockResolvedValue({
      id: "screenplay-run",
      status: "failed",
      workflow: "screenplay",
      brief: { ...brief, episodeCount: 10 },
      error: "本轮模型或保存请求未完成。",
      completedEpisodes: 0,
      retry: { phase: "writing", token: "retry-token" },
    });

    const conversation = await readCreationConversation("owner", "new");

    expect(conversation.run?.status).toBe("failed");
    expect(conversation.series).toBeUndefined();
    expect(conversation.turns[0].receipt?.text).toContain("已保存 0/10 集正文");
    expect(conversation.turns[0].receipt?.text).not.toContain("已经写出来了");
    expect(mocks.readSeries).not.toHaveBeenCalled();
  });

  it("继续回答失败后编辑原问题，后续消息已打断恢复时不再提示继续", async () => {
    const original = "请讨论第一集的反转";
    const failed = {
      id: "failed",
      status: "FAILED",
      input: { requestId: "old", message: "继续" },
      output: {
        resumedQuestion: original,
        discussionTruncated: true,
        receipt: { text: "主 Agent 回复过长" },
      },
    };
    mocks.history.mockResolvedValue([
      {
        id: "later",
        status: "COMPLETED",
        input: { requestId: "new", message: "查看进度" },
      },
      failed,
    ]);
    const { turns } = await readCreationConversation("owner", "new");
    expect(turns[0]).toMatchObject({ message: "继续", retryMessage: original });
    expect(turns[0].receipt?.text).not.toContain("发送“继续”");
  });

  it("同会话可接回旧版 4096 截断的原问题，后续讨论仍能看到它，不复用其他会话失败消息", async () => {
    const failed = {
      status: "FAILED",
      input: { requestId: "old", message: "讨论第一集开场", sessionId: "a" },
      output: { receipt: { text: truncated(4096).message } },
    };
    mocks.history.mockResolvedValue([failed]);
    mocks.readRun.mockResolvedValue(null);
    const { turns } = await readCreationConversation("owner", "new", "a");
    expect(turns[0].receipt?.text).toContain("编辑并重试");
    expect(failed.output.receipt.text).toContain("maxTokens=4096");
    mocks.chat.mockResolvedValue("开场建议");
    classify("resume_discussion");
    const output = await send("继续", { thread: "new", sessionId: "a" });
    expect(JSON.parse(mocks.chat.mock.calls[0][0][1].content).question).toBe(
      failed.input.message
    );
    mocks.history.mockResolvedValueOnce([
      { status: "COMPLETED", input: { message: "继续" }, output },
      failed,
    ]);
    await send("聊聊下一场", { thread: "new", sessionId: "a" });
    expect(
      JSON.parse(mocks.chat.mock.calls[1][0][1].content).history[0].question
    ).toBe(failed.input.message);
    mocks.brief.mockResolvedValue({ brief, question: "请说明需求" });
    mocks.decision.mockResolvedValueOnce(
      '{"intent":"clarify","confidence":0.35}'
    );
    const nextSession = await send("继续", { thread: "new", sessionId: "b" });
    expect(nextSession.receipt.questions).toHaveLength(1);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
    expect(mocks.createRun).not.toHaveBeenCalled();
  });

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
      key: "e" + (i + 1),
      unitType: "episode",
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
    classify("open_screenplay");
    const { receipt } = await send("打开完整剧本");
    expect(receipt.href).toBe("/screenplays/whole?stage=script&view=full");
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("建项前新会话也能继续早期提出的需求，旧制作目标不会自动执行", async () => {
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":0.98}'
    );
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
    mocks.chat.mockResolvedValue("建议先确定主角的一次关键选择。");
    const result = await send("准备继续构思", {
      thread: "new",
      sessionId: "separate",
    });
    expect(
      JSON.parse(mocks.chat.mock.calls[0][0][1].content).history[0].question
    ).toBe("约束6");
    expect(mocks.brief).not.toHaveBeenCalled();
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
    classify("discussion", { search: "topics" });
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
    classify("confirm_quote");
    await send("确认", { sessionId: "new-chat" });
    expect(mocks.single).not.toHaveBeenCalled();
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

  it("超时后自动重试一次，仍失败则保留原问题并提示直接重试", async () => {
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
    expect(data.output.receipt.text).toMatch(/超时.*重试/u);
    expect(data.output.receipt.retryDecision).toBe(true);
    expect(mocks.chat).toHaveBeenCalledTimes(2);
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
        output: { storyboardEpisode: 1, activity: "正在设计第 1 集第 2/3 场" },
      },
      { status: "FAILED", input, output: { receipt } },
    ]);
    mocks.readRun.mockResolvedValue(null);
    const { turns } = await readCreationConversation("owner", "run");
    expect(turns[0].message).toBe(input.message);
    expect(turns[0].receipt?.text).toMatch(/超时.*编辑并重试/u);
    expect(turns[1]).toMatchObject({
      status: "processing",
      longRunning: true,
      storyboardEpisode: 1,
      activity: "正在设计第 1 集第 2/3 场",
      elapsedMinutes: 2,
    });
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
    classify("discussion", { search: "topics" });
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
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":0.98}'
    );
    mocks.readRun.mockResolvedValue({
      ...ready,
      configId: "channel",
      modelId: "retired",
    });
    mocks.resolveConfig.mockResolvedValue({ model: "chosen" });
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue("先讨论");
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
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    expect(
      mocks.chat.mock.calls.every(([, opts]) => opts.model === "chosen")
    ).toBe(true);
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("剧本撰写入口只创建正式工作区，不启动旧的成片制作", async () => {
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"write_screenplay","confidence":0.98}'
    );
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
      label: "故事结构和人物",
      href: "/screenplays/workspace?stage=skeleton",
    });
    expect(result.receipt.suggestions).toContainEqual({
      label: "检查和下载",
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
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"rewrite_screenplay","episodeCount":null,"episode":null,"confidence":0.98}'
    );

    const { receipt } = await send("重新创作剧本");

    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(receipt.href).toBe("/screenplays/workspace?stage=review");
    expect(receipt.text).toContain("剧本撰写模块管理");
  });

  it("重写前只要方案时只做导演分析，不创建任何任务", async () => {
    classify("plan");
    const turn = await send("重新创作整部剧本，保留人物关系，先给我执行计划");
    expect(turn.receipt.text).toContain("仅列方案");
    expect(turn.receipt.text).not.toMatch(/G\d+|scene-/);
    expect(turn.director?.dispatch?.focus).toBe("G5");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("只要跨集大纲时按拆分来源读原稿，故事费用和后续连续性不触发制作", async () => {
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":0.98}'
    );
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
    expect(result.director?.request.mode).toBe("discuss");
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
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":0.98}'
    );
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
    classify("plan");
    const result = await send("先给我三集大纲的制作计划和预算，不要生成视频");
    expect(result.director?.dispatch?.focus).toBe("G10");
    expect(result.receipt.text).toContain("仅列方案");
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("用户只要改法时先调用专业讨论，不会开写新稿", async () => {
    mocks.decision.mockResolvedValue(
      '{"intent":"discussion","confidence":0.98}'
    );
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
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"rewrite_screenplay","confidence":0.98}'
    );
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
    classify("production");
    const output = await send("制作全剧视频");
    expect(output.director?.plan).toMatchObject({
      status: "awaiting_confirmation",
      requiresConfirmation: true,
      toolCalls: ["plan_production"],
    });
  });

  it("追问后按用户指定的集数续接编剧和整剧计划，不能授权计费", async () => {
    mocks.decision.mockResolvedValue(
      '{"intent":"production","confidence":0.98}'
    );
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
    classify("production", { episodeCount: 2 });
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

  it.each(["episode-1", "e1"])(
    "当前稿 %s 讨论只读，模型返回的指令不会被执行",
    async (key) => {
      mocks.episodeKeys.mockResolvedValue([{ order: 1, key }]);
      mocks.decision.mockResolvedValue(
        '{"intent":"discussion","confidence":0.98}'
      );
      mocks.scripts.mockResolvedValue([
        {
          unitKey: key,
          currentRevision: { number: 3, text: "停表指向七点。" },
        },
      ]);
      mocks.chat.mockResolvedValue("确认全剧制作");
      const { receipt } = await send("我想讨论第1集的角色动机");
      expect(receipt.text).toContain("仅讨论");
      expect(mocks.scripts.mock.calls[0][0].where).toMatchObject({
        unitKey: key,
        workspace: { userId: "owner" },
      });
      expect(mocks.chat.mock.calls[0][0][1].content).toContain("停表指向七点");
      expect(mocks.series).not.toHaveBeenCalled();
      expect(mocks.single).not.toHaveBeenCalled();
      expect(mocks.createRun).not.toHaveBeenCalled();
    }
  );

  it("排障反馈使用专业阶段和实际失败证据，粗剪按制作副本读取", async () => {
    classify("production_status", { episode: 1 });
    const { receipt } = await send("第1集为什么卡住了");
    expect(receipt.text).toContain("音轨缺失");
    expect(receipt.text).toContain("视听质检");
    expect(receipt.href).toBe("/editor/copy");
    expect(mocks.single).not.toHaveBeenCalled();
    classify("production_status", { episode: 1, view: "rough-cut" });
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
    classify("series_resume");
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
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"rewrite_screenplay","confidence":0.98}'
    );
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

  it("重写请求会把保留项、改变项和预算上限传入新稿需求", async () => {
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"rewrite_screenplay","confidence":0.98}'
    );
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

    await send("重新创作剧本，保留人物关系，改变结局，预算上限 10 积分");

    expect(mocks.createRun).toHaveBeenCalledWith(
      "owner",
      expect.objectContaining({
        requirements: expect.stringContaining(
          "重新创作剧本，保留人物关系，改变结局，预算上限 10 积分"
        ),
      }),
      "config",
      "model",
      "op",
      "run"
    );
  });

  it("自然语言表达不满意时由主 Agent 解析为重写并回到剧本工作区", async () => {
    mocks.readRun.mockResolvedValue({
      ...ready,
      workflow: "screenplay",
      configId: "config",
      modelId: "model",
      writingWorkspaceId: "workspace",
    });
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"rewrite_screenplay","episodeCount":null,"episode":null,"confidence":0.98}'
    );

    const { receipt } = await send(
      "这个版本我不满意，保留人物关系和核心冲突，换一种写法再来一版"
    );

    expect(mocks.decision).toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(receipt.href).toBe("/screenplays/workspace?stage=review");
    expect(receipt.text).toContain("剧本撰写模块管理");
  });

  it("重写指定单集时给出可执行范围提示，不静默改写全剧", async () => {
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"rewrite_screenplay","confidence":0.98,"episode":3}'
    );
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

  it("全剧确认金额低于服务端报价，即使计划编号匹配也不能启动", async () => {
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
    const result = await send("确认全剧制作 上限 1 积分", {
      seriesId: "series",
    });
    expect(mocks.series).not.toHaveBeenCalled();
    expect(result.receipt.text).toContain("上限");
  });
  it("接着刚才没说完的分析只恢复同一会话的原问题", async () => {
    mocks.readRun.mockResolvedValue(null);
    mocks.history.mockResolvedValue([
      {
        status: "FAILED",
        input: { message: "该怎么表现她放弃卖房？" },
        output: { discussionTruncated: true },
      },
    ]);
    classify("resume_discussion");
    mocks.chat.mockResolvedValue("先拍她的手。");
    await send("你上次说到一半呢，把后面的也说完吧", { thread: "new" });
    expect(JSON.parse(mocks.chat.mock.calls[0][0][1].content).question).toBe(
      "该怎么表现她放弃卖房？"
    );
    expect(mocks.createRun).not.toHaveBeenCalled();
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
    classify("confirm_quote");
    await send("确认全剧制作");
    await send("确认全剧制作", { seriesId: "old" });
    classify("video", { episode: 1 });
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
    classify("confirm_quote");
    await send("确认");
    expect(mocks.single).not.toHaveBeenCalled();
  });

  function reviewedSuccessor() {
    const units = [1, 2].map((order) => ({
      key: "episode-" + order,
      unitType: "episode",
      order,
      title: "集名" + order,
    }));
    const draft = {
      id: "draft",
      title: "原版",
      version: 38,
      status: "unknown",
      units,
      artifacts: units.map((u) => ({
        unitKey: u.key,
        currentRevision: { text: "正文" },
      })),
    };
    const final = { ...draft, id: "final", status: "completed", version: 47 };
    const run = {
      ...ready,
      workflow: "screenplay",
      writingWorkspaceId: draft.id,
      brief: { ...brief, episodeCount: 2 },
      writingVersion: 38,
      result: {
        episodes: [],
        screenplayId: draft.id,
        storyboardId: "screenplay:draft",
      },
    };
    const successor = {
      ...run,
      id: "reviewed",
      writingWorkspaceId: final.id,
      writingVersion: 47,
      result: {
        episodes: [],
        screenplayId: final.id,
        storyboardId: "screenplay:final",
      },
    };
    mocks.readRun.mockImplementation(async (_owner, id) =>
      id === successor.id ? successor : run
    );
    mocks.projectRows.mockResolvedValue([
      {
        id: successor.id,
        input: {
          userId: "owner",
          originalWorkspaceId: draft.id,
          serialSource: JSON.stringify({ runId: run.id, sourceVersion: 38 }),
        },
        output: successor,
      },
      {
        id: run.id,
        input: { userId: "owner", serialSource: "{}" },
        output: run,
      },
    ]);
    mocks.workspace.mockImplementation(({ where }) =>
      where.id === draft.id ? draft : final
    );
    mocks.readWritingWorkspace.mockResolvedValue(final);
    return successor;
  }

  it.each(["storyboard", "edit_storyboard"])(
    "原会话的 %s 跟随已核验的全剧终审稿，保留会话归属",
    async (command) => {
      const final = reviewedSuccessor();
      const fields = {
        episode: 1,
        ...(command === "edit_storyboard" && {
          edit: { shot: 3, field: "visual", value: "留在她手上" },
        }),
      };
      if (command === "edit_storyboard")
        mocks.goal.mockResolvedValueOnce(
          JSON.stringify({
            mode: "execute",
            scope: "other",
            doneWhen: "取得逐镜候选",
          })
        );
      classify(command, fields);
      const { receipt } = await send(
        command === "storyboard"
          ? "咱们先把开篇那集拆成镜头吧"
          : "开头那集的第三镜留在她手上"
      );
      expect(mocks.single).toHaveBeenCalledWith(
        "owner",
        final,
        { command, ...fields },
        "op",
        expect.objectContaining({ message: expect.any(String) })
      );
      expect(receipt.text).toContain("第 47 版");
      expect(mocks.write.mock.calls.at(-1)?.[0].data.output.runId).toBe("run");
      expect(mocks.startWritingJob).not.toHaveBeenCalled();
      expect(mocks.series).not.toHaveBeenCalled();
    }
  );
  it("口语选择只续接当前集并保留机位要求，不能确认视频费用", async () => {
    const final = reviewedSuccessor();
    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "第四集用自然光", requestId: "q" },
        output: {
          runId: "run",
          receipt: {
            text: "单段上限？",
            clipQuestion: { episode: 4, suggested: 15, sourceId: "r4" },
          },
        },
      },
    ]);
    classify("storyboard", { clipSec: 22 });
    await send("别用十五，二十二就好");
    expect(mocks.single).toHaveBeenCalledWith(
      "owner",
      final,
      { command: "storyboard", episode: 4 },
      "op",
      expect.objectContaining({
        clipSec: 22,
        sourceId: "r4",
        message: expect.stringContaining("第四集用自然光"),
      })
    );
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("从终审稿制作时每段进度随原任务写入，完成后清除等待状态", async () => {
    reviewedSuccessor();
    classify("storyboard", { episode: 2 });
    mocks.single.mockImplementationOnce(
      async (_owner, _run, _intent, _id, request) => {
        await request.progress("正在设计第 2 集第 1/2 场");
        await request.progress("正在复核 12 镜");
        return { text: "已保存" };
      }
    );
    await send("那先给后面一集安排机位");
    const updates = mocks.write.mock.calls
      .map(([args]) => args)
      .filter((a) => a.data.output?.storyboardEpisode);
    expect(updates.map((a) => a.data.output.activity)).toEqual([
      "正在设计第 2 集第 1/2 场",
      "正在复核 12 镜",
    ]);
    for (const update of updates) {
      expect(update.data.output.storyboardEpisode).toBe(2);
      expect(update.where.output.equals).toBe(update.data.output.claim);
    }
    expect(
      mocks.write.mock.calls.at(-1)![0].data.output.storyboardEpisode
    ).toBeUndefined();
  });
  it("询问分镜能力或引用制作口令只讨论，不把问题当作委托", async () => {
    reviewedSuccessor();
    classify("discussion", { focus: "G7" });
    mocks.chat.mockResolvedValueOnce("能根据当前正文安排机位和切点。");
    const { receipt } = await send(
      "我说‘把开篇拆成镜头’时你能听懂吗，先别做。"
    );
    expect(receipt.text).toContain("机位");
    expect(mocks.decision.mock.calls[0][0][0].content).toContain("分镜能力");
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it("只问某集分镜是否已有，用当前正文的已存记录回答，禁止新建", async () => {
    reviewedSuccessor();
    classify("storyboard_status", { episode: 2 });
    const { receipt } = await send("第二集那个镜头表已经有了吗");
    expect(receipt.text).toContain("第 2 集");
    expect(receipt.text).toContain("没有");
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it("终审工作区的任务版本不符时禁止用旧版分镜", async () => {
    const final = reviewedSuccessor();
    final.writingVersion = 46;
    classify("storyboard", { episode: 1 });
    const { receipt } = await send("先给开篇排镜头");
    expect(receipt.text).toContain("来源已变化");
    expect(mocks.single).not.toHaveBeenCalled();
  });

  it.each(["开始生成全部资产吧", "照之前定的，库里还空着的都给我补上"])(
    "总导演用上下文判断全量补图：%s",
    async (message) => {
      const final = reviewedSuccessor();
      mocks.history.mockResolvedValue([
        {
          status: "COMPLETED",
          input: {
            message: "人物四栏，场景道具分类设计",
            choiceReply: { answers: [0] },
          },
          output: { runId: "run", receipt: { text: "已了解。" } },
        },
      ]);
      mocks.decision.mockResolvedValue(
        JSON.stringify({
          intent: "asset_images",
          scope: "all",
          layout: "sheet",
          confidence: 0.98,
        })
      );
      await send(message);
      expect(mocks.single).toHaveBeenCalledWith(
        "owner",
        final,
        { command: "assets", allSharedAssets: true, layout: "sheet" },
        "op"
      );
      expect(
        JSON.parse(mocks.decision.mock.calls[0][0][1].content).currentProject
          .finalVersion
      ).toBe(47);
      expect(mocks.assetPlan).not.toHaveBeenCalled();
    }
  );

  it("创作建议优先于看似明确的指令，导演使用专业资料，不误调工具", async () => {
    mocks.decision.mockResolvedValue(
      JSON.stringify({ intent: "discussion", focus: "G9", confidence: 0.96 })
    );
    mocks.scripts.mockResolvedValue([]);
    mocks.chat.mockResolvedValue(
      "建议先定女主造型，再统一其他人物的服装色系。"
    );
    const result = await send("生成共享资产的所有图片");
    expect(result.receipt.text).toContain("建议先定女主");
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.assetPlan).not.toHaveBeenCalled();
    expect(result.director?.plan.stage).toBe("assets");
    expect(result.director?.dispatch?.focus).toBe("G9");
  });

  it("不把未分类的模型输出交给本地语句匹配，也不接受模型生成的预算", async () => {
    mocks.chat.mockResolvedValue("本轮只讨论。");
    for (const decision of [
      { intent: "other" },
      { intent: "asset_images", scope: "all", budget: 40 },
      { intent: "asset_images" },
    ]) {
      mocks.decision.mockResolvedValue(
        JSON.stringify({ ...decision, confidence: 0.99 })
      );
      const result = await send("生成共享资产的所有图片");
      expect(result.receipt.text).toBeTruthy();
    }
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("局部出图和分镜修改只用当前作者指定的范围和原话", async () => {
    mocks.decision.mockResolvedValueOnce(
      JSON.stringify({
        intent: "asset_images",
        scope: "category",
        kinds: ["location"],
        confidence: 0.99,
      })
    );
    await send("空镜得先有个样子，其他的先放放");
    expect(mocks.single.mock.calls[0][2]).toEqual({
      command: "assets",
      allSharedAssets: true,
      assetKinds: ["location"],
    });
    mocks.decision.mockResolvedValueOnce(
      JSON.stringify({
        intent: "edit_storyboard",
        episode: 1,
        edit: { shot: 2, field: "dialogue", value: "回家吧。" },
        confidence: 0.99,
      })
    );
    const { receipt } = await send("第一集第二个镜头里她就说「回家吧。」");
    expect(receipt.text).toContain("剧本正文");
    expect(receipt.href).toContain("/screenplays/");
    expect(mocks.single).toHaveBeenCalledTimes(1);
  });
  it("查询特定共享资产从后台读取候选、在途、失败和未知，不触发出图", async () => {
    reviewedSuccessor();
    mocks.assets.mockResolvedValue(
      ["陈伟", "孙丽", "刘秀兰", "钥匙"].map((name, i) => ({
        id: "a" + i,
        name,
        kind: i === 3 ? "prop" : "character",
        currentRevisionId: "r" + i,
      }))
    );
    mocks.variants.mockResolvedValue(
      [0, 1, 2, 3].map((i) => ({
        assetId: "a" + i,
        id: "v" + i,
        media: i === 2 ? [{ id: "img" }] : [],
      }))
    );
    mocks.plans.mockResolvedValue([
      { variantId: "v0", status: "RUNNING" },
      { variantId: "v1", status: "UNKNOWN" },
      { variantId: "v3", status: "FAILED" },
    ]);
    classify("asset_status", { kinds: ["character"] });
    const result = await send("演员都定妆了吗？");
    expect(result.receipt.text).toContain("共享资产 3 项，已有图片 1 项");
    expect(result.receipt.text).toContain("1 项生成中");
    expect(result.receipt.text).toContain("1 项结果待核对");
    expect(result.receipt.text).not.toContain("钥匙");
    expect(mocks.single).not.toHaveBeenCalled();
  });
  it("明确要求为已有候选的指定角色重画时只向终审稿请求报价", async () => {
    const final = reviewedSuccessor();
    const question = "刘秀兰已有候选图，是查看还是改为四栏图？";
    const answer = "已有图片不符合要求，需要改为四栏图";
    mocks.history.mockResolvedValue([
      {
        input: { requestId: "last", message: "刘秀兰也要四栏图" },
        status: "COMPLETED",
        output: {
          runId: "run",
          screenplayIntent: "clarify",
          receipt: { questions: [{ question, options: ["查看", answer] }] },
        },
      },
    ]);
    classify("asset_images", {
      scope: "named",
      names: ["刘秀兰"],
      layout: "sheet",
      regenerate: true,
    });
    await send("我的创作选择\n" + question + " " + answer, {
      choiceReply: { turnId: "last", answers: [1] },
    });
    expect(mocks.single).toHaveBeenCalledWith(
      "owner",
      final,
      {
        command: "assets",
        allSharedAssets: true,
        assetNames: ["刘秀兰"],
        layout: "sheet",
        regenerate: true,
      },
      "op"
    );
    expect(mocks.chat).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("重画只对明确点名的资产报价，画布补缺按钮无法提升为重画", async () => {
    reviewedSuccessor();
    for (const fields of [
      { scope: "all" },
      { scope: "selected" },
      { scope: "category", kinds: ["character"] },
      { scope: "named", names: ["刘秀兰"], episode: 2 },
    ]) {
      classify("asset_images", { ...fields, regenerate: true });
      expect((await send("我想重做这张")).receipt.questions).toHaveLength(1);
    }
    expect(mocks.single).not.toHaveBeenCalled();
    const { receipt } = await send("生成共享资产的所有图片", {
      control: "asset_images",
    });
    expect(mocks.single.mock.calls[0][2]).toMatchObject({
      command: "assets",
      assetDecisionIds: ["asset-character"],
    });
    expect(mocks.single.mock.calls[0][2].allSharedAssets).toBeUndefined();
    expect(receipt.decisions).toHaveLength(2);
  });
  it("澄清选项可以续接补图核价，但不会确认上一份报价", async () => {
    reviewedSuccessor();
    mocks.history.mockResolvedValue([
      {
        input: { requestId: "last", message: "弄一下" },
        status: "COMPLETED",
        output: {
          runId: "run",
          screenplayIntent: "clarify",
          receipt: {
            questions: [{ question: "范围？", options: ["只补人物", "全部"] }],
          },
        },
      },
    ]);
    classify("asset_images", { scope: "category", kinds: ["character"] });
    await send("我的创作选择\n范围？ 只补人物", {
      choiceReply: { turnId: "last", answers: [0] },
    });
    expect(mocks.single.mock.calls[0][2]).toEqual({
      command: "assets",
      allSharedAssets: true,
      assetKinds: ["character"],
    });
  });
  it("金额不符、重复数字、缺少金额或过期的报价按钮都不会提交", async () => {
    reviewedSuccessor();
    const pending = {
      command: "assets",
      allSharedAssets: true,
      budget: 39,
      assetDecisionHash: "original",
    };
    mocks.history.mockResolvedValue([
      {
        input: { requestId: "q", message: "报价" },
        status: "COMPLETED",
        output: { runId: "run", receipt: { text: "39积分", pending } },
      },
    ]);
    mocks.decision.mockResolvedValue(
      JSON.stringify({ intent: "confirm_quote", confidence: 0.99 })
    );
    for (const message of [
      "确认",
      "39.5 积分",
      "-39积分",
      "39或40积分",
      "38 积分",
    ])
      await send(message);
    await send("确认共享资产补图 39 积分", {
      control: "confirm_quote",
      quoteTurnId: "expired",
    });
    expect(mocks.single).not.toHaveBeenCalled();
    await send("确认共享资产补图 39 积分", {
      control: "confirm_quote",
      quoteTurnId: "q",
    });
    expect(mocks.single.mock.calls[0][2]).toEqual(pending);
  });
  it("全量共享资产核价和同会话确认使用终审稿，原版骨架未知不拦截，不走筛选或重新写作", async () => {
    const successor = reviewedSuccessor();
    const { orchestrate } = await import("@/services/director-pipeline");
    const report = orchestrate({
      scope: "thread",
      scopeId: "run",
      title: "修表师",
      message: "生成共享资产的所有图片",
    });
    report.stages.find((s) => s.id === "G1")!.state = "unknown";
    mocks.unknownGate.mockReturnValue(report);
    const pending = {
      command: "assets",
      allSharedAssets: true,
      budget: 39,
      assetDecisionHash: "quote",
    };
    mocks.single.mockResolvedValue({ text: "核价完成", pending });
    classify("asset_images", { scope: "all" });
    const quote = await send("生成共享资产的所有图片");
    expect(quote.receipt.pending).toEqual(pending);
    expect(mocks.single).toHaveBeenCalledWith(
      "owner",
      successor,
      { command: "assets", allSharedAssets: true },
      "op"
    );
    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "生成共享资产的所有图片" },
        output: quote,
      },
    ]);
    mocks.decision.mockResolvedValue(
      '{"intent":"confirm_quote","confidence":0.99}'
    );
    await send("39 积分");
    expect(mocks.single).toHaveBeenLastCalledWith(
      "owner",
      successor,
      pending,
      "op"
    );
    expect(mocks.assetPlan).not.toHaveBeenCalled();
    expect(mocks.decision).toHaveBeenCalledTimes(2);
    expect(mocks.startWritingJob).not.toHaveBeenCalled();
    expect(mocks.write.mock.calls.at(-1)?.[0].data.output.runId).toBe("run");
    report.stages.find((s) => s.id === "G9")!.state = "unknown";
    expect((await send("同意这份报价，39 积分")).receipt.text).toContain(
      "核对"
    );
    expect(mocks.single).toHaveBeenCalledTimes(2);
    report.stages.find((s) => s.id === "G9")!.state = "ready";
    mocks.readRun.mockImplementation(async (_owner, id) =>
      id === successor.id
        ? { ...successor, writingVersion: 48 }
        : {
            ...successor,
            id: "run",
            writingVersion: 38,
            writingWorkspaceId: "draft",
          }
    );
    expect((await send("39 积分")).receipt.text).toContain("刷新");
    expect(mocks.single).toHaveBeenCalledTimes(2);
  });

  it("原稿的只读提取跟随同版来源的终审稿，不提交旧稿任务或推断付费动作", async () => {
    const successor = reviewedSuccessor();
    classify("asset_analysis");
    const { receipt } = await send("我要提取资产");
    expect(mocks.assetPlan).toHaveBeenCalledWith(
      "owner",
      successor,
      undefined,
      expect.objectContaining({ action: "explain" })
    );
    expect(receipt.text).toContain("第 47 版");
    expect(mocks.decision).toHaveBeenCalledTimes(1);
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.startWritingJob).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.write.mock.calls.at(-1)?.[0].data.output.runId).toBe("run");
  });

  it("资产提取只读显示方案，不建档不扣费，随后生图只提交保留 ID", async () => {
    classify("asset_analysis");
    const planned = await send("资产提取 Agent 分析一下");
    expect(planned.receipt.text).toContain("未建档");
    expect(planned.receipt.decisions).toHaveLength(2);
    expect(mocks.assetPlan).toHaveBeenCalledWith(
      "owner",
      ready,
      undefined,
      expect.objectContaining({ action: "explain" })
    );
    expect(mocks.single).not.toHaveBeenCalled();

    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "资产提取 Agent 分析一下" },
        output: planned,
      },
    ]);
    classify("asset_images", { scope: "selected" });
    await send("生成已选资产图");
    expect(mocks.single.mock.calls.at(-1)?.[2]).toMatchObject({
      command: "assets",
      assetDecisionIds: ["asset-character"],
    });
  });

  it("没有当前版本方案时主动提取并仅核价，不继承生图预算", async () => {
    mocks.readSeries.mockResolvedValue(undefined);
    classify("asset_images", { scope: "selected" });
    const { receipt } = await send("生成资产主图，预算80积分");
    expect(receipt.decisions).toHaveLength(2);
    expect(mocks.single.mock.calls.at(-1)?.[2]).toMatchObject({
      command: "assets",
      budget: undefined,
      assetDecisionIds: ["asset-character"],
    });
  });
});

it("全量补图也核对已绑定的制作副本，来源冲突时不向出图服务报价", async () => {
  mocks.readSeries.mockResolvedValue({
    ...current,
    series: { ...current.series, status: "completed", assetDecisions: [] },
  });
  mocks.assetPlan.mockResolvedValueOnce({
    ready: false,
    summary: "制作副本已变化",
    selectedAssetIds: [],
    decisions: [],
  });
  classify("asset_images", { scope: "all" });
  const result = await send("全部共享资产都补图");
  expect(mocks.assetPlan).toHaveBeenCalledWith(
    "owner",
    ready,
    ["copy"],
    expect.objectContaining({ action: "judge" })
  );
  expect(result.receipt.text).toContain("制作副本已变化");
  expect(mocks.single).not.toHaveBeenCalled();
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
  classify("asset_analysis");
  await send("确认，但是是不是资产太多了，能重新提取一下资产吗");
  expect(mocks.assetPlan).toHaveBeenCalledWith(
    "owner",
    ready,
    ["copy"],
    expect.objectContaining({ action: "explain" })
  );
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
  writingGoal();
  mocks.decision.mockResolvedValue(
    '{"intent":"write_screenplay","confidence":0.98,"episodeCount":20}'
  );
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
it("识别先写完整剧本再全剧审核修复的自然语言，不启动成片", async () => {
  mocks.readRun.mockResolvedValue({
    ...ready,
    workflow: "production",
    configId: "config",
    modelId: "old",
  });
  writingGoal();
  mocks.decision.mockResolvedValue(
    '{"intent":"write_screenplay","episodeCount":10,"episode":null,"confidence":0.99}'
  );
  mocks.scripts.mockResolvedValue([]);
  mocks.createRun.mockResolvedValue({
    ...writing,
    id: "draft",
    brief: { ...brief, episodeCount: 10 },
  });
  const { receipt } = await send("全做审核，并修复 全部10集，先把完整剧本写完");
  expect(mocks.decision).toHaveBeenCalledTimes(1);
  expect(mocks.series).not.toHaveBeenCalled();
  expect(mocks.single).not.toHaveBeenCalled();
  expect(mocks.createRun).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({ episodeCount: 10 }),
    "config",
    "model",
    "op",
    "run",
    "screenplay",
    expect.any(String),
    "script"
  );
  expect(receipt.text).toContain("10 集");
  expect(receipt.text).toContain("审读、返修和复核");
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
  classify("discussion", { search: "audience" });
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
  writingGoal();
  mocks.decision.mockResolvedValue(
    '{"intent":"write_screenplay","episodeCount":20,"confidence":0.99}'
  );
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
  const { nextSerialStep, serialLeaseUntil } =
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
  const planned = await nextSerialStep(model, context, "两人争吵", researched);
  expect(mocks.chat.mock.calls[0][1]).toMatchObject({
    maxTokens: 32768,
    timeoutMs: 600000,
  });
  expect(serialLeaseUntil(researched) - Date.now()).toBeGreaterThan(600000);
  expect(serialLeaseUntil(planned) - Date.now()).toBeLessThanOrEqual(360000);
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
  ).rejects.toThrow("请在「模型配置 > 联网搜索」中启用并测试");
});
it("受众检索遇到限流时不清空搜索模型并重发请求", async () => {
  const { researchAudience } = await import("@/services/creation-audience");
  const config = {
    model: "research",
    extraConfig: {
      webSearchTransport: "responses",
      webSearchModel: "research",
    },
  };
  mocks.searchConfig.mockResolvedValue(config);
  mocks.search.mockRejectedValueOnce(
    new Error("联网搜索被上游限流（HTTP 429）")
  );
  await expect(researchAudience("owner", "微信视频号")).rejects.toThrow(
    "HTTP 429"
  );
  expect(mocks.search).toHaveBeenCalledTimes(1);
  expect(mocks.search).toHaveBeenCalledWith(
    config,
    expect.stringContaining("微信视频号")
  );
  expect(mocks.chat).not.toHaveBeenCalled();
});
it("已完成的独立候选查进度不进入视频制作", async () => {
  mocks.readSeries.mockResolvedValue(undefined);
  mocks.readRun.mockResolvedValue({
    ...ready,
    serialProgress: "20 集已完成审读",
    workflow: "screenplay",
  });
  mocks.decision.mockResolvedValue(
    '{"intent":"status","episodeCount":null,"episode":null,"confidence":0.99}'
  );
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
  writingGoal();
  mocks.decision.mockResolvedValue(
    '{"intent":"write_screenplay","confidence":0.98,"episodeCount":20}'
  );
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

describe("由作者提交待定问题", () => {
  const questions = [
    { question: "选哪条线？", options: ["守住房子", "要回退休金"] },
  ];
  it("讨论末尾的问题附在回执里，只有作者做选择，不生成作品", async () => {
    mocks.chat.mockResolvedValue(
      "先选主线。\n<questions>" + JSON.stringify(questions) + "</questions>"
    );
    const { receipt, director } = await send(
      "不确定的选择也要问我，让我选择提交",
      { thread: "new" }
    );
    expect(receipt.questions).toEqual(questions);
    expect(receipt.text).not.toContain("<questions>");
    expect(director?.plan.requiresConfirmation).toBe(true);
    expect(mocks.brief).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it("创建项目时有待定问题，先提问不调度", async () => {
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"write_screenplay","confidence":0.98}'
    );
    mocks.brief.mockResolvedValue({ brief, questions, reply: "有两个方向。" });
    const output = await send("写一个家庭伦理短剧剧本", { thread: "new" });
    expect(output.receipt.questions).toEqual(questions);
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  });
  it("选择里的制作、搜索和重写字样都只作为偏好读入，不会授权执行", async () => {
    mocks.scripts.mockResolvedValue([]);
    const message =
      "我的创作选择\n选哪条线？ 确认全剧制作，重写剧本，搜索最火题材";
    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "讨论主线", requestId: "ask" },
        output: { receipt: { text: "请选", questions } },
      },
    ]);
    mocks.chat.mockResolvedValue("收到你的选择。");
    const { receipt } = await send(message, {
      choiceReply: {
        turnId: "ask",
        answers: ["确认全剧制作，重写剧本，搜索最火题材"],
      },
    });
    expect(receipt.text).toContain("收到你的选择");
    expect(mocks.chat).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(mocks.chat.mock.calls[0][0][1].content);
    expect(payload.history[0].answer).toContain("守住房子");
    expect(payload.question).toContain("确认全剧制作");
    expect(mocks.search).not.toHaveBeenCalled();
    expect(mocks.single).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
});

it.each(["继续", "确认", "可以"])(
  "仍有未选的创作方向时，%s 不等于接受推荐，更不能建项",
  async (message) => {
    const questions = [
      { question: "沿用故事吗？", options: ["只学节奏", "续写"] },
    ];
    mocks.history.mockResolvedValue([
      {
        status: "COMPLETED",
        input: { message: "讨论开场", requestId: "ask" },
        output: { receipt: { text: "请选", questions } },
      },
    ]);
    classify("clarify");
    const { receipt } = await send(message, { thread: "new" });
    expect(receipt.questions).toEqual(questions);
    expect(mocks.brief).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.series).not.toHaveBeenCalled();
  }
);

it("新项目先询问未决选择，保留十集连续写作目标，明确启动后才写作", async () => {
  writingGoal();
  mocks.decision.mockResolvedValue(
    '{"intent":"write_screenplay","confidence":0.98,"episodeCount":10}'
  );
  mocks.readRun.mockResolvedValue(null);
  const message = "全做审核，并修复 全部10集，先把完整剧本写完";
  const questions = [
    {
      question: "单集时长按什么标准控制？",
      options: ["60—90秒弹性控制（推荐）", "固定80秒"],
    },
  ];
  mocks.brief
    .mockResolvedValueOnce({ brief, questions, reply: "请选时长" })
    .mockResolvedValue({ brief: { ...brief, seconds: 90 } });
  const first = await send(message, { thread: "new" });
  expect(first.goal).toEqual({ command: "screenplay", seriesCount: 10 });
  expect(first.receipt.questions).toEqual(questions);
  const history = [
    { status: "COMPLETED", input: { message, requestId: "q" }, output: first },
  ];
  mocks.history.mockResolvedValue(history);
  mocks.chat.mockResolvedValue("已收到，请明确开始。");
  const reply = {
    thread: "new",
    choiceReply: { turnId: "q", answers: [0] },
    message: "我的创作选择\n单集时长按什么标准控制？ 60—90秒弹性控制（推荐）",
  };
  mocks.goal.mockResolvedValueOnce(
    JSON.stringify({
      mode: "discuss",
      scope: "other",
      doneWhen: "仅确认时长偏好",
    })
  );
  const second = await send(reply.message, reply);
  expect(mocks.createRun).not.toHaveBeenCalled();
  mocks.history.mockResolvedValue([
    { status: "COMPLETED", input: reply, output: second },
    ...history,
  ]);
  mocks.createRun.mockResolvedValue(writing);
  await send("开始", { thread: "new" });
  expect(mocks.createRun).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({
      episodeCount: 10,
      seconds: 75,
      secondsRange: { min: 60, max: 90 },
    }),
    "config",
    "model",
    "op",
    "new",
    "screenplay",
    expect.stringContaining(message)
  );
  expect(mocks.series).not.toHaveBeenCalled();
});
it.each(["先把剧本写完就行", "继续，先完成全部剧本"])(
  "沿用已有全剧集数且不重复开稿 %s",
  async (message) => {
    mocks.readRun.mockResolvedValue({
      ...writing,
      workflow: "screenplay",
      brief: { ...brief, episodeCount: 10 },
      serialProgress: "连续写作中",
      completedEpisodes: 3,
    });
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"continue_screenplay","episodeCount":10,"episode":null,"confidence":0.98}'
    );
    const { receipt } = await send(message);
    expect(receipt.text).toContain("已保存 3 集正文");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
  }
);
it("重试只恢复同一作品已提交的时长，不取失败选择、另一作品或模型推荐", async () => {
  mocks.readSeries.mockResolvedValue(undefined);
  mocks.readRun.mockResolvedValue({
    ...writing,
    status: "failed",
    retry: { phase: "writing", token: "key" },
  });
  mocks.retry.mockResolvedValue(writing);
  mocks.history.mockResolvedValue([
    {
      status: "FAILED",
      input: { message: "每集固定110秒" },
      output: { runId: "run" },
    },
    {
      status: "COMPLETED",
      input: { message: "每集固定120秒" },
      output: { runId: "other" },
    },
    {
      status: "COMPLETED",
      input: {
        message: "我的创作选择\n每集时长？ 60-90",
        choiceReply: { turnId: "q", answers: ["60-90"] },
      },
      output: { runId: "run", receipt: { text: "建议每集固定95秒" } },
    },
  ]);
  await send("重试制作", { retryToken: "key" });
  expect(mocks.retry).toHaveBeenCalledWith("owner", "run", "key", {
    seconds: 75,
    secondsRange: { min: 60, max: 90 },
  });
});

describe("主 Agent 按任务和语义决定续写范围", () => {
  const currentSerial = {
    ...ready,
    workflow: "screenplay",
    configId: "config",
    writingWorkspaceId: "original",
    brief: { ...brief, episodeCount: 10 },
    serialProgress: "10 集已完成候选稿审读",
    completedEpisodes: 10,
  };
  beforeEach(() => {
    mocks.readRun.mockResolvedValue(currentSerial);
    mocks.scripts.mockResolvedValue([]);
    mocks.createRun.mockResolvedValue(writing);
  });
  it.each([
    { status: "ready", serialReview: { total: 96 } },
    { status: "ready", serialProgress: "当前版本缺少完整的审读证据。" },
    { status: "failed", serialProgress: "待恢复" },
    { status: "unknown" },
  ])("否定重写时不重开任务 $status", async (state) => {
    mocks.readRun.mockResolvedValue({ ...currentSerial, ...state });
    writingGoal();
    mocks.decision.mockResolvedValue(
      '{"intent":"continue_screenplay","confidence":0.96}'
    );
    const { receipt } = await send("不是重写，是完成10集");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
    expect(receipt.href).toBe("/screenplays/original?stage=script");
    expect(receipt.text).toContain("已保存 10/10");
    if (state.status === "ready")
      expect(receipt.text).toContain(
        state.serialProgress ?? currentSerial.serialProgress
      );
  });
  it.each([
    { episodeCount: 20 },
    { episode: 10 },
    { questions: [{ question: "继续吗？", options: ["是", "否"] }] },
    { confidence: 0.62 },
  ])("范围有冲突或模型仍有疑问时展示选择 $episode", async (fields) => {
    mocks.readRun.mockResolvedValue({
      ...currentSerial,
      status: "failed",
      retry: { token: "live" },
    });
    writingGoal();
    mocks.decision.mockResolvedValue(
      JSON.stringify({
        intent: "continue_screenplay",
        confidence: 0.96,
        ...fields,
      })
    );
    const { receipt } = await send("再帮我处理一下");
    expect(receipt.questions?.length).toBeGreaterThan(0);
    expect(mocks.retry).not.toHaveBeenCalled();
    expect(mocks.createRun).not.toHaveBeenCalled();
  });
  it.each([
    '{"intent":"other","confidence":0.99}',
    '{"intent":"rewrite_screenplay","confidence":0.98',
  ])("其他意图或残缺 JSON 不能让旧指令启动改写 %s", async (response) => {
    mocks.readRun.mockResolvedValue({
      ...currentSerial,
      writingWorkspaceId: undefined,
      result: undefined,
      status: "failed",
    });
    mocks.decision.mockResolvedValueOnce(response);
    mocks.chat.mockResolvedValue("我会等您确认。");
    await send("重新创作剧本");
    expect(mocks.createRun).not.toHaveBeenCalled();
    expect(mocks.retry).not.toHaveBeenCalled();
  });
  it("刷新后按已保存的语义更新进度，不覆盖选择", async () => {
    mocks.decision
      .mockResolvedValueOnce('{"intent":"status","confidence":0.98}')
      .mockResolvedValueOnce('{"intent":"clarify","confidence":0.4}');
    const status = await send("当前写到哪了");
    const choice = await send("剧本写完了吗");
    mocks.readRun.mockResolvedValue({
      ...currentSerial,
      result: undefined,
      serialProgress: "作者已编辑，请重新审核。",
    });
    mocks.history.mockResolvedValue([
      {
        id: "b",
        status: "COMPLETED",
        input: { requestId: "b", message: "剧本写完了吗" },
        output: choice,
      },
      {
        id: "a",
        status: "COMPLETED",
        input: { requestId: "a", message: "当前写到哪了" },
        output: status,
      },
    ]);
    const { turns } = await readCreationConversation("owner", "run");
    expect(turns[1].receipt?.questions).toHaveLength(1);
    expect(turns[0].receipt?.text).toContain("作者已编辑");
  });
});

it("剧本工作区尚未建立时，重写也不能启动制作任务", async () => {
  mocks.readRun.mockResolvedValue({
    ...writing,
    status: "failed",
    workflow: "screenplay",
    serialProgress: "还没有工作区",
  });
  writingGoal();
  mocks.decision.mockResolvedValue(
    '{"intent":"rewrite_screenplay","confidence":0.99}'
  );
  const { receipt } = await send("推翻之前的故事另写一版");
  expect(receipt.questions).toHaveLength(1);
  expect(mocks.createRun).not.toHaveBeenCalled();
  expect(mocks.single).not.toHaveBeenCalled();
});
it("新剧采纳长回复末尾的分镜建议时沿用本剧初稿，只在对话中设计", async () => {
  const advice = "下一步建议把这五场戏拆成分镜头剧本。";
  const answer = "本轮仅讨论。第一场" + "走进房间。".repeat(200) + advice;
  mocks.history.mockResolvedValue([
    {
      status: "COMPLETED",
      input: { message: "先讨论剧本", requestId: "previous" },
      output: { screenplayIntent: "discussion", receipt: { text: answer } },
    },
  ]);
  classify("storyboard");
  mocks.chat.mockResolvedValue("第一镜，推开房门。");
  const { receipt } = await send("行，就照你说的往下做", {
    thread: "new-draft",
  });
  const context = JSON.parse(mocks.decision.mock.calls[0][0][1].content);
  expect(context.currentProject).toBeNull();
  expect(context.recentConversation[0].agent).toContain("第一场");
  expect(context.recentConversation[0].agent).toContain(advice);
  expect(context.recentConversation[0].agent.length).toBeLessThanOrEqual(700);
  expect(
    JSON.parse(mocks.chat.mock.calls[0][0][1].content).history[0].answer
  ).toBe(answer);
  expect(receipt.text).toContain("本轮仅讨论");
  expect(receipt.text).toContain("第一镜");
  expect(mocks.createRun).not.toHaveBeenCalled();
  expect(mocks.single).not.toHaveBeenCalled();
});

it("旧风格报错刷新只给重试提示，保留原消息和历史记录", async () => {
  const text = JSON.stringify([
    { code: "too_big", path: ["style"], maximum: 100 },
  ]);
  const message = "按照你的建议来吧";
  const failed = {
    status: "FAILED",
    input: { requestId: "failed", message },
    output: { receipt: { text }, screenplayIntent: "write_screenplay" },
  };
  mocks.history.mockResolvedValue([failed]);
  const { turns } = await readCreationConversation("owner", "new-draft");
  expect(turns[0].message).toBe(message);
  expect(turns[0].receipt?.text).toMatch(/风格.*编辑并重试/u);
  expect(failed.output.receipt.text).toBe(text);
  expect(mocks.write).not.toHaveBeenCalled();
  for (const other of [
    "[服务不可用]",
    '[{"code":"too_big","path":["audience"],"maximum":100}]',
  ]) {
    mocks.history.mockResolvedValue([
      { ...failed, output: { receipt: { text: other } } },
    ]);
    const history = await readCreationConversation("owner", "new-draft");
    expect(history.turns[0].receipt?.text).toBe(other);
  }
});

it("语义分流只读取当前会话和任务，讨论决策不能触发旧的重写命令", async () => {
  mocks.history.mockResolvedValue([
    {
      status: "COMPLETED",
      input: { sessionId: "other", message: "其他会话" },
      output: { runId: "run", receipt: { text: "推翻现稿" } },
    },
  ]);
  mocks.decision.mockResolvedValue(
    '{"intent":"discussion","confidence":0.99,"questions":[]}'
  );
  mocks.scripts.mockResolvedValue([]);
  mocks.chat.mockResolvedValue("好，先讨论。");
  const { receipt } = await send("重新创作剧本，别改先讨论", {
    sessionId: "current",
  });
  expect(
    JSON.parse(mocks.decision.mock.calls[0][0][1].content).recentConversation
  ).toEqual([]);
  expect(receipt.text).toContain("本轮仅讨论");
  expect(mocks.createRun).not.toHaveBeenCalled();
});

it("关闭创作 Agent 只结束待处理对话，过期处理中任务仍按原规则回收", async () => {
  const pending = {
    id: "pending-turn",
    status: "PENDING",
    updatedAt: new Date("2026-12-29T03:00:00.000Z"),
    output: {},
    input: { kind: "creation_conversation_turn", userId: "owner" },
  };
  const processing = {
    id: "processing-turn",
    status: "PROCESSING",
    updatedAt: new Date(),
    output: { activity: "正在处理" },
    input: { kind: "creation_conversation_turn", userId: "owner" },
  };
  const expired = {
    id: "expired-turn",
    status: "PROCESSING",
    updatedAt: new Date(Date.now() - 20 * 60_000),
    output: {},
    input: { kind: "creation_conversation_turn", userId: "owner" },
  };
  mocks.history.mockImplementation(
    async (query: { where: { status: unknown; updatedAt?: unknown } }) =>
      query.where.status === "PENDING"
        ? [pending]
        : query.where.updatedAt
          ? [expired]
          : [processing]
  );
  mocks.write.mockResolvedValue({ count: 1 });

  await stopDisabledCreationConversationTasks();
  await sweepCreationConversation({ claimPending: false });

  const updates = mocks.write.mock.calls.map(([call]) => call);
  expect(updates).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        where: expect.objectContaining({
          id: "pending-turn",
          status: "PENDING",
        }),
        data: expect.objectContaining({ status: "FAILED" }),
      }),
      expect.objectContaining({
        where: expect.objectContaining({
          id: "expired-turn",
          status: "PROCESSING",
        }),
        data: expect.objectContaining({ status: "FAILED" }),
      }),
    ])
  );
  expect(
    updates.some(
      (call: { where?: { id?: string } }) =>
        call.where?.id === "processing-turn"
    )
  ).toBe(false);
});

it("第一条对话未完成时，扫描不会阻塞第二条对话启动", async () => {
  const first = {
    id: "first-turn",
    status: "PENDING",
    updatedAt: new Date(),
    output: {},
    input: { kind: "creation_conversation_turn", userId: "owner" },
  };
  const second = {
    id: "second-turn",
    status: "PENDING",
    updatedAt: new Date(),
    output: {},
    input: { kind: "creation_conversation_turn", userId: "owner" },
  };
  let releaseFirst!: () => void;
  mocks.history.mockImplementation(
    async (query: { where: { status: unknown } }) =>
      query.where.status === "PENDING" ? [first, second] : []
  );
  mocks.turn.mockImplementation(
    async ({ where }: { where: { id: string } }) => ({
      input: {
        userId: "owner",
        requestId: where.id,
        thread: where.id,
        message: where.id === "first-turn" ? "第一条" : "第二条",
      },
    })
  );
  mocks.chat.mockImplementation(async (messages: unknown) => {
    if (JSON.stringify(messages).includes("第一条"))
      await new Promise<void>((resolve) => (releaseFirst = resolve));
    return "已处理";
  });

  await sweepCreationConversation();
  await vi.waitFor(() =>
    expect(
      mocks.chat.mock.calls.some(([messages]) =>
        JSON.stringify(messages).includes("第二条")
      )
    ).toBe(true)
  );
  await vi.waitFor(() => expect(releaseFirst).toEqual(expect.any(Function)));
  releaseFirst();
});
