import { SecondsRangeZ } from "@/lib/creation-duration";
import { resolveReviewEvidence } from "./review-evidence";
import { repairFields, uniqueRepairMatch } from "./repair-anchors";
import { z } from "zod";
import {
  BUILTIN_WRITING_SKILL_IDS,
  PLANNING_SKILL_IDS,
  SERIES_PLANNER_SKILL_ID,
  WRITING_SKILL_MODULES,
  WRITING_SKILL_IDS,
  isBundledWritingSkillId,
  isRetiredWritingSkill,
  type SharedWritingSkillId,
  writingSkillAvailable,
} from "./skills";
import { DRAMA_TECHNIQUE_IDS } from "./techniques";
import { WRITING_AGENT_PROFILES } from "./writing-agents";
import {
  normalizeWritingTags,
  WRITING_LOCATION_REQUIREMENTS,
  WRITING_REFERENCE_INTENTS,
  WRITING_SPECIAL_REQUIREMENTS,
  WRITING_TAG_OPTIONS,
  writingTagSelectionError,
  type WritingSpecialRequirement,
} from "./tags";
import type {
  WritingAction,
  WritingArtifactKind,
  WritingArtifactSnapshot,
  WritingReview,
  WritingRepairSelection,
  WritingDimension,
  WritingMedium,
  WritingSettings,
  WritingRunScope,
  WritingSnapshot,
  WritingSpecification,
  WritingIssue,
} from "./types";

export const SCRIPT_RECHECK_LABEL = "前次修订与必保设定";
const text = z.string().trim();
export const CatalogWritingSkillIdZ = z.union([
  z.enum(BUILTIN_WRITING_SKILL_IDS),
  z
    .templateLiteral(["shared-", z.uuid()])
    .transform((id): SharedWritingSkillId => id),
]);
const writingTagIds = z.array(text.min(1).max(100)).max(50);
const id = text
  .min(1)
  .max(120)
  .regex(/^[\p{L}\p{N}_:.\-]+$/u);
export const WritingRepairSelectionZ = z.object({
  reviewId: text.min(1).max(128),
  issueIds: z
    .array(id)
    .min(1)
    .max(30)
    .refine((ids) => new Set(ids).size === ids.length, "所选问题不能重复"),
});
const contentText = (max: number) =>
  text
    .max(max)
    .refine(
      (v) => !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v),
      "不能包含二进制控制字符"
    );

const storyBriefField = contentText(2000).optional();
export const WritingStoryBriefZ = z
  .object({
    coreIdea: storyBriefField,
    protagonistSituation: storyBriefField,
    sellingPoints: storyBriefField,
    audience: storyBriefField,
    background: storyBriefField,
    coreConflict: storyBriefField,
    protagonistGoal: storyBriefField,
    mainCharacters: storyBriefField,
    opposingForce: storyBriefField,
    developmentDirection: storyBriefField,
    emotionalPromise: storyBriefField,
    storyType: storyBriefField,
    endingDirection: storyBriefField,
    creativeConstraints: storyBriefField,
    dialogueMode: z.enum(["normal", "sparse", "silent"]).optional(),
  })
  .transform((fields) =>
    Object.fromEntries(Object.entries(fields).filter(([, value]) => !!value))
  );
export const WritingTagTemplateInputZ = z
  .object({
    name: contentText(80)
      .min(1)
      .refine((name) => !/[\t\r\n]/.test(name)),
    tags: writingTagIds
      .min(1)
      .refine((ids) => ids.every((id) => WRITING_TAG_OPTIONS.has(id)))
      .transform((ids) => normalizeWritingTags(ids).sort()),
    description: contentText(500).optional(),
    primaryConflictTag: text.min(1).max(100).optional(),
    technique: z.enum(DRAMA_TECHNIQUE_IDS).optional(),
    storyPositioning: contentText(5000).optional(),
  })
  .refine(
    (input) => !writingTagSelectionError(input.tags, input.primaryConflictTag),
    {
      path: ["primaryConflictTag"],
      message: "请核对模板主冲突、辅助冲突和世界观",
    }
  );
export const WritingTagTemplateUpdateZ = z.object({
  template: WritingTagTemplateInputZ,
  expectedUpdatedAt: z.iso.datetime(),
});
export const WritingSpecificationZ = z.discriminatedUnion("medium", [
  z.object({
    medium: z.literal("short_drama"),
    episodeCount: z.number().int().min(1).max(100),
    targetEpisodeSeconds: z.number().int().min(10).max(600),
    secondsRange: SecondsRangeZ.optional(),
  }),
  z.object({
    medium: z.literal("film"),
    targetRuntimeSeconds: z.number().int().min(60).max(14400),
    sceneCount: z.number().int().min(1).max(300),
  }),
  z.object({
    medium: z.literal("spoken_ad"),
    targetSeconds: z.number().int().min(5).max(600),
    segmentCount: z.number().int().min(1).max(20),
    audience: contentText(1000),
    productClaims: z
      .array(
        z.object({
          id,
          claim: contentText(1000).min(1),
          evidence: contentText(3000),
        })
      )
      .max(20),
    callToAction: contentText(1000),
  }),
]);
export const WritingSkillInputZ = z.object({
  name: contentText(100)
    .min(1)
    .refine((value) => !/[\r\n]/.test(value)),
  content: contentText(16000).min(1),
});
export const WritingSkillSnapshotZ = WritingSkillInputZ.extend({
  id: z.uuid(),
  version: z.number().int().positive(),
});
const normalizeWritingSkillIds = (input: unknown) => {
  if (!Array.isArray(input) || !input.length) return input;
  const ids = input.filter((id) => !isRetiredWritingSkill(id));
  return ids.length ? ids : undefined;
};

const WritingSkillSelectionZ = z.object({
  personalSkills: z
    .array(WritingSkillSnapshotZ)
    .max(4)
    .refine((list) => new Set(list.map((item) => item.id)).size === list.length)
    .optional()
    .transform((list) =>
      list?.length
        ? [...list].sort((a, b) => a.id.localeCompare(b.id))
        : undefined
    ),
  skillIds: z.preprocess(
    normalizeWritingSkillIds,
    z
      .array(z.enum(WRITING_SKILL_IDS))
      .max(WRITING_SKILL_IDS.length)
      .optional()
      .transform((ids) => (ids?.length ? [...new Set(ids)].sort() : undefined))
  ),
});
export const WritingSettingsZ = WritingSkillSelectionZ.extend({
  moduleSkills: z
    .partialRecord(
      z.enum(WRITING_SKILL_MODULES),
      WritingSkillSelectionZ.pick({ personalSkills: true }).extend({
        builtinIds: z.preprocess(
          normalizeWritingSkillIds,
          z
            .array(CatalogWritingSkillIdZ)
            .max(30)
            .transform((ids) => [...new Set(ids)].sort())
            .optional()
        ),
      })
    )
    .optional(),
  specification: WritingSpecificationZ,
  writingAgentId: z.enum(WRITING_AGENT_PROFILES.map(({ id }) => id)).optional(),
  technique: z.enum(DRAMA_TECHNIQUE_IDS).optional(),
  skeletonSettings: z
    .object({
      model: z
        .object({
          configId: text.min(1).max(128),
          modelId: text.min(1).max(200),
        })
        .optional(),
      skills: WritingSkillSelectionZ.optional(),
      storyDoctorEnabled: z.boolean().optional(),
    })
    .optional(),
  planSettings: z
    .object({
      model: z
        .object({
          configId: text.min(1).max(128),
          modelId: text.min(1).max(200),
        })
        .optional(),
      skillId: z.enum(PLANNING_SKILL_IDS).optional(),
    })
    .optional(),
  commerceBrief: WritingSpecificationZ.options[2]
    .pick({ audience: true, productClaims: true, callToAction: true })
    .optional(),
  requirements: contentText(20000).min(1),
  storyBrief: WritingStoryBriefZ.optional(),
  tags: writingTagIds,
  primaryConflictTag: text.min(1).max(100).nullable().optional(),
  tagStoryPositioning: contentText(5000).optional(),
  specialRequirements: z
    .array(
      z.enum(
        Object.keys(WRITING_SPECIAL_REQUIREMENTS) as WritingSpecialRequirement[]
      )
    )
    .max(Object.keys(WRITING_SPECIAL_REQUIREMENTS).length)
    .refine((ids) => new Set(ids).size === ids.length, "特别要求不能重复")
    .refine(
      (ids) => !WRITING_LOCATION_REQUIREMENTS.every((id) => ids.includes(id)),
      "真实与虚构地名要求只能选一项"
    )
    .optional(),
  referenceIntent: z.enum(WRITING_REFERENCE_INTENTS).optional(),
  referencePrimaryId: text.min(1).max(128).optional(),
  mustKeep: contentText(5000),
  avoid: contentText(5000),
  expression: contentText(7002),
  minimize: contentText(5000).optional(),
  requirementsFormat: z.literal(2).optional(),
  creationMode: z.enum([
    "original",
    "faithful_adaptation",
    "authorized_adaptation",
  ]),
  wordsPerUnit: z.number().int().min(100).max(8000),
  configId: text.max(128),
  modelId: text.max(200),
  authorId: text.max(128).nullable(),
  referenceIds: z.array(text.min(1).max(128)).max(3),
  style: text.min(1).max(50),
  aspectRatio: z.enum(["9:16", "16:9", "1:1"]),
})
  .refine(
    (settings) =>
      WRITING_SKILL_MODULES.every((skillModule) => {
        const ids = settings.moduleSkills?.[skillModule]?.builtinIds;
        return (
          ids === undefined ||
          ((skillModule !== "planning" || ids.length <= 1) &&
            ids.every(
              (id) =>
                !isBundledWritingSkillId(id) ||
                writingSkillAvailable(
                  id,
                  skillModule,
                  settings.specification.medium
                )
            ))
        );
      }),
    {
      path: ["moduleSkills"],
      message: "请选择当前模块和作品类型可用的内置 Skill",
    }
  )
  .refine(
    (settings) =>
      !settings.writingAgentId ||
      settings.specification.medium === "short_drama",
    { path: ["writingAgentId"], message: "请选择适用当前作品形态的编剧 Agent" }
  )
  .refine(
    (settings) =>
      settings.specification.medium === "short_drama" ||
      settings.planSettings?.skillId !== SERIES_PLANNER_SKILL_ID,
    { path: ["planSettings", "skillId"], message: "全剧规划师适用于短剧" }
  )
  .refine(
    (settings) =>
      settings.specification.medium === "short_drama" ||
      !settings.skillIds?.length,
    { path: ["skillIds"], message: "写作 Skill 适用于短剧" }
  )
  .refine(
    (settings) =>
      !settings.referencePrimaryId ||
      settings.referenceIds.includes(settings.referencePrimaryId),
    { path: ["referencePrimaryId"], message: "主稿须为已保存的参考资料" }
  );
