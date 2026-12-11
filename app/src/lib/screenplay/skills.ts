export const STORY_ARCHITECT_SKILL_ID = "short-drama-story-architect";
export const SERIES_PLANNER_SKILL_ID = "series-arc-planner";
export const CONTINUITY_PLANNER_SKILL_ID = "story-continuity-planner";
export const STORY_DOCTOR_SKILL = {
  id: "drama-story-doctor",
  version: "3.3.0",
  label: "短剧故事审稿（Drama Story Doctor）",
  description:
    "短剧骨架审核与修复后审核使用，核对人物行动、节奏、资金、制作条件和事实。",
} as const;

export const WRITING_SKILL_IDS = [STORY_ARCHITECT_SKILL_ID] as const;

export type WritingSkillId = (typeof WRITING_SKILL_IDS)[number];
export const PLANNING_SKILL_IDS = [
  SERIES_PLANNER_SKILL_ID,
  CONTINUITY_PLANNER_SKILL_ID,
] as const;
export type PlanningSkillId = (typeof PLANNING_SKILL_IDS)[number];
export type WritingSkillScope =
  | "story"
  | "skeletonReview"
  | "planning"
  | "screenplay";
export const WRITING_SKILL_MODULES = [
  "story",
  "skeletonReview",
  "planning",
  "screenplay",
  "finalReview",
] as const;
export type WritingSkillModule = (typeof WRITING_SKILL_MODULES)[number];
export const SCREENPLAY_WRITER_SKILL_ID = "episode-screenplay-writer";
export const SCREENPLAY_AUDITOR_SKILL_ID = "screenplay-quality-auditor";

export const WRITING_SKILLS = {
  [STORY_ARCHITECT_SKILL_ID]: {
    label: "专业短剧故事架构师",
    description:
      "把故事需求写成逐集骨架，明确人物选择与代价、冲突升级和结局兑现。",
  },
} satisfies Record<WritingSkillId, { label: string; description: string }>;

export const BUILTIN_WRITING_SKILLS = {
  [STORY_ARCHITECT_SKILL_ID]: {
    ...WRITING_SKILLS[STORY_ARCHITECT_SKILL_ID],
    version: "1.3.0",
    scope: "story",
    shortDrama: true,
  },
  [STORY_DOCTOR_SKILL.id]: {
    ...STORY_DOCTOR_SKILL,
    scope: "skeletonReview",
    shortDrama: true,
  },
  [SERIES_PLANNER_SKILL_ID]: {
    version: "1.1.0",
    label: "全剧规划师",
    description:
      "规划逐集事件、段落目标、主副线、人物关系与结局，核对全剧连续性。",
    scope: "planning",
    shortDrama: true,
  },
  [CONTINUITY_PLANNER_SKILL_ID]: {
    label: "情节与连续性规划",
    description: "核对单元之间的因果、人物知情、状态变化及结尾回收。",
    scope: "planning",
    shortDrama: false,
  },
  [SCREENPLAY_WRITER_SKILL_ID]: {
    version: "1.1.0",
    label: "分集剧本撰写",
    description: "逐集铺排因果、拆分节拍，并写成可表演的正文。",
    scope: "screenplay",
    shortDrama: true,
  },
  [SCREENPLAY_AUDITOR_SKILL_ID]: {
    version: "1.2.0",
    label: "剧本质量审核",
    description: "按大纲、节拍和正文分别核对因果、对白、时长与连续性。",
    scope: "screenplay",
    shortDrama: true,
  },
  "story-causality": {
    label: "故事因果与表达",
    description: "核对目标、行动、后果与结局。口播按受众、演示和行动指引组织。",
    scope: "story",
    shortDrama: false,
  },
  "skeleton-evidence-review": {
    label: "骨架证据核对",
    description: "引用原稿定位因果、事实和场面问题，提出可执行的修改。",
    scope: "skeletonReview",
    shortDrama: false,
  },
  "screenplay-scene-craft": {
    label: "场面与节拍写作",
    description: "细化场面动作、节拍、信息变化和时长。",
    scope: "screenplay",
    shortDrama: false,
  },
  "screenplay-evidence-review": {
    label: "稿件证据核对",
    description: "按当前稿件核对事实、前后衔接和可执行性。",
    scope: "screenplay",
    shortDrama: false,
  },
} as const satisfies Record<
  string,
  {
    label: string;
    description: string;
    scope: WritingSkillScope;
    shortDrama: boolean;
    version?: string;
  }
>;

export type BuiltinWritingSkillId = keyof typeof BUILTIN_WRITING_SKILLS;
export type SharedWritingSkillId = `shared-${string}`;
export type CatalogWritingSkillId =
  | BuiltinWritingSkillId
  | SharedWritingSkillId;
export const BUILTIN_WRITING_SKILL_IDS = Object.keys(
  BUILTIN_WRITING_SKILLS
) as BuiltinWritingSkillId[];

export function writingSkillAvailable(
  id: BuiltinWritingSkillId,
  skillModule: WritingSkillModule,
  medium: string
) {
  return writingSkillOptionAvailable(
    { id, ...BUILTIN_WRITING_SKILLS[id] },
    skillModule,
    medium
  );
}

export function isBundledWritingSkillId(
  id: CatalogWritingSkillId
): id is BuiltinWritingSkillId {
  return Object.hasOwn(BUILTIN_WRITING_SKILLS, id);
}

export function writingSkillOptionAvailable(
  {
    id,
    scope,
    shortDrama,
  }: Pick<WritingSkillOption, "id" | "scope" | "shortDrama">,
  skillModule: WritingSkillModule,
  medium: string
) {
  if (shortDrama && medium !== "short_drama") return false;
  if (skillModule === "finalReview")
    return (
      scope === "finalReview" ||
      id === SCREENPLAY_AUDITOR_SKILL_ID ||
      id === "screenplay-evidence-review"
    );
  return scope === skillModule;
}

export type WritingSkillOption = {
  id: CatalogWritingSkillId;
  scope: WritingSkillModule;
  shortDrama: boolean;
  label: string;
  description: string;
  version: string;
};

export const DEFAULT_WRITING_SKILL_OPTIONS: WritingSkillOption[] =
  BUILTIN_WRITING_SKILL_IDS.map((id) => {
    const entry = BUILTIN_WRITING_SKILLS[id];
    const { label, description, scope, shortDrama } = entry;
    return {
      id,
      label,
      description,
      scope,
      shortDrama,
      version: "version" in entry ? entry.version : "1.0.0",
    };
  });

export type WritingSkillVersion = WritingSkillOption & {
  content: string;
  revisionContent?: string;
  digest: string;
};

export type ManagedWritingSkill = WritingSkillVersion & { removed: boolean };

export function isRetiredWritingSkill(value: unknown) {
  return value === "short-drama-story-craft";
}
