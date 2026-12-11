import {
  hasCurrentFinalReview,
  writingUnitCount,
  writingUnitKey,
  WritingPlanZ,
  validatePlanCoverage,
} from "./contracts";
import type { WritingArtifactSnapshot, WritingSnapshot } from "./types";

export const MAX_WRITING_CALLS = 2000;

export function isSavedWritingArtifact(
  artifact: WritingArtifactSnapshot | undefined
): boolean {
  return !!artifact?.revisionId && !!artifact.text.trim();
}

export function hasCurrentReview(artifact: WritingArtifactSnapshot) {
  return (
    !artifact.stale &&
    artifact.projectionStatus === "current" &&
    artifact.review?.status === "pass" &&
    artifact.review.contentHash === artifact.contentHash &&
    artifact.review.dependenciesHash === artifact.dependenciesHash
  );
}

/** 只推算缺稿与待审基础步骤；修订、解析和未知结果可能使实际调用增加或停止。 */
export function estimateWritingCalls(snapshot: WritingSnapshot): number {
  const find = (kind: WritingArtifactSnapshot["kind"], key: string) =>
    snapshot.artifacts.find((a) => a.kind === kind && a.unitKey === key);
  const calls = (artifact: WritingArtifactSnapshot | undefined) =>
    !artifact || !isSavedWritingArtifact(artifact)
      ? 2
      : hasCurrentReview(artifact)
        ? 0
        : 1;
  let remaining =
    calls(find("skeleton", "global")) + calls(find("plan", "global"));
  const count = writingUnitCount(snapshot.settings);
  for (let order = 1; order <= count; order++) {
    const key =
      snapshot.units.find((u) => u.order === order)?.key ??
      writingUnitKey(snapshot.settings, order);
    for (const kind of ["outline", "beats", "script"] as const)
      remaining += calls(find(kind, key));
  }
  return remaining + (hasCurrentFinalReview(snapshot) ? 0 : 1);
}

/** 分段只派生自当前有效规划；历史单元和仅候选稿不参与已写统计。 */
export function writingPartProgress(snapshot: WritingSnapshot) {
  const plan = snapshot.artifacts.find(
    (artifact) => artifact.kind === "plan" && artifact.unitKey === "global"
  );
  if (!plan || !isSavedWritingArtifact(plan) || !hasCurrentReview(plan))
    return [];
  const parsed = WritingPlanZ.safeParse(plan.content);
  if (
    !parsed.success ||
    parsed.data.units.length !== writingUnitCount(snapshot.settings) ||
    validatePlanCoverage(parsed.data.parts, writingUnitCount(snapshot.settings))
      .length ||
    snapshot.units.length !== parsed.data.units.length ||
    parsed.data.units.some(
      (unit) =>
        !snapshot.units.some(
          (current) => current.key === unit.key && current.order === unit.order
        )
    )
  )
    return [];
  return parsed.data.parts.map((part, index) => {
    const units = snapshot.units
      .filter((unit) => unit.order >= part.start && unit.order <= part.end)
      .sort((a, b) => a.order - b.order);
    const find = (kind: WritingArtifactSnapshot["kind"], unitKey: string) =>
      snapshot.artifacts.find(
        (artifact) => artifact.kind === kind && artifact.unitKey === unitKey
      );
    const scripts = units
      .map((unit) => find("script", unit.key))
      .filter((artifact) => artifact && isSavedWritingArtifact(artifact));
    const nextUnit = units.find((unit) =>
      ["outline", "beats", "script"].some((kind) => {
        const artifact = find(
          kind as WritingArtifactSnapshot["kind"],
          unit.key
        );
        return (
          !artifact ||
          !isSavedWritingArtifact(artifact) ||
          !hasCurrentReview(artifact)
        );
      })
    );
    return {
      ...part,
      number: index + 1,
      total: units.length,
      written: scripts.length,
      reviewed: scripts.filter(
        (artifact) => artifact && hasCurrentReview(artifact)
      ).length,
      nextOrder: nextUnit?.order ?? null,
      scope: {
        planRevisionId: plan.revisionId,
        unitKeys: units.map((unit) => unit.key),
      },
    };
  });
}
