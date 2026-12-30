"use client";

import { timingLabel } from "@/lib/creation-duration";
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
  const specification = requirements.specification;
  const populatedFields = Object.entries({
    ...requirements.brief,
    ...Object.fromEntries(
      (
        Object.keys(
          STORY_CONSTRAINT_FIELDS
        ) as (keyof typeof STORY_CONSTRAINT_FIELDS)[]
      ).map((key) => [key, requirements[key]])
    ),
    endingDirection:
      requirements.ending.status === "decided"
        ? requirements.ending.direction
        : undefined,
  }).filter(([, value]) => value?.trim());
  const fieldLabels = { ...STORY_BRIEF_FIELDS, ...STORY_CONSTRAINT_FIELDS };
  const references = confirmed
    ? (baseline.references ?? [])
    : snapshot.references.filter(({ id }) =>
        settings.referenceIds.includes(id)
      );
  const tags = resolveWritingTagLabels(requirements.tags);
  const creativeChecks = [
    ["开场处境", requirements.brief.protagonistSituation],
    ["主角目标", requirements.brief.protagonistGoal],
    ["核心矛盾", requirements.brief.coreConflict],
    ["对立力量", requirements.brief.opposingForce],
    [
      "结尾动作",
      requirements.ending.status === "decided"
        ? requirements.ending.direction
        : "",
    ],
  ] as const;
  const missingCreativeChecks = creativeChecks.filter(
    ([, value]) => !value?.trim()
  );
  let confirmationHint = "审核当前版本，通过后可确认基线。";
  if (dirty) confirmationHint = "请先保存故事需求，再审核当前版本。";
  else if (confirmed)
    confirmationHint = `当前基准已确认 · 修订 ${idea?.revisionNumber ?? baseline.revisionId.slice(0, 8)}`;
  else if (preview)
    confirmationHint = "当前版本已通过审核。请核对基线预览并确认。";
  else if (!settings.requirements.trim())
    confirmationHint = "请先填写并保存故事梗概。";
  else if (!settings.configId || !settings.modelId)
    confirmationHint = "请在高级生产设置中选择并保存文字 AI 模型，再审核。";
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
        {confirmationHint}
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
              {specificationLabel({ ...settings, specification })}
              {specification.medium === "short_drama" &&
                ` · 单集 ${timingLabel(specification)}`}
              {` · ${previewSettings.wordsPerUnit} 字/单元`}
            </p>
          </div>
          <p className="break-words whitespace-pre-wrap">
            {confirmed ? baseline.requirements : settings.requirements}
          </p>
          {populatedFields.length > 0 && (
            <dl className="grid gap-3 sm:grid-cols-2">
              {populatedFields.map(([key, value]) => (
                <div key={key}>
                  <dt className="text-muted-foreground">
                    {fieldLabels[key as keyof typeof fieldLabels]}
                  </dt>
                  <dd className="break-words whitespace-pre-wrap">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {!!tags.length && <p className="break-words">{tags.join("、")}</p>}
          {!!previewSettings.specialRequirements?.length && (
            <p className="break-words">
              表达要求预设 ·{" "}
              {previewSettings.specialRequirements
                .map((id) => WRITING_SPECIAL_REQUIREMENTS[id][0])
                .join("、")}
            </p>
          )}
          <section
            aria-label="创作目标自检"
            className="border-border space-y-2 rounded-lg border p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-medium">创作目标自检</h4>
              <span className="text-muted-foreground text-xs">
                {missingCreativeChecks.length
                  ? `还缺 ${missingCreativeChecks.length} 项关键信息`
                  : "核心冲突、目标和结尾已具备"}
              </span>
            </div>
            <p className="text-muted-foreground text-xs">
              写作前先核对人物要什么、谁在阻止，以及开场问题怎样在结尾兑现。缺项会在审核前提示，不会替作者猜定剧情。
            </p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {creativeChecks.map(([name, value]) => (
                <li
                  key={name}
                  className={`rounded-md border px-2 py-1.5 text-xs ${value?.trim() ? "border-emerald-500/40" : "border-amber-500/50"}`}
                >
                  <span className="font-medium">{name}</span>
                  <span className="text-muted-foreground ml-2">
                    {value?.trim() || "待补充"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          {references.length > 0 && (
            <div>
              <h4 className="font-medium">参考资料</h4>
              <p className="text-muted-foreground">
                {previewSettings.referenceIntent === "rewrite"
                  ? "重写参考原稿"
                  : previewSettings.referenceIntent === "continue"
                    ? "从参考原稿结尾续写"
                    : "作为参考"}
              </p>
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
            </div>
          )}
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
