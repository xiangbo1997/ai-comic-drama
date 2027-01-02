import {
  blockingCrossEpisodeIssue,
  isReadthroughIssue,
  validateEpisodeText,
  writingReviewMatchesArtifact,
} from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingIssue,
  WritingReview,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { locatedFix } from "@/lib/screenplay/writing-options";
import { scriptHasConcreteIssue } from "./quality-review";

const fields = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/** 两稿比较没有结论的改稿。只留在历史里，不算等作者挑的候选（文档 A19 第 1 条）。 */
export const heldRevision = (manifest: unknown) =>
  typeof fields(fields(manifest).comparison).hold === "string";

type SavedReview = Omit<WritingReview, "id"> & { sourceReviewId: string };

/** 原审核不改，另存一份通过记录，意见全部降为提醒。 */
function asReminders(
  review: WritingReview,
  name: string,
  note: string,
  extra: WritingIssue[] = []
): SavedReview {
  const { id: sourceReviewId, readthroughPending: _, ...report } = review;
  return {
    ...report,
    sourceReviewId: sourceReviewId!,
    status: "pass",
    createdAt: new Date(
      Math.max(Date.now(), Date.parse(review.createdAt) + 1)
    ).toISOString(),
    editorialReviewer: { type: "creation_agent", name },
    summary: review.summary + "\n" + note,
    issues: [
      ...review.issues.map((i) => ({ ...i, severity: "suggestion" as const })),
      ...extra,
    ],
    ...(review.quality && {
      quality: { ...review.quality, nextStage: "ready_with_verification" },
    }),
  };
}

const CHANNELS = {
  pictures: {
    label: "只看画面",
    dimensionKey: "production",
    message: "只看画面、不听声音能不能看懂，这一项没检查成。",
    proposedChange: "拆分镜时留意关键动作和东西在谁手里。",
  },
  sound: {
    label: "只听声音",
    dimensionKey: "character",
    message: "只听台词、不看画面能不能听懂，这一项没检查成。",
    proposedChange: "配音前把台词从头听一遍。",
  },
};

/**
 * 审核没有指出哪里要改，或只差画面、声音检查时，留作提醒接着写（文档 A21）。
 * 有说得清的问题、要作者决定或稿件受保护时返回空，按原来的原因处理。
 */
export function reminderReview(
  draft: Pick<WritingSnapshot, "units" | "settings" | "artifacts">,
  artifact: WritingArtifactSnapshot | undefined,
  review = artifact?.review
): SavedReview | undefined {
  if (
    !artifact ||
    !review?.id ||
    !review.quality ||
    (review.status !== "unknown" && review.status !== "needs_review") ||
    !writingReviewMatchesArtifact(artifact, review) ||
    artifact.locked ||
    artifact.confirmed ||
    artifact.authorProtected ||
    artifact.protectedScenes?.length ||
    artifact.candidate ||
    artifact.evidencePending ||
    scriptHasConcreteIssue(review) ||
    draft.artifacts.some(
      (a) =>
        a.kind === "script" &&
        review.issues.some(
          (i) => i.severity !== "suggestion" && locatedFix(i, a)
        )
    ) ||
    (artifact.kind === "script" &&
      validateEpisodeText(
        artifact.text,
        draft.units.find((u) => u.key === artifact.unitKey)?.order,
        draft.settings.storyBrief?.dialogueMode
      ).length)
  )
    return;
  const missed = review.readthroughPending ?? [];
  return asReminders(
    review,
    "导演 · 留作提醒",
    missed.length
      ? `${missed.map((c) => CHANNELS[c].label).join("、")}的检查没做成，先记成提醒，接着往下写。`
      : "审核没有指出具体哪一处要改。意见先记成提醒，接着往下写。",
    missed.map((channel) => ({
      id: "readthrough-" + channel,
      dimensionKey: CHANNELS[channel].dimensionKey,
      priority: "P2",
      status: "VERIFY_REQUIRED",
      severity: "suggestion",
      followUp: "readthrough",
      location: CHANNELS[channel].label,
      evidence: "",
      citations: [],
      message: CHANNELS[channel].message,
      proposedChange: CHANNELS[channel].proposedChange,
    }))
  );
}

/**
 * 改稿比不出更好时用原稿往下写。原审核另存一份，意见降为提醒。
 * 要作者决定、作者保护或基本校验不通过时返回空，按原来的原因停下。
 */
export function keptOriginalReview(
  draft: Pick<WritingSnapshot, "units" | "settings">,
  artifact: WritingArtifactSnapshot | undefined
): SavedReview | undefined {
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
    review.issues.some(blockingCrossEpisodeIssue) ||
    review.issues.some(
      (i) => isReadthroughIssue(i) && i.status === "FIX_REQUIRED" && !i.followUp
    ) ||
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
  return asReminders(
    review,
    "导演 · 保留原稿",
    "改过一稿，没能确认比原稿更好，所以按原稿接着写。下面的意见保留为提醒。"
  );
}
