import {
  continuesWriting,
  requestLabels,
  writingNextStep,
  type AgentWritingRequest,
} from "@/lib/creation-conversation";
import { describe, expect, it } from "vitest";
import {
  isScreenplayProgressQuestion,
  screenplayProgressReceipt,
} from "@/lib/creation-conversation";
import {
  parseDirectorDecision,
  productionIntent,
} from "@/services/creation-director-decision";
describe("创作对话的语义与执行边界", () => {
  it("识别剧本写作进度问题，并以当前任务保存数回答", () => {
    for (const question of [
      "在写剧本吗？",
      "剧本写完了吗",
      "现在好了吗",
      "已经保存了几集正文？",
    ])
      expect(isScreenplayProgressQuestion(question)).toBe(true);

    expect(
      screenplayProgressReceipt({
        id: "run",
        status: "failed",
        workflow: "screenplay",
        brief: {
          title: "退休金停了",
          requirements: "母亲停止供养后重新建立生活。",
          episodeCount: 10,
          seconds: 75,
          audience: "中老年女性",
          style: "现实家庭伦理",
          aspectRatio: "9:16",
        },
        configId: "config",
        modelId: "model",
        error: "本轮模型或保存请求未完成。",
        completedEpisodes: 0,
        retry: { phase: "writing", token: "retry-token" },
      }).text
    ).toContain("已保存 0/10 集正文");
  });

  const read = (fields: Record<string, unknown>, message = "按上文来") =>
    parseDirectorDecision(
      JSON.stringify({ confidence: 0.98, ...fields }),
      message
    );
  const action = (fields: Record<string, unknown>) => {
    const d = read(fields);
    return "confidence" in d ? productionIntent(d) : undefined;
  };
  it("讨论和澄清可以省略无效的专业方向，保留原问题与置信度", () => {
    const questions = [
      { question: "从谁的视角讲？", options: ["母亲", "女儿"] },
    ];
    for (const focus of [["G0", "G3"], "受众与节奏", "G13", { gate: "G4" }]) {
      expect(read({ intent: "discussion", focus })).toEqual(
        read({ intent: "discussion" })
      );
      expect(read({ intent: "clarify", focus, questions })).toMatchObject({
        intent: "clarify",
        questions,
      });
      expect(
        read({ intent: "discussion", focus, confidence: 0.3 }).intent
      ).toBe("clarify");
    }
    expect(read({ intent: "discussion", focus: "G11" })).toMatchObject({
      focus: "G11",
    });
  });
  it.each([
    { intent: "discussion", episode: 0 },
    { intent: "discussion", budget: 30 },
    { intent: "discussion", confidence: 2 },
    { intent: "confirm_quote" },
    { intent: "compose_canvas", canvas: "script" },
    { intent: "video", episode: 1 },
    { intent: "stop" },
  ])("无效专业方向不能掩盖其他错误或放行执行 %j", (fields) =>
    expect(read({ ...fields, focus: ["G0", "G3"] }).intent).toBe("unavailable")
  );
  it.each([
    [
      { intent: "open_screenplay", stage: "review" },
      { command: "screenplay", screenplayStage: "review" },
    ],
    [
      { intent: "open_screenplay", stage: "skeleton" },
      { command: "screenplay", screenplayStage: "skeleton" },
    ],
    [
      { intent: "production", episodeCount: 10 },
      { command: "series", seriesAction: "plan", seriesCount: 10 },
    ],
    [
      { intent: "series_status" },
      { command: "series", seriesAction: "status" },
    ],
    [{ intent: "series_stop" }, { command: "series", seriesAction: "stop" }],
    [
      { intent: "series_resume" },
      { command: "series", seriesAction: "resume" },
    ],
    [
      { intent: "production_status", episode: 10, view: "segments" },
      { command: "status", episode: 10, view: "segments" },
    ],
    [
      { intent: "production_status", episode: 12, view: "rough-cut" },
      { command: "status", episode: 12, view: "rough-cut" },
    ],
    [
      { intent: "production_status", episode: 2, view: "remaining" },
      { command: "status", episode: 2, view: "remaining" },
    ],
    [
      { intent: "video", episode: 7 },
      { command: "video", episode: 7 },
    ],
    [
      { intent: "storyboard", episode: 3 },
      { command: "storyboard", episode: 3 },
    ],
    [
      { intent: "export", episode: 5 },
      { command: "export", episode: 5 },
    ],
    [
      { intent: "asset_images", scope: "named", names: ["刘秀兰"] },
      { command: "assets", allSharedAssets: true, assetNames: ["刘秀兰"] },
    ],
    [
      { intent: "asset_images", scope: "category", kinds: ["location"] },
      { command: "assets", allSharedAssets: true, assetKinds: ["location"] },
    ],
    [{ intent: "asset_images", scope: "selected" }, { command: "assets" }],
  ])("受限工具只接语义指定的范围 %j", (decision, command) =>
    expect(action(decision)).toEqual(command)
  );
  it.each([
    "discussion",
    "asset_analysis",
    "clarify",
    "plan",
    "other",
    "confirm_quote",
    "status",
    "asset_status",
  ])("%s 不生成制作指令", (intent) =>
    expect(action({ intent })).toBeUndefined()
  );
  it.each([
    { intent: "asset_images" },
    { intent: "asset_images", scope: "all", names: ["刘秀兰"] },
    { intent: "asset_images", scope: "named" },
    { intent: "asset_images", scope: "category" },
    { intent: "asset_images", scope: "all", episode: 2 },
    { intent: "confirm_quote", episode: 1 },
    { intent: "storyboard", episodeCount: 5 },
    {
      intent: "edit_storyboard",
      episode: 1,
      edit: { shot: 2, field: "visual", value: "模型添加的内容" },
    },
    { intent: "stop", confidence: 0.31 },
    {
      intent: "series_resume",
      questions: [{ question: "继续吗？", options: [] }],
    },
  ])("语义不完整、有冲突或修改内容没有依据时追问 %j", (fields) =>
    expect(read(fields).intent).toBe("clarify")
  );
  it.each([
    { intent: "asset_images", scope: "all", budget: 50 },
    { intent: "production", seriesId: "fake" },
    { intent: "confirm_quote", assetDecisionHash: "fake" },
    { intent: "video", episode: 0 },
    { intent: "unsafe" },
  ])("拒绝无法校验的模型字段 %j", (fields) =>
    expect(read(fields).intent).toBe("unavailable")
  );
});

