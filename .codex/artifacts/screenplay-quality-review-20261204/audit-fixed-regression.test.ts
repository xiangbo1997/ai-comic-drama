import { beforeEach, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import {
  generateWritingArtifact,
  WritingGenerationError,
} from "@/services/screenplay/generation";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import type {
  WritingGenerationContext,
  WritingArtifactSnapshot,
} from "@/lib/screenplay/types";
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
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
    timeoutMs: 300000,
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
  ctx.artifacts = [artifact()];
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

import { SKELETON_DIMENSIONS, UNIT_DIMENSIONS } from "@/lib/screenplay/contracts";
it("审计：必评维度全部声明NA应保持unknown", async () => {
 const ctx=context("review");ctx.target=artifact();ctx.artifacts=[ctx.target];
 vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify({status:"pass",summary:"跳过",dimensions:SKELETON_DIMENSIONS.map(([key,label])=>({key,label,status:"not_applicable",score:null,reason:"不适用",evidence:[]})),issues:[]}));
 const result=await generateWritingArtifact(ctx,config);expect(result.review?.status).toBe("unknown");
});
it("审计现状：主线只声称最后单元但没有最后单元事件仍被接受", async () => {
 const data=plan();data.storylines[0].eventIds=["e1.open"];
 vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
 const result=await generateWritingArtifact(staged("plan"),config).catch(e=>e);expect(result).toBeInstanceOf(WritingGenerationError);expect(result.issues.join(" ")).toContain("主线没有在最后单元");
});
it("审计现状：伏笔回收单元与回收事件错配仍被接受", async () => {
 const data={...plan(),threads:[{id:"t1",promise:"钥匙去向",plantedUnitKey:"e1",payoffUnitKey:"e2",payoffEventId:"e1.open",status:"resolved",reason:"第2集回收"}]};
 vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
 const result=await generateWritingArtifact(staged("plan"),config).catch(e=>e);expect(result).toBeInstanceOf(WritingGenerationError);expect(result.issues.join(" ")).toContain("回收事件与回收单元不一致");
});
it("审计现状：正文审稿所有证据只来自上游骨架也可通过", async () => {
 const ctx=staged("script");ctx.action="review";ctx.target={...artifact(),id:"script",revisionId:"sr",kind:"script",unitKey:"e1",text:script().text,content:script()};ctx.artifacts.push(ctx.target);
 vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify({status:"pass",summary:"上游替正文背书",dimensions:UNIT_DIMENSIONS.map(([key,label])=>({key,label,status:"assessed",score:9,reason:"有动作",evidence:["林秀兰被家人否定"]})),issues:[]}));
 const result=await generateWritingArtifact(ctx,config);expect(ctx.target.text).not.toContain("林秀兰被家人否定");expect(result.review?.status).toBe("unknown");
});
