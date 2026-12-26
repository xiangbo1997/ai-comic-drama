import type { TimedShot } from "@/lib/timed-storyboard";
import type { VideoBoardCard } from "@/lib/video-board";
import { locationIdentity } from "@/lib/assets/subject-evidence";
import { WritingHttpError } from "./screenplay/errors";

import {
  assetLine,
  episodeMentionIssue,
} from "@/lib/video-board-shot-mentions";

// 分镜按整场继承地点。明确切入异地闪回、纯屏幕或黑场时，不能把主场景图当作本镜背景。
function excludeBackground(shot: TimedShot, name: string) {
  const visual = shot.visual.trim();
  if (
    /^(?:画面)?(?:骤然|突然|瞬间)?(?:全黑|黑场|纯黑)(?:[，。！]|$)/u.test(
      visual
    )
  )
    return true;
  if (
    /(?:占满画面|铺满画面)/u.test(visual) &&
    /只见.{0,20}屏幕/u.test(shot.continuity ?? "")
  )
    return true;
  return (
    /^(?:短暂|快速|短促)?闪回/u.test(visual) &&
    !visual.includes(locationIdentity(name).name)
  );
}

export function withEpisodeMentions(
  card: VideoBoardCard,
  sources: TimedShot[]
): VideoBoardCard {
  const shots = card.direction?.shots;
  let prompt = card.prompt;
  let direction = card.direction;
  if (!shots) {
    prompt = assetLine(card) + "\n" + prompt;
  } else {
    if (shots.length !== sources.length)
      throw new WritingHttpError("镜头与分镜数量不一致，请重新核对。", 409);
    const locations = card.references.filter(
      (ref) => ref.type === "image" && ref.kind === "location"
    );
    const linked = shots.map((shot, i) => ({
      ...shot,
      referenceIds: [...new Set(shot.referenceIds)].filter(
        (id) =>
          !locations.some(
            (ref) => ref.id === id && excludeBackground(sources[i], ref.name)
          )
      ),
    }));
    direction = { shots: linked };
    prompt = prompt.replace(/^镜头 (\d+)：$/gmu, (heading, n) => {
      const shot = linked[Number(n) - 1];
      return shot
        ? heading + "\n" + assetLine(card, shot.referenceIds)
        : heading;
    });
  }
  if (prompt.length > 48000)
    throw new WritingHttpError("本段关联参考图后提示词过长，请拆分片段。", 422);
  const next = { ...card, prompt, direction };
  const issue = episodeMentionIssue(next);
  if (issue) throw new WritingHttpError(issue, 409);
  return next;
}
