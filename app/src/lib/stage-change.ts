import {
  changeCamera,
  changePerson,
  draftStage,
  openStage,
  stageIssues,
  stageShotCount,
  stageSummary,
  type CameraChange,
  type DirectorStage,
  type PersonChange,
} from "./director-stage";
import { clipCuts } from "./stage-cuts";
import { saveStage } from "./stage-save";
import type { VideoBoardCard } from "./video-board";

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
    issues: stageNotes(after, saved.card, previous, shots),
  };
}

/** 摆好以后要留意的：这几镜自己的问题，和前后两镜接不上的地方。 */
export function stageNotes(
  stage: DirectorStage,
  card: VideoBoardCard,
  previous: VideoBoardCard | undefined,
  shots: number[]
) {
  const say = (shot: number, message: string) =>
    shots.length > 1 ? `第 ${shot + 1} 镜，${message}` : message;
  return [
    ...stageIssues(stage, card).flatMap(({ shot, message }) =>
      shots.includes(shot) ? [say(shot, message)] : []
    ),
    ...clipCuts(card, previous).issues.flatMap(({ to, message }) =>
      shots.includes(to.shot) ? [say(to.shot, message)] : []
    ),
  ];
}
