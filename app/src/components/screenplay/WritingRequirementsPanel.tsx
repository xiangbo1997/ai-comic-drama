"use client";

import { useState, type ReactNode } from "react";
import { currentReview } from "@/lib/screenplay/contracts";
import {
  readWritingRequirementsSuggestions,
  writingRequirementFieldValue,
} from "@/lib/screenplay/requirements-suggestions";
import {
  STORY_BRIEF_FIELDS,
  STORY_CONSTRAINT_FIELDS,
  writingStoryRequirements,
  upgradeWritingRequirements,
} from "@/lib/screenplay/story-requirements";
import {
  resolveWritingTagLabels,
  WRITING_SPECIAL_REQUIREMENTS,
} from "@/lib/screenplay/tags";
import { WRITING_REFERENCE_PURPOSES } from "@/lib/screenplay/reference-purpose";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  specificationLabel,
  WRITING_BUTTON,
  WRITING_PRIMARY,
} from "./writing-api";

export function WritingRequirementsSuggestions({
  snapshot,
  blocked,
  repair = false,
  onAdopt,
}: {
  snapshot: WritingSnapshot;
  blocked: boolean;
  repair?: boolean;
  onAdopt: (
    candidateRevisionId: string,
    suggestionIds: string[]
  ) => Promise<unknown>;
}) {
  const [pending, setPending] = useState(false);
  const [checked, setChecked] = useState<{
    revisionId: string;
    ids: string[];
  }>();
  const idea = snapshot.artifacts.find(({ kind }) => kind === "idea");
  const candidate = idea?.candidate;
  const isRepair = candidate?.requirementsRepair === true;
  const suggestions = readWritingRequirementsSuggestions(candidate?.content);
  const checkedIds =
    checked?.revisionId === candidate?.revisionId ? (checked?.ids ?? []) : [];
  const disabled = blocked || pending;
  const update = async () => {
    if (!candidate) return;
    setPending(true);
    try {
      if (await onAdopt(candidate.revisionId, checkedIds))
        setChecked(undefined);
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      {suggestions && candidate && isRepair === repair && (
        <section
          aria-label="待采用的需求建议"
          className="border-border space-y-3 border-t pt-3 text-sm"
        >
          <h4 className="font-medium">
            {repair ? "修复前后对比" : "创意完善建议"}
          </h4>
          <p className="break-words whitespace-pre-wrap">
            {suggestions.analysis}
          </p>
          {suggestions.suggestions.length > 0 && (
            <>
              <ul className="space-y-2">
                {suggestions.suggestions.map(
                  ({ id, field, value, reason, evidence }) => (
                    <li
                      key={id}
                      className="border-border rounded-lg border p-3"
                    >
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={checkedIds.includes(id)}
                          disabled={disabled}
                          onChange={() =>
                            setChecked({
                              revisionId: candidate.revisionId,
                              ids: checkedIds.includes(id)
                                ? checkedIds.filter((item) => item !== id)
                                : [
                                    ...checkedIds.filter(
                                      (item) =>
                                        !suggestions.suggestions.some(
                                          (entry) =>
                                            entry.id === item &&
                                            entry.field === field
                                        )
                                    ),
                                    id,
                                  ],
                            })
                          }
                        />
                        <span className="font-medium">
                          {field === "requirements"
                            ? "故事需求原文"
                            : (STORY_CONSTRAINT_FIELDS[
                                field as keyof typeof STORY_CONSTRAINT_FIELDS
                              ] ??
                              STORY_BRIEF_FIELDS[
                                field as keyof typeof STORY_BRIEF_FIELDS
                              ])}
                          <span className="sr-only"> · {value}</span>
                        </span>
                      </label>
                      <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div>
                          <dt className="text-muted-foreground">当前内容</dt>
                          <dd className="break-words whitespace-pre-wrap">
                            {writingRequirementFieldValue(
                              snapshot.settings,
                              field
                            ) || "未填写"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">AI 建议</dt>
                          <dd className="break-words whitespace-pre-wrap">
                            {value}
                          </dd>
                        </div>
                      </dl>
                      <p className="text-muted-foreground mt-1 break-words">
                        {reason}
                      </p>
                      {evidence && (
                        <blockquote className="mt-2 border-l pl-2 break-words">
                          {evidence}
                        </blockquote>
                      )}
                    </li>
                  )
                )}
              </ul>
              <WritingActionButton
                type="button"
                className={WRITING_PRIMARY}
                pending={pending}
                pendingLabel={
                  repair ? "正在保存所选修复…" : "正在采用选中的需求建议…"
                }
                disabled={disabled || !checkedIds.length}
                onClick={() => void update()}
              >
                {repair ? "确认采用所选修复" : "采用选中的需求建议"}
              </WritingActionButton>
            </>
          )}
        </section>
      )}
    </>
  );
}

export function WritingRequirementsPanel({
  snapshot,
  blocked,
  dirty,
  onConfirm,
  onOpenSkeleton,
  reviewControls,
}: {
  snapshot: WritingSnapshot;
  blocked: boolean;
  dirty: boolean;
  onConfirm: (revisionId: string) => Promise<unknown>;
  onOpenSkeleton: () => void;
  reviewControls: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const idea = snapshot.artifacts.find(({ kind }) => kind === "idea");
  const baseline = snapshot.requirementsBaseline;
  const confirmed = !!baseline && baseline.revisionId === idea?.revisionId;
  const preview = !!idea && currentReview(idea) && !dirty;
  const settings = upgradeWritingRequirements(snapshot.settings);
  const requirements = confirmed
    ? baseline.storyRequirements
    : writingStoryRequirements(snapshot.title, settings);
  const previewSettings = confirmed ? baseline.creativeSettings : settings;
  const references = confirmed
    ? (baseline.references ?? [])
    : snapshot.references.filter(({ id }) =>
        settings.referenceIds.includes(id)
      );
  const tags = resolveWritingTagLabels(requirements.tags);
  const confirm = async () => {
    if (!idea) return;
    setConfirming(true);
    try {
      await onConfirm(idea.revisionId);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <section aria-label="分析与确认故事需求" className="space-y-4">
      {reviewControls}
      <p role="status" className="text-muted-foreground text-sm">
        {confirmed
          ? `当前基准已确认 · 修订 ${idea?.revisionNumber ?? baseline.revisionId.slice(0, 8)}`
          : preview
            ? "当前版本已通过审核。请核对基线预览并确认。"
            : baseline
              ? "当前草稿待审核与确认。"
              : "保存并通过当前版本的审核后，即可预览和确认基线。"}
      </p>
      {preview && (
        <section
          aria-label="故事需求基线预览"
          className="border-primary/40 bg-primary/5 space-y-3 rounded-xl border p-4 text-sm"
        >
          <h3 className="text-primary font-medium">
            {confirmed ? "已确认的故事需求基线" : "故事需求基线预览"}
          </h3>
          <div>
            <p className="font-medium">{requirements.title}</p>
            <p className="text-muted-foreground">
              {specificationLabel(settings)}
              {settings.specification.medium === "short_drama" &&
                ` · 单集 ${settings.specification.targetEpisodeSeconds} 秒`}
              {` · ${previewSettings.wordsPerUnit} 字/单元`}
            </p>
          </div>
          <p className="break-words whitespace-pre-wrap">
            {confirmed ? baseline.requirements : settings.requirements}
          </p>
          <dl className="grid gap-3 sm:grid-cols-2">
            {Object.entries(requirements.brief).map(([key, value]) => (
              <div key={key}>
                <dt className="text-muted-foreground">
                  {STORY_BRIEF_FIELDS[key as keyof typeof STORY_BRIEF_FIELDS]}
                </dt>
                <dd className="break-words whitespace-pre-wrap">{value}</dd>
              </div>
            ))}
            <div>
              <dt className="text-muted-foreground">结局方向</dt>
              <dd>
                {requirements.ending.status === "decided"
                  ? requirements.ending.direction
                  : "未决定"}
              </dd>
            </div>
            {(
              Object.keys(
                STORY_CONSTRAINT_FIELDS
              ) as (keyof typeof STORY_CONSTRAINT_FIELDS)[]
            ).map((key) => (
              <div key={key}>
                <dt className="text-muted-foreground">
                  {STORY_CONSTRAINT_FIELDS[key]}
                </dt>
                <dd className="break-words whitespace-pre-wrap">
                  {requirements[key] || "未填写"}
                </dd>
              </div>
            ))}
          </dl>
          {!!tags.length && <p className="break-words">{tags.join("、")}</p>}
          {!!previewSettings.specialRequirements?.length && (
            <p className="break-words">
              表达要求预设 ·{" "}
              {previewSettings.specialRequirements
                .map((id) => WRITING_SPECIAL_REQUIREMENTS[id][0])
                .join("、")}
            </p>
          )}
          <div>
            <h4 className="font-medium">参考资料</h4>
            <p className="text-muted-foreground">
              {previewSettings.referenceIntent === "rewrite"
                ? "重写参考原稿"
                : previewSettings.referenceIntent === "continue"
                  ? "从参考原稿结尾续写"
                  : "作为参考"}
            </p>
            {references.length ? (
              <ul className="mt-1 space-y-1">
                {references.map(({ id, title, purpose, notes }) => (
                  <li key={id} className="break-words">
                    {title}
                    {purpose ? ` · ${WRITING_REFERENCE_PURPOSES[purpose]}` : ""}
                    {previewSettings.referencePrimaryId === id ? " · 主稿" : ""}
                    {notes && (
                      <p className="text-muted-foreground whitespace-pre-wrap">
                        {notes}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">未添加资料</p>
            )}
          </div>
        </section>
      )}
      <div className="flex flex-wrap gap-2">
        <WritingActionButton
          type="button"
          className={WRITING_PRIMARY}
          pending={confirming}
          pendingLabel="正在确认故事需求基准…"
          disabled={blocked || !preview || confirmed}
          onClick={() => void confirm()}
        >
          确认故事需求基准
        </WritingActionButton>
        <button
          type="button"
          className={WRITING_BUTTON}
          disabled={blocked || !confirmed}
          onClick={onOpenSkeleton}
        >
          前往骨架与人物
        </button>
      </div>
    </section>
  );
}
