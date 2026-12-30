import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { stableHash } from "@/lib/stable-hash";
import {
  assertBoardTiming,
  timedDocumentSchema,
  validateStoryboardDocument,
} from "@/lib/timed-storyboard";
import {
  inspectStoryboardTiming,
  inspectStoryboardCuts,
  timedDirectorProductionIssue,
} from "@/lib/timed-storyboard-editing";

// 和全剧制作共用正文、时间轴和声画校验器。只返回结论，不把模型配置或整份分镜发给浏览器。
export function inspectDirectorBoard(
  row: { id: string; version: number; document: unknown },
  w: WritingSnapshot,
  key: string,
  initial: boolean
) {
  const doc = timedDocumentSchema.safeParse(row.document).data;
  const script = w.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === key
  );
  const unit = w.units.find((u) => u.key === key);
  const result = {
    id: row.id,
    version: row.version,
    count: 0,
    seconds: 0,
    locked: 0,
    issues: [] as string[],
    stale: true,
    coverage: false,
  };
  if (
    !doc ||
    !script ||
    !unit ||
    (doc.mode !== "script" && !(doc.mode === "table" && doc.screenplay))
  )
    return result;
  const binding = doc.screenplay;
  const production = binding?.production;
  const source = screenplayStoryboardBlock(unit.order, unit.title, script.text);
  if (
    !initial &&
    (!binding ||
      binding.workspaceId !== w.id ||
      binding.unitKey !== key ||
      binding.revisionId !== script.revisionId ||
      doc.source !== source ||
      (production &&
        (production.contentHash !== script.contentHash ||
          production.dependenciesHash !== script.dependenciesHash ||
          production.storyboardSourceHash !== stableHash(source))))
  )
    return result;
  const board = doc.boards.find(
    (b) => b.episodeId === (initial ? key : String(unit.order))
  );
  if (!board) return result;
  result.stale = false;
  result.seconds = board.durationMs / 1000;
  for (const scene of board.scenes)
    for (const segment of scene.segments) {
      result.count += segment.shots.length;
      result.locked += segment.shots.filter((s) => s.locked).length;
    }
  try {
    assertBoardTiming(board);
  } catch {
    result.issues.push(
      "时间轴或声画提示无效，请在分镜编辑器核对镜头与对白时间窗"
    );
  }
  if (!initial && doc.mode === "script") {
    try {
      validateStoryboardDocument(doc);
      result.coverage = true;
    } catch {
      // 创作 Agent 生成的分镜可能没有逐行引用，不能认定原文覆盖完整。
      result.coverage = false;
    }
  }
  const productionIssue = timedDirectorProductionIssue(board);
  if (productionIssue) result.issues.push(productionIssue);
  for (const issue of inspectStoryboardTiming(board, { forProduction: true })) {
    result.issues.push(
      issue.kind === "continuity"
        ? issue.sceneId + " 修改后请复核连戏"
        : issue.shotId +
            " 对白需要 " +
            issue.requiredMs +
            "ms，镜内仅有 " +
            issue.availableMs +
            "ms"
    );
  }
  for (const issue of inspectStoryboardCuts(board))
    result.issues.push(issue.shotId + " · " + issue.details.join("、"));
  return result;
}
