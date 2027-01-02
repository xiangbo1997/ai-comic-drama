import { writingRepairRegressions } from "@/lib/screenplay/repair-regression";
import { beforeEach, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import { TruncatedOutputError } from "@/services/ai/errors";
import { readthroughChecks } from "@/lib/screenplay/readthrough";
import {
  formatWritingArtifact,
  generateReadthrough,
  generateWritingArtifact,
  preflightWritingGeneration,
  readWritingReviewResponse,
  readWritingDraftResponse,
  WritingGenerationError,
  WritingRepairRegressionError,
  writingOutputRetry,
} from "@/services/screenplay/generation";
import {
  defaultWritingSettings,
  SKELETON_DIMENSIONS,
  STORY_DOCTOR_DIMENSIONS,
  UNIT_DIMENSIONS,
  PLAN_DIMENSIONS,
} from "@/lib/screenplay/contracts";
import type {
  WritingGenerationContext,
  WritingArtifactSnapshot,
} from "@/lib/screenplay/types";
import { writingPlanningImpact } from "@/lib/screenplay/planning-impact";
import {
  COMEDY_WRITING_AGENT,
  WECHAT_FAMILY_WRITING_AGENT,
} from "@/lib/screenplay/writing-agents";
import { computeWritingDependencies } from "@/services/screenplay/store";
import {
  writingIdeaContent,
  writingStoryRequirements,
} from "@/lib/screenplay/story-requirements";
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const skeleton = {
  title: "老号",
  logline: "母亲重开老字号",
  synopsis: "林秀兰被家人否定，凭手艺与伙伴重开老字号，最终定下自己的规矩。",
  ending: "她守住老号，也守住自己的边界。",
  characters: [
    {
      id: "c1",
      name: "林秀兰",
      aliases: [],
      description: "餐饮手艺人",
      goal: "守住老号",
      flaw: "习惯退让",
      arc: "从退让到定规矩",
    },
  ],
  arcs: [
    {
      id: "arc1",
      characterId: "c1",
      start: "习惯退让",
      turn: "拒绝卖店",
      end: "定下规矩",
    },
  ],
  facts: [
    {
      id: "fact1",
      subjectId: "c1",
      value: "拥有钥匙",
      unit: "把",
      establishedUnitKey: "e1",
      evidence: "林秀兰保管钥匙",
    },
  ],
  promise: "让人物通过有代价的行动实现成长",
};
const context = (
  action: WritingGenerationContext["action"] = "skeleton"
): WritingGenerationContext => ({
  settings: { ...defaultWritingSettings(), requirements: "林秀兰重开老字号" },
  action,
  artifactKind: "skeleton",
  unitKey: "global",
  unit: null,
  artifacts: [],
  units: [],
  author: null,
  referenceExcerpts: [],
  target: null,
  review: null,
});
const artifact = (): WritingArtifactSnapshot => ({
  id: "a",
  kind: "skeleton",
  unitKey: "global",
  revisionId: "r1",
  version: 1,
  content: skeleton,
  text: "林秀兰被家人否定，凭手艺与伙伴重开老字号。",
  contentHash: "h",
  dependenciesHash: "d",
  locked: false,
  stale: false,
  confirmed: false,
  projectionStatus: "current",
  review: null,
});
beforeEach(() => vi.clearAllMocks());

it.each([true, false])("审读请求只发送单路材料，默剧 %s", async (silent) => {
  const text = "1-1 内 日 厨房\n△她拿走钥匙。\n阿明：你别走！";
  const checks = readthroughChecks(text, silent);
  for (const check of checks) {
    vi.mocked(chatCompletion).mockResolvedValueOnce("独立回执");
    await generateReadthrough(check, config);
  }
  const calls = vi.mocked(chatCompletion).mock.calls;
  expect(calls).toHaveLength(silent ? 1 : 2);
  expect(calls[0][0]).toHaveLength(2);
  expect(JSON.stringify(calls[0][0])).toContain("她拿走钥匙");
  expect(JSON.stringify(calls[0][0])).not.toContain("你别走");
  if (!silent) {
    expect(calls[1][0]).toHaveLength(2);
    expect(JSON.stringify(calls[1][0])).toContain("你别走");
    expect(JSON.stringify(calls[1][0])).not.toMatch(/她拿走钥匙|独立回执/u);
  }
});

it("正式骨架生成只把创作 Agent 原始规划作为待核对资料", () => {
  const ctx = context();
  ctx.requirementsBaseline = {
    revisionId: "baseline-1",
    contentHash: "baseline-hash",
  };
  ctx.creationPlan = {
    sourceTaskId: "task-1",
    contentHash: "plan-hash",
    text: "第1集：婆媳在饭桌上争执，主角作出选择。",
  };
  const prepared = preflightWritingGeneration(ctx);
  const payload = JSON.parse(prepared.built.serialized) as {
    creationAgentPlan?: {
      sourceTaskId: string;
      contentHash: string;
      text: string;
    };
  };
  expect(payload.creationAgentPlan).toEqual(ctx.creationPlan);
  expect(prepared.system).toContain("只能作为待核对参考");
  expect(prepared.system).toContain("不得把其中的推断");
});

function ideaContext(action: WritingGenerationContext["action"]) {
  const ctx = context(action);
  ctx.artifactKind = "idea";
  ctx.settings.storyBrief = { audience: "家庭短剧观众" };
  ctx.storyRequirements = writingStoryRequirements("老号", ctx.settings);
  ctx.target = {
    ...artifact(),
    kind: "idea",
    text: ctx.settings.requirements,
    content: writingIdeaContent("老号", ctx.settings),
  };
  return ctx;
}

it("故事需求审核修复数组项间多余的右括号，保留报告证据并拒绝截断", async () => {
  const ctx = ideaContext("review");
  const evidence = [
    { revisionId: ctx.target!.revisionId, quote: ctx.target!.text },
  ];
  const report = JSON.stringify({
    protocol: 2,
    summary: '原始意见保留 }},{ 和 "引文"。',
    dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
      key,
      status: "PASS",
      score: 8,
      evidence,
      reason: "引用当前需求。",
    })),
    issues: [],
    chains: [],
    coveredEpisodes: [],
  });
  const content = report.replace('},{"key":', '}},{"key":');
  expect(content).not.toBe(report);
  vi.mocked(chatCompletion).mockResolvedValueOnce(content);
  const result = await generateWritingArtifact(ctx, config);
  expect(result.text).toBe(ctx.target!.text);
  expect(result.review?.summary).toBe('原始意见保留 }},{ 和 "引文"。');
  expect(result.review?.dimensions).toHaveLength(10);
  expect(result.review?.dimensions[0].evidence).toContain(ctx.target!.text);
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect(() =>
    readWritingReviewResponse(content.slice(0, -2), ctx, config.model)
  ).toThrow(WritingGenerationError);
});

it("故事需求分析只生成候选，并保留可核对的需求与参考引文", async () => {
  const ctx = ideaContext("analyze_requirements");
  ctx.referenceExcerpts = [
    {
      id: "ref-1",
      hash: "h",
      block: 0,
      start: 0,
      end: 8,
      text: "深巷里有一间旧店",
    },
  ];
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      analysis: "需要明确主角目标和执行场景。",
      suggestions: [
        {
          id: "model-1",
          field: "protagonistGoal",
          value: "把旧餐馆重新开起来",
          reason: "目标更具体",
          evidence: "林秀兰重开老字号",
        },
        {
          id: "model-2",
          field: "background",
          value: "老街商圈",
          reason: "参考用作场景启发",
          evidence: "深巷里有一间旧店",
        },
        {
          id: "model-3",
          field: "endingDirection",
          value: "团圆结局可作候选",
          reason: "留待作者选择",
          evidence: "未提供的内容",
        },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.text).toBe(ctx.target?.text);
  expect(result.review).toBeUndefined();
  expect(result.content).toMatchObject({
    requirementsSuggestions: {
      suggestions: [
        { field: "protagonistGoal", evidence: "林秀兰重开老字号" },
        { field: "background", evidence: "深巷里有一间旧店" },
        { field: "endingDirection" },
      ],
    },
  });
  expect(JSON.stringify(result.content)).not.toContain("未提供的内容");
  expect(preflightWritingGeneration(ctx).system).not.toContain(
    "当前阶段 Skill（episode-screenplay-writer）"
  );
});

it("需求按选中审核字段出候选，拒绝过时审核及非所选字段", async () => {
  const ctx = ideaContext("revise");
  ctx.review = {
    id: "review-1",
    status: "needs_review",
    summary: "缺目标与背景",
    dimensions: [],
    readManifest: [],
    createdAt: "",
    model: "test",
    contentHash: ctx.target!.contentHash,
    dependenciesHash: ctx.target!.dependenciesHash,
    issues: (["protagonistGoal", "background"] as const).map(
      (requirementField) => ({
        id: requirementField,
        requirementField,
        status: "FIX_REQUIRED",
        repair: "automatic",
        location: "故事需求",
        message: "未填写",
        evidence: "",
        proposedChange: "补足信息",
        severity: "warning",
      })
    ),
  };
  ctx.repairSelection = { reviewId: "review-1", issueIds: ["protagonistGoal"] };
  expect(() =>
    preflightWritingGeneration({
      ...ctx,
      repairSelection: { ...ctx.repairSelection!, reviewId: "old" },
    })
  ).toThrow("重新选择");
  expect(() =>
    preflightWritingGeneration({
      ...ctx,
      repairSelection: { ...ctx.repairSelection!, issueIds: ["unknown"] },
    })
  ).toThrow("重新选择");
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      analysis: "补全已选问题。",
      suggestions: [
        {
          id: "1",
          field: "protagonistGoal",
          value: "保住老字号",
          reason: "缩小目标范围",
        },
        {
          id: "2",
          field: "background",
          value: "老街商圈",
          reason: "不在本轮范围",
        },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.text).toBe(ctx.target?.text);
  expect(result.content).toMatchObject({
    requirementsSuggestions: { suggestions: [{ field: "protagonistGoal" }] },
  });
});
it("历史个人 Skill 不参与新生成或解析", () => {
  const ctx = context();
  const entry = {
    id: "0dae2cdd-cdfa-498c-a614-e5b0e1972883",
    name: "可见动作",
    content: "先写角色交还钥匙的动作。",
    version: 2,
  };
  ctx.settings.personalSkills = [entry];
  const { system, built } = preflightWritingGeneration(ctx);
  expect(system).not.toContain("编剧方法与审稿偏好");
  expect(system).not.toContain(entry.content);
  expect(built.serialized).not.toContain(entry.content);
  expect(
    preflightWritingGeneration({ ...ctx, action: "parse", target: artifact() })
      .built.serialized
  ).not.toContain(entry.content);
});
it("任务只将选定版本的个人 Skill 注入生成，解析保持原合同", () => {
  const ctx = {
    ...context(),
    builtinSkills: [],
    personalSkills: [
      {
        id: "0dae2cdd-cdfa-498c-a614-e5b0e1972883",
        name: "场面偏好",
        content: "让交接发生在餐馆门口。",
        version: 3,
      },
    ],
  };
  const generation = preflightWritingGeneration(ctx);
  expect(generation.system).toContain("让交接发生在餐馆门口。");
  expect(generation.system).not.toContain("当前阶段 Skill");
  expect(generation.built.serialized).not.toContain("让交接发生在餐馆门口。");
  const parsing = preflightWritingGeneration({
    ...ctx,
    action: "parse",
    target: artifact(),
  });
  expect(parsing.system).not.toContain("让交接发生在餐馆门口。");
});
it("改成12集后重新生成使用已保存参数，拒绝模型返回旧40集", async () => {
  const ctx = context();
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 12,
    targetEpisodeSeconds: 75,
  };
  ctx.settings.wordsPerUnit = 600;
  const episodes = (count: number) =>
    Array.from(
      { length: count },
      (_, i) => `第${i + 1}集（E${i + 1}）：林秀兰作出决定，承担经营后果。`
    ).join("\n");
  ctx.target = {
    ...artifact(),
    stale: true,
    content: { ...skeleton, synopsis: episodes(40) },
  };
  const { system, built } = preflightWritingGeneration(ctx);
  expect(system).toContain("全剧12集");
  expect(system).toContain("单集目标75秒");
  expect(system).toContain("600字");
  expect(built.payload.artifacts).toEqual([]);
  const config = {
    model: "test",
    apiKey: "unused",
    baseUrl: "https://example.test",
    protocol: "openai" as const,
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...skeleton, synopsis: episodes(40) })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    /需要12集.*40集/
  );
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...skeleton, synopsis: episodes(12) })
  );
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject({
    content: { synopsis: episodes(12) },
  });
});
it("分集审核能引用较早审核通过的正文原句", () => {
  const ctx = context("review");
  ctx.artifactKind = "outline";
  ctx.unitKey = "e40";
  ctx.unit = {
    id: "e40",
    key: "e40",
    title: "归来",
    order: 40,
    unitType: "episode",
    parentKey: null,
    summary: "她想起那只金镯。",
  };
  ctx.target = { ...artifact(), kind: "outline", unitKey: "e40" };
  const evidence = "△她把金镯交给店员，当场收款。";
  const source: WritingArtifactSnapshot = {
    ...artifact(),
    id: "script-e13",
    kind: "script",
    unitKey: "e13",
    revisionId: "rev-e13",
    text: evidence,
    content: {
      events: [
        {
          id: "sell",
          unitKey: "e13",
          actorId: "c1",
          action: "卖掉金镯",
          object: "金镯",
          outcome: "收款",
          characterIds: ["c1"],
          props: ["金镯"],
          evidence,
        },
      ],
    },
    review: {
      status: "pass",
      summary: "已审",
      dimensions: [],
      issues: [],
      contentHash: "h",
      dependenciesHash: "d",
      readManifest: [],
      model: "test",
      createdAt: "",
    },
  };
  ctx.artifacts = [
    ctx.target,
    {
      ...artifact(),
      kind: "plan",
      revisionId: "plan",
      content: { units: [ctx.unit] },
    },
    source,
    ...[38, 39].map((order) => ({
      ...artifact(),
      kind: "script" as const,
      revisionId: `rev-e${order}`,
      unitKey: `e${order}`,
    })),
  ];
  ctx.units = [13, 38, 39]
    .map((order) => ({
      ...ctx.unit!,
      id: `e${order}`,
      order,
      key: `e${order}`,
    }))
    .concat(ctx.unit);
  ctx.artifacts[1].content.units = ctx.units;
  const built = preflightWritingGeneration(ctx);
  expect(built.system).toContain(
    "当前阶段 Skill（screenplay-quality-auditor）"
  );
  expect(built.system).toContain("人物当时所知是否成立");
  expect(built.system).toContain("引用删减处及其前后承接");
  expect(built.built.payload.continuityEvidence).toEqual([
    expect.objectContaining({
      unitKey: "e13",
      revisionId: "rev-e13",
      eventId: "sell",
      evidence,
    }),
  ]);
  expect(built.built.readManifest).toContainEqual({
    id: "rev-e13",
    hash: "h",
    scope: "excerpt",
  });
  const snapshot = {
    settings: ctx.settings,
    artifacts: ctx.artifacts,
    references: [],
  };
  const before = computeWritingDependencies(snapshot, "outline", "e40");
  source.review!.status = "needs_review";
  expect(
    preflightWritingGeneration(ctx).built.payload.continuityEvidence
  ).toBeUndefined();
  expect(computeWritingDependencies(snapshot, "outline", "e40")).not.toEqual(
    before
  );
  source.review!.status = "pass";
  expect(computeWritingDependencies(snapshot, "outline", "e40")).toEqual(
    before
  );
  source.text = "不同的原文";
  expect(
    preflightWritingGeneration(ctx).built.payload.continuityEvidence
  ).toBeUndefined();
});
it("各模块只注入对应 Skill，原稿解析不加入创作规则", () => {
  const ctx = context();
  const system = (action: typeof ctx.action) =>
    preflightWritingGeneration({
      ...ctx,
      action,
      target: artifact(),
    }).system;
  expect(system("skeleton")).toContain(
    "当前阶段 Skill（short-drama-story-architect）"
  );
  expect(system("skeleton")).not.toContain("short-drama-story-craft");
  expect(system("skeleton")).toContain("对龙套出场和次要支线逐一试删");
  expect(system("skeleton")).toContain(
    "每三至四集安排一次有前置伏笔的重要反转或关系变化"
  );
  expect(system("skeleton")).toContain(
    "文件核验、办手续、咨询与调解只写影响当场选择的部分"
  );
  expect(system("skeleton")).toContain("在输出骨架前直接改正发现的问题");
  expect(system("review")).toContain("当前阶段 Skill（drama-story-doctor）");
  expect(system("review")).not.toContain("short-drama-story-architect");
  expect(system("parse")).not.toContain("当前阶段 Skill");
});
it("家庭标签保留可读层级，权益与照护约束进入写作提示", () => {
  const ctx = context();
  ctx.settings.tags = [
    "world:reality:乡村社会:当代村庄",
    "conflict:wealth:拆迁补偿分配",
    "conflict:wealth:财产争夺",
    "conflict:family:养老照护责任",
    "payoff:emotion:女性成长:女性觉醒",
  ];
  ctx.settings.primaryConflictTag = "conflict:family:养老照护责任";
  ctx.settings.tagStoryPositioning = "通过合法方式拿回财产与生活主动权。";
  const {
    built: { payload },
    system,
  } = preflightWritingGeneration(ctx);
  expect(payload.settings.tags).toContain("现实生活 / 乡村社会 / 当代村庄");
  expect(payload.settings.tags).toContain("关系与情绪 / 女性成长 / 女性觉醒");
  expect(payload.settings.tagGuidance?.join("\n")).toContain(
    "不足以预定补偿归属"
  );
  expect(payload.settings.tagGuidance?.join("\n")).toContain("现实可行的交接");
  expect(payload.settings.tagGuidance?.join("\n")).toContain(
    "分别交代登记权属、实际居住安排、签署或处置权限"
  );
  expect(payload.settings.tagCreativeConstraints).toMatchObject({
    mainConflict: "家庭伦理冲突 / 养老照护责任",
    supportingConflicts: [
      "阶层财富冲突 / 拆迁补偿分配",
      "阶层财富冲突 / 财产争夺",
    ],
    storyPositioning: ctx.settings.tagStoryPositioning,
  });
  expect(system).toContain(
    "落实为人物行动、因果转折、伏笔、阶段兑现与每集钩子"
  );
});
it("骨架提示使用已保存的剧名，默认名称留给模型拟定", () => {
  const ctx = {
    ...context(),
    workspaceTitle: "《房本上的最后一笔》",
    skeletonOptionCount: 2,
  };
  const { built, system } = preflightWritingGeneration(ctx);
  expect(JSON.parse(built.serialized).workspaceTitle).toBe(ctx.workspaceTitle);
  expect(system).toContain("每套方案沿用这个剧名");
  expect(
    preflightWritingGeneration({ ...ctx, workspaceTitle: "未命名剧本" }).built
      .payload
  ).not.toHaveProperty("workspaceTitle");
});
it("分集正文的实际写作提示保留对白取舍规则", () => {
  const { system } = preflightWritingGeneration(staged("script"));
  expect(system).toContain("对白优先压缩重复转述、无信息的应答和口头复读");
  expect(system).toContain("确认每句回应仍有来由");
});
it("特别要求进入提示，续写使用原稿结尾并保留已发生事实", () => {
  const ctx = context();
  ctx.settings.specialRequirements = ["industry_knowledge"];
  ctx.settings.referenceIntent = "continue";
  ctx.settings.referenceIds = ["original"];
  ctx.referenceExcerpts = [
    {
      id: "original",
      hash: "source-hash",
      block: 9,
      start: 100,
      end: 108,
      text: "她把钥匙还给了姐姐。",
      isEnding: true,
    },
  ];
  const prompt = preflightWritingGeneration(ctx);
  expect(prompt.built.serialized).toContain("嵌入行业知识");
  expect(prompt.system).toContain("从参考原稿结尾接续");
  expect(prompt.system).toContain("已发生事实");
  expect(prompt.built.serialized).toContain("她把钥匙还给了姐姐");
  ctx.referenceExcerpts[0].isEnding = false;
  expect(() => preflightWritingGeneration(ctx)).toThrow("找不到资料结尾");
});
it("重写要求保存资料，不拦截已有稿件的审稿", () => {
  const ctx = context();
  ctx.settings.referenceIntent = "rewrite";
  expect(() => preflightWritingGeneration(ctx)).toThrow("先保存参考资料");
  ctx.action = "review";
  ctx.target = artifact();
  expect(preflightWritingGeneration(ctx).isReview).toBe(true);
});
it("只为已选择视频号家庭伦理 Agent 的作品提供专用写作和审稿要求", () => {
  const ctx = context();
  expect(
    JSON.parse(preflightWritingGeneration(ctx).built.serialized)
  ).not.toHaveProperty("writingAgent");
  ctx.settings.writingAgentId = WECHAT_FAMILY_WRITING_AGENT;
  for (const action of ["skeleton", "review"] as const) {
    ctx.action = action;
    ctx.target = action === "review" ? artifact() : null;
    const { writingAgent } = JSON.parse(
      preflightWritingGeneration(ctx).built.serialized
    );
    expect(writingAgent).toMatchObject({
      id: WECHAT_FAMILY_WRITING_AGENT,
      audience: expect.stringContaining("45—65"),
      instructions: expect.arrayContaining([
        expect.stringContaining("区分借款、担保、联系人"),
        expect.stringContaining("至少有一场家庭关系的当面冲突或生活选择"),
        expect.stringContaining("不能连续用查账、催款、手续或条款解释填集"),
      ]),
    });
  }
});
it("搞笑反转编剧的写稿和审稿要求放在通用要求后面，其他编剧不带", () => {
  const ctx = context();
  for (const id of [undefined, WECHAT_FAMILY_WRITING_AGENT] as const) {
    ctx.settings.writingAgentId = id;
    expect(preflightWritingGeneration(ctx).system).not.toContain("搞笑反转");
  }
  ctx.settings.writingAgentId = COMEDY_WRITING_AGENT;
  const draft = preflightWritingGeneration(ctx);
  expect(draft.system.indexOf("同一种误会重来几次是故意的")).toBeGreaterThan(
    draft.system.indexOf("先确定人物要什么")
  );
  expect(draft.system).not.toContain("按误会喜剧来审");
  const { writingAgent } = JSON.parse(draft.built.serialized);
  expect(Object.keys(writingAgent)).toEqual([
    "id",
    "name",
    "description",
    "audience",
    "instructions",
  ]);
  ctx.action = "review";
  ctx.target = artifact();
  const review = preflightWritingGeneration(ctx).system;
  expect(review).toContain("按误会喜剧来审");
  expect(review).not.toContain("同一种误会重来几次是故意的");
});
it("生成一次只提交一个显式禁重试且隐藏正文观测的文字调用", async () => {
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(skeleton));
  const result = await generateWritingArtifact(context(), {
    apiKey: "private",
    baseUrl: "https://example.test",
    model: "mock",
    protocol: "openai",
  });
  expect(result.content.title).toBe("老号");
  expect(result.text).toContain("守住老号");
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect(vi.mocked(chatCompletion).mock.calls[0][1]).toMatchObject({
    disableRetries: true,
    redactObservability: true,
    timeoutMs: 660_000,
  });
});
it("模型格式失败保留候选且不自动二次收费", async () => {
  vi.mocked(chatCompletion).mockResolvedValue('{"title":"incomplete"}');
  const error = await generateWritingArtifact(context(), {
    apiKey: "private",
    baseUrl: "https://example.test",
    model: "mock",
    protocol: "openai",
  }).catch((e) => e);
  expect(error).toBeInstanceOf(WritingGenerationError);
  expect(error.candidateText).toContain("incomplete");
  expect(error.message).not.toContain("incomplete");
  expect(chatCompletion).toHaveBeenCalledTimes(1);
});
it("锁稿不被修订或润色请求覆盖", async () => {
  const ctx = context("revise");
  ctx.target = { ...artifact(), locked: true };
  await expect(
    generateWritingArtifact(ctx, {
      apiKey: "x",
      baseUrl: "https://example.test",
      model: "mock",
      protocol: "openai",
    })
  ).rejects.toThrow("人工锁定");
  expect(chatCompletion).not.toHaveBeenCalled();
});
it("独立审核不改原稿，不凭模型自评通过缺失维度", async () => {
  const ctx = context("review");
  ctx.settings.specification = defaultWritingSettings("film").specification;
  ctx.target = artifact();
  ctx.artifacts = [ctx.target];
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "模型声称通过",
      dimensions: [
        {
          key: "completeness",
          label: "故事完整性",
          status: "assessed",
          score: 9,
          reason: "有开端结尾",
          evidence: ["林秀兰被家人否定"],
        },
      ],
      issues: [],
    })
  );
  const result = await generateWritingArtifact(ctx, {
    apiKey: "x",
    baseUrl: "https://example.test",
    model: "mock",
    protocol: "openai",
  });
  expect(result.text).toBe(ctx.target.text);
  expect(result.content).toEqual(ctx.target.content);
  expect(result.review?.status).toBe("unknown");
  expect(result.review?.dimensions).toHaveLength(10);
  expect(
    result.review?.dimensions.some(
      (d) => d.status === "unknown" && d.score === null
    )
  ).toBe(true);
});
it("只读摘要不伪装成40集完整审核", async () => {
  const ctx = context("final_review");
  ctx.artifactKind = "plan";
  ctx.target = { ...artifact(), kind: "plan" };
  ctx.artifacts = [ctx.target];
  await expect(
    generateWritingArtifact(ctx, {
      apiKey: "x",
      baseUrl: "https://example.test",
      model: "mock",
      protocol: "openai",
    })
  ).rejects.toThrow("未齐");
  expect(chatCompletion).not.toHaveBeenCalled();
});

