import type { VideoBoardCard } from "./video-board";
import { parseVideoBoardMentions } from "./video-board-references";

type Result = {
  id: string;
  status: string;
  videoUrl?: string;
  duration?: number;
};
export type TimelineGroup = {
  cardId: string;
  cardVersion: number;
  status: string;
  results: Result[];
};

export type TimelineInput = {
  cards: VideoBoardCard[];
  savedCards: VideoBoardCard[];
  groups: TimelineGroup[];
  submitting: string[];
  unknown: string[];
  chosen: Record<string, string>;
};

export function episodeTime(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}

const pending = new Set([
  "PENDING",
  "SUBMITTING",
  "PROCESSING",
  "RUNNING",
  "QUEUED",
  "WAITING",
]);

function taskLabel(
  history: TimelineGroup[],
  submitting: boolean,
  unknown: boolean
) {
  const statuses = history.flatMap((g) => g.results.map((r) => r.status));
  if (
    unknown ||
    statuses.includes("UNKNOWN") ||
    history.some((g) => g.status === "UNKNOWN")
  )
    return "待核对";
  if (submitting) return "提交中";
  const active =
    statuses.find((status) => pending.has(status)) ??
    history.find((g) => pending.has(g.status))?.status;
  if (active === "WAITING") return "等待前段";
  if (active === "QUEUED") return "排队中";
  if (active) return "生成中";
}

/** 一段里每条片子的编号，最早拍的是第 1 条。各处都用这一份，不另外数。 */
export function takeNumbers(groups: TimelineGroup[]) {
  const counts = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const group of [...groups].reverse())
    for (const { id, status, videoUrl } of group.results) {
      if (status !== "COMPLETED" || !videoUrl) continue;
      const next = (counts.get(group.cardId) ?? 0) + 1;
      counts.set(group.cardId, next);
      numbers.set(id, next);
    }
  return numbers;
}

export function buildEpisodeTimeline(input: TimelineInput) {
  const saved = new Map(input.savedCards.map((c) => [c.id, c]));
  const groups = new Map<string, TimelineGroup[]>();
  for (const group of input.groups) {
    const entries = groups.get(group.cardId) ?? [];
    entries.push(group);
    groups.set(group.cardId, entries);
  }
  let duration = 0;
  const items = input.cards.map((card, index) => {
    const start = duration;
    duration += card.duration;
    const history = groups.get(card.id) ?? [];
    const original = saved.get(card.id);
    // 画板保存版本和单张卡的输入版本各自递增。草稿改动尚未取得新的输入版本。
    const dirty =
      card !== original && JSON.stringify(card) !== JSON.stringify(original);
    const current =
      dirty || !card.version
        ? []
        : history.filter((g) => g.cardVersion === card.version);
    const candidates = current
      .flatMap((g) => g.results)
      .filter((r) => r.status === "COMPLETED" && r.videoUrl);
    // 改过内容以后，以前拍的还在，作者能接着用。
    const older = history
      .filter((group) => !current.includes(group))
      .flatMap((g) => g.results)
      .filter((r) => r.status === "COMPLETED" && r.videoUrl);
    const result =
      candidates.find((r) => r.id === input.chosen[card.id]) ??
      candidates.at(0);
    const task = taskLabel(
      history,
      input.submitting.includes(card.id),
      input.unknown.includes(card.id)
    );
    const latest = current[0];
    const failed =
      latest?.status === "FAILED" ||
      latest?.results.some(
        (r) => r.status === "FAILED" || r.status === "MERGE_FAILED"
      );
    const image =
      card.references.find(
        (r) =>
          r.type === "image" && r.mediaId && r.id === card.startImageReferenceId
      ) ?? card.references.find((r) => r.type === "image" && r.mediaId);
    const missing =
      !image &&
      !card.predecessorCardId &&
      !card.muse?.media.some((r) => r.kind === "video");
    const unresolved =
      /[@＠]/u.test(card.prompt) &&
      parseVideoBoardMentions(card.prompt, card.references).unresolved.length >
        0;
    function labelForCard() {
      if (task) return task;
      if (failed) return result ? "部分完成" : "生成失败";
      if (result) return "已完成";
      if (latest?.status === "COMPLETED") return "待核对";
      if (!card.prompt.trim()) return "待写提示词";
      if (unresolved || missing) return "待补素材";
      if (!card.videoConfigId) return "待选模型";
      if (dirty) return "待保存";
      if (history.length) return "待重新生成";
      return "待生成";
    }
    const label = labelForCard();
    const attention =
      label === "待核对" ||
      (!task && !["待保存", "待生成", "已完成"].includes(label));
    return {
      card,
      start,
      end: duration,
      number: String(index + 1).padStart(2, "0"),
      image,
      dirty,
      label,
      attention,
      busy: !!task && task !== "待核对",
      candidates,
      older,
      result,
    };
  });
  return { items, duration, playable: items.filter((item) => item.result) };
}

export type TimelineItem = ReturnType<
  typeof buildEpisodeTimeline
>["items"][number];

export function nextIssue(items: TimelineItem[], activeId: string) {
  const start = items.findIndex((item) => item.card.id === activeId) + 1;
  return (
    items.slice(start).find((item) => item.attention) ??
    items.slice(0, start).find((item) => item.attention)
  );
}

export type QueueItem = { cardId: string; resultId: string };

// 连播只保留按下播放时的同一组候选。生成回执到达、改稿或删除都不会串片。
export function remainingClips(queue: QueueItem[], playable: TimelineItem[]) {
  return queue
    .slice(1)
    .filter((clip) =>
      playable.some(
        (item) =>
          item.card.id === clip.cardId &&
          [...item.candidates, ...item.older].some(
            (r) => r.id === clip.resultId
          )
      )
    );
}