export function defaultWritingSettings(
  medium: WritingMedium = "short_drama"
): WritingSettings {
  return {
    specification:
      medium === "short_drama"
        ? { medium, episodeCount: 40, targetEpisodeSeconds: 90 }
        : medium === "film"
          ? { medium, targetRuntimeSeconds: 5400, sceneCount: 30 }
          : {
              medium,
              targetSeconds: 60,
              segmentCount: 3,
              audience: "",
              productClaims: [],
              callToAction: "",
            },
    requirements: "",
    tags: [],
    mustKeep: "",
    avoid: "",
    expression: "",
    creationMode: "original",
    wordsPerUnit: 1000,
    configId: "",
    modelId: "",
    authorId: null,
    referenceIds: [],
    style: "anime",
    aspectRatio: medium === "film" ? "16:9" : "9:16",
  };
}
export function writingUnitCount(
  settings: WritingSettings | WritingSpecification
): number {
  const s = "specification" in settings ? settings.specification : settings;
  return s.medium === "short_drama"
    ? s.episodeCount
    : s.medium === "film"
      ? s.sceneCount
      : s.segmentCount;
}
export function writingUnitType(
  settings: WritingSettings | WritingSpecification
): "episode" | "scene" | "segment" {
  const s = "specification" in settings ? settings.specification : settings;
  return s.medium === "short_drama"
    ? "episode"
    : s.medium === "film"
      ? "scene"
      : "segment";
}
export function writingUnitLabel(
  settings: WritingSettings | WritingSpecification
): string {
  const type = writingUnitType(settings);
  return type === "episode" ? "集" : type === "scene" ? "场" : "段";
}
export function writingUnitKey(
  settings: WritingSettings | WritingSpecification,
  order: number,
  currentUnits: Pick<WritingSnapshot["units"][number], "key" | "order">[] = []
): string {
  const type = writingUnitType(settings);
  // 文件导入和逐集写入已有公开的单元编号，补规划时沿用它们。
  if (
    currentUnits.length &&
    currentUnits.every((unit) => unit.key === `${type}-${unit.order}`)
  )
    return `${type}-${order}`;
  return `${type === "episode" ? "e" : type}${order}`;
}
export const WRITING_ARTIFACT_KINDS = [
  "skeleton",
  "plan",
  "outline",
  "beats",
  "script",
] as const;
export const WRITING_ACTIONS = [
  "analyze_requirements",
  "inspect_requirements",
  "skeleton",
  "plan",
  "outline",
  "beats",
  "script",
  "review",
  "revise",
  "polish",
  "parse",
  "final_review",
] as const;

export const WritingCharacterZ = z.object({
  id,
  name: text.min(1).max(100),
  aliases: z.array(text.min(1).max(100)).max(15),
  description: text.min(1).max(3000),
  goal: text.min(1).max(1000),
  flaw: text.max(1000),
  arc: text.min(1).max(2000),
});
export const WritingFactZ = z.object({
  id,
  subjectId: id,
  value: text.min(1).max(1000),
  unit: text.max(50),
  establishedUnitKey: text.max(120),
  evidence: text.max(2000),
});
export const WritingSkeletonZ = z.object({
  title: text.min(1).max(200),
  logline: text.min(1).max(1000),
  synopsis: text.min(20).max(14000),
  ending: text.min(1).max(3000),
  /** 作者没定结局时才有。第一条是导演推荐、全稿正在用的结局。 */
  endingOptions: z.array(text.min(1).max(300)).max(3).optional(),
  characters: z.array(WritingCharacterZ).max(60),
  arcs: z
    .array(
      z.object({
        id,
        characterId: id,
        start: text.min(1).max(1000),
        turn: text.min(1).max(2000),
        end: text.min(1).max(1000),
      })
    )
    .max(60),
  facts: z.array(WritingFactZ).max(100),
  relationships: z
    .array(
      z.object({
        id,
        characterIds: z.array(id).min(2).max(10),
        development: text.min(1).max(2000),
      })
    )
    .max(30)
    .optional(),
  promise: text.min(1).max(2000),
});
const beatField = text.min(1).max(400);
export const DramaticBeatZ = z.object({
  eventId: id,
  cause: beatField,
  choice: beatField,
  emotion: beatField,
  relationship: beatField,
  detail: beatField,
  propState: text.max(400),
  hook: beatField,
});
export type DramaticBeat = z.infer<typeof DramaticBeatZ>;
export const WritingUnitZ = z.object({
  dramaticBeat: DramaticBeatZ.optional(),
  key: id,
  order: z.number().int().positive(),
  title: text.min(1).max(200),
  unitType: z.enum(["episode", "scene", "segment"]),
  parentKey: id.nullable(),
  summary: text.min(1).max(1200),
});
export const WritingEventZ = z.object({
  id,
  unitKey: id,
  causedByEventIds: z.array(id).max(20).optional(),
  actorId: id,
  action: text.min(1).max(1000),
  object: text.max(500),
  outcome: text.min(1).max(1000),
  characterIds: z.array(id).max(40),
  props: z.array(text.min(1).max(100)).max(40),
  evidence: text.max(2000),
});
export const WritingPlanZ = z.object({
  title: text.min(1).max(200),
  parts: z
    .array(
      z.object({
        id,
        title: text.min(1).max(200),
        start: z.number().int().positive(),
        end: z.number().int().positive(),
        goal: text.min(1).max(2000),
      })
    )
    .min(1)
    .max(30),
  units: z.array(WritingUnitZ).min(1).max(300),
  storylines: z
    .array(
      z.object({
        id,
        kind: z.enum(["main", "subplot"]),
        title: text.min(1).max(200),
        start: text.min(1).max(2000),
        turns: z.array(text.min(1).max(1000)).max(20),
        ending: text.min(1).max(2000),
        unitKeys: z.array(id).min(1).max(300),
        eventIds: z.array(id).max(300),
      })
    )
    .max(20),
  relationships: z
    .array(
      z.object({
        id,
        characterIds: z.array(id).min(2).max(10),
        start: text.min(1).max(1000),
        changes: z
          .array(
            z.object({
              eventId: id,
              unitKey: id,
              change: text.min(1).max(1000),
            })
          )
          .max(100),
        ending: text.min(1).max(1000),
      })
    )
    .max(30),
  threads: z
    .array(
      z.object({
        id,
        promise: text.min(1).max(1000),
        plantedUnitKey: id,
        payoffUnitKey: id.nullable(),
        payoffEventId: id.nullable(),
        status: z.enum(["planned", "resolved", "open_intentionally"]),
        reason: text.max(1000),
      })
    )
    .max(80),
  events: z.array(WritingEventZ).max(300),
  continuityRecords: z
    .array(
      z.object({
        id,
        kind: z.enum(["timeline", "knowledge", "prop", "finance", "fact"]),
        unitKey: id,
        eventId: id,
        change: text.min(1).max(1000),
      })
    )
    .max(300)
    .optional(),
  ending: text.min(1).max(3000),
});
export const WritingOutlineZ = z.object({
  unitKey: id,
  title: text.min(1).max(200),
  cause: text.min(1).max(3000),
  action: text.min(1).max(4000),
  result: text.min(1).max(3000),
  opening: text.min(1).max(2000),
  hook: text.max(2000),
  characterIds: z.array(id).max(40),
  props: z.array(text.min(1).max(100)).max(40),
  eventIds: z.array(id).max(40),
  events: z.array(WritingEventZ).min(1).max(30),
  facts: z.array(WritingFactZ).max(60),
});
export const WritingBeatsZ = z.object({
  performanceTiming: z
    .object({
      actionOnlySeconds: z.number().min(0).max(14400),
      pauseCount: z.number().int().min(0).max(1000),
    })
    .optional(),
  unitKey: id,
  title: text.min(1).max(200),
  beats: z
    .array(
      z.object({
        id,
        eventIds: z.array(id).max(20),
        location: text.min(1).max(200),
        action: text.min(1).max(2000),
        characterIds: z.array(id).max(40),
        props: z.array(text.min(1).max(100)).max(40),
        dialogueIntent: text.max(1500),
        change: text.min(1).max(1500),
        durationSec: z.number().min(1).max(1200),
      })
    )
    .min(1)
    .max(50),
  estimatedSeconds: z.number().min(1).max(14400),
});
export const WritingScriptTextZ = z
  .string()
  .max(20000)
  .refine((value) => value.trim().length >= 20)
  .refine(
    (value) => !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value),
    "不能包含二进制控制字符"
  );