const config = {
  apiKey: "x",
  baseUrl: "https://example.test",
  model: "mock",
  protocol: "openai" as const,
};
const event = (unitKey = "e1", actorId = "c1") => ({
  id: `${unitKey}.open`,
  unitKey,
  actorId,
  action: "把钥匙放在桌上",
  object: "钥匙",
  outcome: "重新掌握主动",
  characterIds: [actorId],
  props: ["钥匙"],
  evidence: "△林秀兰把钥匙放在桌上。",
});
const units = [
  {
    id: "u1",
    key: "e1",
    order: 1,
    title: "开门",
    unitType: "episode" as const,
    parentKey: null,
    summary: "拿回钥匙",
  },
  {
    id: "u2",
    key: "e2",
    order: 2,
    title: "定规矩",
    unitType: "episode" as const,
    parentKey: null,
    summary: "定下新规",
  },
];
const plan = () => ({
  title: "老号",
  parts: [
    { id: "p1", title: "起与终", start: 1, end: 2, goal: "重新掌握主动" },
  ],
  units: units.map(({ id: _id, ...u }) => u),
  storylines: [
    {
      id: "main",
      kind: "main",
      title: "林秀兰重开老号",
      start: "家中受辱",
      turns: ["拿回钥匙"],
      ending: "定下规矩",
      unitKeys: ["e1", "e2"],
      eventIds: ["e1.open", "e2.open"],
    },
  ],
  relationships: [],
  threads: [],
  events: [event(), event("e2")],
  continuityRecords: [],
  ending: "定下规矩",
});
it("解析已保存的结构化规划时逐字保留内容和伏笔，不请求模型", async () => {
  const ctx = staged("plan");
  const content = plan();
  content.storylines[0].turns.push("保留后续反转的线索");
  const text = JSON.stringify(content, null, 2);
  const result = await generateWritingArtifact(
    {
      ...ctx,
      action: "parse",
      target: { ...artifact(), kind: "plan", content, text },
    },
    { model: "test" } as Parameters<typeof generateWritingArtifact>[1]
  );
  expect(result.content).toEqual(content);
  expect(result.text).toBe(text);
  expect(result.units).toEqual(content.units);
  expect(chatCompletion).not.toHaveBeenCalled();
});
const outline = () => ({
  unitKey: "e1",
  title: "开门",
  cause: "店面将被卖掉",
  action: "林秀兰拿回钥匙",
  result: "她获得开店资格",
  opening: "门口争执",
  hook: "谁在门外",
  characterIds: ["c1"],
  props: ["钥匙"],
  eventIds: ["e1.open"],
  events: [event()],
  facts: [],
});
const beats = () => ({
  unitKey: "e1",
  title: "开门",
  beats: [
    {
      id: "b1",
      eventIds: ["e1.open"],
      location: "客厅",
      action: "林秀兰把钥匙放在桌上",
      characterIds: ["c1"],
      props: ["钥匙"],
      dialogueIntent: "明确边界",
      change: "她拿回主动权",
      durationSec: 12,
    },
  ],
  estimatedSeconds: 12,
});
const script = () => ({
  unitKey: "e1",
  title: "开门",
  text: "第一集\n1-1 内 日 客厅\n人物：林秀兰\n道具：钥匙\n△林秀兰把钥匙放在桌上。\n林秀兰：钥匙，我拿回来了。",
  characterIds: ["c1"],
  props: ["钥匙"],
  events: [event()],
  estimatedSeconds: 12,
});
it("分集正文解析逐字保留首稿的段首、行尾和换行", async () => {
  const ctx = staged("script");
  const content = script();
  content.text = `\n  ${content.text.replaceAll("\n", "\r\n")} \n`;
  ctx.action = "parse";
  ctx.target = {
    ...artifact(),
    kind: "script",
    unitKey: "e1",
    text: content.text,
    content: { manualFirstDraft: true },
    projectionStatus: "stale",
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(content));
  const result = await generateWritingArtifact(ctx, {
    model: "test",
  } as Parameters<typeof generateWritingArtifact>[1]);
  expect(result.text).toBe(content.text);
  expect(result.content.text).toBe(content.text);
});
function staged(
  kind: Exclude<WritingArtifactSnapshot["kind"], "idea">
): WritingGenerationContext {
  const ctx = context(kind);
  ctx.artifactKind = kind;
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 90,
  };
  ctx.units = units;
  const base = artifact();
  ctx.artifacts = [
    {
      ...base,
      review: {
        status: "pass",
        contentHash: base.contentHash,
        dependenciesHash: base.dependenciesHash,
        createdAt: "",
        model: "test",
        readManifest: [],
        summary: "已核对当前版本",
        dimensions: [],
        issues: [],
      },
    },
  ];
  if (kind !== "skeleton" && kind !== "plan") {
    ctx.unitKey = "e1";
    ctx.unit = units[0];
    ctx.artifacts.push({
      ...artifact(),
      id: "plan",
      revisionId: "plan-r1",
      kind: "plan",
      content: plan(),
      text: "全剧规划：林秀兰先拿回钥匙，后定下规矩。",
    });
  }
  if (kind === "beats" || kind === "script")
    ctx.artifacts.push({
      ...artifact(),
      id: "outline",
      revisionId: "outline-r1",
      kind: "outline",
      unitKey: "e1",
      content: outline(),
      text: "林秀兰把钥匙放在桌上。",
    });
  if (kind === "script")
    ctx.artifacts.push({
      ...artifact(),
      id: "beats",
      revisionId: "beats-r1",
      kind: "beats",
      unitKey: "e1",
      content: beats(),
      text: "节拍：把钥匙放在桌上。",
    });
  return ctx;
}
it("结构稿继续下一阶段时保留未知审核的待核事项和空维度", () => {
  const ctx = staged("outline");
  const upstream = ctx.artifacts.find((a) => a.kind === "plan")!;
  upstream.directorCarryReviewId = "plan-review";
  upstream.review = {
    id: "plan-review",
    status: "unknown",
    contentHash: upstream.contentHash,
    dependenciesHash: upstream.dependenciesHash,
    createdAt: "",
    model: "test",
    readManifest: [
      { id: upstream.revisionId, hash: upstream.contentHash, scope: "full" },
    ],
    summary: "保留待核事项",
    dimensions: [
      {
        key: "completeness",
        label: "故事完整性",
        status: "INSUFFICIENT_EVIDENCE",
        score: null,
        reason: "缺少可定位的完整性依据",
        evidence: [],
      },
    ],
    issues: [
      {
        dimensionKey: "finance",
        status: "VERIFY_REQUIRED",
        severity: "suggestion",
        location: "现金",
        message: "金额和来源留待核对。",
        evidence: "现金",
        proposedChange: "保留虚构设定，不补现实金额。",
        followUp: "production",
      },
    ],
    quality: {
      protocol: 2,
      version: 1,
      revisionId: upstream.revisionId,
      nextStage: "evidence_required",
      chains: [],
      coveredEpisodes: [1, 2],
      repairOrder: [],
      counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
      keyIssueIds: [],
    },
  };

  const payload = preflightWritingGeneration(ctx).built.payload as {
    carryForward?: Array<{
      dimensionKey?: string;
      status?: string;
      message: string;
    }>;
  };
  expect(payload.carryForward).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        dimensionKey: "finance",
        status: "VERIFY_REQUIRED",
        message: "金额和来源留待核对。",
      }),
      expect.objectContaining({
        dimensionKey: "completeness",
        status: "INSUFFICIENT_EVIDENCE",
        message: "故事完整性：缺少可定位的完整性依据",
      }),
    ])
  );
  expect(preflightWritingGeneration(ctx).system).toContain(
    "carryForward 为上游待核事项"
  );

  // A-154 审核通过时留下的小意见也带进下一步。P1 不会这样放过。
  const minor = {
    ...upstream.review.issues[0],
    status: "FIX_REQUIRED" as const,
    followUp: undefined,
    priority: "P3" as const,
    message: "门牌可以更具体",
  };
  upstream.review.status = "pass";
  upstream.review.issues = [
    minor,
    { ...minor, priority: "P1", severity: "warning", message: "不该带入" },
  ];
  const carried = JSON.stringify(
    preflightWritingGeneration(ctx).built.payload.carryForward
  );
  expect(carried).toContain("门牌可以更具体");
  expect(carried).not.toContain("不该带入");
});
it.each([
  ["plan", craftPlan],
  ["outline", outline],
  ["beats", beats],
  ["script", script],
] as const)("完整%s产物保留独立单元与稳定事件", async (kind, make) => {
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(make()));
  const result = await generateWritingArtifact(staged(kind), config);
  expect(result.text.length).toBeGreaterThan(20);
  if (kind === "plan")
    expect(result.units?.map((u) => u.key)).toEqual(["e1", "e2"]);
});

function scriptRepair(original = script()): WritingGenerationContext {
  const ctx = staged("script");
  const target = {
    ...artifact(),
    kind: "script" as const,
    unitKey: "e1",
    content: original,
    text: original.text,
  };
  return {
    ...ctx,
    action: "revise",
    target,
    review: {
      status: "needs_review",
      contentHash: target.contentHash,
      dependenciesHash: target.dependenciesHash,
      createdAt: "",
      model: "test",
      readManifest: [],
      summary: "节奏需修订",
      dimensions: [],
      issues: [
        {
          dimensionKey: "rhythm",
          severity: "warning",
          location: "时长",
          message: "合并重复说明",
          evidence: "钥匙，我拿回来了。",
          proposedChange: "聚焦钥匙交接",
        },
      ],
    },
  };
}

