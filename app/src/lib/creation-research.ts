import { z } from "zod";
import {
  SCREENPLAY_RESEARCH_PLATFORMS,
  type ScreenplayResearchPlatform,
  type ScreenplayResearchReport,
  type ScreenplayEvidence,
} from "./screenplay/research";

export const TopicActionZ = z
  .object({
    turnId: z.string().uuid(),
    action: z.enum(["search", "recommend", "adopt", "create"]),
    index: z.number().int().min(0).max(2).optional(),
  })
  .strict()
  .refine((v) => (v.action === "adopt") === (v.index !== undefined));
export type TopicAction = z.infer<typeof TopicActionZ>;

export type TopicCard = {
  platforms: ScreenplayResearchPlatform[];
  seconds?: number;
  episodeCount?: number;
  agent?: string;
  report?: ScreenplayResearchReport;
  evidence?: ScreenplayEvidence;
  selected?: number;
  canCreate?: boolean;
  failed?: boolean;
  operationId?: string;
};

export function topicLabels(platforms: ScreenplayResearchPlatform[]) {
  return platforms
    .map((p) => SCREENPLAY_RESEARCH_PLATFORMS[p].label)
    .join("、");
}
export function topicActionLabel(
  card: TopicCard,
  action: TopicAction["action"],
  index?: number
) {
  switch (action) {
    case "search":
      return (
        (card.failed || card.report ? "重新搜索" : "搜索") +
        topicLabels(card.platforms) +
        "选题"
      );
    case "recommend":
      return "沿用已查资料，重新生成建议";
    case "adopt":
      return "采用方向 " + ((index ?? 0) + 1) + " 到故事需求";
    case "create":
      return (
        "按 " +
        (card.episodeCount ?? 1) +
        " 集 · 每集约 " +
        (card.seconds ?? 60) +
        " 秒创建写作草稿"
      );
  }
}
export function canUseTopicAction(
  card: TopicCard | undefined,
  action: TopicAction
) {
  if (!card) return false;
  switch (action.action) {
    case "search":
      return !!card.platforms.length;
    case "recommend":
      return !!card.failed && !!card.evidence;
    case "adopt":
      return (
        !!card.canCreate &&
        action.index !== undefined &&
        !!card.report?.directions[action.index] &&
        action.index !== card.selected
      );
    case "create":
      return (
        !!card.canCreate &&
        card.selected !== undefined &&
        !!card.report?.directions[card.selected]
      );
  }
}

export function topicStatus(evidence: ScreenplayEvidence) {
  return evidence.platforms
    .map((p) => {
      const pages = p.sources.filter((s) => s.kind === "platform").length;
      const news = p.sources.length - pages;
      const label = SCREENPLAY_RESEARCH_PLATFORMS[p.platform].label;
      const result = pages
        ? pages + " 个平台链接" + (news ? "、" + news + " 篇报道" : "")
        : news
          ? "仅找到 " + news + " 篇媒体报道"
          : p.status === "empty"
            ? "未找到匹配的公开来源"
            : "检索通道未返回可用结果";
      return label + " · " + result;
    })
    .join("；");
}