export const WritingScriptZ = z.object({
  unitKey: id,
  title: text.min(1).max(200),
  text: contentText(20000).min(20),
  characterIds: z.array(id).max(40),
  props: z.array(text.min(1).max(100)).max(40),
  events: z.array(WritingEventZ).min(1).max(60),
  estimatedSeconds: z.number().min(1).max(14400),
});
export function writingArtifactSchema(kind: WritingArtifactKind) {
  if (kind === "idea")
    return z.object({ title: text, text: contentText(20000).min(1) });
  return kind === "skeleton"
    ? WritingSkeletonZ
    : kind === "plan"
      ? WritingPlanZ
      : kind === "outline"
        ? WritingOutlineZ
        : kind === "beats"
          ? WritingBeatsZ
          : WritingScriptZ;
}
export const SKELETON_DIMENSIONS = [
  ["completeness", "故事完整性"],
  ["character", "人物塑造"],
  ["arc", "人物弧光"],
  ["rhythm", "情节节奏"],
  ["conflict", "冲突设计"],
  ["dialogue", "对白质量"],
  ["emotion", "情感共鸣"],
  ["commercial", "商业表达"],
  ["distinctiveness", "创新辨识"],
  ["facts", "内容与事实风险"],
] as const;
export const PLAN_DIMENSIONS = [
  ["coverage", "线索覆盖"],
  ["interweaving", "线索交织"],
  ["events", "情节点完整"],
  ["turns", "转折悬念"],
  ["relationships", "人物关系"],
  ["alignment", "素材设定对齐"],
  ["continuity", "因果与跨集连续性"],
  ["rhythm", "分集节奏与事件容量"],
  ["payoff", "伏笔与结局兑现"],
  ["facts", "设定与事实风险"],
] as const;
export const STORY_DOCTOR_DIMENSIONS = [
  ["completeness", "故事完整性"],
  ["character", "人物塑造、成长与关系"],
  ["antagonist", "反派与阻力持续性"],
  ["causality", "剧情因果"],
  ["finance", "现金流与经营逻辑"],
  ["rhythm", "分集节奏与目标时长"],
  ["emotion", "情绪与爽点"],
  ["production", "视觉拍摄可行性"],
  ["continuity", "时间线与连续性"],
  ["facts", "设定与事实风险"],
] as const;
export const UNIT_DIMENSIONS = [
  ["completeness", "本单元完整性"],
  ["continuity", "因果与连续性"],
  ["action", "动作道具可演性"],
  ["dialogue", "对白表达"],
  ["rhythm", "时长与节奏"],
  ["alignment", "上游事实对齐"],
  ["character", "人物动机与选择"],
  ["conflict", "冲突与转折"],
  ["emotion", "情感推进"],
  ["facts", "设定与事实风险"],
] as const;
export const WritingReviewOutputZ = z.object({
  status: z.enum(["pass", "needs_review", "unknown"]),
  summary: text.min(1).max(3000),
  dimensions: z
    .array(
      z.object({
        key: id,
        label: text.min(1).max(100),
        status: z.enum(["assessed", "unknown", "not_applicable"]),
        score: z.number().min(0).max(10).nullable(),
        reason: text.min(1).max(2000),
        evidence: z.array(text.min(1).max(1000)).max(10),
      })
    )
    .min(1)
    .max(12),
  issues: z
    .array(
      z.object({
        severity: z.enum(["critical", "warning", "suggestion"]),
        dimensionKey: id.optional(),
        priority: z.enum(["P0", "P1", "P2", "P3"]).optional(),
        followUp: z.enum(["readthrough", "production"]).optional(),
        location: text.min(1).max(200),
        message: text.min(1).max(2000),
        evidence: text.max(2000),
        proposedChange: text.min(1).max(2000),
        requiredTextChange: z
          .object({
            evidence: text.min(1).max(2000),
            message: text.min(1).max(2000),
            proposedChange: text.min(1).max(2000),
          })
          .optional(),
      })
    )
    .max(50),
});
export const StoryDoctorReviewOutputZ = WritingReviewOutputZ.extend({
  coveredEpisodes: z.array(z.number().int().positive().max(100)).max(100),
  issues: WritingReviewOutputZ.shape.issues.element
    .extend({
      priority: z.enum(["P0", "P1", "P2", "P3"]),
      episodes: z.array(z.number().int().positive().max(100)).max(100),
      comparison: z
        .object({
          before: text.min(1).max(2000),
          after: text.min(1).max(2000),
        })
        .nullable(),
      repair: z.enum(["automatic", "author", "follow_up"]),
    })
    .array()
    .max(100),
  recheck: z
    .object({
      timeline: z.enum(["clear", "advisory", "issues", "unknown"]),
      relationships: z.enum(["clear", "advisory", "issues", "unknown"]),
      finance: z.enum(["clear", "advisory", "issues", "unknown"]),
      causality: z.enum(["clear", "advisory", "issues", "unknown"]),
      previousIssues: z.enum(["clear", "advisory", "issues", "unknown"]),
      protectedSettings: z.enum(["clear", "issues", "unknown"]),
    })
    .optional(),
});

export function validatePlanCoverage(
  parts: Array<{ start: number; end: number }>,
  total: number
): string[] {
  const issues: string[] = [];
  let expected = 1;
  for (const [at, p] of parts.entries()) {
    if (p.start !== expected || p.end < p.start || p.end > total)
      issues.push(
        `第${at + 1}段范围须从${expected}开始并连续覆盖，不能缺漏或重叠`
      );
    expected = p.end + 1;
  }
  if (expected !== total + 1) issues.push(`规划没有覆盖到最后一个单元${total}`);
  return issues;
}
export function validateEpisodeText(
  value: string,
  number?: number,
  dialogueMode: "normal" | "sparse" | "silent" = "normal"
): string[] {
  const issues: string[] = [];
  // 连续创作稿也使用「场1-1 日内·客厅」「场1-2 次日早晨·卧室」。
  const headings = Array.from(
    value.matchAll(
      /^[ \t　]*(?:场[ \t　]*)?(\d+)[-－—–]\d+[ \t　]+([^\r\n]+)/gm
    )
  );
  const traditional =
    /^(?:内\/外|内外|内|外)[\s·，,]*(?:日|夜|晨|昏|黄昏|清晨|傍晚)/;
  const timed =
    /^[^：:·，,]{0,30}?(?:日|夜|晨|昏|上午|下午|傍晚)(?:内外|内|外)?[·，,]\s*\S/;
  if (
    !headings.some(
      ([, , heading]) => traditional.test(heading) || timed.test(heading)
    )
  )
    issues.push("缺少传统场次头（如1-1 内 日 客厅）");
  if (!/^\s*△\s*\S/m.test(value)) issues.push("缺少以△开头的可见动作");
  const speech = value.split(/\r?\n/u).some((line) => {
    const speaker = line
      .trim()
      .match(/^([^：:]{1,80})[：:]\s*\S/u)?.[1]
      ?.trim();
    return (
      !!speaker &&
      !/^(?:△|▲|场?\d+[-－—–]\d+|制作注|拍摄注|镜头|人物|出场人物|角色表|道具|时间|地点|场景|字幕|音效|旁白|画面|动作|说明|环境音|音乐|特写)/u.test(
        speaker
      )
    );
  });
  if (dialogueMode !== "silent" && !speech) issues.push("缺少角色台词");
  if (dialogueMode === "silent" && speech) issues.push("默剧中出现了角色台词");
  if (
    number !== undefined &&
    !headings.some(([, episode]) => Number(episode) === number)
  )
    issues.push(`缺少本集/场${number}的场次编号`);
  if (/(?:未完待续|以下省略|其余同上|待补写|此处省略|\.\.\.续写)/.test(value))
    issues.push("文本包含未完成占位标记，不能当作完整剧本");
  return issues;
}
export function reviewScoreSummary(dimensions: WritingDimension[]) {
  const assessed = dimensions.filter(
    (d) =>
      ["assessed", "PASS", "FIX_REQUIRED"].includes(d.status) &&
      d.score !== null
  );
  return {
    score: assessed.reduce((n, d) => n + d.score!, 0),
    maximum: assessed.length * 10,
    assessed: assessed.length,
    total: dimensions.length,
    complete: dimensions.every(
      (d) => d.status !== "unknown" && d.status !== "INSUFFICIENT_EVIDENCE"
    ),
  };
}
export function currentReview(a: WritingArtifactSnapshot): boolean {
  return a.review?.status === "pass" && writingReviewMatchesArtifact(a);
}
// 已通过且仍有效的锁定稿可以作为只读依据。写入时仍逐份检查实际目标。
export function blocksDirectorWriting(a: WritingArtifactSnapshot) {
  return (
    a.kind !== "idea" &&
    (a.locked || a.confirmed) &&
    (!a.revisionId ||
      !a.text.trim() ||
      !currentReview(a) ||
      a.evidencePending ||
      !!a.candidate ||
      !!a.skeletonCandidates?.some((c) => !c.stale))
  );
}