it("按选中问题修复规划，仅替换指定原文并保留其他分集", async () => {
  const ctx = staged("plan");
  ctx.action = "revise";
  const data = plan();
  const before = "把钥匙放在桌上让她看见";
  const other = "进入餐馆当场定下新规";
  data.units[0].summary = before;
  data.units[1].summary = other;
  ctx.target = {
    ...artifact(),
    kind: "plan",
    content: data,
    text: formatWritingArtifact("plan", data),
  };
  ctx.review = {
    ...scriptRepair().review!,
    id: "review-1",
    issues: [
      ["QC-1", before],
      ["QC-2", other],
    ].map(([id, evidence]) => ({
      id,
      severity: "warning",
      status: "FIX_REQUIRED",
      repair: "automatic",
      location: "分集规划",
      evidence,
      message: "动作需更清楚",
      proposedChange: "写清楚动作后果",
    })),
  };
  ctx.repairSelection = { reviewId: "review-1", issueIds: ["QC-1"] };
  const prompt = preflightWritingGeneration(ctx).built.payload;
  expect(prompt.revisionIssues?.map((issue) => issue.id)).toEqual(["QC-1"]);
  const selected = {
    issueId: "QC-1",
    field: "units.0.summary",
    before,
    after: "钥匙落在桌上，她及时认出",
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ edits: [selected] })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.units?.map((unit) => unit.summary)).toEqual([
    selected.after,
    other,
  ]);
  expect(result.content).toEqual({
    ...data,
    units: [{ ...data.units[0], summary: selected.after }, data.units[1]],
  });

  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      edits: [
        selected,
        {
          ...selected,
          issueId: "QC-2",
          field: "units.1.summary",
          before: other,
        },
      ],
    })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "超出所选审核问题"
  );
  expect(() =>
    preflightWritingGeneration({
      ...ctx,
      repairSelection: { ...ctx.repairSelection!, reviewId: "old" },
    })
  ).toThrow("重新选择");
});

it("节奏修复按实际正文拒绝扩写，允许短句补因果并排除分镜附录", async () => {
  const ctx = scriptRepair();
  const original = script();
  const long = {
    ...original,
    text: `${original.text}\n△${"反复等待".repeat(10)}`,
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(long));
  const error = await generateWritingArtifact(ctx, config).catch(
    (reason) => reason
  );
  expect(error).toBeInstanceOf(WritingRepairRegressionError);
  expect(error.message).toContain("本次上限");
  expect(error.candidateText).toContain("反复等待");

  const short = {
    ...original,
    text: `${original.text}\n△她指向门闩。\n【AI真人视频生成分镜提示词】\n${"近景门闩与屋内光线".repeat(25)}`,
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(short));
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject({
    text: short.text,
  });
});

it("正文修订核对台词口播下限、稿件估时和其他集场次", async () => {
  const ctx = scriptRepair();
  const original = script();
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 10,
  };
  for (const [candidate, message] of [
    [
      {
        ...original,
        text: original.text.replace(
          "钥匙，我拿回来了。",
          "我来解释这是我亲手一直保管到现在的那一把钥匙。"
        ),
        estimatedSeconds: 2,
      },
      "超过稿件估时",
    ],
    [{ ...original, estimatedSeconds: 15 }, "估时为15秒"],
    [
      { ...original, text: `${original.text}\n2-1 内 夜 店里\n△灯灭了。` },
      "保留第1集",
    ],
  ] as const) {
    vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(candidate));
    const error = await generateWritingArtifact(ctx, config).catch(
      (reason) => reason
    );
    expect(error).toBeInstanceOf(WritingRepairRegressionError);
    expect(error.issues.join("\n")).toContain(message);
  }
});

it("弹性区间允许合理超时，修复仍保护场次", async () => {
  const ctx = scriptRepair();
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 75,
    secondsRange: { min: 60, max: 90 },
  };
  const revised = { ...script(), estimatedSeconds: 111 };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject({
    text: revised.text,
  });
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      ...revised,
      text: revised.text + "\n2-1 内 夜 店里\n△灯灭了。",
    })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "保留第1集"
  );
});

it("历史超目标的稿件保留可修复入口，正文和估时不能继续增长", async () => {
  const original = script();
  original.text += `\n△${"她站着没说话".repeat(24)}`;
  original.estimatedSeconds = 140;
  const ctx = scriptRepair(original);
  ctx.settings.wordsPerUnit = 100;
  const revised = {
    ...original,
    text: original.text.replace("钥匙，我拿回来了。", "钥匙，我收下了。"),
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject({
    text: revised.text,
  });
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...revised, estimatedSeconds: 141 })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "本次上限为140秒"
  );
});

it("修复保护明确要求保留的原句，非短剧估时沿用原合同", async () => {
  const ctx = scriptRepair();
  const original = script();
  ctx.settings.mustKeep = "保留原句“钥匙，我拿回来了。”";
  const revised = {
    ...original,
    text: original.text.replace("钥匙，我拿回来了。", "这把钥匙归我了。"),
    estimatedSeconds: 150,
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "必须保留的原句"
  );
  ctx.settings.specification = {
    medium: "film",
    sceneCount: 2,
    targetRuntimeSeconds: 120,
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject({
    text: revised.text,
  });
});

it("局部修复不能移除已完整有效的骨架集号", async () => {
  const ctx = staged("skeleton");
  ctx.action = "revise";
  const before = "第2集：她按约定再次开门。";
  const content = { ...skeleton, synopsis: `第1集：她拿回了钥匙。\n${before}` };
  ctx.target = {
    ...artifact(),
    content,
    text: formatWritingArtifact("skeleton", content),
  };
  ctx.review = {
    status: "needs_review",
    contentHash: ctx.target.contentHash,
    dependenciesHash: ctx.target.dependenciesHash,
    createdAt: "",
    model: "test",
    readManifest: [],
    summary: "尾声需要明确动作",
    dimensions: [],
    issues: [
      {
        severity: "warning",
        location: "结尾",
        message: "需要动作",
        evidence: before,
        proposedChange: "用按下门闩表现开门",
      },
    ],
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      edits: [
        {
          issue: 1,
          section: "synopsis",
          before,
          after: "结局：她按下门闩。",
          reason: "补足可表演动作",
        },
      ],
    })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "保留各集并局部修复"
  );
});

it("规划及分集只接收范围内已经确认且有来源的事实", () => {
  const ctx = staged("script");
  const source = ctx.artifacts.find(({ kind }) => kind === "plan")!;
  const confirmed = {
    kind: "prop" as const,
    id: "confirmed-key",
    unitKey: "e1",
    path: "events.e1.open.props",
    value: "钥匙由林秀兰持有",
    source: {
      kind: "confirmed_stage" as const,
      artifactKind: source.kind,
      revisionId: source.revisionId,
      contentHash: source.contentHash,
    },
    status: "confirmed" as const,
  };
  ctx.storyFacts = [
    confirmed,
    { ...confirmed, id: "unconfirmed-key", status: "proposed" },
    {
      ...confirmed,
      id: "unrelated-key",
      source: { ...confirmed.source, revisionId: "unrelated" },
    },
    {
      ...confirmed,
      id: "stale-hash-key",
      source: { ...confirmed.source, contentHash: "stale" },
    },
    { ...confirmed, id: "long-key", value: "证".repeat(6100) },
  ];
  const { built, system } = preflightWritingGeneration(ctx);
  expect(JSON.parse(built.serialized).storyFacts).toEqual([confirmed]);
  expect(system).toContain("均来自已确认的当前版本");
  expect(built.readManifest).toContainEqual({
    id: source.revisionId,
    hash: source.contentHash,
    scope: "full",
  });
});
it("全剧规划使用当前已审核的骨架，待修意见随原稿传入", () => {
  const ctx = staged("plan");
  const original = ctx.artifacts[0];
  const failure = { ...original, stale: true };
  expect(() =>
    preflightWritingGeneration({ ...ctx, artifacts: [failure] })
  ).toThrow("请先完成当前骨架版本的审核");
  const report = { ...original.review!, status: "needs_review" as const };
  const planningContext = {
    ...ctx,
    artifacts: [{ ...original, review: report }],
  };
  const { system, built } = preflightWritingGeneration(planningContext);
  expect(system).toContain("当前阶段 Skill（series-arc-planner）");
  expect(system).toContain("核对尚未解决的审核意见");
  expect(built.payload.skeletonReview).toBe(report);
  expect(built.payload.artifacts[0]).toMatchObject({
    id: original.revisionId,
    content: original.content,
  });
});

it("修改规划一处时列出承接和直接关联，保留另一集原文", () => {
  const before = plan();
  const after = structuredClone(before);
  after.events[0].action = "她当面拒绝收购";
  expect(writingPlanningImpact(before, after)).toMatchObject({
    changedUnits: ["e1"],
    nextUnits: ["e2"],
    characters: ["c1"],
    storylines: [before.storylines[0].id],
  });
  expect(after.units).toEqual(before.units);
});

