import { z } from "zod";
import type { WritingSettings } from "./types";
import { WRITING_AGENT_PROFILES } from "./writing-agents";

const line = z.string().trim().min(1).max(400);

/** 作者能直接看懂、逐句修改的四句话。字段对应 storyBrief 里的既有字段。 */
export const STORY_CARD_FIELDS = {
  protagonist: { brief: "protagonistSituation", label: "主角是谁" },
  goal: { brief: "protagonistGoal", label: "想要什么" },
  obstacle: { brief: "opposingForce", label: "谁拦着" },
  ending: { brief: "endingDirection", label: "最后怎样" },
} as const;
export type StoryCardField = keyof typeof STORY_CARD_FIELDS;
export const STORY_CARD_KEYS = Object.keys(
  STORY_CARD_FIELDS
) as StoryCardField[];

export const StoryCardZ = z.object({
  title: z.string().trim().min(1).max(60),
  protagonist: line,
  goal: line,
  obstacle: line,
  ending: line,
});
export type StoryCard = z.infer<typeof StoryCardZ>;

export const StoryCardsZ = z
  .object({
    /** 故事够清楚时只出一张卡。太短或要求换一批时给三个方向。 */
    kind: z.enum(["card", "directions"]),
    cards: z.array(StoryCardZ).min(1).max(3),
  })
  .refine(({ kind, cards }) => kind === "directions" || cards.length === 1);
export type StoryCards = z.infer<typeof StoryCardsZ>;

export const StoryCardInputZ = z.object({
  idea: z.string().trim().min(1).max(20000),
  extra: z.string().trim().max(5000).default(""),
  episodeCount: z.number().int().min(1).max(300).default(1),
  seconds: z.number().int().min(10).max(7200).default(120),
  configId: z.string().max(128).default(""),
  modelId: z.string().max(200).default(""),
  /** 换一批时带上看过的书名和主角，避免又给同样的方向。 */
  seen: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  writingAgentId: z.enum(WRITING_AGENT_PROFILES.map(({ id }) => id)).optional(),
});
export type StoryCardInput = z.infer<typeof StoryCardInputZ>;

export type StoryCardTask =
  | { status: "processing" }
  | { status: "failed"; error: string }
  | { status: "completed"; result: StoryCards };

export function emptyStoryCard(title = ""): StoryCard {
  return { title, protagonist: "", goal: "", obstacle: "", ending: "" };
}

/** 故事卡写回原有设置。作者原话保留在 requirements 开头。 */
export function applyStoryCard(
  settings: WritingSettings,
  idea: string,
  card: Omit<StoryCard, "title">
): WritingSettings {
  const storyBrief = { ...settings.storyBrief };
  for (const key of STORY_CARD_KEYS)
    storyBrief[STORY_CARD_FIELDS[key].brief] = card[key].trim();
  return {
    ...settings,
    requirementsFormat: 2,
    requirements: idea.trim(),
    storyBrief,
  };
}

export function readStoryCard(
  settings: WritingSettings
): Omit<StoryCard, "title"> {
  const brief = settings.storyBrief;
  return {
    protagonist: brief?.protagonistSituation ?? "",
    goal: brief?.protagonistGoal ?? "",
    obstacle: brief?.opposingForce ?? "",
    ending: brief?.endingDirection ?? "",
  };
}

/** 单集字数按时长估，作者不用自己算。 */
export function wordsForSeconds(seconds: number) {
  return Math.min(8000, Math.max(100, Math.round((seconds * 8) / 50) * 50));
}

/** 故事卡写成一段话，随写作任务一起交给导演。 */
export function storyCardAdvice(settings: WritingSettings) {
  const card = readStoryCard(settings);
  return (
    STORY_CARD_KEYS.filter((key) => card[key].trim())
      .map((key) => `${STORY_CARD_FIELDS[key].label}：${card[key].trim()}`)
      .join("\n")
      .slice(0, 4000) || settings.requirements.slice(0, 4000)
  );
}
