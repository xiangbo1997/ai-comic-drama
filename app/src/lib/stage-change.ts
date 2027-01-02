import {
  changeCamera,
  changePerson,
  draftStage,
  openStage,
  stageDirection,
  stageIssues,
  stageShotCount,
  stageSummary,
  type CameraChange,
  type DirectorStage,
  type PersonChange,
} from "./director-stage";
import { directClip } from "./video-clip-assets";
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
  return directClip(
    card,
    { stage: after, ...(!empty && { direction }) },
    overwrite
  );
}

export type StageOrder = {
  /** 第几镜，从 1 数。 */
  shot?: number;
  redo?: boolean;
  person?: PersonChange;
  camera?: CameraChange;
};
/** 作者一句话改一处。说不清是哪一镜时先问，不猜。 */
export function orderStage(
  card: VideoBoardCard,
  previous: VideoBoardCard | undefined,
  { shot, redo, person, camera }: StageOrder
) {
  const count = stageShotCount(card);
  if (!shot && count > 1 && (person || camera))
    throw new Error(`这一段有 ${count} 个镜头，请说清是第几镜。`);
  const index = (shot ?? 1) - 1;
  if (index >= count) throw new Error(`这一段一共 ${count} 个镜头。`);
  const before = openStage(card, previous);
  let after = redo ? draftStage(card, previous) : before;
  if (person) after = changePerson(after, index, person);
  if (camera) after = changeCamera(after, index, card.aspectRatio, camera);
  const saved = saveStage(card, before, after);
  const shots = person || camera ? [index] : after.shots.map((_, i) => i);
  return {
    ...saved,
    words: shots.map((i) => {
      const {
        people,
        walks,
        camera: lens,
      } = stageSummary(after, i, card.aspectRatio);
      return `第 ${i + 1} 镜：${[...people, ...walks].join("；") || "没有人"}。镜头 ${lens}。`;
    }),
    issues: stageIssues(after, saved.card)
      .filter((issue) => shots.includes(issue.shot))
      .map(({ shot: at, message }) =>
        shots.length > 1 ? `第 ${at + 1} 镜，${message}` : message
      ),
  };
}