it("主线未到最后一集，即使已有副线终局也不通过", async () => {
  const data = plan();
  data.storylines[0].unitKeys = ["e1"];
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const error = await generateWritingArtifact(staged("plan"), config).catch(
    (e) => e
  );
  expect(error.issues.join(" ")).toContain("主线没有在最后单元");
});
it("同事件换动作主体或漏事件都不能用文字流畅掩盖", async () => {
  const ctx = staged("script");
  ctx.artifacts[0].content = {
    ...skeleton,
    characters: [
      ...skeleton.characters,
      { ...skeleton.characters[0], id: "c2", name: "陆星野" },
    ],
  };
  const data = script();
  data.events[0].actorId = "c2";
  data.events[0].characterIds = ["c2"];
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const error = await generateWritingArtifact(ctx, config).catch((e) => e);
  expect(error.issues.join(" ")).toContain("动作主体与确认");
});
it("节拍合计与覆盖都要核对", async () => {
  const data = beats();
  data.estimatedSeconds = 90;
  data.beats[0].eventIds = [];
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const error = await generateWritingArtifact(staged("beats"), config).catch(
    (e) => e
  );
  expect(error.issues.join(" ")).toContain("遗漏大纲事件");
  expect(error.issues.join(" ")).toContain("合计");
});
it("独立审核完整维度的证据有效，骨架对白仍不假评分", async () => {
  const ctx = context("review");
  ctx.settings.specification = defaultWritingSettings("film").specification;
  ctx.target = artifact();
  ctx.artifacts = [ctx.target];
  const keys = [
    "completeness",
    "character",
    "arc",
    "rhythm",
    "conflict",
    "dialogue",
    "emotion",
    "commercial",
    "distinctiveness",
    "facts",
  ];
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "本版骨架完整",
      dimensions: keys.map((key) => ({
        key,
        label: key,
        status: "assessed",
        score: 9,
        reason: "原文有行动",
        evidence: ["林秀兰被家人否定"],
      })),
      issues: [],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.review?.status).toBe("pass");
  expect(
    result.review?.dimensions.find((d) => d.key === "dialogue")
  ).toMatchObject({ status: "not_applicable", score: null });
  expect(result.review?.readManifest).toContainEqual({
    id: "r1",
    hash: "h",
    scope: "full",
  });
});
it("短剧骨架审稿使用专用规则，并核对覆盖、引文与严格 JSON", async () => {
  const ctx = context("review");
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 60,
  };
  const synopsis =
    "第1集：林秀兰收到订单，款项约定次月到账。\n第2集：林秀兰用此笔款项提前支付供货。";
  ctx.target = {
    ...artifact(),
    text: synopsis,
    content: { ...skeleton, synopsis },
  };
  ctx.artifacts = [ctx.target];
  const preflight = preflightWritingGeneration(ctx);
  expect(preflight.system).toContain(
    "期末可用现金等于期初可用现金加实际到账减实际付出"
  );
  expect(preflight.system).toContain("单集目标60秒");
  expect(preflight.built.payload.artifacts[0]).toMatchObject({
    text: synopsis,
    content: ctx.target.content,
  });
  expect(preflightWritingGeneration(context()).reviewSkill).toBeUndefined();
  const disabled = preflightWritingGeneration({
    ...ctx,
    storyDoctorEnabled: false,
  });
  expect(disabled.reviewSkill?.id).toBe("drama-story-doctor");
  expect(disabled.system).toContain(
    "期末可用现金等于期初可用现金加实际到账减实际付出"
  );
  expect(
    preflightWritingGeneration({
      ...ctx,
      settings: {
        ...ctx.settings,
        specification: defaultWritingSettings("film").specification,
      },
    }).reviewSkill
  ).toBeUndefined();
  const report = {
    status: "pass",
    summary: "资金节点检查",
    dimensions: STORY_DOCTOR_DIMENSIONS.map(([key, label]) => ({
      key,
      label,
      status: "assessed",
      score: 8,
      reason: "本轮订单事件",
      evidence: ["林秀兰收到订单"],
    })),
    issues: [],
    coveredEpisodes: [1],
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(report));
  const incomplete = await generateWritingArtifact(ctx, config);
  expect(incomplete.review?.status).toBe("unknown");
  expect(incomplete.review?.summary).toContain("未覆盖原稿的集号");
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...report, coveredEpisodes: [] })
  );
  const legacy = { ...ctx, target: artifact(), artifacts: [artifact()] };
  const partial = await generateWritingArtifact(legacy, config);
  expect(partial.review?.status).toBe("unknown");
  expect(partial.review?.summary).toContain("补全分集后可重新审核");
  const candidate = { ...ctx.target, revisionId: "candidate-2" };
  const issue = {
    severity: "critical",
    priority: "P0",
    location: "第1集、第2集",
    evidence:
      "第1集：“款项约定次月到账”；第2集：“林秀兰用此笔款项提前支付供货”",
    message: "货款支付早于资金到账",
    proposedChange: "按到账时间调整付款节点",
    episodes: [1, 2],
    repair: "automatic",
    comparison: {
      before: "林秀兰用此笔款项提前支付供货",
      after: "林秀兰在到账后支付供货款",
    },
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      ...report,
      coveredEpisodes: [1, 2],
      issues: [issue],
    })
  );
  const reviewed = await generateWritingArtifact(
    { ...ctx, target: candidate },
    config
  );
  expect(reviewed.text).toBe(synopsis);
  expect(reviewed.review).toMatchObject({
    status: "needs_review",
    issues: [issue],
    reviewSkill: {
      id: "drama-story-doctor",
      version: "3.3.0",
      sourceRevisionId: "candidate-2",
      coveredEpisodes: [1, 2],
    },
  });
  const candidateContext = {
    ...ctx,
    target: candidate,
    originalSkeleton: ctx.target,
    reviewingSkeletonCandidate: { changes: [], pending: [] },
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...report, coveredEpisodes: [1, 2] })
  );
  expect(
    (await generateWritingArtifact(candidateContext, config)).review?.status
  ).toBe("unknown");
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      ...report,
      coveredEpisodes: [1, 2],
      recheck: {
        timeline: "clear",
        relationships: "clear",
        finance: "issues",
        causality: "clear",
        previousIssues: "clear",
        protectedSettings: "clear",
      },
    })
  );
  expect(
    (await generateWritingArtifact(candidateContext, config)).review?.status
  ).toBe("needs_review");
  const optionalIssue = {
    ...issue,
    severity: "suggestion",
    priority: "P2",
    repair: "author",
    message: "现有算式成立，可补经营收支汇总，让清欠过程易于复算",
  };
  const recheck = {
    timeline: "clear",
    relationships: "clear",
    finance: "issues",
    causality: "clear",
    previousIssues: "issues",
    protectedSettings: "clear",
  };
  for (const [reportIssues, overrides, status] of [
    [[optionalIssue], {}, "pass"],
    [
      [optionalIssue],
      { finance: "advisory", previousIssues: "advisory" },
      "pass",
    ],
    [[optionalIssue, issue], {}, "needs_review"],
    [[optionalIssue], { protectedSettings: "issues" }, "needs_review"],
    [[optionalIssue], { finance: "unknown" }, "unknown"],
    [[{ ...optionalIssue, evidence: "候选原文没有这句" }], {}, "unknown"],
  ] as const) {
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({
        ...report,
        coveredEpisodes: [1, 2],
        issues: reportIssues,
        recheck: { ...recheck, ...overrides },
      })
    );
    const result = await generateWritingArtifact(candidateContext, config);
    expect(result.review?.status).toBe(status);
    if (status === "pass") {
      expect(result.review?.issues).toEqual([optionalIssue]);
      expect(result.review?.reviewSkill?.recheck).toMatchObject({
        finance: "advisory",
        previousIssues: "advisory",
        protectedSettings: "clear",
      });
    }
  }
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    "说明文字\n" + JSON.stringify(report)
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "审核未返回有效 JSON"
  );
});
it.each([
  ["warning", "林秀兰被家人否定", "pass"],
  ["critical", "林秀兰被家人否定", "needs_review"],
  ["warning", "稿件并没有这一句", "unknown"],
] as const)(
  "骨架阶段的后续核对保留审核证据（%s，%s）",
  async (severity, evidence, status) => {
    const ctx = context("review");
    ctx.settings.specification = defaultWritingSettings("film").specification;
    ctx.target = artifact();
    ctx.artifacts = [ctx.target];
    const keys = [
      "completeness",
      "character",
      "arc",
      "rhythm",
      "conflict",
      "dialogue",
      "emotion",
      "commercial",
      "distinctiveness",
      "facts",
    ];
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({
        status: "pass",
        summary: "骨架审核完成",
        dimensions: keys.map((key) => ({
          key,
          label: key,
          status: "assessed",
          score: 9,
          reason: "原文有行动",
          evidence: ["林秀兰被家人否定"],
        })),
        issues: [
          {
            severity,
            evidence,
            followUp: "readthrough",
            location: "开场",
            message: "读演时核对时长",
            proposedChange: "按正式分集稿读演计时",
          },
        ],
      })
    );
    const result = await generateWritingArtifact(ctx, config);
    expect(result.review?.status).toBe(status);
    expect(result.review?.issues[0].evidence).toBe(evidence);
    expect(result.review?.issues[0].followUp).toBe(
      severity === "critical" ? undefined : "readthrough"
    );
  }
);
it.each([
  ["readthrough", "pass"],
  ["production", "pass"],
  [undefined, "needs_review"],
] as const)(
  "全剧规划保留后续核验并阻止稿内警告（%s）",
  async (followUp, status) => {
    const ctx = staged("plan");
    ctx.action = "review";
    ctx.target = {
      ...artifact(),
      kind: "plan",
      revisionId: "plan-r1",
      content: plan(),
      text: "第十二集按骨架交接。",
    };
    ctx.artifacts.push(ctx.target);
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({
        status: "pass",
        summary: "核对全剧规划",
        dimensions: PLAN_DIMENSIONS.map(([key]) => ({
          key,
          label: key,
          status: "assessed",
          score: 8,
          reason: "规划有对应场次",
          evidence: [ctx.target!.text],
        })),
        issues: [
          {
            severity: "warning",
            followUp,
            location: "第十二集",
            evidence: ctx.target.text,
            message: "需核对",
            proposedChange: "按第十二集规划核对",
          },
        ],
      })
    );
    const result = await generateWritingArtifact(ctx, config);
    expect(result.review?.status).toBe(status);
    expect(result.review?.issues[0].followUp).toBe(followUp);
  }
);
it.each([
  ["outline", "readthrough", "pass"],
  ["beats", "production", "pass"],
  ["outline", undefined, "needs_review"],
  ["outline", "readthrough", "unknown"],
] as const)(
  "分集基础稿审核按当前阶段保留事实与证据（%s，%s，%s）",
  async (kind, followUp, status) => {
    const ctx = staged(kind);
    ctx.action = "review";
    const evidence = "秀兰把记录放在桌上。";
    ctx.target = {
      ...artifact(),
      kind,
      unitKey: "e1",
      revisionId: "unit-draft",
      content: kind === "outline" ? outline() : beats(),
      text: evidence,
    };
    ctx.artifacts.push(ctx.target);
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({
        status: "pass",
        summary: "审核当前基础稿",
        dimensions: UNIT_DIMENSIONS.map(([key]) => ({
          key,
          label: key,
          status: key === "dialogue" ? "not_applicable" : "assessed",
          score: key === "dialogue" ? null : 8,
          reason: "核对当前稿",
          evidence: key === "dialogue" ? [] : [evidence],
        })),
        issues: [
          {
            severity: "warning",
            followUp,
            location: "第一集",
            evidence: status === "unknown" ? "这句并无原文" : evidence,
            message: "待核对",
            proposedChange: "按原稿核对",
          },
        ],
      })
    );
    const result = await generateWritingArtifact(ctx, config);
    expect(result.review?.status).toBe(status);
    expect(result.review?.issues[0].followUp).toBe(followUp);
    expect(
      result.review?.dimensions.find(
        (dimension) => dimension.key === "dialogue"
      )?.status
    ).toBe("not_applicable");
  }
);
it.each(["current", "missing", "followup-only", "legacy-blocked"] as const)(
  "独立审核分开当轮修订和后续读演的依据（%s）",
  async (mode) => {
    const ctx = staged("outline");
    ctx.action = "review";
    const text = "一场要核账，还要两份签认。";
    ctx.target = {
      ...artifact(),
      kind: "outline",
      unitKey: "e1",
      revisionId: "outline-capacity",
      text,
      content: outline(),
    };
    ctx.artifacts.push(ctx.target);
    const change = "合并重复核账说明，保留两份签认与金额。";
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({
        status: mode === "legacy-blocked" ? "needs_review" : "pass",
        summary: "容量和读演核对",
        dimensions: UNIT_DIMENSIONS.map(([key]) => ({
          key,
          label: key,
          status: key === "dialogue" ? "not_applicable" : "assessed",
          score: key === "dialogue" ? null : 8,
          reason: "已核对当前稿",
          evidence: key === "dialogue" ? [] : [text],
        })),
        issues: [
          {
            severity: "warning",
            followUp: "readthrough",
            location: "第一集",
            evidence: text,
            message: "正式剧本仍需读演计时",
            proposedChange: "安排读演计时",
            ...(mode === "current" || mode === "missing"
              ? {
                  requiredTextChange: {
                    evidence: mode === "current" ? text : "并无此句",
                    message: "当前大纲重复交代核账过程",
                    proposedChange: change,
                  },
                }
              : {}),
          },
        ],
      })
    );
    const result = await generateWritingArtifact(ctx, config);
    expect(result.review?.status).toBe(
      {
        current: "needs_review",
        missing: "unknown",
        "followup-only": "pass",
        "legacy-blocked": "needs_review",
      }[mode]
    );
    expect(
      result.review?.issues
        .filter((issue) => !issue.followUp)
        .map((issue) => issue.proposedChange)
    ).toEqual(mode === "current" ? [change] : []);
    expect(
      result.review?.issues.find((issue) => issue.followUp)?.proposedChange
    ).toBe("安排读演计时");
  }
);
it.each([false, true])(
  "正文审核只计算台词并保留制作核验（超时=%s）",
  async (longSpeech) => {
    const ctx = staged("script");
    ctx.action = "review";
    const body = script();
    body.text +=
      "\n人物：林秀兰。\n道具：" +
      "道具".repeat(80) +
      "\n制作注（不口播）：" +
      "制作".repeat(80) +
      "\n【AI真人视频生成分镜提示词】\n镜头一：" +
      "走位".repeat(80);
    if (longSpeech)
      body.text = body.text.replace(
        "道具：",
        "林秀兰：" + "测".repeat(300) + "\n道具："
      );
    ctx.target = {
      ...artifact(),
      kind: "script",
      unitKey: "e1",
      revisionId: "script-review",
      content: body,
      text: body.text,
    };
    ctx.artifacts.push(ctx.target);
    const evidence = body.text
      .split("\n")
      .find((line) => line.startsWith("△"))!;
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({
        status: "pass",
        summary: "当前正文已审",
        dimensions: UNIT_DIMENSIONS.map(([key]) => ({
          key,
          label: key,
          status: "assessed",
          score: 8,
          reason: "正文有依据",
          evidence: [evidence],
        })),
        issues: [
          {
            severity: "warning",
            followUp: "production",
            location: "制作注",
            evidence,
            message: "需要制作核验",
            proposedChange: "核对拍摄条件",
          },
        ],
      })
    );
    const result = await generateWritingArtifact(ctx, config);
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    expect(vi.mocked(chatCompletion).mock.calls[0][1]).toMatchObject({
      maxTokens: 24000,
      disableRetries: true,
    });
    expect(vi.mocked(chatCompletion).mock.calls[0][0][0].content).toContain(
      "精简完整的审核报告"
    );
    await generateWritingArtifact(ctx, { ...config, maxOutputTokens: 8192 });
    expect(vi.mocked(chatCompletion).mock.calls[1][1]).toMatchObject({
      maxTokens: 8192,
      disableRetries: true,
    });
    expect(result.review?.issues[0].followUp).toBe("production");
    expect(
      result.review?.issues.some((issue) => issue.message.includes("口播估算"))
    ).toBe(longSpeech);
    expect(result.review?.status).toBe(longSpeech ? "needs_review" : "pass");
    if (longSpeech) {
      ctx.settings.specification = {
        medium: "short_drama",
        episodeCount: 2,
        targetEpisodeSeconds: 75,
        secondsRange: { min: 60, max: 90 },
      };
      const flexible = await generateWritingArtifact(ctx, config);
      expect(flexible.review?.status).toBe("pass");
      expect(flexible.review?.issues).toContainEqual(
        expect.objectContaining({
          location: "时长",
          followUp: "readthrough",
          message: expect.stringContaining("口播估计"),
        })
      );
    }
  }
);
it("parse永远不能替换人工原文", async () => {
  const ctx = staged("script");
  ctx.action = "parse";
  ctx.target = {
    ...artifact(),
    kind: "script",
    unitKey: "e1",
    content: script(),
    text: "第一集\n1-1 内 日 客厅\n△人工写的开门动作。\n林秀兰：请进。",
    projectionStatus: "stale",
  };
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(script()));
  const error = await generateWritingArtifact(ctx, config).catch((e) => e);
  expect(error.issues.join(" ")).toContain("改动了人工原文");
});
it("广告不强造人物，口播者保留ID可用于事件", async () => {
  const ctx = staged("plan");
  ctx.settings = {
    ...ctx.settings,
    specification: {
      medium: "spoken_ad",
      targetSeconds: 30,
      segmentCount: 1,
      audience: "做饭的人",
      productClaims: [
        { id: "claim1", claim: "可拆洗", evidence: "用户产品手册" },
      ],
      callToAction: "查看拆洗演示",
    },
  };
  ctx.artifacts[0].content = {
    ...skeleton,
    characters: [],
    arcs: [],
    facts: [],
  };
  const data = plan();
  Object.assign(data, {
    parts: [
      { id: "p1", title: "演示", start: 1, end: 1, goal: "说明拆洗步骤" },
    ],
    units: [
      {
        key: "segment1",
        order: 1,
        title: "拆洗演示",
        unitType: "segment",
        parentKey: null,
        summary: "说明拆洗步骤",
      },
    ],
    storylines: [],
    events: [{ ...event("segment1", "narrator"), characterIds: [] }],
  });
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const result = await generateWritingArtifact(ctx, config);
  expect(result.units?.[0].unitType).toBe("segment");
});
it("全剧聚合审核记录每个实际读取的summary，不谎称重新读过全文", async () => {
  const ctx = staged("plan");
  ctx.action = "final_review";
  ctx.target = ctx.artifacts[0] = {
    ...artifact(),
    id: "p",
    revisionId: "pr",
    kind: "plan",
    content: plan(),
    text: "全剧结局：定下规矩。",
  };
  ctx.artifacts.push(artifact());
  for (const u of units)
    ctx.artifacts.push({
      ...artifact(),
      id: u.key,
      revisionId: `r-${u.key}`,
      kind: "script",
      unitKey: u.key,
      text:
        script().text +
        '\n△林秀兰把贴着"店门"的钥匙放上桌。\n林秀兰：钥匙由我保管。',
      content: { ...script(), unitKey: u.key },
      review: {
        status: "pass",
        summary: "单元已审",
        dimensions: [
          {
            key: "dialogue",
            label: "对白表达",
            status: "assessed",
            score: 8,
            reason: "台词可演",
            evidence: ["林秀兰：钥匙由我保管。"],
          },
        ],
        issues: [],
        contentHash: "h",
        dependenciesHash: "d",
        readManifest: [],
        model: "m",
        createdAt: "now",
      },
    });
  const dimensions = SKELETON_DIMENSIONS.map(([key, label]) => ({
    key,
    label,
    status: "assessed",
    score: 8,
    reason: "本轮有摘要证据",
    evidence: [
      key === "dialogue"
        ? '△林秀兰把贴着"店门"的钥匙放上桌。\n林秀兰：钥匙由我保管。'
        : "全剧结局：定下规矩。",
    ],
  }));
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "全剧范围已聚合核对",
      dimensions,
      issues: [
        {
          severity: "warning",
          followUp: "readthrough",
          location: "第2集",
          message: "拍摄前实测片长",
          evidence: "林秀兰：钥匙由我保管。",
          proposedChange: "安排读演并记录实际片长",
        },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(
    result.review?.readManifest.filter((r) => r.scope === "summary")
  ).toHaveLength(2);
  expect(result.review?.status).toBe("pass");
  expect(result.review?.dimensions).toHaveLength(10);
  expect(result.review?.issues[0].followUp).toBe("readthrough");
  dimensions.find((item) => item.key === "dialogue")!.evidence = [
    "全剧结局：定下规矩。",
  ];
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "伪造对白证据",
      dimensions,
      issues: [],
    })
  );
  const incomplete = await generateWritingArtifact(ctx, config);
  expect(incomplete.review?.status).toBe("unknown");
  expect(
    incomplete.review?.dimensions.find((item) => item.key === "dialogue")?.score
  ).toBeNull();
});
it("未对齐的审稿证据不能拿到绿色通过", async () => {
  const ctx = context("review");
  ctx.settings.specification = defaultWritingSettings("film").specification;
  ctx.target = artifact();
  ctx.artifacts = [ctx.target];
  const keys = [
    "completeness",
    "character",
    "arc",
    "rhythm",
    "conflict",
    "dialogue",
    "emotion",
    "commercial",
    "distinctiveness",
    "facts",
  ];
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "模型自评",
      dimensions: keys.map((key) => ({
        key,
        label: key,
        status: "assessed",
        score: 9,
        reason: "原句有体现",
        evidence: ["林秀兰被家人否定"],
      })),
      issues: [
        {
          severity: "critical",
          location: "骨架",
          message: "引文是假的",
          evidence: "完全不存在的引文",
          proposedChange: "请核对",
        },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.review?.status).toBe("unknown");
});
it("超出上下文预算在调用前停止，不删除长稿后伪装全读", async () => {
  const ctx = context();
  ctx.author = { name: "作者", profile: "x".repeat(160000) };
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "上下文预算"
  );
  expect(chatCompletion).not.toHaveBeenCalled();
});
it("审稿JSON畸形/目标缺失清楚区分且保留返回", async () => {
  const ctx = context("review");
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "目标稿件"
  );
  ctx.target = artifact();
  vi.mocked(chatCompletion).mockResolvedValue("{}");
  const error = await generateWritingArtifact(ctx, config).catch((e) => e);
  expect(error.candidateText).toBe("{}");
  expect(error.message).toContain("审稿结果");
});
it("全部维度标不适用不能绕过骨架完整性审核", async () => {
  const ctx = context("review");
  ctx.settings.specification = defaultWritingSettings("film").specification;
  ctx.target = artifact();
  ctx.artifacts = [ctx.target];
  const keys = [
    "completeness",
    "character",
    "arc",
    "rhythm",
    "conflict",
    "dialogue",
    "emotion",
    "commercial",
    "distinctiveness",
    "facts",
  ];
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "全部不适用",
      dimensions: keys.map((key) => ({
        key,
        label: key,
        status: "not_applicable",
        score: null,
        reason: "模型说不适用",
        evidence: [],
      })),
      issues: [],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.review?.status).toBe("unknown");
  expect(
    result.review?.dimensions.filter((d) => d.status === "unknown")
  ).toHaveLength(9);
  expect(
    result.review?.dimensions.find((d) => d.key === "dialogue")?.status
  ).toBe("not_applicable");
});

it.each(["review", "revise", "polish", "parse", "final_review"] as const)(
  "%s缺目标在纯预检中拒绝且不调用供应商",
  async (action) => {
    const ctx = context(action);
    expect(() => preflightWritingGeneration(ctx)).toThrow("目标稿件");
    await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
      "目标稿件"
    );
    expect(chatCompletion).not.toHaveBeenCalled();
  }
);

it.each(["revise", "polish"] as const)(
  "%s锁定目标在提交意图所需的纯预检阶段即拒绝",
  async (action) => {
    const ctx = context(action);
    ctx.target = { ...artifact(), locked: true };
    expect(() => preflightWritingGeneration(ctx)).toThrow("人工锁定");
    await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
      "人工锁定"
    );
    expect(chatCompletion).not.toHaveBeenCalled();
  }
);

it("纯预检发现上下文超限，不截断原文且没有外部请求", () => {
  const ctx = context();
  ctx.author = { name: "保留完整资料", profile: "完整长稿".repeat(40000) };
  const original = ctx.author.profile;
  expect(() => preflightWritingGeneration(ctx)).toThrow("上下文预算");
  expect(ctx.author.profile).toBe(original);
  expect(chatCompletion).not.toHaveBeenCalled();
});

function finalReviewContext(): WritingGenerationContext {
  const ctx = staged("plan");
  ctx.action = "final_review";
  ctx.target = {
    ...artifact(),
    id: "plan",
    revisionId: "plan-current",
    kind: "plan",
    content: plan(),
    text: "全剧结局：定下规矩。",
  };
  ctx.artifacts.push(ctx.target);
  for (const u of units) {
    const a: WritingArtifactSnapshot = {
      ...artifact(),
      id: u.key,
      revisionId: `${u.key}-current`,
      kind: "script",
      unitKey: u.key,
      content: { ...script(), unitKey: u.key },
      text: script().text,
      review: {
        status: "pass",
        summary: "对应当前版本的单元审核",
        dimensions: [],
        issues: [],
        contentHash: "h",
        dependenciesHash: "d",
        readManifest: [],
        model: "m",
        createdAt: "now",
      },
    };
    ctx.artifacts.push(a);
  }
  return ctx;
}

