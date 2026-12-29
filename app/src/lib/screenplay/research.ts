import { z } from "zod";
import { WritingSettingsZ } from "./contracts";

export const SCREENPLAY_RESEARCH_PLATFORMS = {
  wechat_channels: { label: "微信视频号", domain: "channels.weixin.qq.com" },
  xiaohongshu: { label: "小红书", domain: "xiaohongshu.com" },
  douyin: { label: "抖音", domain: "douyin.com" },
  kuaishou: { label: "快手", domain: "kuaishou.com" },
} as const;

export const PlatformZ = z.enum([
  "wechat_channels",
  "xiaohongshu",
  "douyin",
  "kuaishou",
]);
const ScreenplayResearchContextZ = z.object({
  specification: WritingSettingsZ.shape.specification,
  writingAgentId: WritingSettingsZ.shape.writingAgentId,
  technique: WritingSettingsZ.shape.technique,
  aspectRatio: WritingSettingsZ.shape.aspectRatio,
  storyBrief: WritingSettingsZ.shape.storyBrief,
  tags: WritingSettingsZ.shape.tags,
  primaryConflictTag: WritingSettingsZ.shape.primaryConflictTag,
  mustKeep: WritingSettingsZ.shape.mustKeep,
  avoid: WritingSettingsZ.shape.avoid,
  minimize: WritingSettingsZ.shape.minimize,
  expression: WritingSettingsZ.shape.expression,
  specialRequirements: WritingSettingsZ.shape.specialRequirements,
});
export const ScreenplayResearchInputZ = z.object({
  keywords: z.string().trim().max(120).default(""),
  requirements: z.string().trim().max(20000).default(""),
  context: ScreenplayResearchContextZ.optional(),
  platforms: z
    .array(PlatformZ)
    .min(1)
    .max(4)
    .transform((items) => [...new Set(items)]),
});
export type ScreenplayResearchInput = z.infer<typeof ScreenplayResearchInputZ>;
export type ScreenplayResearchContext = z.infer<
  typeof ScreenplayResearchContextZ
>;
export type ScreenplayResearchPlatform = z.infer<typeof PlatformZ>;

export function publicScreenplayKeywords(value: string) {
  return value.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function hasScreenplayResearchInput({
  keywords,
  requirements,
  context,
}: Pick<ScreenplayResearchInput, "keywords" | "requirements" | "context">) {
  return Boolean(
    publicScreenplayKeywords(keywords) ||
    requirements.trim() ||
    (context &&
      [
        ...Object.values(context.storyBrief ?? {}),
        context.mustKeep,
        context.avoid,
        context.minimize,
        context.expression,
      ].some((value) => value?.trim()))
  );
}

const field = (max: number) => z.string().trim().min(1).max(max);
const DirectionZ = z.object({
  title: field(100),
  premise: field(600),
  opening: field(400),
  progression: field(600),
  rationale: field(600),
  sourceIds: z.array(z.string()).max(12),
});
export const ScreenplayDirectionsZ = z.object({
  directions: z.array(DirectionZ).min(1).max(3),
});
export type ScreenplayDirection = z.infer<typeof DirectionZ>;
export const ScreenplayEvidenceZ = z.object({
  retrievedAt: z.iso.datetime().optional(),
  nativeSearch: z
    .enum(["unconfigured", "failed", "completed", "unavailable"])
    .optional(),
  searchCalls: z.number().int().nonnegative().optional(),
  searchUsage: z.number().int().nonnegative().nullable().optional(),
  keywords: field(120),
  platforms: z
    .array(
      z.object({
        platform: PlatformZ,
        pageSearch: z.enum(["completed", "failed"]).optional(),
        newsSearch: z.enum(["completed", "failed"]).optional(),
        status: z.enum(["found", "empty", "unavailable"]),
        sources: z
          .array(
            z.object({
              id: z.string(),
              url: z.url(),
              title: z.string(),
              snippet: z.string(),
              kind: z.enum(["platform", "news"]).default("platform"),
              publishedAt: z.iso.datetime().optional(),
            })
          )
          .max(12),
      })
    )
    .max(4),
});
export type ScreenplayEvidence = z.infer<typeof ScreenplayEvidenceZ>;
export const ScreenplayResearchReportZ = ScreenplayEvidenceZ.extend(
  ScreenplayDirectionsZ.shape
);
export type ScreenplayResearchReport = z.infer<
  typeof ScreenplayResearchReportZ
>;

export type ScreenplayResearchTask =
  | { status: "processing" }
  | { status: "failed"; error: string; evidence?: ScreenplayEvidence }
  | { status: "completed"; report: ScreenplayResearchReport };

export function screenplayDirectionBrief(direction: ScreenplayDirection) {
  return [
    `采用的原创方向《${direction.title}》`,
    `故事设定：${direction.premise}`,
    `开场钩子：${direction.opening}`,
    `推进与兑现：${direction.progression}`,
  ].join("\n");
}
