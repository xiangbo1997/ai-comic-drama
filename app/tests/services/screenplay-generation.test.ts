import { beforeEach, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import {
  generateWritingArtifact,
  preflightWritingGeneration,
  WritingGenerationError,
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
import { computeWritingDependencies } from "@/services/screenplay/store";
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
  expect(system("review")).toContain("当前阶段 Skill（drama-story-doctor）");
  expect(system("review")).not.toContain("short-drama-story-architect");
  expect(system("parse")).not.toContain("当前阶段 Skill");
});
it("家庭标签保留可读层级，权益与照护约束进入写作提示", () => {
  const ctx = context();
  ctx.settings.tags = [
    "world:reality:乡村社会:当代村庄",
    "conflict:wealth:拆迁补偿分配",
    "conflict:family:养老照护责任",
    "payoff:emotion:女性成长:女性觉醒",
  ];
  const { payload } = preflightWritingGeneration(ctx).built;
  expect(payload.settings.tags).toContain("现实生活 / 乡村社会 / 当代村庄");
  expect(payload.settings.tags).toContain("关系与情绪 / 女性成长 / 女性觉醒");
  expect(payload.settings.tagGuidance?.join("\n")).toContain(
    "不足以预定补偿归属"
  );
  expect(payload.settings.tagGuidance?.join("\n")).toContain("现实可行的交接");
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
function staged(
  kind: WritingArtifactSnapshot["kind"]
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
it.each([
  ["plan", plan],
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
    expect(result.review?.issues[0].followUp).toBe("production");
    expect(
      result.review?.issues.some((issue) => issue.message.includes("口播估算"))
    ).toBe(longSpeech);
    expect(result.review?.status).toBe(longSpeech ? "needs_review" : "pass");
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