export function writingReviewMatchesArtifact(
  a: WritingArtifactSnapshot | null | undefined,
  review = a?.review
): boolean {
  return (
    !!a &&
    !!review &&
    !a.stale &&
    a.projectionStatus === "current" &&
    review.status !== "stale" &&
    review.contentHash === a.contentHash &&
    review.dependenciesHash === a.dependenciesHash &&
    (!review.quality || review.quality.revisionId === a.revisionId) &&
    (!review.reviewSkill ||
      review.reviewSkill.sourceRevisionId === a.revisionId)
  );
}
export function writingUpstreamReady(a: WritingArtifactSnapshot | undefined) {
  if (!a) return false;
  if (a.kind !== "skeleton")
    return currentReview(a) || writingReviewCanContinue(a);
  const review = a.review;
  return (
    !!a.revisionId &&
    !!a.text.trim() &&
    !a.stale &&
    a.projectionStatus === "current" &&
    !!review &&
    review.status !== "stale" &&
    review.contentHash === a.contentHash &&
    review.dependenciesHash === a.dependenciesHash &&
    (!review.quality || review.quality.revisionId === a.revisionId) &&
    (!review.reviewSkill ||
      review.reviewSkill.sourceRevisionId === a.revisionId)
  );
}
const writingStageKinds: WritingArtifactKind[] = [
  "skeleton",
  "plan",
  "outline",
  "beats",
  "script",
];
export function writingUpstreamKinds(kind: WritingArtifactKind) {
  return kind === "idea"
    ? []
    : writingStageKinds.slice(0, writingStageKinds.indexOf(kind));
}
export function finalReviewMatchesScripts(snapshot: WritingSnapshot): boolean {
  const { finalReview } = snapshot;
  const plan = snapshot.artifacts.find(
    (a) => a.kind === "plan" && a.unitKey === "global"
  );
  if (
    !finalReview ||
    finalReview.status === "stale" ||
    !plan ||
    !writingUpstreamReady(plan) ||
    finalReview.contentHash !== plan.contentHash ||
    finalReview.dependenciesHash !== plan.dependenciesHash ||
    snapshot.units.length !== writingUnitCount(snapshot.settings)
  )
    return false;
  return snapshot.units.every(({ key }) => {
    const script = snapshot.artifacts.find(
      (a) => a.kind === "script" && a.unitKey === key
    );
    return (
      !!script?.text.trim() &&
      currentReview(script) &&
      finalReview.readManifest.some(
        (entry) =>
          entry.id === script.revisionId && entry.hash === script.contentHash
      )
    );
  });
}
export function hasCurrentFinalReview(snapshot: WritingSnapshot): boolean {
  return (
    snapshot.finalReview?.status === "pass" &&
    finalReviewMatchesScripts(snapshot)
  );
}
export const WritingRunScopeZ = z.object({
  planRevisionId: z.string().min(1).max(128),
  unitKeys: z.array(z.string().min(1).max(100)).min(1).max(300),
});
export function writingScopeMatchesPlan(
  snapshot: WritingSnapshot,
  scope: WritingRunScope
): boolean {
  const plan = snapshot.artifacts.find(
    (a) => a.kind === "plan" && a.unitKey === "global"
  );
  if (
    plan?.revisionId !== scope.planRevisionId ||
    !scope.unitKeys.length ||
    snapshot.units.length !== writingUnitCount(snapshot.settings)
  )
    return false;
  let previous = -1;
  for (const key of scope.unitKeys) {
    const unit = snapshot.units.find((u) => u.key === key);
    if (!unit || unit.order <= previous) return false;
    previous = unit.order;
  }
  return true;
}
export function writingScopeFullyReviewed(
  snapshot: WritingSnapshot,
  scope: WritingRunScope
): boolean {
  if (!writingScopeMatchesPlan(snapshot, scope)) return false;
  for (const kind of ["skeleton", "plan"] as const) {
    const artifact = snapshot.artifacts.find(
      (a) => a.kind === kind && a.unitKey === "global"
    );
    if (!writingUpstreamReady(artifact)) return false;
  }
  return scope.unitKeys.every((key) =>
    ["outline", "beats", "script"].every((kind) => {
      const artifact = snapshot.artifacts.find(
        (a) => a.kind === kind && a.unitKey === key
      );
      return (
        !!artifact?.revisionId &&
        !!artifact.text.trim() &&
        currentReview(artifact)
      );
    })
  );
}
export function skeletonRevisionIssues(
  artifact: WritingArtifactSnapshot | null | undefined,
  review: WritingReview | null | undefined = artifact?.review,
  selectedIssueNumbers?: readonly number[]
) {
  if (
    !artifact ||
    artifact.stale ||
    artifact.projectionStatus !== "current" ||
    !review ||
    review.status === "stale" ||
    review.contentHash !== artifact.contentHash ||
    review.dependenciesHash !== artifact.dependenciesHash ||
    (review.quality && review.quality.revisionId !== artifact.revisionId) ||
    (review.reviewSkill &&
      review.reviewSkill.sourceRevisionId !== artifact.revisionId)
  )
    return [];
  const content = JSON.stringify(artifact.content);
  const evidence = artifact.text + "\n" + content;
  const isUniqueQuote = (quote: string) => {
    if (quote.length < 4) return false;
    const source = artifact.text.includes(quote) ? artifact.text : content;
    const index = source.indexOf(quote);
    return index >= 0 && index === source.lastIndexOf(quote);
  };
  return review.issues.map((issue, index) => {
    // 新报告已保存逐条引文。再按中文引号拆分会截断含对白的原句。
    const quotes = issue.citations
      ?.filter((citation) => citation.revisionId === artifact.revisionId)
      .map((citation) => citation.quote);
    const { matched, missing } = quotes
      ? {
          matched: quotes.filter((quote) => evidence.includes(quote)),
          missing: quotes.filter((quote) => !evidence.includes(quote)),
        }
      : resolveReviewEvidence(issue.evidence, evidence);
    // 部分引文失配时，用剩余可唯一定位的原句继续修订，具体替换仍须逐字校验。
    const number = index + 1;
    const hasComparisonAnchor =
      !!issue.comparison &&
      !missing.length &&
      matched.includes(issue.comparison.before);
    const canConfirm =
      issue.repair === "author" &&
      !issue.followUp &&
      !!issue.comparison &&
      !!matched.length &&
      !missing.length &&
      isUniqueQuote(issue.comparison.before);
    return {
      ...issue,
      number,
      matched,
      canConfirm,
      actionable:
        (canConfirm && !!selectedIssueNumbers?.includes(number)) ||
        (review.status !== "pass" &&
          (!issue.status ||
            (issue.status === "FIX_REQUIRED" &&
              issue.repair === "automatic")) &&
          !issue.followUp &&
          issue.severity !== "suggestion" &&
          (!issue.repair || issue.repair === "automatic") &&
          (issue.repair !== "automatic" || hasComparisonAnchor) &&
          !!matched.length &&
          (!missing.length || matched.some(isUniqueQuote))),
    };
  });
}

export function requiresAuthorDecision(issue: WritingReview["issues"][number]) {
  return (
    !issue.followUp &&
    (issue.status === "INSUFFICIENT_EVIDENCE" || issue.repair === "author")
  );
}

// 作者已委托导演落实创作建议时，可引用同版报告补写虚构情节。
// “证据不足”仍不是通过，候选必须另行复审。外部事实和明确需作者决定的内容不能代答。
export function guidedSkeletonIssues(
  target: WritingArtifactSnapshot | null | undefined,
  review = target?.review,
  continuation = false
) {
  if (
    target?.kind !== "skeleton" ||
    target.authorProtected ||
    target.locked ||
    target.confirmed ||
    !review?.quality ||
    !(
      (review.status === "unknown" &&
        review.quality.nextStage === "evidence_required") ||
      (continuation &&
        review.status === "needs_review" &&
        review.quality.nextStage === "repair_required")
    ) ||
    !review.readManifest.some(
      (r) =>
        r.id === target.revisionId &&
        r.hash === target.contentHash &&
        r.scope === "full" &&
        !r.historical
    )
  )
    return [];
  const issues = skeletonRevisionIssues(target, review).filter(
    (i) => !i.followUp
  );
  if (
    !issues.length ||
    (review.reviewSkill?.recheck?.protectedSettings &&
      review.reviewSkill.recheck.protectedSettings !== "clear") ||
    // 没有对应问题的空维度继续显示为待核，不能阻塞已经有本版引文和
    // 明确改法的骨架续修。作者决定、保护设置和逐条问题仍由下面的门禁处理。
    issues.some(
      (i) =>
        (i.status !== "INSUFFICIENT_EVIDENCE" &&
          !(continuation && i.status === "FIX_REQUIRED")) ||
        i.repair === "author" ||
        i.crossEpisode ||
        ![
          "character",
          "antagonist",
          "causality",
          "emotion",
          "completeness",
        ].includes(i.dimensionKey ?? "") ||
        !i.citations?.length ||
        !i.proposedChange.trim()
    )
  )
    return [];
  // 普通局部修订只改可定位字段。导演续修可以同步人物关系发展，不能更改关系主体。
  const editable = repairFields(target).filter(
    ({ path }) =>
      path[0] === "synopsis" ||
      path[0] === "arcs" ||
      (continuation &&
        path[0] === "relationships" &&
        path.at(-1) === "development") ||
      (path[0] === "characters" &&
        ["description", "flaw", "arc"].includes(path.at(-1)!))
  );
  const located = issues.map((i) => ({
    ...i,
    id: i.id ?? "issue-" + i.number,
    matched: i.matched.filter((quote) =>
      editable.some(({ text }) => uniqueRepairMatch(text, quote))
    ),
    actionable: true,
  }));
  return located.every((i) => i.matched.length) ? located : [];
}

// 已提交的创作选择只能补充可定位的虚构情节。原审核、事实栏和制作待核项保持不变。
export function answeredSkeletonIssues(
  target: WritingArtifactSnapshot | null | undefined,
  review: WritingReview | null | undefined
) {
  if (
    target?.kind !== "skeleton" ||
    !review?.quality ||
    review.status !== "needs_review"
  )
    return [];
  const issues = skeletonRevisionIssues(target, review);
  const choices = issues.filter(requiresAuthorDecision);
  if (!choices.length || choices.some((i) => !i.matched.length)) return [];
  return issues.flatMap((i) =>
    i.actionable || requiresAuthorDecision(i)
      ? [{ ...i, id: i.id ?? "issue-" + i.number, actionable: true }]
      : []
  );
}

export function writingRevisionIssues(
  artifact: WritingArtifactSnapshot | null | undefined,
  review = artifact?.review,
  selectedIssueNumbers?: readonly number[]
) {
  if (artifact?.kind === "skeleton")
    return skeletonRevisionIssues(artifact, review, selectedIssueNumbers);
  if (!artifact || !review || !writingReviewMatchesArtifact(artifact, review))
    return [];
  const source = [artifact.text, JSON.stringify(artifact.content)];
  return review.issues.map((issue, index) => {
    // 十维报告里的引文可能包含对白引号。只用本版的逐条引文，旧报告才拆分展示文字。
    const quotes = issue.citations
      ?.filter((c) => c.revisionId === artifact.revisionId)
      .map((c) => c.quote);
    const contains = (quote: string) =>
      source.some((part) => part.includes(quote));
    const { matched, missing } = quotes
      ? {
          matched: quotes.filter(contains),
          missing: quotes.filter((q) => !contains(q)),
        }
      : resolveReviewEvidence(issue.evidence, source);
    const number = index + 1;
    const hasRequirementField =
      artifact.kind === "idea" && !!issue.requirementField;
    const hasSource =
      (matched.length > 0 && missing.length === 0) || hasRequirementField;
    const canConfirm =
      !issue.followUp && hasSource && issue.severity === "suggestion";
    return {
      ...issue,
      number,
      matched,
      canConfirm,
      actionable:
        (!issue.status ||
          (issue.status === "FIX_REQUIRED" &&
            (issue.repair === "automatic" || issue.source === "validation"))) &&
        !issue.followUp &&
        (canConfirm
          ? !!selectedIssueNumbers?.includes(number)
          : review.status !== "pass" &&
            issue.severity !== "suggestion" &&
            (matched.length > 0 ||
              issue.source === "validation" ||
              hasRequirementField)),
    };
  });
}

