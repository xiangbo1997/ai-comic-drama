"use client";

import { useState } from "react";
import {
  batchCandidateArtifact,
  finalReviewMatchesScripts,
} from "@/lib/screenplay/contracts";
import { writingHistoryDiff } from "@/lib/screenplay/history-diff";
import { uniqueRepairMatch } from "@/lib/screenplay/repair-anchors";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  WRITING_BUTTON,
  WRITING_INPUT,
  WRITING_PRIMARY,
  type WritingJobTarget,
} from "./writing-api";

type RepairPatch = { revisionId: string; before: string; after: string };
export type WritingRepairBatchMutation =
  | {
      action: "prepare";
      expectedVersion: number;
      reviewId: string;
      issueId: string;
      patches: RepairPatch[];
    }
  | {
      action: "apply";
      expectedVersion: number;
      candidateRevisionIds: string[];
    };

export function WritingRepairBatch({
  snapshot,
  blocked,
  activeJob,
  onMutate,
  onReview,
}: {
  snapshot: WritingSnapshot;
  blocked: boolean;
  activeJob?: WritingJobTarget | null;
  onMutate: (request: WritingRepairBatchMutation) => Promise<unknown>;
  onReview: (unitKey: string, candidateRevisionId: string) => Promise<void>;
}) {
  const [issueChoice, setIssueChoice] = useState("");
  const [edits, setEdits] = useState<Record<string, RepairPatch>>({});
  const [pending, setPending] =
    useState<WritingRepairBatchMutation["action"]>();
  const [notice, setNotice] = useState("");
  const review = snapshot.finalReview;
  const issues = review?.issues.filter(
    (issue) =>
      issue.id &&
      issue.status === "FIX_REQUIRED" &&
      issue.crossEpisode &&
      !issue.followUp &&
      new Set(issue.episodes).size >= 2
  );
  const scripts = snapshot.artifacts.filter(({ kind }) => kind === "script");
  const savedIssue = scripts
    .map((script) => script.candidate?.batchRepair)
    .find(
      (candidate) => candidate?.reviewId === review?.id && !candidate?.stale
    );
  const issue =
    issues?.find(({ id }) => id === issueChoice) ??
    issues?.find(({ id }) => id === savedIssue?.issueId) ??
    issues?.[0];
  if (!review?.id || !issue?.id) {
    return notice ? <p role="status">{notice}</p> : null;
  }

  const reviewId = review.id;
  const issueId = issue.id;
  const episodes = [...new Set(issue.episodes)].sort((a, b) => a - b);
  const rows = episodes.map((order) => {
    const unit = snapshot.units.find((item) => item.order === order);
    const script = scripts.find((item) => item.unitKey === unit?.key);
    const revisionId = script?.revisionId ?? "";
    const key = `${reviewId}:${issueId}:${revisionId || order}`;
    const quotes = script
      ? [
          ...new Set(
            (issue.citations ?? [])
              .filter(
                (citation) =>
                  citation.revisionId === revisionId &&
                  citation.episode === order &&
                  uniqueRepairMatch(script.text, citation.quote)
              )
              .map(({ quote }) => quote)
          ),
        ]
      : [];
    const suggested = issue.comparison;
    const before =
      suggested && quotes.includes(suggested.before)
        ? suggested.before
        : (quotes[0] ?? "");
    const patch = edits[key] ?? {
      revisionId,
      before,
      after: before === suggested?.before ? suggested.after : "",
    };
    const candidate = script?.candidate;
    const batch = candidate?.batchRepair;
    const linkedCandidate =
      batch?.reviewId === reviewId &&
      batch.issueId === issueId &&
      batch.baseRevisionId === revisionId
        ? batchCandidateArtifact(script)
        : undefined;
    return { unit, order, key, quotes, patch, script, batch, linkedCandidate };
  });
  const current = finalReviewMatchesScripts(snapshot);
  const scopeBlocked =
    !current ||
    rows.length > 10 ||
    rows.some(
      ({ script, quotes }) => !script || script.locked || !quotes.length
    );
  const disabled = blocked || !!pending || scopeBlocked;
  const batchId = rows[0].batch?.batchId;
  const completeBatch =
    !!batchId &&
    rows.every(
      ({ batch, linkedCandidate }) =>
        batch?.batchId === batchId && !!linkedCandidate
    );
  const canApply =
    completeBatch &&
    rows.every(
      ({ linkedCandidate }) => linkedCandidate?.review?.status === "pass"
    );

  const mutate = async (request: WritingRepairBatchMutation) => {
    setNotice("");
    setPending(request.action);
    try {
      if (await onMutate(request))
        setNotice(
          request.action === "prepare"
            ? "跨集候选已保存，请逐集复审。"
            : "跨集修复已应用，请重新审核全剧。"
        );
    } finally {
      setPending(undefined);
    }
  };

  return (
    <section
      aria-label="跨集修复"
      className="border-border space-y-3 rounded-xl border p-4 text-sm"
    >
      <h4 className="font-medium">跨集修复</h4>
      <label className="block">
        终审问题
        <select
          value={issueId}
          className={`${WRITING_INPUT} mt-1`}
          disabled={blocked || !!pending}
          onChange={(event) => {
            setNotice("");
            setIssueChoice(event.target.value);
          }}
        >
          {issues?.map((item) => (
            <option key={item.id} value={item.id}>
              {item.location} · {item.message}
            </option>
          ))}
        </select>
      </label>
      {issue.acceptance && <p>复审标准 · {issue.acceptance}</p>}
      {!current && <p>终审依据已变化，请重新审核全剧。</p>}
      {current && rows.length > 10 && (
        <p>一次可修复 2 至 10 集，请在分集写作中分段处理此问题。</p>
      )}
      {rows.map(
        ({ unit, order, key, quotes, patch, script, linkedCandidate }) => {
          const title = `第 ${order} 集${unit ? ` · ${unit.title}` : ""}`;
          const reviewing =
            activeJob?.action === "review" &&
            activeJob.artifactKind === "script" &&
            activeJob.unitKey === unit?.key &&
            activeJob.reviewCandidateRevisionId === linkedCandidate?.revisionId;
          const result = linkedCandidate?.review;
          return (
            <fieldset
              key={key}
              className="border-border min-w-0 space-y-2 rounded-lg border p-3"
            >
              <legend className="px-1 font-medium">{title}</legend>
              {!script ? (
                <p>正文版本已变化，请检查当前分集。</p>
              ) : script.locked ? (
                <p>当前正文已锁定，请在分集写作中解锁后继续。</p>
              ) : !quotes.length ? (
                <p>
                  当前终审缺少可唯一定位的原句，请重新审核或在分集写作中处理。
                </p>
              ) : (
                <>
                  <label className="block">
                    审核原句
                    <select
                      className={`${WRITING_INPUT} mt-1`}
                      value={patch.before}
                      disabled={disabled}
                      onChange={(event) => {
                        const before = event.target.value;
                        setEdits({
                          ...edits,
                          [key]: { ...patch, before, after: "" },
                        });
                      }}
                    >
                      {quotes.map((quote) => (
                        <option key={quote} value={quote}>
                          {quote}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    替换内容
                    <textarea
                      className={`${WRITING_INPUT} mt-1`}
                      rows={2}
                      maxLength={4000}
                      value={patch.after}
                      disabled={disabled}
                      onChange={(event) =>
                        setEdits({
                          ...edits,
                          [key]: { ...patch, after: event.target.value },
                        })
                      }
                    />
                  </label>
                </>
              )}
              {script && unit && linkedCandidate && (
                <div className="space-y-2">
                  <details>
                    <summary className="cursor-pointer">查看候选差异</summary>
                    <pre className="bg-background max-h-56 overflow-auto rounded p-2 text-xs break-words whitespace-pre-wrap">
                      {writingHistoryDiff(script.text, linkedCandidate.text)
                        .filter(({ kind }) => kind !== "same")
                        .map(
                          ({ kind, text }) =>
                            `${kind === "added" ? "+" : "−"} ${text}`
                        )
                        .join("\n")}
                    </pre>
                  </details>
                  <p role="status">
                    {result?.status === "pass"
                      ? "候选已通过复审"
                      : (result?.summary ?? "候选待复审")}
                  </p>
                  <WritingActionButton
                    type="button"
                    className={WRITING_BUTTON}
                    pending={reviewing}
                    pendingLabel={`正在复审第 ${order} 集候选…`}
                    disabled={disabled}
                    onClick={() =>
                      void onReview(unit.key, linkedCandidate.revisionId)
                    }
                  >
                    {result ? "重新复审候选" : "复审候选"}
                  </WritingActionButton>
                </div>
              )}
            </fieldset>
          );
        }
      )}
      <div className="flex flex-wrap gap-2">
        <WritingActionButton
          type="button"
          className={WRITING_BUTTON}
          pending={pending === "prepare"}
          pendingLabel="保存跨集候选中…"
          disabled={
            disabled ||
            rows.some(
              ({ patch }) => !patch.after.trim() || patch.after === patch.before
            )
          }
          onClick={() =>
            void mutate({
              action: "prepare",
              expectedVersion: snapshot.version,
              reviewId,
              issueId,
              patches: rows.map(({ patch }) => patch),
            })
          }
        >
          {completeBatch ? "重新保存跨集候选" : "保存跨集候选"}
        </WritingActionButton>
        {completeBatch && (
          <WritingActionButton
            type="button"
            className={WRITING_PRIMARY}
            pending={pending === "apply"}
            pendingLabel="应用跨集修复中…"
            disabled={disabled || !canApply}
            onClick={() =>
              void mutate({
                action: "apply",
                expectedVersion: snapshot.version,
                candidateRevisionIds: rows.flatMap(
                  ({ linkedCandidate }) => linkedCandidate?.revisionId ?? []
                ),
              })
            }
          >
            应用全部跨集候选
          </WritingActionButton>
        )}
      </div>
      {completeBatch && !canApply && <p>全部候选通过复审后可统一应用。</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
