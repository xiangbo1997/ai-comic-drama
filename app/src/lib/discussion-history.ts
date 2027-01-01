export type DiscussionTurn = { question: string; answer: string };

/** 最近几轮保持完整，作者多半在接着这几轮说。 */
const RECENT = 6;
const EDGE = 300;
const GAP = "\n（中间已省略）\n";

const cost = (turn: DiscussionTurn) =>
  turn.question.length + turn.answer.length + 32;
/** 开头通常是结论，结尾通常是选项。作者的话一字不改。 */
const shorten = (turn: DiscussionTurn): DiscussionTurn =>
  turn.answer.length <= EDGE * 2 + GAP.length
    ? turn
    : {
        ...turn,
        answer: turn.answer.slice(0, EDGE) + GAP + turn.answer.slice(-EDGE),
      };

/**
 * 从新到旧收集讨论。放得下时原样保留，超出后先缩短较早的回复，
 * 仍放不下才停止收集，由调用处告诉作者省略了最早的对话。
 */
export function discussionBudget(limit: number) {
  const kept: DiscussionTurn[] = [];
  let used = 0;
  let compact = false;
  return {
    /** 放不下时返回 false，之后更早的轮次不用再读。 */
    add(turn: DiscussionTurn) {
      if (!compact && used + cost(turn) > limit) {
        compact = true;
        for (let i = RECENT; i < kept.length; i++) {
          used -= cost(kept[i]);
          kept[i] = shorten(kept[i]);
          used += cost(kept[i]);
        }
      }
      const next = compact && kept.length >= RECENT ? shorten(turn) : turn;
      if (used + cost(next) > limit) return false;
      used += cost(next);
      kept.push(next);
      return true;
    },
    /** 按时间从旧到新。 */
    turns: () => [...kept].reverse(),
  };
}
