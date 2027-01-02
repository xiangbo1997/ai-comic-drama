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
/** 片名自带书名号时去掉最外层，显示时统一再加。 */
export const plainTitle = (title: string) =>
  title.trim().replace(/^《+([^《》]+)》+$/u, "$1");
const DirectionZ = z.object({
  title: field(100).transform(plainTitle),
  // 提示里要求更短，这里放宽，不因多写几个字丢掉整份建议。
  premise: field(2000),
  opening: field(2000),
  progression: field(2000),
  rationale: field(2000),
  sourceIds: z.array(z.string()).max(50).default([]),
});
export const ScreenplayDirectionsZ = z.object({
  directions: z
    .array(DirectionZ)
    .min(1)
    .max(10)
    .transform((items) => items.slice(0, 3)),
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
    `采用的原创方向《${plainTitle(direction.title)}》`,
    `故事设定：${direction.premise}`,
    `开场钩子：${direction.opening}`,
    `推进与兑现：${direction.progression}`,
  ].join("\n");
}
