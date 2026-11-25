import type { HotTopic } from "./hot-discovery";
import { invariant } from "./errors";
export type SelectedTrend = {
  topicTitle: string;
  sourceUrl: string;
  evidenceKind: HotTopic["evidenceKind"];
  observedAt: string;
  sourceName: string;
  rank: number | null;
};
const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, "");
export function selectTrendEvidence(
  report: { topics: HotTopic[]; ai?: { answer: string } },
  now = new Date(),
  maxAgeDays = 3
): SelectedTrend | null {
  const answer = normalize(
    (report.ai?.answer || "")
      .split(/\n\s*\||\n[^\n]*(?:候选|备选|其他选题|方案对比)/)[0]
      .slice(0, 1000)
  );
  // 只锁定推荐中实际提到且有新鲜来源的选题；不把榜一新闻或抓取时间当热点证据。
  const matches = report.topics
    .flatMap((topic) => {
      const title = normalize(topic.title),
        short = title.replace(/^(来一份|一份|我想要|我要|挑战)/, "");
      const full = title ? answer.indexOf(title) : -1;
      const position =
        full >= 0 ? full : short.length >= 4 ? answer.indexOf(short) : -1;
      const evidenceTime = topic.snapshotAt || topic.publishedAt;
      if (
        position < 0 ||
        !evidenceTime ||
        /死亡|遇难|地震|车祸|犯罪|遇害|自杀|爆炸|元首|总统|战争|遗体|去世/.test(
          topic.title
        )
      )
        return [];
      const age = now.getTime() - Date.parse(evidenceTime);
      if (
        !Number.isFinite(age) ||
        age < -3600000 ||
        age > Math.max(1, Math.min(7, maxAgeDays)) * 86400000
      )
        return [];
      return [{ topic, position }];
    })
    .sort(
      (a, b) =>
        a.position - b.position || (a.topic.rank || 999) - (b.topic.rank || 999)
    );
  const topic = matches[0]?.topic;
  return topic
    ? {
        topicTitle: topic.title,
        sourceUrl: topic.url,
        evidenceKind: topic.evidenceKind,
        observedAt: topic.snapshotAt || topic.publishedAt!,
        sourceName: topic.sourceName,
        rank: topic.rank,
      }
    : null;
}
export function assertTrendBinding(
  context:
    | {
        topicTitle: string;
        sourceUrl: string | null;
        evidenceKind?: string;
        observedAt?: string | null;
      }
    | undefined,
  selected:
    | {
        topicTitle: string;
        sourceUrl: string;
        evidenceKind?: string;
        observedAt?: string;
      }
    | null
    | undefined
) {
  if (!selected) {
    invariant(
      context?.evidenceKind === "EVERGREEN" &&
        context.sourceUrl === null &&
        context.observedAt === null,
      422,
      "TREND_BINDING_LOST",
      "没有锁定的可核验证据，只能标记为常青原创，不能自造热点来源"
    );
    return;
  }
  invariant(
    context &&
      context.topicTitle === selected.topicTitle &&
      context.sourceUrl === selected.sourceUrl &&
      (!selected.evidenceKind ||
        context.evidenceKind === selected.evidenceKind) &&
      (!selected.observedAt || context.observedAt === selected.observedAt),
    422,
    "TREND_BINDING_LOST",
    "脚本丢失了本次选题或替换来源，已保留原模型结果，停止生图"
  );
}

export function selectedTrendFromBrief(brief: string): SelectedTrend | null {
  const line = brief
    .split("\n")
    .find((s) => s.startsWith("本片唯一选题（不得改成其他梗）："));
  if (!line) return null;
  try {
    const value = JSON.parse(
      line.slice(line.indexOf("：") + 1)
    ) as SelectedTrend;
    if (
      typeof value.topicTitle !== "string" ||
      typeof value.sourceUrl !== "string" ||
      typeof value.observedAt !== "string" ||
      !["PUBLIC_BOARD", "AGGREGATE_BOARD", "WEB_SEARCH"].includes(
        value.evidenceKind
      )
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
