import {
  buildEpisodeTimeline,
  takeNumbers,
  type TimelineInput,
  type TimelineGroup,
  type TimelineItem,
} from "@/lib/episode-timeline";

type CandidateGroup = Omit<TimelineGroup, "results"> & {
  results: (TimelineGroup["results"][number] & { cost?: number })[];
};

export type CandidateTimeline = Omit<TimelineInput, "groups"> & {
  groups: CandidateGroup[];
};

export const candidateStatusLabels = {
  available: "可用",
  processing: "生成中",
  unknown: "待核对",
  failed: "失败",
  stale: "已过期",
  empty: "尚无候选",
};
type CandidateStatus = keyof typeof candidateStatusLabels;

function candidateStatus(
  item: TimelineItem,
  hasHistory: boolean
): CandidateStatus {
  // 在途与回执未知会阻止整张卡再次提交，沿用时间线对旧任务的判断。
  if (item.label === "待核对") return "unknown";
  if (item.busy) return "processing";
  if (item.result) return "available";
  if (item.label === "生成失败") return "failed";
  return hasHistory ? "stale" : "empty";
}

export function summarizeVideoCandidates(input: CandidateTimeline) {
  const timeline = buildEpisodeTimeline(input);
  const numbers = takeNumbers(input.groups);
  const byCard = new Map<string, CandidateGroup[]>();
  for (const group of input.groups) {
    const entries = byCard.get(group.cardId) ?? [];
    entries.push(group);
    byCard.set(group.cardId, entries);
  }
  const counts: Record<CandidateStatus, number> = {
    available: 0,
    processing: 0,
    unknown: 0,
    failed: 0,
    stale: 0,
    empty: 0,
  };
  const items = timeline.items.map((item) => {
    const current = new Set(item.candidates.map((result) => result.id));
    const candidates = (byCard.get(item.card.id) ?? [])
      .flatMap((group) =>
        group.results
          .map((result) => ({
            ...result,
            ordinal: numbers.get(result.id) ?? 0,
            version: group.cardVersion,
            current: current.has(result.id),
          }))
          .filter((result) => result.status === "COMPLETED" && result.videoUrl)
      )
      .sort((a, b) => Number(b.current) - Number(a.current));
    const status = candidateStatus(item, candidates.length > 0);
    counts[status] += 1;
    return {
      card: item.card,
      number: item.number,
      dirty: item.dirty,
      status,
      candidates,
    };
  });
  return { ...counts, items };
}

export type CandidateItem = ReturnType<
  typeof summarizeVideoCandidates
>["items"][number];
