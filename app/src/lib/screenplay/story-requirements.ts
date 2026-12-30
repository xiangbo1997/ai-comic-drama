import type { WritingReferenceSnapshot, WritingSettings } from "./types";

export const STORY_BRIEF_FIELDS = {
  coreIdea: "一句话核心创意",
  protagonistSituation: "主角处境",
  sellingPoints: "故事卖点",
  audience: "核心受众",
  background: "故事背景",
  coreConflict: "核心矛盾",
  protagonistGoal: "主角目标",
  mainCharacters: "主要人物",
  opposingForce: "主要对立力量",
  developmentDirection: "故事发展方向",
  emotionalPromise: "情绪承诺",
  storyType: "故事类型",
  endingDirection: "结局方向",
  creativeConstraints: "创作限制",
} as const;

export type WritingStoryBrief = Partial<
  Record<keyof typeof STORY_BRIEF_FIELDS, string>
> & {
  /** 默认正常对白，只有作者明确要求默剧时才设为 silent。 */
  dialogueMode?: "normal" | "sparse" | "silent";
};

export const STORY_CREATIVE_FIELDS = [
  "protagonistSituation",
  "protagonistGoal",
  "coreConflict",
  "opposingForce",
  "sellingPoints",
  "emotionalPromise",
  "developmentDirection",
  "endingDirection",
] as const;

export const STORY_CONSTRAINT_FIELDS = {
  mustKeep: "必须遵守",
  avoid: "禁止出现",
  minimize: "尽量避免",
  expression: "特殊表达要求",
} as const;

export function upgradeWritingRequirements(
  settings: WritingSettings
): WritingSettings {
  if (settings.requirementsFormat === 2) return settings;
  const legacy = settings.storyBrief?.creativeConstraints;
  const expression = [
    ...new Set([settings.expression, legacy].filter(Boolean)),
  ].join("\n\n");
  return { ...settings, requirementsFormat: 2, expression };
}

export function writingStoryRequirements(
  title: string,
  settings: WritingSettings
) {
  const { endingDirection, ...storedBrief } = settings.storyBrief ?? {};
  const brief = { ...storedBrief };
  // 旧版快照维持原有摘要。新版将人物细节和旧版重复限制留在原始设置及历史中。
  if (settings.requirementsFormat === 2) {
    delete brief.mainCharacters;
    delete brief.creativeConstraints;
  }
  return {
    title,
    tags: settings.tags,
    specification: settings.specification,
    brief,
    ending: endingDirection
      ? { status: "decided" as const, direction: endingDirection }
      : { status: "undecided" as const },
    mustKeep: settings.mustKeep,
    avoid: settings.avoid,
    expression: settings.expression,
    ...(settings.requirementsFormat === 2
      ? { minimize: settings.minimize ?? "" }
      : {}),
  };
}

export type WritingStoryRequirements = ReturnType<
  typeof writingStoryRequirements
>;

export function writingCreativeSettings(settings: WritingSettings) {
  const {
    specification,
    writingAgentId,
    requirements,
    storyBrief,
    tags,
    primaryConflictTag,
    tagStoryPositioning,
    specialRequirements,
    mustKeep,
    avoid,
    expression,
    creationMode,
    wordsPerUnit,
    technique,
    commerceBrief,
    referenceIds,
    referencePrimaryId,
    referenceIntent,
  } = settings;
  const isCurrent = settings.requirementsFormat === 2;
  const brief = storyBrief && { ...storyBrief };
  if (isCurrent && brief) {
    delete brief.mainCharacters;
    delete brief.creativeConstraints;
  }
  return {
    ...(isCurrent
      ? {
          requirementsFormat: settings.requirementsFormat,
          minimize: settings.minimize,
        }
      : {}),
    specification,
    ...(writingAgentId ? { writingAgentId } : {}),
    requirements,
    storyBrief: brief,
    tags,
    primaryConflictTag,
    tagStoryPositioning,
    specialRequirements,
    mustKeep,
    avoid,
    expression,
    ...(!isCurrent && creationMode !== undefined ? { creationMode } : {}),
    wordsPerUnit,
    technique,
    commerceBrief,
    referenceIds,
    referencePrimaryId,
    referenceIntent,
  };
}

export type WritingConfirmedRequirements = {
  revisionId: string;
  contentHash: string;
  confirmedAt: string;
  title: string;
  requirements: string;
  storyRequirements: WritingStoryRequirements;
  references: WritingReferenceSnapshot[];
  creativeSettings: ReturnType<typeof writingCreativeSettings>;
};

export function writingBaselineSettings(
  settings: WritingSettings,
  baseline?: WritingConfirmedRequirements | null
): WritingSettings {
  if (!baseline) return settings;
  // 可选字段在已确认版本中缺失时，用空值覆盖草稿中的新设定。
  return {
    ...settings,
    ...writingCreativeSettings(baseline.creativeSettings as WritingSettings),
    requirementsFormat: baseline.creativeSettings.requirementsFormat,
    minimize: baseline.creativeSettings.minimize,
    writingAgentId: baseline.creativeSettings.writingAgentId,
    creationMode: settings.creationMode,
  };
}

export function writingIdeaContent(title: string, settings: WritingSettings) {
  return {
    title,
    text: settings.requirements,
    storyRequirements: writingStoryRequirements(title, settings),
    creativeSettings: writingCreativeSettings(settings),
  };
}