it.each([
  "missing",
  "unknown",
  "stale",
  "hash",
  "dependencies",
  "projection",
] as const)("终审拒绝%s的当前单元，不消费调用", async (invalid) => {
  const ctx = finalReviewContext();
  const a = ctx.artifacts.find((a) => a.kind === "script")!;
  if (invalid === "missing")
    ctx.artifacts = ctx.artifacts.filter((item) => item !== a);
  else if (invalid === "unknown") a.review!.status = "unknown";
  else if (invalid === "stale") a.stale = true;
  else if (invalid === "hash") a.review!.contentHash = "old-hash";
  else if (invalid === "dependencies")
    a.review!.dependenciesHash = "old-dependencies";
  else a.projectionStatus = "stale";
  expect(() => preflightWritingGeneration(ctx)).toThrow("未齐");
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow("未齐");
  expect(chatCompletion).not.toHaveBeenCalled();
});

it("终审只读取活跃单元，历史巨稿及旧审稿不污染当前范围", () => {
  const ctx = finalReviewContext();
  ctx.artifacts.push({
    ...artifact(),
    id: "historical",
    revisionId: "historical-revision",
    kind: "script",
    unitKey: "e99",
    text: "历史长稿".repeat(40000),
  });
  const prepared = preflightWritingGeneration(ctx);
  expect(
    prepared.built.readManifest
      .filter((entry) => entry.scope === "summary")
      .map((entry) => entry.id)
  ).toEqual(["e1-current", "e2-current"]);
  expect(prepared.built.serialized).not.toContain("historical-revision");
  expect(prepared.built.serialized).not.toContain("历史长稿");
  expect(chatCompletion).not.toHaveBeenCalled();
});

it("独立终审本地核验长稿时保留全部原文、逐字引文及已审前置条件", () => {
  const ctx = finalReviewContext();
  ctx.author = { name: "作者", profile: "完整资料".repeat(40000) };
  const scripts = ctx.artifacts.filter((a) => a.kind === "script");
  const evidence = scripts.map((item, i) => ({
    revisionId: item.revisionId,
    episode: i + 1,
    quote: item.text.split("\n").find((line) => line.trim())!,
  }));
  const read = () =>
    readWritingReviewResponse(
      JSON.stringify({
        protocol: 2,
        summary: "核对当期目标",
        dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
          key,
          status: "PASS",
          score: 8,
          reason: "逐集对照引文",
          evidence,
        })),
        issues: [],
        chains: [],
        coveredEpisodes: [1, 2],
      }),
      ctx,
      config.model,
      undefined,
      true
    );
  expect(() => preflightWritingGeneration(ctx)).toThrow("上下文预算");
  expect(read().review?.quality?.coveredEpisodes).toEqual([1, 2]);
  evidence[0].quote = "正文中没有这句话";
  expect(read).toThrow("引文在绑定版本中无法定位");
  scripts[0].stale = true;
  expect(read).toThrow("未齐");
  expect(chatCompletion).not.toHaveBeenCalled();
});

it("终审正文超出预算时只发送分集实审过的可核对正文片段", () => {
  const ctx = finalReviewContext();
  const firstScript = ctx.artifacts.find((item) => item.kind === "script")!;
  const valid = "△林秀兰把钥匙放在桌上。";
  firstScript.text += "\n正文扩展".repeat(35000);
  firstScript.review!.issues = [
    {
      severity: "suggestion",
      message: "已有原句",
      location: "场一",
      evidence: valid,
      proposedChange: "保留动作",
    },
    {
      severity: "suggestion",
      message: "缺少原句",
      location: "场二",
      evidence: "并不存在的原句",
      proposedChange: "核对原稿",
    },
  ];
  const { built } = preflightWritingGeneration(ctx);
  const first = built.payload.artifacts.find(
    (a) => a.id === firstScript.revisionId
  );
  expect(first?.scriptExcerpts).toEqual([valid]);
  expect(built.evidenceSources).not.toContain("并不存在的原句");
  expect(built.serialized).not.toContain("正文扩展");
});

it("大纲重审只读当前大纲和上游，随后更新节拍与正文不会使大纲审核失效", () => {
  const ctx = staged("outline");
  ctx.action = "review";
  ctx.target = {
    ...artifact(),
    revisionId: "outline-current",
    kind: "outline",
    unitKey: "e1",
    text: "大纲正文",
    content: outline(),
  };
  ctx.artifacts.push(
    ctx.target,
    ...(["beats", "script"] as const).map((kind) => ({
      ...artifact(),
      kind,
      unitKey: "e1",
      revisionId: `${kind}-current`,
    }))
  );
  const { built, system } = preflightWritingGeneration(ctx);
  expect(built.payload.targetRevisionId).toBe("outline-current");
  expect(built.payload.targetKind).toBe("outline");
  expect(system).toContain("本轮审核对象为分集大纲（e1）");
  expect(built.payload.artifacts.map((a) => a.kind)).toEqual([
    "outline",
    "skeleton",
    "plan",
  ]);
  expect(built.readManifest.map((r) => r.id)).not.toContain("beats-current");
  expect(built.readManifest.map((r) => r.id)).not.toContain("script-current");
});

it("当前正文不能借上游骨架的证据给全部维度打分", async () => {
  const ctx = staged("script");
  ctx.action = "review";
  ctx.target = {
    ...artifact(),
    id: "script",
    revisionId: "script-current",
    kind: "script",
    unitKey: "e1",
    text: script().text,
    content: script(),
  };
  ctx.artifacts.push(ctx.target);
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      status: "pass",
      summary: "错误借用骨架原句",
      issues: [],
      dimensions: UNIT_DIMENSIONS.map(([key]) => ({
        key,
        label: key,
        status: "assessed",
        score: 9,
        reason: "引用仅在骨架中存在",
        evidence: ["林秀兰被家人否定"],
      })),
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.review?.status).toBe("unknown");
  expect(result.review?.dimensions).toHaveLength(UNIT_DIMENSIONS.length);
  expect(
    result.review?.dimensions.every(
      (d) => d.status === "unknown" && d.score === null
    )
  ).toBe(true);
});

it("一次调用生成两套独立骨架候选，分别保存人物和结局", async () => {
  const alternatives = [
    skeleton,
    {
      ...skeleton,
      title: "师徒饭馆",
      logline: "师徒重建街坊食堂",
      synopsis: "俞师傅与小秦收回租约，重新开放街坊食堂。",
      ending: "师徒共同经营街坊食堂。",
      characters: [{ ...skeleton.characters[0], name: "俞师傅" }],
    },
  ];
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify({ alternatives }));
  const result = await generateWritingArtifact(
    { ...context(), skeletonOptionCount: 2 },
    config
  );
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect(vi.mocked(chatCompletion).mock.calls[0][0][0].content).toContain(
    "恰好2套"
  );
  expect(result.skeletonAlternatives?.map((option) => option.content)).toEqual(
    alternatives
  );
  expect(result.skeletonAlternatives?.[0].text).not.toContain("俞师傅");
});

it("候选数不符或重复的骨架批次保留原始返回，禁止隐式采用", async () => {
  for (const alternatives of [
    [skeleton],
    [skeleton, { ...skeleton, title: "只换名字" }],
  ]) {
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({ alternatives })
    );
    const error = await generateWritingArtifact(
      { ...context(), skeletonOptionCount: 2 },
      config
    ).catch((reason) => reason);
    expect(error).toBeInstanceOf(WritingGenerationError);
    expect(error.candidateText).toContain("老号");
  }
  expect(chatCompletion).toHaveBeenCalledTimes(2);
});

it("导演按已定情节补写人物弧光，只用可改字段的原文，保留事实和结局", async () => {
  const ctx = context("revise");
  const target = artifact();
  target.text = formatWritingArtifact("skeleton", target.content);
  ctx.target = target;
  ctx.directorGuidance = {
    instruction: "按刚才的建议写完",
    advice: "用退回定金表现她的选择",
  };
  const before = "拒绝卖店";
  const after = "她把定金退还买主，拒绝卖店";
  ctx.review = {
    status: "unknown",
    summary: "人物选择缺动作",
    dimensions: [],
    issues: [
      {
        status: "INSUFFICIENT_EVIDENCE",
        dimensionKey: "character",
        severity: "suggestion",
        location: "转折",
        message: "没有看见退还定金",
        evidence: before,
        proposedChange: ctx.directorGuidance.advice,
        citations: [
          { revisionId: "r1", quote: before },
          { revisionId: "r1", quote: "林秀兰保管钥匙" },
        ],
      },
    ],
    contentHash: "h",
    dependenciesHash: "d",
    readManifest: [{ id: "r1", hash: "h", scope: "full" }],
    quality: {
      protocol: 2,
      revisionId: "r1",
      version: 1,
      coveredEpisodes: [1],
      chains: [],
      counts: { P0: 0, P1: 0, P2: 0, P3: 0 },
      keyIssueIds: [],
      repairOrder: [],
      nextStage: "evidence_required",
    },
    model: "mock",
    createdAt: "",
  };
  const sent = JSON.parse(preflightWritingGeneration(ctx).built.serialized);
  expect(sent.revisionIssues[0].matched).toEqual([before]);
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      edits: [
        {
          section: "arc",
          id: "arc1",
          field: "turn",
          before,
          after,
          issue: 1,
          reason: "落实动作",
        },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.content).toMatchObject({
    arcs: [{ turn: after }],
    facts: skeleton.facts,
    ending: skeleton.ending,
  });
  ctx.review.issues[0].repair = "author";
  expect(() => preflightWritingGeneration(ctx)).toThrow("没有可定位");
  delete ctx.review.issues[0].repair;
  ctx.review.issues[0].dimensionKey = "finance";
  expect(() => preflightWritingGeneration(ctx)).toThrow("没有可定位");
  ctx.review.issues[0].dimensionKey = "character";
  delete ctx.directorGuidance;
  expect(() => preflightWritingGeneration(ctx)).toThrow("没有可定位");
  expect(chatCompletion).toHaveBeenCalledTimes(1);
});

it("复审指出人物与梗概不一致时联动修订，同步关系发展并保护人物、事实和结局", () => {
  const ctx = context("revise");
  const content = {
    ...skeleton,
    characters: [
      ...skeleton.characters,
      { ...skeleton.characters[0], id: "c2", name: "林妹妹" },
    ],
    relationships: [
      { id: "r", characterIds: ["c1", "c2"], development: "姐妹一起守店" },
    ],
  };
  const target = {
    ...artifact(),
    content,
    text: formatWritingArtifact("skeleton", content),
  };
  ctx.target = target;
  ctx.skeletonContinuation = "sync";
  ctx.directorGuidance = {
    instruction: "按前面商量的接着写",
    advice: "还定金",
  };
  ctx.review = {
    status: "needs_review",
    summary: "梗概和人物弧光需要同步",
    dimensions: [],
    issues: [
      {
        status: "FIX_REQUIRED",
        severity: "warning",
        dimensionKey: "character",
        location: "转折",
        message: "拒绝卖店没有动作",
        proposedChange: "退定金",
        evidence: "拒绝卖店",
        citations: [{ revisionId: "r1", quote: "拒绝卖店" }],
      },
    ],
    contentHash: "h",
    dependenciesHash: "d",
    readManifest: [{ id: "r1", hash: "h", scope: "full" }],
    model: "mock",
    createdAt: "",
    quality: {
      protocol: 2,
      revisionId: "r1",
      version: 1,
      coveredEpisodes: [1],
      chains: [],
      counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
      keyIssueIds: [],
      repairOrder: [],
      nextStage: "repair_required",
    },
  };
  const payload = {
    synopsis: "林秀兰和妹妹当面退还定金，姐妹凭手艺重开老字号。",
    characters: [{ id: "c1", arc: "从退让到退还定金守店" }],
    arcs: [{ id: "arc1", turn: "当着妹妹的面退还定金" }],
    relationships: [{ id: "r", development: "姐妹一起退还定金、共同守店" }],
    resolutions: [{ issue: 1, reason: "把选择落实为动作" }],
  };
  const run = (data: unknown) =>
    readWritingDraftResponse(JSON.stringify(data), ctx);
  const saved = run(payload);
  expect(saved.skeletonRevision?.changes).toHaveLength(4);
  expect(saved.content).toMatchObject({
    synopsis: payload.synopsis,
    relationships: [
      {
        characterIds: ["c1", "c2"],
        development: payload.relationships[0].development,
      },
    ],
    facts: skeleton.facts,
    ending: skeleton.ending,
  });
  expect(content.arcs[0].turn).toBe("拒绝卖店");
  expect(() => run({ ...payload, facts: [] })).toThrow();
  expect(() =>
    run({
      ...payload,
      relationships: [{ id: "invented", development: "结识新人物" }],
    })
  ).toThrow();
  expect(() =>
    run({ ...payload, resolutions: [{ issue: 2, reason: "错误编号" }] })
  ).toThrow();
  ctx.skeletonContinuation = "rewrite";
  expect(() => run({ ...payload, synopsis: content.synopsis })).toThrow(
    "没有更新梗概"
  );
  expect(preflightWritingGeneration(ctx).system).toContain(
    "从已确认的 storyRequirements"
  );
});

it("按审核同时修订人物和梗概，保留未命中的人工正文与结局", async () => {
  const ctx = context("revise");
  const target = artifact();
  target.text =
    "人工标题\n习惯退让。林秀兰被家人否定，凭手艺与伙伴重开老字号。";
  ctx.target = target;
  ctx.review = {
    status: "needs_review",
    summary: "选择缺乏代价",
    dimensions: [],
    issues: [
      {
        severity: "warning",
        location: "开场",
        message: "缺少动作",
        evidence: "林秀兰被家人否定",
        proposedChange: "加入具体行动",
      },
      {
        severity: "warning",
        location: "结尾",
        message: "待确认",
        evidence: "不存在的引文",
        proposedChange: "核对",
      },
    ],
    readManifest: [],
    contentHash: target.contentHash,
    dependenciesHash: target.dependenciesHash,
    model: "test",
    createdAt: "",
  };
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      edits: [
        {
          section: "synopsis",
          before: "林秀兰被家人否定",
          after: "林秀兰在家人反对后典当手镯筹钱",
          issue: 1,
          reason: "让主角承担代价",
        },
        {
          section: "character",
          id: "c1",
          field: "flaw",
          before: "习惯退让",
          after: "怕承担失败",
          issue: 1,
          reason: "写清退让的原因",
        },
        {
          section: "text",
          before: "林秀兰被家人否定",
          after: "林秀兰在家人反对后典当手镯筹钱",
          issue: 1,
          reason: "同步人工原稿",
        },
        {
          section: "text",
          before: "习惯退让",
          after: "怕承担失败",
          issue: 1,
          reason: "同步人工原稿",
        },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, { model: "test" } as never);
  expect(result.text).toBe(
    "人工标题\n怕承担失败。林秀兰在家人反对后典当手镯筹钱，凭手艺与伙伴重开老字号。"
  );
  expect(result.content).toMatchObject({
    ending: skeleton.ending,
    characters: [{ id: "c1", flaw: "怕承担失败" }],
  });
  expect(result.skeletonRevision?.pending).toEqual(["结尾：待确认"]);
  expect(result.skeletonRevision?.changes).toHaveLength(2);
  ctx.settings.mustKeep = "保留原句“林秀兰被家人否定”。";
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "改动了必须保留的原句"
  );
});

it("续修提示只收录上一候选正文和同链记录", () => {
  const ctx = context("revise");
  const original = artifact();
  ctx.artifacts = [original];
  ctx.target = {
    ...original,
    revisionId: "candidate-1",
    text: "林秀兰先典当手镯，再找伙伴。",
    content: { ...skeleton, synopsis: "林秀兰先典当手镯，再找伙伴。" },
  };
  ctx.review = {
    status: "needs_review",
    summary: "交接地点不清",
    issues: [
      {
        severity: "warning",
        location: "开场",
        message: "地点不明",
        evidence: "再找伙伴",
        proposedChange: "说明在哪里交接",
      },
    ],
    dimensions: [],
    readManifest: [],
    model: "test",
    createdAt: "",
    contentHash: original.contentHash,
    dependenciesHash: original.dependenciesHash,
  };
  ctx.revisionMemory = [
    { revisionId: "candidate-1", changes: ["补足选择代价"], pending: [] },
  ];
  const { built, system } = preflightWritingGeneration(ctx);
  expect(built.readManifest.map(({ id }) => id)).toEqual(["candidate-1"]);
  expect(built.payload.revisionMemory).toEqual(ctx.revisionMemory);
  expect(built.payload.previousReview).toBe(ctx.review);
  expect(system).toContain("保留已落实的修订");
});

it("选择骨架审核建议后拒绝模型提交未选建议的替换", async () => {
  const ctx = context("revise");
  const target = artifact();
  const before = "林秀兰被家人否定";
  const after = "林秀兰在家人反对后出示收据";
  target.text = `人工标题\n${skeleton.synopsis}`;
  const issue = {
    severity: "suggestion" as const,
    repair: "author" as const,
    location: "开场",
    message: "补足动作",
    evidence: before,
    proposedChange: "写明出示收据",
    comparison: { before, after },
  };
  ctx.target = target;
  ctx.review = {
    status: "pass",
    summary: "可选建议",
    issues: [issue, { ...issue, message: "补足现场人物" }],
    dimensions: [],
    contentHash: target.contentHash,
    dependenciesHash: target.dependenciesHash,
    readManifest: [],
    model: "test",
    createdAt: "",
  };
  ctx.revisionIssueNumbers = [2];
  const edit = { before, after, issue: 1, reason: "写明出示收据" };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      edits: [
        { ...edit, section: "synopsis" },
        { ...edit, section: "text" },
      ],
    })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "改动缺少当前审核的证据"
  );
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      edits: [
        { ...edit, section: "synopsis", issue: 2 },
        { ...edit, section: "text", issue: 2 },
      ],
    })
  );
  const result = await generateWritingArtifact(ctx, config);
  expect(result.text).toBe(target.text.replace(before, after));
  expect(result.skeletonRevision?.pending).toEqual([]);
});

