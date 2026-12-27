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
