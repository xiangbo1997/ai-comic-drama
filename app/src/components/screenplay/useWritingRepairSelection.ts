"use client";

import { useState } from "react";
import {
  selectableWritingRepairIssues,
  writingRevisionIssues,
} from "@/lib/screenplay/contracts";
import type {
  WritingArtifactSnapshot,
  WritingRepairSelection,
} from "@/lib/screenplay/types";
import type { WritingRevisionSelection } from "./WritingReviewPanel";

export function useWritingRepairSelection(
  artifact: WritingArtifactSnapshot | undefined,
  disabled: boolean,
  reviseButtonId: string,
  selectedButtonId: string,
  includeLegacyAuthorChoices = true
) {
  const [checked, setChecked] = useState<{ key: string; numbers: number[] }>();
  const review = artifact?.review;
  const reviewKey = review
    ? `${artifact.revisionId}:${review.id ?? review.createdAt}`
    : "";
  const revisionIssues = writingRevisionIssues(artifact);
  const selectable = selectableWritingRepairIssues(artifact);
  const authorChoices = revisionIssues
    .filter((issue) => includeLegacyAuthorChoices && issue.canConfirm)
    .map((issue) => issue.number);
  const confirmable = [
    ...new Set([...authorChoices, ...selectable.map((issue) => issue.number)]),
  ];
  const numbers =
    reviewKey && checked?.key === reviewKey
      ? checked.numbers.filter((number) => confirmable.includes(number))
      : [];
  const issueIds = selectable
    .filter((issue) => numbers.includes(issue.number))
    .map((issue) => issue.id);
  const request: WritingRepairSelection | undefined =
    review?.id && issueIds.length && issueIds.length === numbers.length
      ? { reviewId: review.id, issueIds }
      : undefined;
  const selection: WritingRevisionSelection | undefined = confirmable.length
    ? {
        confirmable,
        selected: numbers,
        disabled,
        reviseButtonId: request ? selectedButtonId : reviseButtonId,
        actionLabel: request ? "仅修复选中问题" : "按审核修复",
        toggle: (number) =>
          setChecked({
            key: reviewKey,
            numbers: numbers.includes(number)
              ? numbers.filter((oldNumber) => oldNumber !== number)
              : [...numbers, number],
          }),
      }
    : undefined;

  return {
    reviewKey,
    revisionIssues,
    authorChoices,
    authorSelection: numbers.filter((number) => authorChoices.includes(number)),
    hasSelectable: selectable.length > 0,
    request,
    selection,
  };
}
