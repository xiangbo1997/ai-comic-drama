import { createHash } from "node:crypto";
import { stableHash } from "@/lib/short-video/hash";
import type { HotReport } from "@/lib/short-video/hot-discovery";
export const AI_IDEA = "ai-recommendation";
export function automationChoices(
  report: HotReport,
  excludes: string[],
  used: string[],
  limit: number
) {
  const choices = eligibleIdeas(report, excludes, used).map(
    ({ idea, topicKey }) => ({ ideaId: idea.id, topicKey })
  );
  // 有真实联网回答时使用其单一推荐，不能被按题名分类的通用两镜模板抢先。
  if (!report.ai) return choices.slice(0, limit);
  const topic =
    report.memeEvidence &&
    report.topics.find((t) => t.title === report.memeEvidence!.topicTitle);
  const topicKey = topic
    ? stableHash({
        platform: topic.platform,
        title: topic.title.trim().toLocaleLowerCase(),
      })
    : stableHash({
        aiRecommendation: report.ai.answer.trim(),
        sources: report.ai.sources.map((s) => s.url).sort(),
      });
  if (
    used.includes(topicKey) ||
    excludes.some((k) =>
      report.ai!.answer.toLocaleLowerCase().includes(k.toLocaleLowerCase())
    )
  )
    return [];
  // 联网模型的带引用推荐可独立作为创作简报；不伪造公开榜单话题或规则脚本。
  return [{ ideaId: AI_IDEA, topicKey }];
}
export function operationId(owner: string, step: string) {
  const hex = createHash("sha256").update(`${owner}:${step}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
type Topic = { id: string; title: string; platform: string; url: string };
export function eligibleIdeas<
  T extends { id: string; topicId: string; title: string; outline: string },
>(report: { ideas: T[]; topics: Topic[] }, excludes: string[], used: string[]) {
  const seen = new Set(used);
  return report.ideas.flatMap((idea) => {
    const topic = report.topics.find((t) => t.id === idea.topicId);
    if (!topic) return [];
    const text =
      `${topic.title}\n${idea.title}\n${idea.outline}`.toLocaleLowerCase();
    const topicKey = stableHash({
      platform: topic.platform,
      title: topic.title.trim().toLocaleLowerCase(),
    });
    if (
      seen.has(topicKey) ||
      excludes.some((k) => text.includes(k.toLocaleLowerCase()))
    )
      return [];
    seen.add(topicKey);
    return [{ idea, topicKey }];
  });
}