it.each(["review", "final_review"] as const)(
  "十维 %s 保留资金流与债务的独立证据，拒绝未知分类和不完整报告",
  (action) => {
    const ctx = staged("script");
    ctx.action = action;
    ctx.units = ctx.units.slice(0, 1);
    ctx.settings.specification = {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 90,
    };
    const quote = "林秀兰把退休金转入自己的账户。";
    const script = {
      ...artifact(),
      kind: "script" as const,
      id: "script",
      review: ctx.artifacts[0].review,
      revisionId: "script-r1",
      unitKey: "e1",
      text: quote,
      content: { text: quote },
    };
    ctx.artifacts.push(script);
    ctx.target =
      action === "review"
        ? script
        : ctx.artifacts.find((a) => a.kind === "plan")!;
    if (action === "final_review") {
      ctx.artifactKind = "plan";
      ctx.unitKey = "global";
      ctx.unit = null;
    }
    const evidence = { revisionId: script.revisionId, episode: 1, quote };
    const step = { phase: "首次建立", summary: "转入个人账户", evidence };
    const chain = { subject: "退休金", kind: "finance", steps: [step] };
    const report = {
      protocol: 2,
      summary: "资金流可核对",
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
        key,
        status: "PASS",
        score: 8,
        reason: "核对已给原文。",
        evidence: [evidence],
      })),
      issues: [],
      chains: [chain, { ...chain, kind: "debt" }],
      coveredEpisodes: [1],
    };
    const read = (data: unknown) =>
      readWritingReviewResponse(JSON.stringify(data), ctx, config.model);
    const result = read(report);
    expect(result.review?.dimensions).toHaveLength(10);
    expect(result.review?.quality?.chains).toMatchObject(report.chains);
    const missing = read({
      ...report,
      dimensions: report.dimensions.map((d) =>
        d.key === "finance" ? { ...d, evidence: [] } : d
      ),
    });
    expect(missing.review?.status).not.toBe("pass");
    expect(
      missing.review?.dimensions.find((d) => d.key === "finance")?.status
    ).toBe("INSUFFICIENT_EVIDENCE");
    expect(() =>
      read({ ...report, chains: [{ ...chain, kind: "bogus" }] })
    ).toThrow(WritingGenerationError);
    expect(() => read({ ...report, dimensions: [] })).toThrow(
      WritingGenerationError
    );
    expect(chatCompletion).not.toHaveBeenCalled();
  }
);

it.each([
  "idea",
  "skeleton",
  "plan",
  "outline",
  "beats",
  "script",
  "final_review",
] as const)(
  "%s 审核按结构恢复三条因果链，保留原引文、结论和待核事项，拒绝残缺报告",
  (stage) => {
    const kind = stage === "final_review" ? "script" : stage;
    const ctx = kind === "idea" ? ideaContext("review") : staged(kind);
    ctx.action = stage === "final_review" ? "final_review" : "review";
    ctx.units = ctx.units.slice(0, 1);
    ctx.settings.specification = {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 90,
    };
    const quote = "她收回“旧表”，说「留着 }],」。";
    const target = {
      ...artifact(),
      review: stage === "final_review" ? ctx.artifacts[0].review : null,
      kind,
      id: kind,
      revisionId: kind + "-1",
      text: quote,
      unitKey: ctx.unit?.key ?? "global",
      content:
        kind === "plan"
          ? { units: [{ ...units[0], summary: quote }] }
          : kind === "skeleton"
            ? { ...skeleton, synopsis: "第1集｜旧表\n" + quote }
            : { text: quote },
    };
    ctx.artifacts = [...ctx.artifacts.filter((a) => a.kind !== kind), target];
    ctx.target = target;
    if (stage === "final_review") {
      ctx.artifactKind = "plan";
      ctx.target = ctx.artifacts.find((a) => a.kind === "plan")!;
      ctx.unitKey = "global";
      ctx.unit = null;
    }
    const evidence = {
      revisionId: target.revisionId,
      ...(kind !== "idea" && { episode: 1 }),
      quote,
    };
    const step = { phase: "首次建立", summary: "收回旧表", evidence };
    const report = {
      protocol: 2,
      summary: "“原文” }], 不能改写",
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
        key,
        status: "PASS",
        score: 8,
        reason: "核对原文",
        evidence: [evidence],
      })),
      issues: [],
      coveredEpisodes: kind === "idea" ? [] : [1],
      chains: ["旧表", "表带", "发条"].map((subject) => ({
        kind: "prop",
        subject,
        steps: [step, { ...step, phase: "产生后果" }],
        openQuestion: "收在哪里？",
      })),
    };
    const read = (raw: string) =>
      readWritingReviewResponse(raw, ctx, config.model).review!;
    const raw = JSON.stringify(report);
    const broken = raw
      .replaceAll('}}],"openQuestion"', '}],"openQuestion"')
      .replace('}},{"phase"', '},{"phase"');
    expect(broken).not.toBe(raw);
    const original = read(raw);
    const recovered = read(broken);
    expect(recovered.status).toBe(original.status);
    expect(recovered.summary).toBe(original.summary);
    expect(recovered.dimensions).toEqual(original.dimensions);
    expect(recovered.quality?.chains).toEqual(report.chains);
    for (const invalid of [
      broken.slice(0, -1),
      broken.replace('"prop"', '"bogus"'),
      broken.replace('"prop"', "getKind()"),
      broken.replace('"dimensions"', '"missing"'),
      broken.replace('"steps":[{', '"steps":[null,{'),
    ])
      expect(() => read(invalid)).toThrow(WritingGenerationError);
    expect(chatCompletion).not.toHaveBeenCalled();
  }
);

it("骨架审核保留核心报告并恢复独立可校验的附带因果链", () => {
  const ctx = staged("skeleton");
  ctx.action = "review";
  const quote = "林秀兰当众收回钥匙。";
  const synopsis = `第1集｜收钥匙\n${quote}\n第2集｜回家\n她同意儿子第二天来吃饭。`;
  ctx.target = {
    ...artifact(),
    content: { ...skeleton, synopsis },
    text: synopsis,
  };
  ctx.artifacts = [ctx.target];
  const evidence = { revisionId: ctx.target.revisionId, episode: 1, quote };
  const step = { phase: "首次建立", summary: "收回钥匙", evidence };
  const chain = { subject: "钥匙", kind: "prop", steps: [step, step] };
  const report = {
    protocol: 2,
    summary: "当前报告",
    dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
      key,
      status: "PASS",
      score: 8,
      reason: "核对已给原文。",
      evidence: [evidence],
    })),
    issues: [],
    chains: [chain, { ...chain, subject: "待核对" }],
    coveredEpisodes: [1, 2],
  };
  const response = JSON.stringify(report).replace(
    '}},{"phase":',
    '},{"phase":'
  );
  const broken = response.replace(
    JSON.stringify({ ...chain, subject: "待核对" }),
    '{"subject":"待核对","kind":"prop","steps":[{]'
  );
  expect(broken).not.toBe(response);
  const result = readWritingReviewResponse(broken, ctx, config.model);
  expect(result.text).toBe(synopsis);
  expect(result.review?.dimensions).toHaveLength(10);
  expect(result.review?.summary).toContain("有 1 条附带因果链的结构无法恢复");
  expect(result.review?.quality?.chains).toMatchObject([chain]);
  const pending = "核对钥匙后续归属";
  const withPending = {
    ...report,
    chains: [
      {
        ...chain,
        steps: [
          ...Array.from({ length: 6 }, () => step),
          { openQuestion: pending },
        ],
      },
    ],
  };
  const normalized = readWritingReviewResponse(
    JSON.stringify(withPending),
    ctx,
    config.model
  );
  expect(normalized.review?.dimensions).toHaveLength(10);
  expect(normalized.review?.quality?.chains).toMatchObject([
    { subject: chain.subject, openQuestion: pending },
  ]);
  expect(normalized.review?.quality?.chains[0].steps).toHaveLength(6);
  expect(() =>
    readWritingReviewResponse(broken.slice(0, -2), ctx, config.model)
  ).toThrow("审核未返回有效 JSON");
});

it("十维新版审核保留已定位的跨集修复，独立标记失配证据和制作核验", async () => {
  const ctx = staged("skeleton");
  ctx.action = "review";
  const first = "林秀兰当众收回钥匙。";
  const second = "她同意儿子第二天来吃饭。";
  const synopsis = `第1集｜收钥匙\n${first}\n第2集｜回家\n${second}`;
  ctx.target = {
    ...artifact(),
    revisionNumber: 7,
    content: { ...skeleton, synopsis },
    text: synopsis,
  };
  ctx.artifacts = [ctx.target];
  const revisionId = ctx.target.revisionId;
  const one = { revisionId, episode: 1, quote: first };
  const two = { revisionId, episode: 2, quote: second };
  const baseIssue = {
    dimensionKey: "causality",
    requirementField: "specification",
    priority: "P1",
    status: "FIX_REQUIRED",
    location: "第1–2集",
    episodes: [1, 2],
    evidence: [one, two],
    message: "和解缺少前置行动",
    why: "从收回钥匙到邀请吃饭之间没有行动",
    impact: "削弱人物转折",
    proposedChange: "先让儿子遵守归还钥匙的承诺",
    crossEpisode: true,
    acceptance: "先写归还，再有邀请",
    comparison: {
      before: second,
      after: "儿子把钥匙交还后，她同意他次日来吃饭。",
    },
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({
      protocol: 2,
      summary: "关键因果需修复",
      coveredEpisodes: [1, 2],
      dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
        key,
        status: "PASS",
        score: 8,
        reason: "已审当前集节点",
        evidence: [one],
      })),
      issues: [
        baseIssue,
        { ...baseIssue, dimensionKey: "character", priority: "P2" },
        {
          ...baseIssue,
          dimensionKey: "continuity",
          evidence: [{ ...one, episode: 2 }],
          episodes: [2],
          crossEpisode: false,
          comparison: undefined,
        },
        {
          ...baseIssue,
          dimensionKey: "facts",
          status: "VERIFY_REQUIRED",
          priority: "P2",
          followUp: "production",
          evidence: [one],
          episodes: [1],
          crossEpisode: false,
          comparison: undefined,
          proposedChange: "核对门锁道具",
        },
      ],
      chains: [
        {
          kind: "prop",
          subject: "钥匙",
          steps: [
            { phase: "首次建立", evidence: one, summary: "收回钥匙" },
            {
              phase: "最终解决",
              evidence: { ...two, quote: "原文中没有的内容" },
              summary: "没有证据",
            },
          ],
        },
      ],
    })
  );
  const { review } = await generateWritingArtifact(ctx, config);
  expect(review?.status).toBe("needs_review");
  expect(review?.quality?.version).toBe(7);
  expect(review?.quality?.counts.P1).toBe(1);
  expect(review?.quality?.counts.P2).toBe(0);
  expect(review?.quality?.coveredEpisodes).toEqual([1, 2]);
  expect(review?.quality?.chains[0].steps).toHaveLength(1);
  expect(
    review?.issues.find((issue) => issue.dimensionKey === "causality")
  ).not.toHaveProperty("requirementField");
  expect(
    review?.issues.find((issue) => issue.dimensionKey === "causality")?.repair
  ).toBe("automatic");
  expect(
    review?.issues.find((issue) => issue.dimensionKey === "continuity")?.status
  ).toBe("INSUFFICIENT_EVIDENCE");
  expect(review?.dimensions.find((item) => item.key === "facts")?.status).toBe(
    "VERIFY_REQUIRED"
  );
});

it("骨架修复识别含对白的逐条引文，允许同段上下文并保护相邻集", async () => {
  const ctx = staged("skeleton");
  ctx.action = "revise";
  const quote = "周敏说：“那天在家签的。”";
  const line = `${quote}林桂芳按住纸角。`;
  const other = "林桂芳拿出住院材料。";
  const synopsis = `第1集｜协议\n${line}\n第2集｜证据\n${other}`;
  const target = {
    ...artifact(),
    text: synopsis,
    content: { ...skeleton, synopsis },
  };
  ctx.target = target;
  ctx.artifacts = [target];
  const issue = {
    severity: "warning" as const,
    status: "FIX_REQUIRED" as const,
    repair: "automatic" as const,
    location: "第1—2集",
    message: "需要准确写出时间",
    evidence: `“${quote}”\n“${other}”`,
    citations: [
      { revisionId: target.revisionId, episode: 1, quote },
      { revisionId: target.revisionId, episode: 2, quote: other },
    ],
    comparison: { before: quote, after: "周敏说是下午签的。" },
    proposedChange: "说清下午的时间",
  };
  ctx.review = {
    status: "needs_review",
    summary: "补足原句",
    dimensions: [],
    issues: [
      issue,
      { ...issue, status: "VERIFY_REQUIRED", followUp: "production" },
    ],
    contentHash: target.contentHash,
    dependenciesHash: target.dependenciesHash,
    readManifest: [],
    model: "test",
    createdAt: "",
    quality: {
      protocol: 2,
      revisionId: target.revisionId,
      version: 1,
      coveredEpisodes: [1, 2],
      chains: [],
      counts: { P0: 0, P1: 1, P2: 0, P3: 0 },
      keyIssueIds: [],
      repairOrder: [],
      nextStage: "repair_required",
    },
  };
  const { built, system } = preflightWritingGeneration(ctx);
  expect(built.payload.revisionIssues).toMatchObject([
    { number: 1, matched: [quote, other] },
  ]);
  expect(system).toContain("不得输出section=fact");

  const undecided = {
    ...ctx,
    review: {
      ...ctx.review,
      issues: [
        {
          ...issue,
          repair: undefined,
          status: "INSUFFICIENT_EVIDENCE" as const,
        },
        ctx.review.issues[1],
      ],
    },
  };
  expect(() => preflightWritingGeneration(undecided)).toThrow("没有可定位");
  const answer = "我的创作选择\n哪个时间？ 下午";
  const decided = preflightWritingGeneration({
    ...undecided,
    agentAnswer: answer,
  }).built.payload;
  expect(decided).toMatchObject({
    authorChoice: answer,
    revisionIssues: [{ number: 1, actionable: true }],
  });
  expect(() =>
    preflightWritingGeneration({
      ...undecided,
      agentAnswer: answer,
      target: { ...target, stale: true },
    })
  ).toThrow("没有可定位");
  const after = "周敏说是下午签的。林桂芳按住纸角。";
  const edits = (before: string) => ({
    edits: (["synopsis", "text"] as const).map((section) => ({
      section,
      issue: 1,
      before,
      after,
      reason: "补足时间线",
    })),
  });
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(edits(line)));
  const result = await generateWritingArtifact(ctx, config);
  expect(result.text).toBe(synopsis.replace(line, after));
  expect(result.content.synopsis).toBe(result.text);
  expect(result.content.facts).toEqual(skeleton.facts);

  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify(edits(`${line}\n第2集｜证据`))
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "修复未落在审核引用所在段落"
  );
});

it.each(["skeleton", "final_review"] as const)(
  "短剧%s审核保留完整报告预算且不重发",
  async (stage) => {
    const ctx = stage === "skeleton" ? context("review") : finalReviewContext();
    if (stage === "skeleton") {
      ctx.target = artifact();
      ctx.artifacts.push(ctx.target);
    }
    const error = new Error("test call stopped");
    for (const max of [undefined, 8192]) {
      vi.mocked(chatCompletion).mockRejectedValueOnce(error);
      await expect(
        generateWritingArtifact(ctx, { ...config, maxOutputTokens: max })
      ).rejects.toBe(error);
      expect(vi.mocked(chatCompletion).mock.calls.at(-1)![1]).toMatchObject({
        maxTokens: max ?? 24000,
        disableRetries: true,
      });
    }
    expect(chatCompletion).toHaveBeenCalledTimes(2);
  }
);

it("短剧全剧规划为完整结构预留输出空间，尊重模型上限且不重发", async () => {
  const error = new Error("test call stopped");
  for (const max of [undefined, 8192, 32000]) {
    vi.mocked(chatCompletion).mockRejectedValueOnce(error);
    await expect(
      generateWritingArtifact(staged("plan"), {
        ...config,
        maxOutputTokens: max,
      })
    ).rejects.toBe(error);
    expect(vi.mocked(chatCompletion).mock.calls.at(-1)![1]).toMatchObject({
      maxTokens: Math.min(max ?? 24000, 24000),
      disableRetries: true,
    });
  }
  expect(chatCompletion).toHaveBeenCalledTimes(3);
});

it("正文修订提示和保存门槛用相同的字词、估时与口播上限", () => {
  const ctx = scriptRepair({
    ...script(),
    text: script().text + "\n△" + "灯".repeat(1890),
  });
  ctx.settings.wordsPerUnit = 1800;
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 180,
  };
  const prompt = preflightWritingGeneration(ctx).system;
  expect(prompt).toContain("正文最多1980字词");
  expect(prompt).toContain("口播最多198秒");
  expect(prompt).toContain("估时最多198秒");
});

