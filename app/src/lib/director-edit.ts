import { museShotLines } from "./muse-task-planner";
import type { VideoEditClip } from "./video-edit";
import type { VideoBoardCard } from "./video-board";

// 对白按原句入字幕，保留原声的整段长度。无台词的反应镜才可按原剪辑时窗去掉生成余量。
export function directorEdit(
  card: VideoBoardCard,
  duration: number
): Pick<VideoEditClip, "endMs" | "dialogue" | "narration" | "evidenceLayers"> {
  const edit = editWindow(card, duration);
  if (!card.generationPlan?.shootingUnit) return edit;
  let offset = 0;
  const evidenceLayers = card.direction?.shots.flatMap((shot) => {
    const layers = (shot.continuityPlan?.evidenceLayers ?? []).map((layer) => ({
      ...layer,
      startMs: offset + layer.startMs,
      endMs: offset + layer.endMs,
    }));
    offset += Math.round((shot.seconds ?? 0) * 1000);
    return layers;
  });
  if (!evidenceLayers?.length) return edit;
  if (evidenceLayers.some((l) => l.startMs >= l.endMs || l.endMs > duration))
    throw Error("原片未覆盖完整单据时段，请核对对应片段。");
  return {
    ...edit,
    endMs: Math.max(edit.endMs, ...evidenceLayers.map((l) => l.endMs)),
    evidenceLayers,
  };
}
/** 几镜一条时，每句台词落在整条里的时间。单镜沿用原来的分配。 */
export function takeSubtitleCues(
  card: VideoBoardCard
): VideoEditClip["subtitleCues"] {
  const shots = card.direction?.shots ?? [];
  if (!card.generationPlan?.shootingUnit || shots.length < 2) return;
  let offset = 0;
  const cues = shots.flatMap((shot, i) => {
    const start = offset;
    offset += Math.round((shot.seconds ?? 0) * 1000);
    return museShotLines(shot, card.shotSources?.[i]?.shotId ?? "").map(
      (line) => ({
        text: line.text,
        startMs: Math.round(start + line.startMs),
        endMs: Math.round(start + line.endMs),
      })
    );
  });
  return cues.length ? cues : undefined;
}
function editWindow(card: VideoBoardCard, duration: number) {
  const unchanged = { endMs: duration, dialogue: null, narration: null };
  if (!card.generationPlan?.shootingUnit || !card.direction?.shots.length)
    return unchanged;
  const sources = card.shotSources ?? [];
  const lines = card.direction.shots.flatMap((shot, index) =>
    museShotLines(shot, sources[index]?.shotId ?? "")
  );
  if (lines.length) {
    const narrator = lines.every((l) => l.delivery === "narration");
    const text = lines.map((l) => l.text).join("");
    return {
      endMs: duration,
      dialogue: narrator ? null : text,
      narration: narrator ? text : null,
    };
  }
  if (
    sources.length !== card.direction.shots.length ||
    sources.some(
      (s, i) =>
        s.locked ||
        s.endMs <= s.startMs ||
        (i > 0 && s.startMs !== sources[i - 1].endMs)
    )
  )
    return unchanged;
  const span = sources.at(-1)!.endMs - sources[0].startMs;
  const reaction = card.direction.shots.every(
    (s) =>
      !s.continuityPlan?.dialogue &&
      !s.stateAfter?.props.some((p) => p.handover || p.movementReason) &&
      !s.stateAfter?.characters.some((a) => a.movementReason) &&
      s.continuityPlan?.props.length === 0
  );
  return reaction && span >= 500
    ? { ...unchanged, endMs: Math.min(duration, span) }
    : unchanged;
}
