import { stageDirection, type DirectorStage } from "./director-stage";
import { stageClip } from "./video-clip-assets";
import type { VideoBoardCard } from "./video-board";

/** 保存导演台：摆位存进片段，改过的地方写回文字。页面和创作 Agent 共用。 */
export function saveStage(
  card: VideoBoardCard,
  before: DirectorStage,
  after: DirectorStage,
  overwrite = false
) {
  const direction = stageDirection(card, before, after);
  const empty =
    !card.direction &&
    direction.shots.every((shot) => !Object.keys(shot).length);
  return stageClip(
    card,
    { stage: after, ...(!empty && { direction }) },
    overwrite
  );
}
