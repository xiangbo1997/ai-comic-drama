import {
  CONTINUITY_PLANNER_SKILL_ID,
  SCREENPLAY_AUDITOR_SKILL_ID,
  SCREENPLAY_WRITER_SKILL_ID,
  SERIES_PLANNER_SKILL_ID,
  STORY_ARCHITECT_SKILL_ID,
  STORY_DOCTOR_SKILL,
  type CatalogWritingSkillId,
  type PlanningSkillId,
  type WritingSkillModule,
  isBundledWritingSkillId,
  isRetiredWritingSkill,
  writingSkillAvailable,
} from "./skills";
import type {
  WritingAction,
  WritingArtifactKind,
  WritingSettings,
} from "./types";

export function usesSkeletonReviewSettings(
  kind: WritingArtifactKind,
  action: WritingAction
) {
  return kind === "skeleton" && (action === "review" || action === "revise");
}

export function usesPlanningSettings(
  kind: WritingArtifactKind,
  action: WritingAction
) {
  return (
    kind === "plan" && ["plan", "review", "revise", "parse"].includes(action)
  );
}

/** 文字模型、画风和画幅不改变剧本内容，换了以后稿子仍然有效。 */
export function keepWrittenWith(
  saved: WritingSettings,
  next: WritingSettings
): WritingSettings {
  const before = saved.writtenWith ?? {
    configId: saved.configId,
    modelId: saved.modelId,
    style: saved.style,
    aspectRatio: saved.aspectRatio,
  };
  const { writtenWith: _sent, ...settings } = next;
  const same = (Object.keys(before) as (keyof typeof before)[]).every(
    (key) => settings[key] === before[key]
  );
  return same ? settings : { ...settings, writtenWith: before };
}

export function writingStorySettings(settings: WritingSettings) {
  const {
    skeletonSettings: _skeleton,
    planSettings: _plan,
    moduleSkills: _modules,
    writtenWith: _written,
    ...story
  } = settings;
  return story;
}

/** 判断稿子过没过期时用。写稿子仍然用当前选的模型。 */
export function writingDependencySettings(settings: WritingSettings) {
  return { ...writingStorySettings(settings), ...settings.writtenWith };
}

export function writingSkillModuleForJob(
  kind: WritingArtifactKind,
  action: WritingAction
): WritingSkillModule | undefined {
  if (action === "parse") return undefined;
  if (action === "final_review") return "finalReview";
  if (usesSkeletonReviewSettings(kind, action)) return "skeletonReview";
  if (usesPlanningSettings(kind, action)) return "planning";
  return kind === "skeleton" || kind === "idea" ? "story" : "screenplay";
}

export function selectedWritingModuleBuiltins(
  settings: WritingSettings,
  skillModule: WritingSkillModule
): CatalogWritingSkillId[] {
  const saved = settings.moduleSkills?.[skillModule]?.builtinIds;
  const medium = settings.specification.medium;
  if (saved) {
    const available = saved.filter(
      (id) =>
        !isRetiredWritingSkill(id) &&
        (!isBundledWritingSkillId(id) ||
          writingSkillAvailable(id, skillModule, medium))
    );
    if (available.length || !saved.some(isRetiredWritingSkill))
      return available;
  }
  if (skillModule === "planning") return [planningSkillId(settings)];
  if (medium !== "short_drama") return [];
  switch (skillModule) {
    case "story":
      return [STORY_ARCHITECT_SKILL_ID];
    case "skeletonReview":
      return [STORY_DOCTOR_SKILL.id];
    case "screenplay":
      return [SCREENPLAY_WRITER_SKILL_ID, SCREENPLAY_AUDITOR_SKILL_ID];
    case "finalReview":
      return [SCREENPLAY_AUDITOR_SKILL_ID];
  }
}

export function writingSettingsForJob(
  settings: WritingSettings,
  kind: WritingArtifactKind,
  action: WritingAction
): WritingSettings {
  const { personalSkills: _personal, ...story } =
    writingStorySettings(settings);
  if (usesSkeletonReviewSettings(kind, action)) {
    return {
      ...story,
      ...settings.skeletonSettings?.model,
      skillIds: undefined,
    };
  }
  if (usesPlanningSettings(kind, action)) {
    const plan = settings.planSettings;
    return {
      ...story,
      ...plan?.model,
      skillIds: undefined,
      planSettings: plan,
    };
  }
  return story;
}

export function planningSkillId(settings: WritingSettings): PlanningSkillId {
  const shortDrama = settings.specification.medium === "short_drama";
  if (settings.planSettings?.skillId === CONTINUITY_PLANNER_SKILL_ID)
    return CONTINUITY_PLANNER_SKILL_ID;
  return shortDrama ? SERIES_PLANNER_SKILL_ID : CONTINUITY_PLANNER_SKILL_ID;
}

export function writingSkillIdsForJob(
  settings: WritingSettings,
  kind: WritingArtifactKind,
  action: WritingAction
): CatalogWritingSkillId[] {
  const skillModule = writingSkillModuleForJob(kind, action);
  if (!skillModule) return [];
  if (kind === "idea" && !settings.moduleSkills?.story?.builtinIds) {
    const evidenceDriven = settings.tags.some((tag) =>
      /world:reality|家庭伦理|现实主义|历史|悬疑|纪实/.test(tag)
    );
    return action === "review" || action === "revise" || evidenceDriven
      ? ["story-causality", "skeleton-evidence-review"]
      : ["story-causality"];
  }
  const reviewing = action === "review" || action === "final_review";
  return selectedWritingModuleBuiltins(settings, skillModule).filter((id) => {
    if (kind === "idea" && id === STORY_ARCHITECT_SKILL_ID) return false;
    if (id === SCREENPLAY_WRITER_SKILL_ID || id === "screenplay-scene-craft")
      return !reviewing;
    if (
      id === SCREENPLAY_AUDITOR_SKILL_ID ||
      id === "screenplay-evidence-review"
    )
      return reviewing;
    return true;
  });
}
