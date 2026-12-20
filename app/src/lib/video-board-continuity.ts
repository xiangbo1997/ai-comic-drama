import type { VideoBoardCard } from "./video-board";
import {
  inspectShotCut,
  inspectShotState,
  type ContinuityNote,
} from "./shot-continuity";

export interface VideoBoardContinuityIssue {
  cardId: string;
  shotIndex: number;
  shotId: string;
  previousCardId?: string;
  previousShotId?: string;
  kind: ContinuityNote["kind"] | "source";
  message: string;
}
function shotCount(card: VideoBoardCard) {
  return Math.max(
    card.direction?.shots.length ?? 0,
    card.shotSources?.length ?? 0
  );
}
function shotId(card: VideoBoardCard, index: number) {
  return card.shotSources?.[index]?.shotId ?? `${card.id}/S${index + 1}`;
}

/** 只比较同场来源，旧画板跨卡必须显式指定前驱。缺少计划状态时不推断实拍结果。 */
export function inspectVideoBoardContinuity(
  cards: readonly VideoBoardCard[]
): VideoBoardContinuityIssue[] {
  const result: VideoBoardContinuityIssue[] = [];
  const byId = new Map(cards.map((card) => [card.id, card]));
  for (const [cardIndex, card] of cards.entries()) {
    for (let index = 0; index < shotCount(card); index++) {
      const current = card.direction?.shots[index];
      const location = {
        cardId: card.id,
        shotIndex: index,
        shotId: shotId(card, index),
      };
      for (const note of inspectShotState(
        current?.stateBefore,
        current?.stateAfter
      ))
        result.push({ ...location, ...note });
      const previousCard = index
        ? card
        : card.predecessorCardId
          ? byId.get(card.predecessorCardId)
          : cards[cardIndex - 1];
      if (!previousCard) continue;
      const prevIndex = index ? index - 1 : shotCount(previousCard) - 1;
      if (prevIndex < 0) continue;
      const previous = previousCard.direction?.shots[prevIndex];
      const prior = previousCard.shotSources?.[prevIndex];
      const source = card.shotSources?.[index];
      const edge = {
        ...location,
        previousCardId: previousCard.id,
        previousShotId: shotId(previousCard, prevIndex),
      };
      if (prior && source) {
        if (
          prior.episodeId !== source.episodeId ||
          prior.sceneId !== source.sceneId
        ) {
          if (!index && card.predecessorCardId)
            result.push({
              ...edge,
              kind: "source",
              message: "跨场或跨集引用了前卡尾帧，请核对后改用本场起画图。",
            });
          continue;
        }
        if (
          prior.revisionId !== source.revisionId ||
          prior.sourceBasis !== source.sourceBasis
        ) {
          result.push({
            ...edge,
            kind: "source",
            message: "相邻镜头的来源版本不同，请核对原稿后重新导入。",
          });
          continue;
        }
        if (prior.endMs !== source.startMs)
          result.push({
            ...edge,
            kind: "source",
            message: `原分镜在 ${prior.endMs}ms 与 ${source.startMs}ms 之间时间不连续，请核对卡片顺序及删减。`,
          });
      } else if (!index && !card.predecessorCardId) continue;
      if (!current || !previous) continue;
      for (const note of inspectShotCut(previous, current))
        result.push({
          ...edge,
          ...note,
          message:
            note.kind === "axis"
              ? note.message
              : `${note.message}。请核对前镜末与本镜入镜状态。`,
        });
    }
  }
  return result;
}