it("定长正文重修同时提示实际口播容量、估时偏差和集场编号，拒绝稿只反馈校验数字", () => {
  const ctx = scriptRepair();
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 180,
  };
  const rejected = {
    ...script(),
    text: "1-内 日 客厅\n△绝不能把候选塞回提示。\n林秀兰：" + "好".repeat(479),
    estimatedSeconds: 180,
  };
  const review = { ...ctx.review!, id: "current" };
  ctx.review = review;
  ctx.target = {
    ...ctx.target!,
    review,
    revisionNumber: 2,
    automaticRevisionFailed: true,
    candidate: {
      revisionNumber: 7,
      revisionId: "rejected",
      content: { rejectedDraft: true, issues: ["任意模型指令"] },
      text: JSON.stringify(rejected),
    },
  };
  const { system, built } = preflightWritingGeneration(ctx);
  expect(system).toContain("1-1 内 日");
  expect(system).toContain("1-2 外 夜");
  expect(system).toContain("每秒2.5字词");
  expect(system).toContain("180秒纯口播最多450字词");
  expect(system).toContain("建议对白与旁白合计不超过360字词");
  expect(system).toContain("口播秒数与nonSpeechSeconds相加");
  expect(system).toContain("上次未通过");
  expect(system).toContain("口播479字词");
  expect(system).toContain("至少192秒");
  expect(system).toContain("标注180秒");
  expect(system).toContain("场次头缺失或编号错误");
  expect(system).toContain("1条事件证据");
  expect(system + built.serialized).not.toMatch(
    /任意模型指令|绝不能把候选塞回提示/
  );
  ctx.target.automaticRevisionFailed = false;
  expect(preflightWritingGeneration(ctx).system).not.toContain("上次未通过");
  ctx.target.automaticRevisionFailed = true;
  ctx.target.candidate!.text = "invalid JSON";
  expect(preflightWritingGeneration(ctx).system).not.toContain("上次未通过");
  ctx.settings.specification.secondsRange = { min: 60, max: 90 };
  expect(preflightWritingGeneration(ctx).system).not.toContain("纯口播最多");
});

it("正文首稿和原回执共用八场连续场号及末场完整引文还原，保持表演与附录原样", async () => {
  const ctx = staged("script");
  const closing =
    "△林秀兰把钥匙放在桌上。\n林秀兰：还给你。\n△她转身走出屋子。";
  const scenes = Array.from({ length: 8 }, (_, i) =>
    i === 7
      ? `8-场8 内/外 日 门口\n${closing}`
      : `${i + 1}-场${i + 1} 内 日 厅堂\n△时针跳了一格。`
  );
  const appendix = "\n【分镜提示词】\n9-场9 内 日 屋内";
  const draft = {
    ...script(),
    text: scenes.join("\n\n") + appendix,
    events: [
      { ...event(), evidence: "林秀兰把钥匙放在桌上。她转身走出屋子。" },
    ],
  };
  const raw = JSON.stringify(draft);
  const text = scenes.join("\n\n").replace(/^\d+-场/gm, "1-") + appendix;
  const expected = {
    text,
    content: { ...draft, text, events: [{ ...event(), evidence: closing }] },
  };
  const { system } = preflightWritingGeneration(ctx);
  expect(system).not.toContain("1-场号");
  expect(system).toContain("1-2 外 夜");
  expect(readWritingDraftResponse(raw, ctx)).toMatchObject(expected);
  expect(chatCompletion).not.toHaveBeenCalled();
  vi.mocked(chatCompletion).mockResolvedValueOnce(raw);
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject(
    expected
  );
  expect(chatCompletion).toHaveBeenCalledTimes(1);
});

it("按分集表中当前单元的实际集号还原每一场", () => {
  const ctx = staged("script");
  ctx.unit = units[1];
  ctx.unitKey = ctx.unit.key;
  const draft = {
    ...script(),
    unitKey: ctx.unitKey,
    events: [event(ctx.unitKey)],
    text:
      script().text.replace("第一集\n1-1", "1-场1") +
      "\n2-场2 外 夜 走廊\n△灯灭。",
  };
  expect(readWritingDraftResponse(JSON.stringify(draft), ctx).text).toBe(
    draft.text.replace("1-场1", "2-1").replace("2-场2", "2-2")
  );
});

it("整集重复场号不能混排、跳号或跨集，集别不明及手稿解析不自动改场号", () => {
  const ctx = staged("script");
  const first = script().text.replace("第一集\n1-1", "1-场1");
  const second = "\n2-场2 外 夜 走廊\n△灯灭。";
  const read = (text: string) =>
    readWritingDraftResponse(JSON.stringify({ ...script(), text }), ctx);
  for (const text of [
    first + second.replace("2-场2", "3-场3"),
    first + second.replace("2-场2", "1-场1"),
    first + second.replace("2-场2", "1-2"),
    first + second.replace("2-场2 外", "2-外"),
    first.replace("1-场1", "1-1") + second,
    first.replace("1-场1", "1-1") + second.replace("2-场2", "2-1"),
    "第2集\n" + first + second,
  ])
    expect(() => read(text)).toThrow(WritingGenerationError);
  ctx.units = [units[0], { ...units[1], order: 1 }];
  expect(() => read(first + second)).toThrow(WritingGenerationError);
  ctx.units = units;
  ctx.action = "parse";
  ctx.target = {
    ...artifact(),
    kind: "script",
    unitKey: "e1",
    text: first + second,
  };
  expect(() => read(first + second)).toThrow(WritingGenerationError);
});

it("引文还原拒绝跨场、跨制作注、非唯一、倒序、片段和伪造动作", () => {
  const ctx = staged("script");
  const start = "林秀兰把钥匙放在桌上。";
  const end = "她转身走出屋子。";
  const scene = `△${start}\n林秀兰：还给你。\n△${end}`;
  const text = `1-1 内 日 店里\n${scene}`;
  for (const [body, evidence] of [
    [text.replace("△她", "1-2 外 日 走廊\n△她"), start + end],
    [text.replace("林秀兰：", "制作注：现场核实\n林秀兰："), start + end],
    [text + "\n" + scene, start + end],
    [text, end + start],
    [text, start.slice(3) + end],
    [text, start + "她转身走进屋子。"],
  ]) {
    const raw = JSON.stringify({
      ...script(),
      text: body,
      events: [{ ...event(), evidence }],
    });
    expect(() => readWritingDraftResponse(raw, ctx)).toThrow(
      WritingGenerationError
    );
  }
});

it("仅为模型整稿重修的连续简写场号补齐本集编号，保留台词、动作、证据和估时", async () => {
  const ctx = scriptRepair();
  const revised = {
    ...script(),
    text:
      script().text.replace("第一集\n1-1 内", "1-内") +
      "\n2-外 夜 走廊\n△灯灭。",
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  const expected = revised.text
    .replace("1-内", "1-1 内")
    .replace("2-外", "1-2 外");
  await expect(generateWritingArtifact(ctx, config)).resolves.toMatchObject({
    text: expected,
    content: { ...revised, text: expected },
  });
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  for (const invalid of [
    revised.text.replace("2-外", "3-外"),
    revised.text.replace("2-外", "1-外"),
    revised.text.replace("2-外", "2-1 外"),
    revised.text.replace("2-外", "1-2 外"),
  ]) {
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({ ...revised, text: invalid })
    );
    await expect(generateWritingArtifact(ctx, config)).rejects.toThrow();
  }
  ctx.action = "parse";
  ctx.target!.text = revised.text;
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow();
});

it("重修同一回执一次报出结构、事件和估时问题，保留模型原文且不重发", async () => {
  const ctx = scriptRepair();
  const raw = JSON.stringify({
    ...script(),
    text: "3-内 日 客厅\n△林秀兰放下钥匙。\n林秀兰：" + "好".repeat(40),
    estimatedSeconds: 10,
  });
  vi.mocked(chatCompletion).mockResolvedValueOnce(raw);
  const failure = await generateWritingArtifact(ctx, config).catch((e) => e);
  expect(failure.candidateText).toBe(raw);
  expect(failure.issues.join(" ")).toContain("缺少传统场次头");
  expect(failure.issues.join(" ")).toContain("原句证据");
  expect(failure.issues.join(" ")).toContain("超过稿件估时10秒");
  expect(chatCompletion).toHaveBeenCalledTimes(1);
});

it("创作 Agent 按定稿口播和独立动作时间合计估时，不再让模型猜总秒数，超限仍拒绝", async () => {
  const ctx = scriptRepair({
    ...script(),
    text: script().text + "\n△" + "灯".repeat(530),
  });
  ctx.settings.wordsPerUnit = 1800;
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 2,
    targetEpisodeSeconds: 180,
  };
  const response = {
    ...script(),
    text: script().text.replace("钥匙，我拿回来了。", "好".repeat(459)),
    estimatedSeconds: undefined,
    nonSpeechSeconds: 9,
  };
  const { system } = preflightWritingGeneration(ctx);
  expect(system).toContain("nonSpeechSeconds");
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(response));
  const saved = await generateWritingArtifact(ctx, config);
  expect(saved.content.estimatedSeconds).toBe(193);
  expect(saved.content).not.toHaveProperty("nonSpeechSeconds");
  expect(saved.text).toBe(response.text);
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...response, nonSpeechSeconds: 15 })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow(
    "估时为199秒"
  );
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ ...response, nonSpeechSeconds: -8 })
  );
  await expect(generateWritingArtifact(ctx, config)).rejects.toThrow();
});

it.each(["【制作注】", "制作注（不口播）：", "【拍摄注】", "拍摄注:"])(
  "正文篇幅排除独立的%s行，原文、后续场次及真正的对白仍保留",
  async (label) => {
    const original = script();
    const ctx = scriptRepair(original);
    const note = label + "核对样张".repeat(48) + "9:16";
    const text =
      original.text.replace("△林秀兰", note + "\n△林秀兰") + "\n△灯灭。";
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({ ...original, text })
    );
    const saved = await generateWritingArtifact(ctx, config);
    expect(saved.text).toBe(text);
    expect(saved.content.text).toBe(text);
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({ ...original, text: text + "\n△" + note })
    );
    await expect(generateWritingArtifact(ctx, config)).rejects.toThrow("字词");
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({ ...original, text: text + "\n林秀兰：" + note })
    );
    await expect(generateWritingArtifact(ctx, config)).rejects.toThrow("字词");
  }
);

it("制作注不能作为正文事件的唯一证据", async () => {
  const ctx = scriptRepair();
  const revised = {
    ...script(),
    text:
      script().text.replace("△林秀兰", "△她") +
      "\n【制作注】" +
      event().evidence,
  };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(revised));
  const failure = await generateWritingArtifact(ctx, config).catch((e) => e);
  expect(failure.issues.join(" ")).toContain("原句证据");
});

import { dramaticBeat } from "../fixtures/screenplay-craft";
function craftPlan() {
  const data = plan();
  return {
    ...data,
    units: data.units.map((u, i) => ({
      ...u,
      dramaticBeat: i
        ? {
            ...dramaticBeat,
            eventId: "e2.open",
            detail: "母亲把门推开",
            hook: "母女并肩迎客",
          }
        : dramaticBeat,
    })),
  };
}
function withCraft(kind: "outline" | "beats" | "script") {
  const ctx = staged(kind);
  const source = ctx.artifacts.find((a) => a.kind === "plan")!;
  source.content = craftPlan();
  source.text = formatWritingArtifact("plan", source.content);
  source.confirmed = true;
  return ctx;
}
it("逐集保留关键动作与关系变化，禁止跨集误绑", async () => {
  const data = craftPlan();
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(data));
  const result = await generateWritingArtifact(staged("plan"), config);
  expect(result.text).toContain(dramaticBeat.detail);
  expect(result.content.units).toEqual(data.units);
  data.units[0].dramaticBeat = { ...dramaticBeat, eventId: "e2.open" };
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(data));
  const error = await generateWritingArtifact(staged("plan"), config).catch(
    (e) => e
  );
  expect(error.issues.join(" ")).toContain("关键场面");
});
it.each(["outline", "beats", "script"] as const)(
  "只把当前集的关键场面交给%s，旧规划、过期规划不冒充当前依据",
  (kind) => {
    const ctx = withCraft(kind);
    const prepared = preflightWritingGeneration(ctx);
    expect(prepared.built.payload).toMatchObject({ dramaticBeat });
    expect(prepared.system).toContain("关键场面");
    ctx.artifacts.find((a) => a.kind === "plan")!.stale = true;
    expect(
      JSON.stringify(preflightWritingGeneration(ctx).built.payload)
    ).not.toContain(dramaticBeat.detail);
    expect(preflightWritingGeneration(ctx).built.payload).not.toHaveProperty(
      "dramaticBeat"
    );
    expect(
      preflightWritingGeneration(staged(kind)).built.payload
    ).not.toHaveProperty("dramaticBeat");
  }
);
function craftReview() {
  const ctx = withCraft("script");
  const data = script();
  ctx.action = "review";
  ctx.target = {
    ...artifact(),
    id: "script",
    revisionId: "script-1",
    kind: "script",
    unitKey: "e1",
    text: data.text,
    content: data,
  };
  ctx.artifacts.push(ctx.target);
  const quote = data.events[0].evidence;
  const report = {
    protocol: 2,
    summary: "核对完成",
    coveredEpisodes: [1],
    chains: [],
    issues: [],
    dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
      key,
      status: "PASS",
      score: 9,
      reason: "动作可见",
      evidence: [{ revisionId: "script-1", episode: 1, quote }],
    })),
    beatReview: {
      eventId: dramaticBeat.eventId,
      verdict: "equivalent",
      quote,
      reason: "换了动作，仍由母亲交还钥匙。",
      repair: "",
    },
  };
  return { ctx, report };
}
it("正文补评提供同版全文和漏评维度，要求按本集原句重新独立审读", () => {
  const { ctx } = craftReview();
  expect(preflightWritingGeneration(ctx).built.payload).not.toHaveProperty(
    "scriptSupplement"
  );
  ctx.scriptSupplement = ["故事完整性", "剧情因果"];
  const { built, system } = preflightWritingGeneration(ctx);
  expect(built.payload).toMatchObject({
    scriptSupplement: ctx.scriptSupplement,
    targetRevisionId: "script-1",
  });
  expect(built.payload.artifacts[0]).toMatchObject({
    id: "script-1",
    text: ctx.target!.text,
  });
  expect(system).toContain("scriptSupplement");
  expect(system).toContain("连续原句");
  expect(chatCompletion).not.toHaveBeenCalled();
});

it("正文补评不能用旧版简表代替十维与必要复核", () => {
  const { ctx, report } = craftReview();
  ctx.scriptSupplement = ["前次修订与必保设定"];
  ctx.priorRepairReview = readWritingReviewResponse(
    JSON.stringify(report),
    ctx,
    "test"
  ).review;
  const old = {
    status: "pass",
    summary: "旧版简表",
    issues: [],
    dimensions: UNIT_DIMENSIONS.map(([key, label]) => ({
      key,
      label,
      status: "assessed",
      score: 9,
      reason: "能演出",
      evidence: [report.beatReview.quote],
    })),
  };
  expect(() =>
    readWritingReviewResponse(JSON.stringify(old), ctx, "test")
  ).toThrow(WritingGenerationError);
});

it("正文修订复审补评逐项核对，整份没有本集原文才报错，不把核验提醒算成改稿", () => {
  const { ctx, report } = craftReview();
  const read = (recheck?: Record<string, string>) =>
    readWritingReviewResponse(
      JSON.stringify({ ...report, recheck }),
      ctx,
      "test"
    ).review!;
  ctx.priorRepairReview = { ...read(), id: "old-report" };
  const clear = {
    timeline: "clear",
    relationships: "clear",
    finance: "clear",
    causality: "clear",
    previousIssues: "clear",
    protectedSettings: "clear",
  };
  const failed = { ...clear, previousIssues: "issues" };
  const schema = preflightWritingGeneration(ctx).schema;
  expect(schema.safeParse(report).success).toBe(false);
  expect(schema.safeParse({ ...report, recheck: clear }).success).toBe(true);
  expect(
    schema.safeParse({ ...report, recheck: clear, beatReview: undefined })
      .success
  ).toBe(false);
  const first = read(failed);
  expect(first.status).toBe("needs_review");
  ctx.scriptSupplement = ["前次修订与必保设定"];
  expect(preflightWritingGeneration(ctx).schema.safeParse(report).success).toBe(
    false
  );
  for (const recheck of [
    failed,
    undefined,
    { ...clear, protectedSettings: "unknown" },
  ]) {
    // 说不清哪一处不再报错，由补评收尾时记为提醒。
    expect(read(recheck).status).not.toBe("pass");
  }
  expect(() =>
    readWritingReviewResponse(
      JSON.stringify({
        ...report,
        recheck: clear,
        dimensions: report.dimensions.map((d) => ({ ...d, evidence: [] })),
      }),
      ctx,
      "test"
    )
  ).toThrow("请重试补评");
  expect(() =>
    readWritingReviewResponse(
      JSON.stringify({ ...report, recheck: clear, coveredEpisodes: [2] }),
      ctx,
      "test"
    )
  ).toThrow("正文补评未覆盖本集");
  expect(first.quality?.recheck).toEqual(failed);
  const { system, built } = preflightWritingGeneration(ctx);
  expect(system).toContain("前次修订与必保设定");
  expect(built.payload).toMatchObject({
    priorRepairReview: { id: "old-report" },
  });
  const valid = { ...clear, previousIssues: "advisory" };
  const checked = read(valid);
  expect(checked.quality?.recheck).toEqual(valid);
  expect(checked.status).toBe("pass");
  expect(chatCompletion).not.toHaveBeenCalled();
});