/**
 * 终审报告的引文可能同时指向规划和正文，不能直接复用普通稿件审核的
 * `writingReviewMatchesArtifact` 门禁。这里只提取当前规划原句支持的终审问题。
 */
export function finalReviewRevisionIssues(
  artifact: WritingArtifactSnapshot | null | undefined,
  review: WritingReview | null | undefined
) {
  if (
    artifact?.kind !== "plan" ||
    !review ||
    review.action !== "final_review" ||
    !review.quality ||
    !review.readManifest.some(
      (entry) =>
        entry.id === artifact.revisionId &&
        entry.hash === artifact.contentHash &&
        !entry.historical
    )
  )
    return [];
  const source = [artifact.text, JSON.stringify(artifact.content)];
  return review.issues.map((issue, index) => {
    const quotes = issue.citations
      ?.filter((citation) => citation.revisionId === artifact.revisionId)
      .map((citation) => citation.quote);
    const matched = (quotes ?? []).filter((quote) =>
      source.some((part) => part.includes(quote))
    );
    return {
      ...issue,
      number: index + 1,
      matched,
      canConfirm: false,
      actionable:
        issue.status === "FIX_REQUIRED" &&
        issue.repair === "automatic" &&
        !issue.followUp &&
        !issue.crossEpisode &&
        !!issue.proposedChange?.trim() &&
        matched.length > 0,
    };
  });
}

/** 只允许所有必改项都落在当前规划并有明确自动改法时启动终审修订。 */
export function directorFinalReviewIssues(
  artifact: WritingArtifactSnapshot | null | undefined,
  review: WritingReview | null | undefined
) {
  if (
    !artifact ||
    artifact.locked ||
    artifact.confirmed ||
    artifact.authorProtected ||
    artifact.candidate ||
    artifact.automaticRevisionFailed ||
    (artifact.automaticRevisionDepth ?? 0) >= 3 ||
    review?.status !== "needs_review"
  )
    return [];
  const issues = finalReviewRevisionIssues(artifact, review);
  const required = issues.filter(
    (issue) => !issue.followUp && issue.status === "FIX_REQUIRED"
  );
  if (!required.length || required.some((issue) => !issue.actionable))
    return [];
  return required;
}

const directorCreativeDimensions = new Set([
  "character",
  "antagonist",
  "causality",
  "emotion",
  "completeness",
  "continuity",
]);

export const crossEpisodeIssue = (issue: WritingIssue) =>
  !!issue.crossEpisode || (issue.episodes?.length ?? 0) > 1;

export const blockingCrossEpisodeIssue = (issue: WritingIssue) =>
  crossEpisodeIssue(issue) &&
  !issue.followUp &&
  issue.status !== "VERIFY_REQUIRED" &&
  (issue.priority === "P0" || issue.priority === "P1");

// 引文所在集和实际修订范围必须分别核对。旧报告没有 repairEpisodes，
// 仅接受唯一一条本集引文和与之对应的明确替换，不能靠涉及集数猜要改哪一集。
function localDirectorRepair(
  target: WritingArtifactSnapshot,
  issue: WritingIssue,
  episode: number,
  units: WritingSnapshot["units"]
) {
  const { episodes, repairEpisodes, comparison } = issue;
  if (
    !blockingCrossEpisodeIssue(issue) ||
    !episodes?.includes(episode) ||
    new Set(episodes).size < 2 ||
    !episodes.every((n) =>
      units.some((u) => u.unitType === "episode" && u.order === n)
    ) ||
    (issue.status !== "INSUFFICIENT_EVIDENCE" &&
      issue.status !== "FIX_REQUIRED") ||
    (issue.repair && issue.repair !== "automatic") ||
    !directorCreativeDimensions.has(issue.dimensionKey ?? "") ||
    !issue.proposedChange.trim() ||
    !issue.acceptance?.trim()
  )
    return false;
  const citations = issue.citations?.filter(
    (c) => c.revisionId === target.revisionId
  );
  if (
    !citations?.length ||
    !citations.every(
      (c) => c.episode === episode && uniqueRepairMatch(target.text, c.quote)
    )
  )
    return false;
  if (repairEpisodes !== undefined)
    return repairEpisodes.length === 1 && repairEpisodes[0] === episode;
  return (
    issue.citations?.length === 1 &&
    comparison?.before === citations[0].quote &&
    !!comparison.after.trim() &&
    comparison.after.trim() !== comparison.before.trim()
  );
}

/**
 * 结构阶段的节奏意见有时没有一个可逐字引用的句子，但审核已经给出
 * 当前集的节点范围和合并/压缩方案。这类意见可以交给导演重新读取当前稿，
 * 不能把它和金额、读演或制作等待核事项混在一起阻塞整条写作链。
 */
function isStructuredRhythmRepair(
  artifact: WritingArtifactSnapshot,
  issue: ReturnType<typeof writingRevisionIssues>[number]
) {
  if (
    !["plan", "outline", "beats"].includes(artifact.kind) ||
    issue.dimensionKey !== "rhythm" ||
    issue.status !== "INSUFFICIENT_EVIDENCE" ||
    issue.severity !== "suggestion" ||
    issue.followUp ||
    issue.crossEpisode ||
    !issue.proposedChange.trim()
  )
    return false;
  const text = [issue.message, issue.location, issue.proposedChange].join(" ");
  // 只接受明确的结构动作，避免把泛泛的“加强节奏”当成自动改稿依据。
  return (
    /(?:合并|压缩|删去|删除|保留)/u.test(text) &&
    /(?:节点|动作|场|段|重复|秒)/u.test(text)
  );
}

function isEvidenceBackedCreativeSuggestion(
  artifact: WritingArtifactSnapshot,
  issue: ReturnType<typeof writingRevisionIssues>[number]
) {
  return (
    issue.status === "INSUFFICIENT_EVIDENCE" &&
    issue.severity === "suggestion" &&
    (issue.priority === "P0" || issue.priority === "P1") &&
    directorCreativeDimensions.has(issue.dimensionKey ?? "") &&
    !!issue.proposedChange.trim() &&
    issue.matched.length > 0 &&
    !!issue.citations?.some(
      (citation) => citation.revisionId === artifact.revisionId
    )
  );
}

export const isReadthroughIssue = (issue: WritingIssue) =>
  issue.id === "readthrough-sound" || issue.id === "readthrough-pictures";

// 独立审读只见一路材料，其推断不能成为新的角色关系或专业事实。
export function groundedReadthroughIssue<T extends WritingIssue>(issue: T): T {
  if (!isReadthroughIssue(issue) || issue.followUp) return issue;
  const sound = issue.id === "readthrough-sound";
  return {
    ...issue,
    proposedChange: sound
      ? "按已确认的人物关系和事件，用一句称呼或对白澄清听不清的关系与动机。不要按听者推测添加身份或责任。"
      : "依据已有事件和道具，用可见动作交代因果与交接。不得虚构凭证、交易路径或已核实的事实。",
  };
}

// 两轮后仅在上一版已解决、这一轮首次暴露独立审读问题时使用剩余的一次机会。
export function canRepairReadthrough(
  target: WritingArtifactSnapshot,
  report: WritingReview,
  prior?: WritingReview
) {
  const quality = report.quality;
  const check = quality?.recheck;
  const live = report.issues.filter(
    (i) => !i.followUp && i.status !== "VERIFY_REQUIRED"
  );
  return (
    target.kind === "script" &&
    target.automaticRevisionDepth === 2 &&
    !!prior &&
    prior.id !== report.id &&
    quality?.version === target.revisionNumber &&
    check?.previousIssues === "clear" &&
    check.protectedSettings === "clear" &&
    !Object.values(check).some((v) => v === "issues" || v === "unknown") &&
    !report.readthroughPending?.length &&
    !target.evidencePending &&
    live.length > 0 &&
    live.every(
      (i) =>
        isReadthroughIssue(i) &&
        !crossEpisodeIssue(i) &&
        i.status === "FIX_REQUIRED" &&
        i.repair === "automatic" &&
        i.priority === "P1" &&
        i.citations?.some(
          (c) =>
            c.revisionId === target.revisionId &&
            c.quote.trim().length >= 4 &&
            target.text.includes(c.quote)
        ) &&
        !prior.issues.some((p) => p.id === i.id && !p.followUp)
    )
  );
}

