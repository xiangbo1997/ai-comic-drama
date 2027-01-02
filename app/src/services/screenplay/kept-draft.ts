import {
  validateEpisodeText,
  writingReviewMatchesArtifact,
} from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingReview,
  WritingSnapshot,
} from "@/lib/screenplay/types";

const fields = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** 两稿比较没有结论的改稿。只留在历史里，不算等作者挑的候选（文档 A19 第 1 条）。 */
export const heldRevision = (manifest: unknown) =>
  typeof fields(fields(manifest).comparison).hold === "string";

/**
 * 改稿比不出更好时用原稿往下写。原审核另存一份，意见降为提醒。
 * 要作者决定、作者保护或基本校验不通过时返回空，按原来的原因停下。
 */
export function keptOriginalReview(
  draft: Pick<WritingSnapshot, "units" | "settings">,
  artifact: WritingArtifactSnapshot | undefined
): (Omit<WritingReview, "id"> & { sourceReviewId: string }) | undefined {
  const review = artifact?.review;
  if (
    !artifact ||
    !review?.id ||
    !review.quality ||
    review.status === "pass" ||
    !writingReviewMatchesArtifact(artifact) ||
    artifact.locked ||
    artifact.confirmed ||
    artifact.authorProtected ||
    artifact.protectedScenes?.length ||
    review.issues.some(
      (i) => i.repair === "author" && !i.followUp && i.severity !== "suggestion"
    ) ||
    (artifact.kind === "script" &&
      validateEpisodeText(
        artifact.text,
        draft.units.find((u) => u.key === artifact.unitKey)?.order,
        draft.settings.storyBrief?.dialogueMode
      ).length)
  )
    return;
  const { id: sourceReviewId, readthroughPending: _, ...report } = review;
  return {
    ...report,
    sourceReviewId,
    status: "pass",
    createdAt: new Date(
      Math.max(Date.now(), Date.parse(review.createdAt) + 1)
    ).toISOString(),
    editorialReviewer: { type: "creation_agent", name: "导演 · 保留原稿" },
    summary:
      review.summary +
      "\n改过一稿，没能确认比原稿更好，所以按原稿接着写。下面的意见保留为提醒。",
    issues: review.issues.map((i) => ({ ...i, severity: "suggestion" })),
    quality: { ...review.quality, nextStage: "ready_with_verification" },
  };
}