describe("统一的继续按钮（A-157）", () => {
  const request = (props: Partial<AgentWritingRequest>) => ({
    action: "resume" as const,
    runId: "run",
    workspaceId: "draft",
    version: 1,
    ...props,
  });
  const notice = { title: "", text: "" };
  it("不需要作者选择的操作都叫继续，并说清接下来做什么", () => {
    const steps = (
      Object.keys(requestLabels) as AgentWritingRequest["action"][]
    )
      .filter((action) => continuesWriting(request({ action })))
      .map((action) => writingNextStep(notice, request({ action })));
    expect(steps).toHaveLength(7);
    expect(steps.every((text) => /^接下来.+文字.+。$/.test(text!))).toBe(true);
  });
  it("需要选择或承担费用风险的操作保留原名", () => {
    for (const action of [
      "confirm_brief",
      "adopt",
      "ask",
      "allow_retry",
      "stop_unknown",
      "adopt_script",
      "optimize_script",
    ] as const) {
      expect(continuesWriting(request({ action }))).toBe(false);
      expect(writingNextStep(notice, request({ action }))).toBeUndefined();
    }
  });
  it("说明按进度卡的具体情况变化", () => {
    expect(
      writingNextStep(
        { ...notice, draftRepair: "修订全剧规划" },
        request({ reviewId: "review", jobId: "job" })
      )
    ).toBe("接下来修订全剧规划，再自动复审。各用 1 次文字调用。");
    expect(
      writingNextStep({ ...notice, nextOperation: "生成正文" }, request({}))
    ).toContain("接下来生成正文。");
    expect(
      writingNextStep(notice, request({ action: "recover_review" }))
    ).toContain("不使用文字调用");
  });
});