// 复审可能把多条引文中的一条判为失配。已核对的本版引文仍可用于补写虚构情节，
// 不能据此认定原情节已经成立，也不替作者决定事实、金额、权属或创作方向。
export function directorDraftIssues(
  target: WritingArtifactSnapshot | null | undefined,
  review = target?.review,
  units: WritingSnapshot["units"] = []
) {
  if (
    !target ||
    !["plan", "outline", "beats", "script"].includes(target.kind) ||
    target.locked ||
    target.confirmed ||
    target.authorProtected ||
    target.protectedScenes?.length ||
    target.content.creationAgent === true ||
    target.candidate ||
    target.automaticRevisionFailed ||
    (target.automaticRevisionDepth ?? 0) >= 3 ||
    !review?.quality ||
    !writingReviewMatchesArtifact(target, review) ||
    review.action === "final_review" ||
    !(
      (review.status === "needs_review" &&
        review.quality.nextStage === "repair_required") ||
      (review.status === "unknown" &&
        review.quality.nextStage === "evidence_required")
    ) ||
    !review.readManifest.some(
      (r) =>
        r.id === target.revisionId &&
        r.hash === target.contentHash &&
        r.scope === "full" &&
        !r.historical
    )
  )
    return [];
  const cross = review.issues.filter(
    (i) => crossEpisodeIssue(i) && !i.followUp && i.status !== "VERIFY_REQUIRED"
  );
  if (cross.length) {
    const episode = units.find(
      (u) => u.key === target.unitKey && u.unitType === "episode"
    )?.order;
    if (
      !episode ||
      !["outline", "beats", "script"].includes(target.kind) ||
      !review.id ||
      review.action !== "review" ||
      review.editorialReviewer ||
      target.evidencePending ||
      review.readthroughPending?.length ||
      review.quality.version !== target.revisionNumber ||
      !review.quality.coveredEpisodes.includes(episode) ||
      review.issues.some(
        (i) =>
          i.repair === "author" ||
          (!i.followUp &&
            i.status === "FIX_REQUIRED" &&
            i.episodes?.length &&
            !i.episodes.includes(episode))
      ) ||
      !cross.every((i) => localDirectorRepair(target, i, episode, units))
    )
      return [];
  }
  const issues = writingRevisionIssues(target, review)
    .filter(
      (i) =>
        !i.followUp &&
        i.status !== "VERIFY_REQUIRED" &&
        // 制作、金额和事实的证据缺口继续留作待核事项，不能遮住同一报告
        // 中已经有稿件依据的创作修订。
        (i.actionable ||
          isEvidenceBackedCreativeSuggestion(target, i) ||
          isStructuredRhythmRepair(target, i) ||
          crossEpisodeIssue(i) ||
          (i.status === "INSUFFICIENT_EVIDENCE" &&
            directorCreativeDimensions.has(i.dimensionKey ?? "")))
    )
    .map((issue) => ({
      ...issue,
      // 导演续修可消费两类“总体 unknown 但局部有依据”的意见。
      // 普通作者修订仍保留原来的建议勾选行为。
      actionable:
        issue.actionable ||
        isEvidenceBackedCreativeSuggestion(target, issue) ||
        isStructuredRhythmRepair(target, issue) ||
        crossEpisodeIssue(issue),
    }));
  if (
    !issues.length ||
    // 维度级的空报告只保留为待核事项。只有逐条问题经过下面的作者决定、
    // 跨集和改法校验后才会阻塞本次修订，不能让没有对应问题的空维度遮住
    // 同一份报告中已经可以执行的节奏或创作改稿。
    issues.some(
      (i) =>
        i.repair === "author" ||
        !i.proposedChange.trim() ||
        !(
          i.actionable ||
          (i.status === "INSUFFICIENT_EVIDENCE" &&
            directorCreativeDimensions.has(i.dimensionKey ?? "") &&
            (i.priority === "P0" || i.priority === "P1") &&
            !!i.citations?.length &&
            i.matched.some((q) => q.trim().length >= 4) &&
            !!i.acceptance?.trim())
        )
    ) ||
    !issues.some(
      (i) =>
        crossEpisodeIssue(i) ||
        i.status === "INSUFFICIENT_EVIDENCE" ||
        ((target.automaticRevisionDepth ?? 0) === 2 &&
          (directorCreativeDimensions.has(i.dimensionKey ?? "") ||
            isReadthroughIssue(i)) &&
          i.matched.length)
    )
  )
    return [];
  return issues.map((i) => ({ ...i, actionable: true }));
}

/** 审核通过时留下的 P2、P3 小意见。不拦路，带进下一步或由作者勾选。 */
export const isMinorWritingIssue = (
  issue: Pick<
    WritingReview["issues"][number],
    "status" | "severity" | "priority"
  >
) =>
  issue.status === "FIX_REQUIRED" &&
  issue.severity === "suggestion" &&
  (issue.priority === "P2" || issue.priority === "P3");

/**
 * 结构稿只剩待核事项时，创作 Agent 可以把这些事项带入下一阶段。
 * 明确缺内容、作者决定、跨集修改和仍可执行的创作问题继续阻塞，
 * 读演、制作、金额、事实以及没有对应问题的空维度留在审核报告中。
 */
export function writingReviewCanContinue(
  artifact: WritingArtifactSnapshot | null | undefined,
  review = artifact?.review
) {
  if (
    !artifact ||
    !["plan", "outline", "beats"].includes(artifact.kind) ||
    !review?.id ||
    review.id !== artifact.directorCarryReviewId ||
    review.status !== "unknown" ||
    review.quality?.nextStage !== "evidence_required" ||
    artifact.locked ||
    artifact.confirmed ||
    artifact.candidate ||
    artifact.authorProtected ||
    artifact.protectedScenes?.length ||
    artifact.automaticRevisionFailed ||
    artifact.evidencePending ||
    !writingReviewMatchesArtifact(artifact, review) ||
    directorDraftIssues(artifact, review).length
  )
    return false;
  return review.issues.every((issue) => {
    if (
      issue.repair === "author" ||
      crossEpisodeIssue(issue) ||
      (issue.status === "FIX_REQUIRED" && !isMinorWritingIssue(issue)) ||
      (issue.source === "validation" &&
        !issue.followUp &&
        issue.status !== "VERIFY_REQUIRED")
    )
      return false;
    if (
      issue.followUp ||
      issue.status === "VERIFY_REQUIRED" ||
      issue.status === "FIX_REQUIRED"
    )
      return true;
    return (
      issue.status === "INSUFFICIENT_EVIDENCE" &&
      ["production", "finance", "facts"].includes(issue.dimensionKey ?? "")
    );
  });
}

export function selectableWritingRepairIssues(
  artifact: WritingArtifactSnapshot | null | undefined,
  review = artifact?.review
) {
  if (
    !artifact ||
    !review?.id ||
    review.action === "final_review" ||
    !writingReviewMatchesArtifact(artifact, review)
  )
    return [];
  const fields = repairFields(artifact);
  return writingRevisionIssues(artifact, review).flatMap((issue) => {
    const { id, status, followUp } = issue;
    if (
      !id ||
      followUp ||
      (status && status !== "FIX_REQUIRED") ||
      (!issue.actionable &&
        !issue.canConfirm &&
        issue.repair !== "automatic") ||
      ((issue.crossEpisode || (issue.episodes?.length ?? 0) > 1) &&
        artifact.unitKey !== "global")
    )
      return [];
    const quotes =
      issue.citations
        ?.filter((citation) => citation.revisionId === artifact.revisionId)
        .map((citation) => citation.quote) ?? issue.matched;
    const matched = [
      ...new Set(
        quotes.filter((quote) =>
          fields.some((field) => uniqueRepairMatch(field.text, quote))
        )
      ),
    ];
    if (
      (!matched.length &&
        !(artifact.kind === "idea" && issue.requirementField)) ||
      (artifact.kind === "skeleton" && !issue.canConfirm && !issue.actionable)
    )
      return [];
    return [{ ...issue, id, matched, actionable: true }];
  });
}

export function selectedWritingRepairIssues(
  artifact: WritingArtifactSnapshot | null | undefined,
  review: WritingReview | null | undefined,
  selection: WritingRepairSelection
) {
  if (
    review?.id !== selection.reviewId ||
    !WritingRepairSelectionZ.safeParse(selection).success
  )
    return [];
  const issues = selectableWritingRepairIssues(artifact, review).filter(
    ({ id }) => selection.issueIds.includes(id)
  );
  return issues.length === selection.issueIds.length ? issues : [];
}

export function compareSkeletonRepairReviews(
  base?: WritingReview | null,
  candidate?: WritingReview | null
) {
  const comparable = (dimension: WritingDimension | undefined) =>
    dimension?.status === "assessed" ||
    dimension?.status === "PASS" ||
    dimension?.status === "FIX_REQUIRED"
      ? dimension.score
      : null;
  return (base?.dimensions ?? []).map((dimension) => {
    const before = comparable(dimension);
    const after = comparable(
      candidate?.dimensions.find((item) => item.key === dimension.key)
    );
    return {
      key: dimension.key,
      label: dimension.label,
      before,
      after,
      decreased: before !== null && after !== null && after < before,
      // “—”表示本轮未评或不适用，不构成候选退步。只有两轮都有数值时
      // 才比较分数，避免漏评一项把整份候选卡死。
      missing: before !== null && after === null,
    };
  });
}

// 复审必须和当前候选绑定。评分仅供对照，旧版审核的严重问题也不能被总评掩盖。
export function canAdoptSkeletonRepair(report?: WritingReview | null): boolean {
  return (
    report?.status === "pass" &&
    !Object.values(report.reviewSkill?.recheck ?? {}).includes("issues") &&
    !report.issues.some(
      (issue) =>
        (issue.status === "FIX_REQUIRED" && !isMinorWritingIssue(issue)) ||
        (!issue.followUp && !issue.status && issue.severity !== "suggestion")
    )
  );
}

export function skeletonCandidateArtifact(
  artifact?: WritingArtifactSnapshot | null
) {
  return writingCandidateArtifact(
    artifact,
    artifact?.candidate?.skeletonRevision
  );
}

export function planningCandidateArtifact(
  artifact?: WritingArtifactSnapshot | null
) {
  return writingCandidateArtifact(
    artifact,
    artifact?.candidate?.planningRevision
  );
}

export function batchCandidateArtifact(
  artifact?: WritingArtifactSnapshot | null
) {
  if (
    artifact?.candidate?.batchRepair?.baseRevisionId !== artifact?.revisionId ||
    artifact?.stale
  )
    return;
  return writingCandidateArtifact(artifact, artifact?.candidate?.batchRepair);
}