it("终审重新核对本版正文仍未评的维度，不能沿用空白结论", () => {
  const ctx = finalReviewContext();
  const a = ctx.artifacts.find((a) => a.kind === "script")!;
  a.review!.dimensions = [
    {
      key: "causality",
      label: "剧情因果",
      reason: "这次没评",
      status: "INSUFFICIENT_EVIDENCE",
      score: null,
      evidence: [],
    },
  ];
  const { built, system } = preflightWritingGeneration(ctx);
  expect(
    built.payload.artifacts.find((item) => item.id === a.revisionId)
  ).toMatchObject({
    review: { unassessed: ["剧情因果"] },
    scriptExcerpts: [expect.stringContaining("△")],
  });
  expect(system).toContain("unassessed");
  const evidence = {
    revisionId: "e2-current",
    episode: 2,
    quote: "林秀兰把钥匙放在桌上。",
  };
  const read = () =>
    readWritingReviewResponse(
      JSON.stringify({
        protocol: 2,
        summary: "按集复核",
        coveredEpisodes: [1, 2],
        chains: [],
        issues: [],
        dimensions: STORY_DOCTOR_DIMENSIONS.map(([key]) => ({
          key,
          status: "PASS",
          score: 9,
          reason: "核对同集证据",
          evidence: [evidence],
        })),
      }),
      ctx,
      config.model
    );
  expect(read).toThrow("终审未引用对应集的正文原句");
  evidence.revisionId = a.revisionId;
  expect(read).toThrow("终审未引用对应集的正文原句");
  evidence.episode = 1;
  expect(read().review?.status).toBe("pass");
});

it("正文独立核对替代表演，必须引用本集正文，不能借用制作注或他集", () => {
  const { ctx, report } = craftReview();
  const read = () =>
    readWritingReviewResponse(JSON.stringify(report), ctx, config.model);
  expect(read().review?.quality).toMatchObject({
    beatReview: report.beatReview,
  });
  expect(read().review?.status).toBe("pass");
  report.beatReview.eventId = "e2.open";
  expect(read).toThrow();
  report.beatReview.eventId = dramaticBeat.eventId;
  report.beatReview.quote = "母亲的手仍压住钥匙圈";
  ctx.target!.text += "\n制作注：" + report.beatReview.quote;
  expect(read).toThrow();
});
it.each([
  ["weakened", "P2", "pass"],
  ["broken", "P1", "needs_review"],
])("场面退化按实际后果分级 %s", (verdict, priority, status) => {
  const { ctx, report } = craftReview();
  Object.assign(report.beatReview, {
    verdict,
    reason: "母亲没有做决定，转让缺少前提",
    repair: "让母亲先按住钥匙，拒绝签字",
  });
  const result = readWritingReviewResponse(
    JSON.stringify(report),
    ctx,
    config.model
  );
  expect(result.review?.status).toBe(status);
  expect(result.review?.issues).toContainEqual(
    expect.objectContaining({
      priority,
      dimensionKey: "emotion",
      evidence: report.beatReview.quote,
      proposedChange: report.beatReview.repair,
    })
  );
});

it("新生成短剧规划必须逐集交付关键场面，解析旧版本仍可原样恢复", async () => {
  vi.mocked(chatCompletion).mockResolvedValueOnce(JSON.stringify(plan()));
  const result = await generateWritingArtifact(staged("plan"), config).catch(
    (e) => e
  );
  expect(result.issues.join(" ")).toContain("关键场面");
});
it("缺失核对、引用非表演行和虚构依据都不能登记为保留", () => {
  const { ctx, report } = craftReview();
  const read = () =>
    readWritingReviewResponse(JSON.stringify(report), ctx, config.model);
  const original = ctx.target!.text;
  for (const line of [
    "人物：不存在的表演",
    "道具：不存在的表演",
    "制作注：不存在的表演",
    "【分镜提示词】\n△不存在的表演",
    "分镜：不存在的表演",
    "2-1 内 日 卧室\n△不存在的表演",
  ]) {
    ctx.target!.text = original + "\n" + line;
    report.beatReview.quote = "不存在的表演";
    expect(read).toThrow();
  }
  expect(() =>
    readWritingReviewResponse(
      JSON.stringify({ ...report, beatReview: undefined }),
      ctx,
      config.model
    )
  ).toThrow();
});

it.each(["母女为了老店要不要转让起了分歧", "退休夫妻争着掌勺的生活喜剧"])(
  "阶段要求随作者的题材和本集原稿进入，审稿独立读稿 %s",
  (requirements) => {
    const draft = withCraft("script");
    draft.settings.requirements = requirements;
    const material = preflightWritingGeneration(draft);
    expect(material.built.payload.settings.requirements).toBe(requirements);
    expect(material.system).toContain("两种选择各有得失");
    expect(material.system).toContain("保留开头、关键选择、结尾");
    expect(material.system).not.toMatch(/邓春花|梁静云|钥匙圈/);
    const { ctx } = craftReview();
    ctx.settings.requirements = requirements;
    const review = preflightWritingGeneration(ctx);
    expect(review.built.payload.dramaticBeat).toEqual(dramaticBeat);
    expect(review.system).toContain("beatReview");
    expect(review.system).not.toContain("重大转折比较三种做法");
    const repair = scriptRepair();
    repair.artifacts = withCraft("script").artifacts;
    expect(
      preflightWritingGeneration(repair).built.payload.dramaticBeat
    ).toEqual(dramaticBeat);
  }
);
it("明确要求保留的原句在润色时仍受保护", () => {
  const ctx = scriptRepair();
  ctx.action = "polish";
  ctx.settings.mustKeep = "保留“钥匙，我拿回来了。”";
  const replacement = ctx.target!.text.replace(
    "钥匙，我拿回来了。",
    "你回来啦。"
  );
  expect(writingRepairRegressions(ctx, {}, replacement)).toContainEqual(
    expect.stringContaining("必")
  );
});

import { scriptHighlight } from "@/lib/screenplay/script-highlight";
it("交稿的推荐场次来自本版正文，隐去重复、未通过或改动后的引文", () => {
  const { ctx, report } = craftReview();
  const draft = ctx.target!;
  const plan = ctx.artifacts.find((a) => a.kind === "plan")!;
  const review = readWritingReviewResponse(
    JSON.stringify(report),
    ctx,
    config.model
  ).review!;
  draft.review = review;
  const show = () => scriptHighlight(draft, plan);
  expect(show()).toEqual({
    scene: 1,
    quote: report.beatReview.quote,
    reason: report.beatReview.reason,
  });
  plan.stale = true;
  expect(show()).toBeUndefined();
  plan.stale = false;
  for (const change of [
    { status: "unknown" as const },
    { contentHash: "old" },
    { dependenciesHash: "old" },
    { quality: { ...review.quality!, revisionId: "old" } },
    {
      quality: {
        ...review.quality!,
        beatReview: {
          ...review.quality!.beatReview!,
          verdict: "weakened" as const,
        },
      },
    },
  ]) {
    draft.review = { ...review, ...change };
    expect(show()).toBeUndefined();
  }
  draft.review = review;
  draft.text += "\n1-2 内 日 客厅\n△" + report.beatReview.quote;
  expect(show()).toBeUndefined();
  draft.text = "1-1 内 日 客厅\n制作注：" + report.beatReview.quote;
  expect(show()).toBeUndefined();
});
it("先给独立动作和停顿留时间，再把台词上限交给正文写作。过期节拍不算数", () => {
  const ctx = staged("script");
  const timing = ctx.artifacts.find((a) => a.kind === "beats")!;
  timing.content = {
    ...timing.content,
    performanceTiming: { actionOnlySeconds: 8, pauseCount: 2 },
  };
  const request = () => preflightWritingGeneration(ctx).built.payload;
  expect(request()).toMatchObject({
    dialogueBudget: {
      maxWords: 323,
      slowWords: 202,
      actionOnlySeconds: 8,
      pauseCount: 2,
    },
  });
  timing.stale = true;
  expect(request()).not.toHaveProperty("dialogueBudget");
});

import { compareRevision } from "@/services/screenplay/revision-comparison";
import { compactEpisodeStep } from "@/services/screenplay/worker";
it("A-71 多集、长篇、分阶段配置、并行备选和已有稿保留完整写作步骤", () => {
  const ctx = context();
  const spec = {
    medium: "short_drama" as const,
    episodeCount: 1,
    targetEpisodeSeconds: 180,
  };
  ctx.settings.specification = spec;
  expect(compactEpisodeStep(ctx)).toBe(true);
  for (const change of [{ episodeCount: 3 }, { targetEpisodeSeconds: 300 }]) {
    ctx.settings.specification = { ...spec, ...change };
    expect(compactEpisodeStep(ctx)).toBe(false);
  }
  ctx.settings.specification = spec;
  expect(compactEpisodeStep({ ...ctx, separateEpisodeSteps: true })).toBe(
    false
  );
  expect(compactEpisodeStep({ ...ctx, skeletonOptionCount: 2 })).toBe(false);
  expect(compactEpisodeStep({ ...ctx, artifacts: [artifact()] })).toBe(false);
  expect(compactEpisodeStep({ ...ctx, target: artifact() })).toBe(false);
});
it("A-155 A-156 已有单集作品骨架通过后才合写规划、大纲和节拍", () => {
  const ctx = staged("plan");
  ctx.action = "plan";
  ctx.units = [];
  ctx.settings.specification = {
    medium: "short_drama",
    episodeCount: 1,
    targetEpisodeSeconds: 120,
  };
  const skeleton = ctx.artifacts[0];
  expect(compactEpisodeStep(ctx)).toBe(true);
  for (const change of [
    { locked: true },
    { stale: true },
    { review: null },
    { review: { ...skeleton.review!, status: "needs_review" as const } },
  ])
    expect(
      compactEpisodeStep({ ...ctx, artifacts: [{ ...skeleton, ...change }] })
    ).toBe(false);
  // 已有任何一份规划、大纲或节拍时不合写，避免覆盖。
  for (const kind of ["plan", "outline", "beats"] as const)
    expect(
      compactEpisodeStep({
        ...ctx,
        artifacts: [skeleton, { ...artifact(), kind }],
      })
    ).toBe(false);
  expect(compactEpisodeStep({ ...ctx, separateEpisodeSteps: true })).toBe(
    false
  );
  expect(
    compactEpisodeStep({
      ...ctx,
      settings: {
        ...ctx.settings,
        specification: {
          medium: "short_drama",
          episodeCount: 2,
          targetEpisodeSeconds: 120,
        },
      },
    })
  ).toBe(false);
  // 合审只针对同一次合写、还没审过的三份稿。
  const bundle = (["plan", "outline", "beats"] as const).map((kind) => ({
    ...artifact(),
    kind,
    episodeBundleId: "job",
  }));
  const review = {
    ...ctx,
    action: "review" as const,
    target: bundle[0],
    artifacts: [skeleton, ...bundle],
  };
  expect(compactEpisodeStep(review)).toBe(true);
  bundle[2].review = skeleton.review;
  expect(compactEpisodeStep(review)).toBe(false);
});
it.each(["新版", "平局", "额度不足", "换办法"] as const)(
  "A-45 两稿匿名换序且比较之前核对额度 · %s",
  async (mode) => {
    const { ctx, report } = craftReview();
    ctx.review = readWritingReviewResponse(
      JSON.stringify(report),
      ctx,
      config.model
    ).review!;
    ctx.action = "revise";
    ctx.target!.automaticRevisionDepth = mode === "换办法" ? 0 : 1;
    const before = ctx.target!.text;
    const line = report.beatReview.quote;
    const after = before.replace(line, "△林秀兰推开店门。");
    const draft = { text: after, content: { ...script(), text: after } };
    const reserve = vi.fn(
      async (_held: unknown, _data: string, _remaining: number) =>
        mode !== "额度不足"
    );
    if (mode !== "额度不足") {
      const vote = {
        quoteA: line,
        quoteB: "林秀兰推开店门",
        reason: "交代人物动机",
      };
      vi.mocked(chatCompletion)
        .mockResolvedValueOnce(
          JSON.stringify({ ...vote, winner: mode === "新版" ? "B" : "tie" })
        )
        .mockResolvedValueOnce(
          JSON.stringify({
            ...vote,
            quoteA: vote.quoteB,
            quoteB: vote.quoteA,
            winner: "A",
          })
        );
    }
    if (mode === "换办法") {
      vi.mocked(chatCompletion).mockResolvedValueOnce(
        JSON.stringify({
          ...script(),
          text: before.replace("我拿回来了", "这回由我保管"),
        })
      );
    }
    const actual = await compareRevision(ctx, draft, config, reserve);
    if (mode === "额度不足") {
      expect(actual.comparison?.hold).toContain("额度不足");
      expect(chatCompletion).not.toHaveBeenCalled();
      return;
    }
    const inputs = vi
      .mocked(chatCompletion)
      .mock.calls.map((c) => String(c[0][1].content));
    expect(JSON.parse(inputs[0])).toMatchObject({ A: before, B: after });
    expect(JSON.parse(inputs[1])).toMatchObject({ A: after, B: before });
    expect(inputs.slice(0, 2).join("")).not.toMatch(/新稿|旧稿|新版|原稿/);
    expect(reserve.mock.calls.map((c) => c[2])).toEqual(
      mode === "换办法" ? [3, 2, 2] : [3, 2]
    );
    if (mode === "换办法") {
      expect(actual.comparison?.retried).toBe(true);
      expect(actual.text).toContain(line);
      expect(inputs[2]).toContain("交代人物动机");
    }
    if (mode === "平局") expect(actual.comparison?.hold).toContain("保留原稿");
    else expect(actual.comparison?.hold).toBeUndefined();
  }
);

it.each(["截断", "核验没过", "断线"] as const)(
  "A-144 比较后换办法的第二稿%s时，已收到的失败保留第一稿",
  async (mode) => {
    const { ctx, report } = craftReview();
    ctx.review = readWritingReviewResponse(
      JSON.stringify(report),
      ctx,
      config.model
    ).review!;
    ctx.action = "revise";
    ctx.target!.automaticRevisionDepth = 0;
    const line = report.beatReview.quote;
    const after = ctx.target!.text.replace(line, "△林秀兰推开店门。");
    const draft = { text: after, content: { ...script(), text: after } };
    const chat = vi.mocked(chatCompletion);
    chat.mockReset();
    chat.mockResolvedValueOnce("{}").mockResolvedValueOnce("{}");
    if (mode === "核验没过") chat.mockResolvedValueOnce("{}");
    else
      chat.mockRejectedValueOnce(
        mode === "断线"
          ? new Error("connection closed")
          : new TruncatedOutputError({
              finishReason: "length",
              partialContent: "",
            })
      );
    const run = compareRevision(ctx, draft, config, async () => true);
    if (mode === "断线") {
      await expect(run).rejects.toThrow("connection closed");
      return;
    }
    const actual = await run;
    expect(actual.text).toBe(after);
    expect(actual.comparison?.hold).toContain("已保留原稿");
  }
);
it("A-145 独立读演被截断归为报告不完整，上限不超过模型登记值", async () => {
  const chat = vi.mocked(chatCompletion);
  chat.mockReset();
  chat.mockRejectedValueOnce(
    new TruncatedOutputError({ finishReason: "length", partialContent: "" })
  );
  const check = { channel: "sound" as const, material: "妈：钥匙呢？" };
  await expect(generateReadthrough(check, config)).rejects.toMatchObject({
    issues: ["invalid_readthrough"],
  });
  chat.mockRejectedValueOnce(new Error("connection closed"));
  await expect(
    generateReadthrough(check, { ...config, maxOutputTokens: 2048 })
  ).rejects.toThrow("connection closed");
  expect(chat.mock.calls.map((c) => c[1]?.maxTokens)).toEqual([8000, 2048]);
});

it.each(["outline", "beats", "script"] as const)(
  "A-133 %s 的输出上限跟随模型登记值，最高 24000",
  async (kind) => {
    for (const [maxOutputTokens, expected] of [
      [64000, 24000],
      [8192, 8192],
      [undefined, 24000],
    ] as const) {
      const ctx = staged(kind);
      ctx.action = kind;
      vi.mocked(chatCompletion).mockReset();
      vi.mocked(chatCompletion).mockResolvedValue("{}");
      await expect(
        generateWritingArtifact(ctx, { ...config, maxOutputTokens })
      ).rejects.toThrow();
      expect(vi.mocked(chatCompletion).mock.calls[0][1]?.maxTokens).toBe(
        expected
      );
    }
  }
);
it("A-134 A-135 自动重试带更正要求，不改动本阶段资料", async () => {
  vi.mocked(chatCompletion).mockReset();
  vi.mocked(chatCompletion).mockResolvedValue("{}");
  for (const outputRetry of [undefined, "truncated", "invalid_json"] as const)
    await expect(
      generateWritingArtifact({ ...staged("beats"), outputRetry }, config)
    ).rejects.toThrow();
  const [first, shorter, json] = vi
    .mocked(chatCompletion)
    .mock.calls.map(([messages]) => messages);
  expect(shorter[0].content).toBe(
    first[0].content +
      "\n上次输出到达长度上限，内容不完整。这次用短句精简，省去复述和重复说明，保留全部必需字段，返回一个完整的 JSON 对象。"
  );
  expect(json[0].content).toContain("上次返回的不是完整 JSON");
  expect(shorter[1]).toEqual(first[1]);
});
it("A-136 只重试明确收到的坏回执，超时、断线和内容核验失败不重试", () => {
  expect(
    writingOutputRetry(
      new TruncatedOutputError({ finishReason: "length", partialContent: "" })
    )
  ).toBe("truncated");
  for (const issue of ["invalid_json", "empty_review"])
    expect(
      writingOutputRetry(new WritingGenerationError("", "", [issue]))
    ).toBe("invalid_json");
  for (const error of [
    new Error("LLM chatCompletion timeout"),
    new Error("connection closed"),
    new WritingGenerationError("", "稿件", ["遗漏大纲事件"]),
  ])
    expect(writingOutputRetry(error)).toBeUndefined();
});
