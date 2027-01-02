import { z } from "zod";
import { WritingRequirementsSuggestionFieldZ } from "./requirements-suggestions";

export const QUALITY_STATES = [
  "PASS",
  "FIX_REQUIRED",
  "VERIFY_REQUIRED",
  "INSUFFICIENT_EVIDENCE",
  "NOT_APPLICABLE",
] as const;
export type QualityState = (typeof QUALITY_STATES)[number];

export const QUALITY_PRIORITIES = ["P0", "P1", "P2", "P3"] as const;
export const CAUSAL_STEPS = [
  "首次建立",
  "触发事件",
  "产生后果",
  "证据出现",
  "反转兑现",
  "最终解决",
] as const;

export const QUALITY_RULES = {
  completeness:
    "检查承诺、目标、高潮、结果与结局是否闭合，各段是否对主线有效。",
  character:
    "跟踪角色初始动机、选择、代价、成长及关系变化，核对改变前是否发生足以改变立场的事件。",
  antagonist:
    "检查反派或其他阻力是否有具体利益、持续升级的行动和有因果依据的收束。",
  causality:
    "核对行动、触发、后果及反转之间的因果，核对主角如何取得证据、伏笔何处兑现。",
  finance:
    "如钱款影响剧情，追踪金额、出借人、收付人、时间、用途、现金来源与偿还，核对收支和余额。无资金线时根据当前情节说明此项的审核边界。",
  rhythm:
    "按目标时长和字数检查开场、中段推进、结果和钩子，结合对白、动作、停顿、转场估时。指出具体超载场次及事件。字数仅供参考。",
  emotion:
    "核对情绪承诺、压抑与释放的递进，关注爽点是否由角色行动挣来且有实质结果。",
  production:
    "检查冲突有无可见动作、场景与调度是否可拍、关键道具能否用镜头交代。后续读演和现场核验按实际阶段处理。",
  continuity: "核对集间日期、地点、知情顺序、道具保管交接、承诺的建立和履行。",
  facts:
    "区别剧内设定矛盾、无依据且影响理解的确定性断言、需核实的现实事实。列具体外部材料和核实动作，勿擅给专业结论。",
} as const;

export type QualityDimensionKey = keyof typeof QUALITY_RULES;
const keys = Object.keys(QUALITY_RULES) as [
  QualityDimensionKey,
  ...QualityDimensionKey[],
];
const key = z.enum(keys);
const text = z.string().trim().min(1).max(2000);
const episode = z.number().int().min(1).max(100);
const citation = z.object({
  revisionId: z.string().min(1).max(120),
  episode: episode.optional(),
  quote: z.string().min(1).max(1000),
});
const citations = z.array(citation).max(8);
const recheck = z.enum(["clear", "advisory", "issues", "unknown"]);

export const QualityReviewOutputZ = z.object({
  protocol: z.literal(2),
  summary: text,
  dimensions: z
    .array(
      z.object({
        key,
        status: z.enum(QUALITY_STATES),
        score: z.number().min(0).max(10).nullable(),
        reason: text,
        evidence: citations,
      })
    )
    .length(10),
  issues: z
    .array(
      z.object({
        dimensionKey: key,
        priority: z.enum(QUALITY_PRIORITIES),
        status: z.enum([
          "FIX_REQUIRED",
          "VERIFY_REQUIRED",
          "INSUFFICIENT_EVIDENCE",
        ]),
        location: text,
        requirementField: WritingRequirementsSuggestionFieldZ.optional(),
        episodes: z.array(episode).max(100),
        repairEpisodes: z.array(episode).max(100).optional(),
        evidence: citations,
        message: text,
        why: text,
        impact: text,
        proposedChange: text,
        crossEpisode: z.boolean(),
        acceptance: text,
        followUp: z.enum(["readthrough", "production"]).optional(),
        // 仅终审使用。正文正确、只有规划说法滞后时为 true，服务端会另行核对引文。
        scriptIsCorrect: z.boolean().optional(),
        comparison: z
          .object({ before: z.string().min(1).max(1000), after: text })
          .optional(),
      })
    )
    .max(50),
  chains: z
    .array(
      z.object({
        subject: text,
        kind: z.enum([
          "event",
          "prop",
          "secret",
          "promise",
          "debt",
          "finance",
          "relationship",
          "foreshadowing",
        ]),
        steps: z
          .array(
            z.object({
              phase: z.enum(CAUSAL_STEPS),
              summary: text,
              evidence: citation,
            })
          )
          .min(1)
          .max(6),
        openQuestion: text.optional(),
      })
    )
    .max(20),
  coveredEpisodes: z.array(episode).max(100),
  recheck: z
    .object({
      timeline: recheck,
      relationships: recheck,
      finance: recheck,
      causality: recheck,
      previousIssues: recheck,
      protectedSettings: z.enum(["clear", "issues", "unknown"]),
    })
    .optional(),
});

export type QualityReviewOutput = z.infer<typeof QualityReviewOutputZ>;
export type QualityCitation = z.infer<typeof citation>;
export type QualityChain = QualityReviewOutput["chains"][number];
export const BeatReviewZ = z.object({
  eventId: z.string().trim().min(1).max(200),
  verdict: z.enum(["kept", "equivalent", "weakened", "broken"]),
  quote: z.string().trim().min(2).max(600),
  reason: z.string().trim().min(1).max(600),
  repair: z.string().trim().max(600),
});
export type BeatReview = z.infer<typeof BeatReviewZ>;
export interface WritingQualityReport {
  /** 仅正文修订复审保存，null 表示本次未提交复核结论。 */
  recheck?: NonNullable<QualityReviewOutput["recheck"]> | null;
  beatReview?: BeatReview;
  protocol: 2;
  revisionId: string;
  version: number;
  coveredEpisodes: number[];
  chains: QualityChain[];
  counts: Record<(typeof QUALITY_PRIORITIES)[number], number>;
  keyIssueIds: string[];
  repairOrder: string[];
  nextStage:
    | "ready"
    | "ready_with_verification"
    | "ready_with_suggestions"
    | "repair_required"
    | "evidence_required";
}