function writingCandidateArtifact(
  artifact: WritingArtifactSnapshot | null | undefined,
  details?: { stale: boolean; review: WritingReview | null }
) {
  const candidate = artifact?.candidate;
  if (!artifact || !candidate || !details || details.stale) return undefined;
  const { content, text, revisionId } = candidate;
  const contentHash =
    candidate.contentHash ?? details.review?.contentHash ?? "";
  const review = details.review;
  return {
    ...artifact,
    content,
    text,
    revisionId,
    revisionNumber: candidate.revisionNumber,
    contentHash,
    confirmed: false,
    review:
      review?.contentHash === contentHash &&
      review.dependenciesHash === artifact.dependenciesHash &&
      review.status !== "stale" &&
      (!review.quality || review.quality.revisionId === revisionId) &&
      (!review.reviewSkill ||
        review.reviewSkill.sourceRevisionId === revisionId)
        ? review
        : null,
  };
}

/** 作者把整部剧本交给导演写：从 Agent 创作发起，或在剧本页点了“开始写剧本”。 */
export function directorWrites(
  snapshot: Pick<WritingSnapshot, "origin" | "jobs">
) {
  return (
    snapshot.origin === "creation_agent" ||
    snapshot.jobs.some((job) => job.directorContinuation)
  );
}

/** 交给导演写的作品正文已全部写完并审过，大纲和节拍也都写过，没有人工锁定。 */
export function finishedDirectorScripts(
  snapshot: Pick<
    WritingSnapshot,
    "origin" | "jobs" | "runMode" | "settings" | "units" | "artifacts"
  >
) {
  return (
    directorWrites(snapshot) &&
    snapshot.runMode === "auto" &&
    snapshot.units.length === writingUnitCount(snapshot.settings) &&
    snapshot.units.every(({ key }) => {
      const own = snapshot.artifacts.filter((a) => a.unitKey === key);
      const script = own.find((a) => a.kind === "script");
      return (
        !!script?.revisionId &&
        !!script.text.trim() &&
        script.projectionStatus === "current" &&
        // 作者导入、还没审过的正文，仍先补齐并核对大纲和节拍。
        !!script.review &&
        ["outline", "beats"].every((kind) =>
          own.some((a) => a.kind === kind && a.revisionId)
        ) &&
        !own.some((a) => a.locked || a.confirmed)
      );
    })
  );
}
export function nextWritingStep(
  snapshot: WritingSnapshot,
  scope?: WritingRunScope | null
): {
  action: WritingAction;
  artifactKind: WritingArtifactKind;
  unitKey: string;
} | null {
  if (snapshot.activeJob) return null;
  if (scope && !writingScopeMatchesPlan(snapshot, scope)) return null;
  const find = (kind: WritingArtifactKind, key: string) =>
    snapshot.artifacts.find((a) => a.kind === kind && a.unitKey === key);
  const check = (
    kind: Exclude<WritingArtifactKind, "idea">,
    key: string
  ):
    | {
        action: WritingAction;
        artifactKind: WritingArtifactKind;
        unitKey: string;
      }
    | null
    | undefined => {
    const a = find(kind, key);
    if (!a) return { action: kind, artifactKind: kind, unitKey: key };
    if (!a.revisionId)
      return a.candidate ||
        a.skeletonCandidates?.some((candidate) => !candidate.stale)
        ? null
        : { action: kind, artifactKind: kind, unitKey: key };
    // 只读解析和审核允许在剧本页重新发起，不能因此改写受保护的原稿。
    if (a.projectionStatus === "stale")
      return { action: "parse", artifactKind: kind, unitKey: key };
    if (currentReview(a)) return undefined;
    if (blocksDirectorWriting(a) && writingReviewMatchesArtifact(a))
      return null;
    // 入队时在同一事务里另存提醒记录，这里只用来算下一步。
    const reminder = snapshot.directorReminder;
    if (
      !scope &&
      reminder &&
      !reminder.final &&
      reminder.revisionId === a.revisionId &&
      reminder.reviewId === a.review?.id &&
      writingReviewMatchesArtifact(a)
    )
      return undefined;
    // 只有导演同版审读的只读预检能提供此标记。真正入队前仍须在事务内保存补核结果。
    const checked = snapshot.directorStructureCheck;
    if (
      !scope &&
      checked &&
      checked.revisionId === a.revisionId &&
      checked.reviewId === a.review?.id &&
      writingReviewMatchesArtifact(a)
    )
      return undefined;
    if (a.evidencePending) return null;
    if (
      a.stale ||
      !a.review ||
      a.review.status === "stale" ||
      a.review.contentHash !== a.contentHash ||
      a.review.dependenciesHash !== a.dependenciesHash
    )
      return { action: "review", artifactKind: kind, unitKey: key };
    const repair = snapshot.directorDraftRepair;
    if (
      !scope &&
      repair &&
      repair.revisionId === a.revisionId &&
      repair.reviewId === a.review.id &&
      directorDraftIssues(a, a.review, snapshot.units).length
    )
      return { action: "revise", artifactKind: kind, unitKey: key };
    // 跨集修改不能退回普通自动修订，绕过本集范围和授权校验。
    if (
      a.unitKey !== "global" &&
      a.review.issues.some(blockingCrossEpisodeIssue)
    )
      return null;
    const supplement = snapshot.directorScriptSupplement;
    if (
      kind === "script" &&
      supplement &&
      (a.review.status === "unknown" ||
        (a.review.status === "needs_review" &&
          supplement.dimensions[0] === SCRIPT_RECHECK_LABEL)) &&
      !scope &&
      !snapshot.runScope &&
      directorWrites(snapshot) &&
      snapshot.runMode === "auto" &&
      (["running", "needs_review"].includes(snapshot.status) ||
        (supplement.retry && ["failed", "paused"].includes(snapshot.status))) &&
      !snapshot.jobs.some((job) => job.status === "UNKNOWN") &&
      snapshot.jobs[0]?.id === supplement.jobId &&
      supplement.revisionId === a.revisionId &&
      supplement.reviewId === a.review.id &&
      !a.locked &&
      !a.confirmed &&
      !a.authorProtected &&
      !a.candidate &&
      writingReviewMatchesArtifact(a)
    )
      return { action: "review", artifactKind: kind, unitKey: key };
    // 复审字段若标记仍有旧问题，却没有列出任何当前正文改稿项，
    // 不能把含糊回执当成修订依据，先重新审核当前正文以取得可定位报告。
    // 创作 Agent 的稿件已有一次补评，之后由进度卡给出重审和采用两种选择，见 A17、A18。
    if (
      !directorWrites(snapshot) &&
      a.review.status === "needs_review" &&
      Object.values(a.review.quality?.recheck ?? {}).includes("issues") &&
      !a.review.issues.some(
        (issue) => !issue.followUp && issue.status !== "VERIFY_REQUIRED"
      )
    )
      return { action: "review", artifactKind: kind, unitKey: key };
    if (a.review.status === "unknown") {
      // 结构稿只剩读演、制作、金额、事实或空维度待核时，创作 Agent
      // 继续生成下一阶段，待核事项随输入传递。正文审核仍需独立完成。
      if (
        !scope &&
        !snapshot.runScope &&
        snapshot.status !== "unknown" &&
        !snapshot.jobs.some((job) => job.status === "UNKNOWN") &&
        writingReviewCanContinue(a)
      )
        return undefined;
      return null;
    }
    if (a.locked || a.confirmed || (kind === "skeleton" && a.review.quality))
      return null;
    if (a.automaticRevisionFailed || (a.automaticRevisionDepth ?? 0) >= 2)
      return null;
    const actionable = writingRevisionIssues(a).some(
      (issue) => issue.actionable
    );
    return actionable
      ? { action: "revise", artifactKind: kind, unitKey: key }
      : null;
  };
  const plan = find("plan", "global");
  for (const kind of ["skeleton", "plan"] as const) {
    // 手动生成规划后，自动续写沿用用户选定的当前骨架。
    const global = find(kind, "global");
    if (scope) {
      if (!writingUpstreamReady(global)) return null;
    } else {
      if (
        kind === "skeleton" &&
        plan?.revisionId &&
        !plan.stale &&
        writingUpstreamReady(global) &&
        (!global?.episodeBundleId || currentReview(global))
      )
        continue;
      const next = check(kind, "global");
      if (next !== undefined) return next;
    }
  }
  if (snapshot.units.length !== writingUnitCount(snapshot.settings))
    return null;
  // 正文写成后以正文为准。大纲和节拍只是写正文的依据，过时或仍有意见都不再回头重写。
  const scriptFirst =
    !scope && !snapshot.runScope && finishedDirectorScripts(snapshot);
  for (const unit of [...snapshot.units]
    .filter((u) => !scope || scope.unitKeys.includes(u.key))
    .sort((a, b) => a.order - b.order))
    for (const kind of ["outline", "beats", "script"] as const) {
      if (scriptFirst && kind !== "script") continue;
      const next = check(kind, unit.key);
      if (next !== undefined) return next;
    }
  if (scope) return null;
  const finalRepair = snapshot.directorFinalRepair;
  const finalPlan = find("plan", "global");
  if (
    finalRepair &&
    snapshot.finalReview?.id === finalRepair.finalReviewId &&
    finalPlan?.revisionId === finalRepair.revisionId &&
    directorFinalReviewIssues(finalPlan, snapshot.finalReview).some(
      (issue) => issue.id === finalRepair.issueId
    )
  )
    return { action: "revise", artifactKind: "plan", unitKey: "global" };
  // 已审终稿留给作者处理终审反馈，稿件变更并逐集通过后再自动终审。
  return finalReviewMatchesScripts(snapshot)
    ? null
    : { action: "final_review", artifactKind: "plan", unitKey: "global" };
}
export function writingProgress(
  snapshot: Pick<WritingSnapshot, "settings" | "artifacts" | "units">
) {
  const expected = writingUnitCount(snapshot.settings);
  const keys = new Set(snapshot.units.map((u) => u.key));
  const count = (kind: WritingArtifactKind) =>
    snapshot.artifacts.filter(
      (a) => a.kind === kind && keys.has(a.unitKey) && !!a.text.trim()
    ).length;
  const scripts = count("script"),
    beats = count("beats"),
    outlines = count("outline");
  const scriptArtifacts = snapshot.artifacts.filter(
    (a) => a.kind === "script" && keys.has(a.unitKey)
  );
  const reviewed = scriptArtifacts.filter(currentReview).length,
    confirmed = scriptArtifacts.filter((a) => a.confirmed && !a.stale).length;
  return {
    expected,
    outlines,
    beats,
    scripts,
    reviewed,
    confirmed,
    percent: Math.min(100, Math.floor((scripts / expected) * 100)),
    complete:
      scripts === expected &&
      snapshot.units.length === expected &&
      scriptArtifacts.every(
        (a) =>
          !a.stale &&
          a.projectionStatus === "current" &&
          validateEpisodeText(
            a.text,
            snapshot.units.find((u) => u.key === a.unitKey)?.order,
            snapshot.settings.storyBrief?.dialogueMode
          ).length === 0
      ),
    reviewComplete: reviewed === expected && snapshot.units.length === expected,
  };
}

