import {
  parseVideoBoardMentions,
  type VideoBoardReference,
} from "./video-board-references";
import { videoBoardShotLine } from "./video-board-direction";
export function assertVideoBoardOptimization(
  source: string,
  candidate: string,
  references: VideoBoardReference[] = []
) {
  const originalMentions = parseVideoBoardMentions(
    source,
    references
  ).occurrences.map(({ alias, type, referenceId }) => ({
    alias,
    type,
    referenceId,
  }));
  const nextMentions = parseVideoBoardMentions(
    candidate,
    references
  ).occurrences.map(({ alias, type, referenceId }) => ({
    alias,
    type,
    referenceId,
  }));
  if (JSON.stringify(originalMentions) !== JSON.stringify(nextMentions))
    throw new Error("优化候选改变了资产引用，请重新生成");
  // 仅允许向原摄影镜头行末追加建议，原行顺序、空间事实和完整台词均受保护。
  const lines = source.split("\n"),
    next = candidate.split("\n");
  if (lines.length !== next.length)
    throw new Error("优化候选改变了原文结构，请重新生成");
  for (const [index, line] of lines.entries()) {
    const changed = next[index];
    if (line === changed) continue;
    if (/^\s*(台词|旁白)/u.test(line))
      throw new Error("优化候选改变了台词及说话人，请重新生成");
    if (videoBoardShotLine(line) && changed.startsWith(line)) {
      const extra = changed.slice(line.length);
      if (!/[@＠\d“”]/u.test(extra)) continue;
    }
    if (/\d/u.test(line))
      throw new Error("优化候选改变了数值或空间原文，请重新生成");
    if (/[“”]/u.test(line)) throw new Error("优化候选改变了引文，请重新生成");
    throw new Error("优化候选改变了受保护的原文，请重新生成");
  }
}
