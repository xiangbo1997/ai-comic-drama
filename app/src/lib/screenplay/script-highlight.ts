import { parseTraditionalScript } from "@/lib/timed-storyboard";
import { screenplayScenes } from "./scenes";
import { currentDramaticBeat } from "./dramatic-beat";
import { isScriptSpeech, scriptPerformanceText } from "./repair-regression";
import type { WritingArtifactSnapshot } from "./types";

// 独立审核与交稿从同样的表演行找引文，人物表、制作要求、分镜附录不能用作场面证据。
export function performanceScenes(
  text: string,
  episode: number | undefined,
  quote: string
) {
  const body = scriptPerformanceText(text);
  return screenplayScenes(body).filter((scene) => {
    if (scene.episode !== episode) return false;
    const lines = scene.text.split("\n");
    return parseTraditionalScript(scene.text).episodes.some((ep) =>
      ep.scenes.some((entry) =>
        entry.lines.some((line) => {
          const raw = lines[line.line - 1]?.trim();
          return (
            raw?.includes(quote) &&
            (line.kind === "action"
              ? raw.startsWith("△")
              : isScriptSpeech(line) &&
                !/^(出场人物|主要道具|预计时长|分镜|镜头|字幕|人物表|道具表|说明|地点)/u.test(
                  line.speaker ?? ""
                ))
          );
        })
      )
    );
  });
}

export function scriptHighlight(
  draft: WritingArtifactSnapshot,
  plan: WritingArtifactSnapshot | undefined
) {
  const review = draft.review;
  const beat = review?.quality?.beatReview;
  if (
    draft.kind !== "script" ||
    !draft.revisionId ||
    draft.stale ||
    draft.projectionStatus !== "current" ||
    !beat ||
    review?.status !== "pass" ||
    review.contentHash !== draft.contentHash ||
    review.dependenciesHash !== draft.dependenciesHash ||
    review.quality?.revisionId !== draft.revisionId ||
    (beat.verdict !== "kept" && beat.verdict !== "equivalent") ||
    currentDramaticBeat(plan, draft.unitKey)?.eventId !== beat.eventId
  )
    return;
  const scenes = performanceScenes(draft.text, 1, beat.quote);
  if (scenes.length === 1)
    return { scene: scenes[0].scene, quote: beat.quote, reason: beat.reason };
}