/**
 * 以当前保存的正文和任务回执计算剧本状态。
 * 页面和导演都应读取这一结果，不能根据模型回复或阶段名称猜测“终稿”。
 */
export function scriptStatus(snapshot: WritingSnapshot): {
  state:
    | "not_started"
    | "writing"
    | "partial"
    | "reviewing"
    | "ready"
    | "completed"
    | "blocked";
  saved: number;
  total: number;
  label: string;
} {
  const total = writingUnitCount(snapshot.settings);
  const keys = new Set(snapshot.units.map((unit) => unit.key));
  const saved = new Set(
    snapshot.artifacts
      .filter(
        (a) =>
          a.kind === "script" &&
          keys.has(a.unitKey) &&
          a.revisionId &&
          !a.stale &&
          a.projectionStatus === "current" &&
          a.text.trim()
      )
      .map((a) => a.unitKey)
  ).size;
  const task =
    snapshot.activeJob ??
    snapshot.jobs.find((job) =>
      ["QUEUED", "CLAIMED", "SUBMITTING", "PROCESSING", "COMMITTING"].includes(
        job.status
      )
    );
  if (
    ["unknown", "failed"].includes(snapshot.status) ||
    task?.status === "UNKNOWN"
  )
    return {
      state: "blocked",
      saved,
      total,
      label: snapshot.error || "写作受阻，请核对任务后重试",
    };
  if (task) {
    if (task.scriptSupplement)
      return { state: "reviewing", saved, total, label: "正在补评正文" };
    if (task.reuseScriptRevisionId || task.rewriteScriptRevisionId)
      return {
        state: "writing",
        saved,
        total,
        label: task.reuseScriptRevisionId
          ? "正在核验已有正文"
          : "正在重写本集正文",
      };
    if (
      saved === total &&
      ["review", "revise", "final_review", "polish"].includes(task.action)
    )
      return {
        state: "reviewing",
        saved,
        total,
        label: "初稿写好了，正在检查",
      };
    const steps = ["idea", "skeleton", "plan", "outline", "beats", "script"];
    const step = steps.indexOf(task.artifactKind);
    const stage = [
      "故事需求",
      "故事结构",
      "故事规划",
      "分集大纲",
      "节拍",
      "正文",
    ][step];
    const verb =
      task.action === "review"
        ? "审核"
        : task.action === "revise"
          ? "修订"
          : "写";
    return {
      state: "writing",
      saved,
      total,
      label: stage
        ? `正在${verb}${stage}，第 ${step + 1} 步，共 ${steps.length} 步`
        : "正在处理写作任务",
    };
  }
  if (snapshot.directorScriptRecovery)
    return {
      state: "blocked",
      saved,
      total,
      label:
        snapshot.directorScriptRecovery.mode === "reuse"
          ? "已收到正文，待保存"
          : "正文待修正",
    };
  if (!saved)
    return { state: "not_started", saved, total, label: "还没开始写" };
  if (saved < total)
    return {
      state: "partial",
      saved,
      total,
      label: `已写 ${saved}/${total} 集`,
    };
  const report = snapshot.finalReview;
  if (report && !finalReviewMatchesScripts(snapshot))
    return {
      state: "reviewing",
      saved,
      total,
      label: "正文已保存，终审记录待更新",
    };
  if (
    report &&
    (report.status === "unknown" ||
      report.issues.some(
        (i) =>
          i.severity !== "suggestion" && !i.followUp && i.repair !== "follow_up"
      ))
  )
    return {
      state: "blocked",
      saved,
      total,
      label: report.summary || "正文已保存，请查看待处理的问题",
    };
  const suggestions = report?.issues.length;
  if (suggestions)
    return {
      state: "ready",
      saved,
      total,
      label: `写好了，还有 ${suggestions} 条建议`,
    };
  if (hasCurrentFinalReview(snapshot))
    return { state: "completed", saved, total, label: "剧本完成" };
  return { state: "ready", saved, total, label: "正文已保存，可查看剧本" };
}
export interface WritingReferenceBlock {
  block: number;
  start: number;
  end: number;
  text: string;
}
export const MAX_WRITING_REFERENCE_BYTES = 512 * 1024;
export const MAX_WRITING_REFERENCE_CHARS = 200000;
export function validateWritingReferenceText(raw: string): string {
  const value = raw.replace(/^\uFEFF/, "");
  if (!value.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value))
    throw new Error("参考资料必须是有效纯文本，不能包含二进制字符");
  if (value.length > MAX_WRITING_REFERENCE_CHARS)
    throw new Error("参考资料最多200000字，请分章导入");
  return value;
}
export async function readWritingReferenceFile(file: File): Promise<string> {
  if (
    !/\.(txt|md)$/i.test(file.name) ||
    file.size > MAX_WRITING_REFERENCE_BYTES
  )
    throw new Error("仅支持512KiB以内的UTF-8 TXT/MD参考资料");
  let value: string;
  try {
    value = new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer()
    );
  } catch {
    throw new Error("参考资料不是有效UTF-8编码，请另存为UTF-8");
  }
  return validateWritingReferenceText(value);
}
export function splitWritingReference(text: string): WritingReferenceBlock[] {
  const blocks: WritingReferenceBlock[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + 1800, text.length);
    if (end < text.length) {
      const cut = text.lastIndexOf("\n", end);
      if (cut > start + 500) end = cut + 1;
    }
    blocks.push({
      block: blocks.length + 1,
      start,
      end,
      text: text.slice(start, end),
    });
    start = end;
  }
  return blocks;
}
export function writingReferenceSearchTerms(query: string): string[] {
  const tokens = query.match(/[A-Za-z0-9_]{2,}|[\u3400-\u9fff]{2,12}/g) ?? [];
  return [
    ...new Set(
      tokens.flatMap((term) => [
        term,
        ...(/^[\u3400-\u9fff]{5,}$/.test(term)
          ? Array.from({ length: term.length - 1 }, (_, i) =>
              term.slice(i, i + 2)
            )
          : []),
      ])
    ),
  ].slice(0, 80);
}
export function selectWritingReferenceExcerpts(
  reference: { id: string; hash: string; text: string },
  query: string,
  maxChars = 12000
) {
  const budget = Math.max(0, Math.min(20000, maxChars));
  const terms = writingReferenceSearchTerms(query);
  const blocks = splitWritingReference(reference.text)
    .map((block) => ({
      ...block,
      score: terms.reduce(
        (n, term) => n + (block.text.includes(term) ? term.length : 0),
        0
      ),
    }))
    .sort((a, b) => b.score - a.score || a.block - b.block);
  let remaining = budget;
  const selected: Array<{
    id: string;
    hash: string;
    block: number;
    start: number;
    end: number;
    text: string;
  }> = [];
  for (const block of blocks) {
    if (remaining <= 0) break;
    const matchPositions = terms
      .map((term) => block.text.indexOf(term))
      .filter((position) => position >= 0);
    const localStart =
      remaining < block.text.length && matchPositions.length
        ? Math.max(0, Math.min(...matchPositions) - Math.floor(remaining / 4))
        : 0;
    const excerpt = block.text.slice(localStart, localStart + remaining);
    selected.push({
      id: reference.id,
      hash: reference.hash,
      block: block.block,
      start: block.start + localStart,
      end: block.start + localStart + excerpt.length,
      text: excerpt,
    });
    remaining -= excerpt.length;
  }
  return selected.sort((a, b) => a.start - b.start);
}
export function formatWritingText(
  snapshot: WritingSnapshot,
  scope?:
    | string
    | string[]
    | {
        unitKeys?: string[];
        kind?: WritingArtifactKind;
        includeMetadata?: boolean;
      }
): string {
  const keys =
    typeof scope === "string"
      ? [scope]
      : Array.isArray(scope)
        ? scope
        : scope?.unitKeys;
  const kind =
    typeof scope === "object" && !Array.isArray(scope)
      ? (scope.kind ?? "script")
      : "script";
  const includeMetadata =
    typeof scope === "object" && !Array.isArray(scope)
      ? scope.includeMetadata !== false
      : true;
  const selected = snapshot.artifacts
    .filter((a) => a.kind === kind && (!keys || keys.includes(a.unitKey)))
    .sort(
      (a, b) =>
        (snapshot.units.find((u) => u.key === a.unitKey)?.order ?? 0) -
        (snapshot.units.find((u) => u.key === b.unitKey)?.order ?? 0)
    );
  const header = includeMetadata
    ? [
        snapshot.title,
        `形态：${snapshot.settings.specification.medium}；导出${selected.length}个已保存${kind}单元`,
        ...selected.map(
          (a) =>
            `${a.unitKey} · 版本${a.version} · ${a.stale ? "上游已变更" : (a.review?.status ?? "未审")} · ${a.confirmed ? "人工已确认" : "待人工确认"}`
        ),
        "",
      ].join("\n")
    : "";
  return header + selected.map((a) => a.text).join("\n\n");
}
