"use client";

import { useEffect, useRef, useState } from "react";
import {
  bodyOffsets,
  mergeOtherScenes,
  screenplayScenes,
} from "@/lib/screenplay/scenes";
import { Lock, Unlock } from "lucide-react";
import type {
  WritingAction,
  WritingArtifactKind,
  WritingRepairSelection,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  writingRequest,
  writingUrl,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
  type WritingJobTarget,
} from "./writing-api";
import { WritingActionButton } from "./WritingActionButton";
import { WritingReviewPanel } from "./WritingReviewPanel";
import { useWritingRepairSelection } from "./useWritingRepairSelection";
import {
  currentReview,
  SKELETON_DIMENSIONS,
  STORY_DOCTOR_DIMENSIONS,
  canAdoptSkeletonRepair,
  compareSkeletonRepairReviews,
  skeletonCandidateArtifact,
  PLAN_DIMENSIONS,
  UNIT_DIMENSIONS,
} from "@/lib/screenplay/contracts";
import { WritingHistory } from "./WritingHistory";
import {
  selectedWritingModuleBuiltins,
  writingSettingsForJob,
} from "@/lib/screenplay/settings";
import { STORY_DOCTOR_SKILL } from "@/lib/screenplay/skills";
import {
  hasCurrentReview,
  isSavedWritingArtifact,
  writingReviewFollowUp,
} from "@/lib/screenplay/presentation";

export function WritingArtifactEditor({
  snapshot,
  busy: workspaceBusy,
  jobTarget,
  kind,
  unitKey,
  label,
  blockedBy,
  onContinueToPlan,
  onLocateEpisode,
  onSnapshot,
  onJob,
  onError,
  onDirtyChange,
  onSelectScene,
  onDraft,
  hasUnsaved = false,
  compact = false,
}: {
  snapshot: WritingSnapshot;
  busy: boolean;
  jobTarget: WritingJobTarget | null;
  kind: Exclude<WritingArtifactKind, "idea">;
  unitKey: string;
  label: string;
  blockedBy?: string;
  onContinueToPlan?: () => void;
  onLocateEpisode?: (episode: number) => void;
  onSnapshot: (s: WritingSnapshot) => void;
  onJob: (
    action: WritingAction,
    kind: WritingArtifactKind,
    unitKey: string,
    candidateId?: string,
    revisionIssueNumbers?: number[],
    repairBaseReviewId?: string,
    repairSelection?: WritingRepairSelection
  ) => Promise<void>;
  onError: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSelectScene?: (
    selection?: import("./ScreenplayDirectorPanel").ScriptRange
  ) => void;
  onDraft?: (draft?: string) => void;
  hasUnsaved?: boolean;
  compact?: boolean;
}) {
  const artifact = snapshot.artifacts.find(
    (a) => a.kind === kind && a.unitKey === unitKey
  );
  const [text, setText] = useState(artifact?.text ?? "");
  const [structured, setStructured] = useState(
    artifact ? JSON.stringify(artifact.content, null, 2) : "{}"
  );
  const [dirty, setDirty] = useState(false);
  const [savingAction, setSavingAction] = useState<string | null>(null);
  const saving = savingAction !== null;
  const [advanced, setAdvanced] = useState(false);
  const [candidateOpen, setCandidateOpen] = useState(false);
  const [repairPlan, setRepairPlan] = useState<{
    reviewKey: string;
    issues: number[];
  } | null>(null);
  const baseVersion = useRef(snapshot.version);
  const [editBaseVersion, setEditBaseVersion] = useState(snapshot.version);
  const dirtyRef = useRef(false);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const revision = artifact?.revisionId;
  const lastSource = useRef(artifact?.text);
  useEffect(() => {
    if (!dirtyRef.current) {
      lastSource.current = artifact?.text;
      return;
    }
    if (kind !== "script" || !artifact || !lastSource.current || !onDraft)
      return;
    if (artifact.text === lastSource.current) return;
    const merged = mergeOtherScenes(lastSource.current, text, artifact.text);
    if (merged === undefined) return;
    setText(merged);
    onDraft(merged);
    lastSource.current = artifact.text;
    baseVersion.current = snapshot.version;
    setEditBaseVersion(snapshot.version);
  }, [artifact, kind, snapshot.version, text, onDraft]);
  useEffect(() => {
    if (kind !== "script" || !artifact) return;
    const jump = () => {
      const field = textArea.current;
      const scene = Number(
        new URLSearchParams(window.location.search).get("scene")
      );
      const hit = screenplayScenes(text).find((h) => h.scene === scene);
      if (!field || !hit) return;
      field.scrollIntoView({ block: "center" });
      field.focus({ preventScroll: true });
      field.setSelectionRange(hit.start, hit.start + hit.heading.length);
      field.scrollTop = text.slice(0, hit.start).split("\n").length * 28 - 64;
      const url = new URL(window.location.href);
      url.searchParams.delete("scene");
      window.history.replaceState(null, "", url);
    };
    if (new URLSearchParams(window.location.search).has("scene")) jump();
    window.addEventListener("jump-script-scene", jump);
    return () => window.removeEventListener("jump-script-scene", jump);
  }, [kind, artifact, text]);

  useEffect(() => {
    if (!dirtyRef.current) {
      setText(artifact?.text ?? "");
      setStructured(JSON.stringify(artifact?.content ?? {}, null, 2));
      baseVersion.current = snapshot.version;
    }
  }, [revision, snapshot.version, artifact?.text, artifact?.content]);
  const activeJob =
    jobTarget?.artifactKind === kind && jobTarget.unitKey === unitKey
      ? jobTarget
      : null;
  const activeAction = activeJob?.action;
  const busy = workspaceBusy || !!snapshot.activeJob || saving;
  const missingModel = (action: WritingAction) => {
    const model = writingSettingsForJob(snapshot.settings, kind, action);
    return !model.configId || !model.modelId;
  };
  const missingReviewModel = missingModel("review");
  const missingWritingModel = missingModel(kind);
  const generationBlocked = busy || hasUnsaved || dirty;
  const hasCurrent = isSavedWritingArtifact(artifact);
  const firstDraft =
    !artifact?.revisionId &&
    (kind !== "skeleton" || !!snapshot.requirementsBaseline) &&
    (kind !== "script" ||
      snapshot.units.some(
        (unit) => unit.key === unitKey && unit.unitType === "episode"
      ));
  const draftLabel = kind === "script" ? "正文" : label;
  const hint = {
    skeleton: "写下主角、目标、阻力和结局，列出主要人物与关系。",
    plan: "按集列出事件、人物变化、伏笔和结局。解析后会同步分集。",
    outline: "写出本集开场、行动、结果和结尾悬念。",
    beats: "按顺序列出地点、人物、动作、对白意图和预计秒数。",
    script: "粘贴含本集场次、△动作和对白的正文。",
  }[kind];
  const firstDraftWaitingFor =
    artifact?.content.manualFirstDraft === true ? blockedBy : undefined;
  const [draftError, setDraftError] = useState("");
  const announceSelection = () => {
    const field = textArea.current;
    if (!field || kind !== "script" || !artifact?.revisionId || !onSelectScene)
      return;
    const value = field.value;
    const hit = screenplayScenes(value).find(
      (h) => field.selectionStart >= h.start && field.selectionEnd <= h.end
    );
    if (field.selectionStart === field.selectionEnd) return;
    if (!hit) {
      onSelectScene();
      setDraftError("请一次只选一场，或在同一场内选中几行。");
      return;
    }
    setDraftError("");
    const saved = screenplayScenes(artifact.text).find(
      (h) => h.scene === hit.scene && h.episode === hit.episode
    );
    if (!saved) return;
    const position = (offset: number) =>
      saved.start +
      value
        .slice(hit.start, offset)
        .replace(/\n/g, saved.text.includes("\r\n") ? "\r\n" : "\n").length;
    const body = bodyOffsets(saved);
    const start = Math.max(body.start, position(field.selectionStart)),
      end = Math.min(body.end, position(field.selectionEnd));
    onSelectScene({
      start: start < end ? start : body.start,
      end: start < end ? end : body.end,
      scene: hit.scene,
      episode: hit.episode,
      revisionId: artifact.revisionId,
    });
  };
  const markDirty = () => {
    if (!dirtyRef.current) {
      baseVersion.current = snapshot.version;
      setEditBaseVersion(snapshot.version);
    }
    dirtyRef.current = true;
    setDirty(true);
    onDirtyChange?.(true);
  };
  const patch = async (
    data: Record<string, unknown>,
    action: string,
    useBase = false
  ) => {
    if (!artifact && !firstDraft) return;
    setSavingAction(action);
    setDraftError("");
    try {
      const expectedVersion = useBase ? baseVersion.current : snapshot.version;
      const savingFirstDraft = firstDraft && action === "save";
      const result = await writingRequest<WritingSnapshot>(
        `${writingUrl(snapshot.id)}/${savingFirstDraft ? (kind === "script" ? "script-draft" : "artifact-draft") : "artifacts"}`,
        savingFirstDraft
          ? {
              unitKey,
              expectedVersion,
              text,
              ...(kind === "script" ? {} : { kind }),
            }
          : { artifactId: artifact?.id, expectedVersion, ...data },
        savingFirstDraft ? "POST" : "PATCH"
      );
      dirtyRef.current = false;
      onDraft?.(undefined);
      onSelectScene?.();
      setDirty(false);
      onDirtyChange?.(false);
      onSnapshot(result);
      onError("");
    } catch (e) {
      const message = e instanceof Error ? e.message : "保存未完成，输入已保留";
      if (firstDraft) setDraftError(message);
      else onError(message);
    } finally {
      setSavingAction(null);
    }
  };
  const save = async () => {
    let content: Record<string, unknown> | undefined;
    if (advanced) {
      try {
        const parsed: unknown = JSON.parse(structured);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
          throw Error();
        content = parsed as Record<string, unknown>;
      } catch {
        onError("结构化内容应为有效 JSON 对象，本地修改仍保留");
        return;
      }
    }
    await patch(
      { text, ...(content ? { content } : {}), locked: true },
      "save",
      true
    );
  };
  const pass = !!artifact && hasCurrentReview(artifact);
  const needsParse = hasCurrent && artifact?.projectionStatus === "stale";
  const generating = activeAction === kind;
  const parsing = activeAction === "parse";
  const reviewing =
    activeAction === "review" && !activeJob?.reviewCandidateRevisionId;
  const reviewStatus = artifact?.review?.status;
  const followUp = writingReviewFollowUp(artifact?.review);
  const recheckPending = followUp.label === "审核回执待复核";
  const reportId = `writing-review-${kind}-${unitKey}`;
  const skeleton = kind === "skeleton";
  const planning = kind === "plan";
  const revising = activeAction === "revise";
  const polishing = activeAction === "polish";
  const repairReviewing = reviewing && !!activeJob?.directRepair;
  const usesStoryDoctor = artifact?.review
    ? artifact.review.reviewSkill?.id === STORY_DOCTOR_SKILL.id
    : selectedWritingModuleBuiltins(
        snapshot.settings,
        "skeletonReview"
      ).includes(STORY_DOCTOR_SKILL.id) &&
      snapshot.settings.skeletonSettings?.storyDoctorEnabled !== false;
  const job = snapshot.jobs[0];
  const failedJob =
    !snapshot.activeJob &&
    job?.artifactKind === kind &&
    job.unitKey === unitKey &&
    (job.status === "FAILED" ||
      job.status === "FAILED_CONTENT" ||
      job.status === "UNKNOWN" ||
      (job.directRepair && job.status === "CONFLICT"))
      ? job
      : undefined;
  const latestReviewFailed =
    failedJob?.action === "review" && !failedJob.reviewCandidateRevisionId;
  const unknownCall = snapshot.jobs.some((item) => item.status === "UNKNOWN");
  const reviseButtonId = `${reportId}-revise`;
  const selectedButtonId = `${reportId}-revise-selected`;
  const repairUnavailable =
    generationBlocked ||
    missingReviewModel ||
    missingModel("revise") ||
    !!artifact?.locked ||
    needsParse ||
    unknownCall;
  const {
    reviewKey,
    revisionIssues,
    authorChoices,
    authorSelection,
    hasSelectable,
    request: selectedRepair,
    selection,
  } = useWritingRepairSelection(
    artifact,
    repairUnavailable,
    reviseButtonId,
    selectedButtonId
  );
  const automaticRevision = revisionIssues.some((issue) => issue.actionable);
  const revisionBlocked = !automaticRevision && !authorChoices.length;
  const supportsRepairPlan =
    skeleton && !!artifact?.review?.id && !!artifact.review.quality;
  const repairPlanIssues = revisionIssues.filter(
    (issue) => issue.actionable || authorSelection.includes(issue.number)
  );
  const showRepairPlan =
    supportsRepairPlan &&
    repairPlan?.reviewKey === reviewKey &&
    repairPlan.issues.join() ===
      repairPlanIssues.map((issue) => issue.number).join();
  const candidateDetails = artifact?.candidate?.skeletonRevision;
  const plannedCandidate = candidateDetails?.plannedRepair
    ? artifact?.candidate
    : undefined;
  const reviewedCandidate = plannedCandidate
    ? skeletonCandidateArtifact(artifact)
    : undefined;
  const candidateReport = reviewedCandidate?.review;
  const candidateReviewRunning =
    !!plannedCandidate &&
    activeJob?.reviewCandidateRevisionId === plannedCandidate.revisionId;
  const scoreComparison = candidateReport
    ? compareSkeletonRepairReviews(artifact?.review, candidateReport)
    : [];
  const canAdopt = !!candidateReport && canAdoptSkeletonRepair(candidateReport);
  const repairDisabled =
    repairUnavailable ||
    revisionBlocked ||
    (!automaticRevision && !authorSelection.length);
  const selectedRepairRunning =
    !!activeJob?.repairSelection &&
    (revising || repairReviewing || candidateReviewRunning);
  const revise = () => {
    if (supportsRepairPlan) {
      setRepairPlan({
        reviewKey,
        issues: repairPlanIssues.map((issue) => issue.number),
      });
      return;
    }
    void onJob(
      "revise",
      kind,
      unitKey,
      undefined,
      authorSelection.length ? authorSelection : undefined
    );
  };
  let statusText: string | undefined;
  if (saving) statusText = "正在保存修改…";
  else if (generating)
    statusText = `正在生成${label}，结果保存后会显示在这里。`;
  else if (polishing) statusText = "正在润色台词，完成后将更新当前剧本。";
  else if (parsing) statusText = "正在解析已保存的原稿…";
  else if (repairReviewing)
    statusText = `${label}已保存，正在审核修复后的版本。`;
  else if (candidateReviewRunning) statusText = "修复候选已保存，正在复审。";
  else if (revising)
    statusText = activeJob?.plannedRepair
      ? "正在生成修复候选，完成后自动复审。"
      : `正在按审核意见修复${label}，保存后会自动审核。`;
  else if (reviewing) statusText = "正在审核当前版本。离开页面后审核会继续。";
  else if (dirty) statusText = "保存修改后可继续解析和审核。";
  else if (hasUnsaved) statusText = "请先保存本页其他修改。";
  else if (workspaceBusy || snapshot.activeJob)
    statusText = "本作品有其他操作正在进行。";
  else if (needsParse)
    statusText =
      kind === "plan" && artifact?.locked
        ? "全局规划已锁定，请重新解析原稿后审核当前版本，核对关联剧情。"
        : "原稿已保存。重新解析后可审核当前版本。";
  let reviewText: string | undefined;
  if (hasCurrent && artifact) {
    if (latestReviewFailed)
      reviewText = "本次审核未完成，请核对状态后重新审核。";
    else if (pass) reviewText = "当前版本审核通过。";
    else if (artifact.stale || reviewStatus === "stale")
      reviewText = "当前稿需要重新审核。";
    else if (reviewStatus === "needs_review")
      reviewText =
        recheckPending || followUp.onlyOperationalFollowUps
          ? (followUp.label ?? "正文审核已保存，待核验。")
          : "当前版本审核已完成，需修订。";
    else if (reviewStatus === "unknown") reviewText = "审核结果待核对。";
    else reviewText = "当前版本待审核。";
  }
  const editorField = (
    <label className="block text-sm">
      {label}编辑区
      <textarea
        ref={textArea}
        aria-label={`${label}编辑区`}
        className={`${WRITING_INPUT} mt-2 min-h-72 font-mono leading-7`}
        value={text}
        readOnly={saving}
        onSelect={announceSelection}
        onMouseUp={announceSelection}
        onKeyUp={announceSelection}
        onChange={(e) => {
          markDirty();
          onDraft?.(e.target.value);
          onSelectScene?.();
          setText(e.target.value);
        }}
        spellCheck={false}
      />
    </label>
  );
  if (compact && hasCurrent && artifact) {
    return (
      <section aria-label={label} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-medium">剧本正文 · 第 {artifact.version} 版</h2>
          {dirty && (
            <WritingActionButton
              className={WRITING_BUTTON}
              pending={savingAction === "save"}
              pendingLabel="正在保存正文…"
              disabled={
                busy || !text.trim() || editBaseVersion !== snapshot.version
              }
              onClick={() => void save()}
            >
              保存并锁定
            </WritingActionButton>
          )}
        </div>
        {dirty && editBaseVersion !== snapshot.version && (
          <p role="alert" className="text-sm text-amber-600">
            服务器已有较新版本。请复制本地输入，重新读取后再修改。
          </p>
        )}
        {dirty && !text.trim() && (
          <p role="alert">正文不能为空，请先填写正文。</p>
        )}
        {editorField}
        {draftError && <p role="alert">{draftError}</p>}
        <p className="text-muted-foreground text-xs leading-relaxed">
          {artifact.locked ? "当前稿已锁定。" : "手动保存会锁定当前稿。"}
          在「高级」里可审核、润色和对比版本。
        </p>
      </section>
    );
  }
  return (
    <section className="space-y-4" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">{label}</h2>
          {artifact && hasCurrent ? (
            <p className="text-muted-foreground mt-1 text-xs">
              版本 {artifact.version} ·{" "}
              {dirty
                ? "尚未保存"
                : `已保存${new Date(snapshot.updatedAt).toLocaleTimeString("zh-CN")}`}{" "}
              ·{" "}
              {artifact.locked
                ? "本对象已人工锁定"
                : "允许 AI 在授权范围内完善"}
            </p>
          ) : artifact?.candidate || artifact?.skeletonCandidates?.length ? (
            <p className="text-muted-foreground mt-1 text-xs">
              仅有候选，当前正文尚未保存。
            </p>
          ) : null}
        </div>
        <div
          role="group"
          aria-label={`${label}操作`}
          className="flex flex-wrap gap-2"
        >
          {artifact && !firstDraft && (
            <WritingActionButton
              className={WRITING_PRIMARY}
              pending={savingAction === "save"}
              pendingLabel="保存中…"
              disabled={!dirty || busy}
              onClick={() => void save()}
            >
              保存并锁定
            </WritingActionButton>
          )}
          {kind !== "skeleton" && !hasCurrent && (
            <WritingActionButton
              pending={generating}
              pendingLabel={`生成${label}中…`}
              className={WRITING_PRIMARY}
              disabled={
                generationBlocked ||
                missingWritingModel ||
                artifact?.locked ||
                !!blockedBy
              }
              onClick={() => void onJob(kind, kind, unitKey)}
            >
              {hasCurrent ? "重新生成" : "生成"}
              {label}
            </WritingActionButton>
          )}
          {artifact && hasCurrent && (
            <>
              {needsParse && (
                <WritingActionButton
                  pending={parsing}
                  pendingLabel="解析中…"
                  className={WRITING_BUTTON}
                  disabled={
                    generationBlocked ||
                    missingModel("parse") ||
                    !!firstDraftWaitingFor
                  }
                  onClick={() => void onJob("parse", kind, unitKey)}
                >
                  {parsing ? "解析中…" : "重新解析原稿"}
                </WritingActionButton>
              )}
              {kind === "script" && (
                <WritingActionButton
                  pending={polishing}
                  pendingLabel="台词润色中…"
                  className={WRITING_BUTTON}
                  disabled={generationBlocked || artifact.locked}
                  title={
                    artifact.locked ? "此对象已锁定，请先解锁再润色" : undefined
                  }
                  onClick={() => void onJob("polish", kind, unitKey)}
                >
                  台词润色
                </WritingActionButton>
              )}
            </>
          )}
        </div>
      </div>
      {kind !== "skeleton" && needsParse && missingModel("parse") && (
        <p className="text-muted-foreground text-xs">
          {planning
            ? "请先在上方保存规划模型，再解析原稿。"
            : "请先保存文字 AI 模型，再解析原稿。"}
        </p>
      )}
      {kind === "skeleton" && needsParse && missingModel("parse") && (
        <p className="text-muted-foreground text-xs">
          解析原稿前，请在故事与需求中保存文字 AI 模型。
        </p>
      )}
      {planning && !hasCurrent && missingWritingModel && (
        <p className="text-muted-foreground text-xs">
          请在上方选择并保存规划模型。
        </p>
      )}
      {!hasCurrent && blockedBy && (
        <p className="text-sm text-amber-200">
          请先完成「{blockedBy}」的当前版本审核。
        </p>
      )}
      {!hasCurrent && failedJob && (
        <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">
          {failedJob.error || "上次操作未完成，请重试生成。"}
        </p>
      )}
      {firstDraft && (
        <div className="space-y-2">
          <label className="block text-sm">
            {kind === "script" ? "本集正文首稿" : `${draftLabel}首稿`}
            <textarea
              className={`${WRITING_INPUT} mt-2 min-h-44 font-mono leading-7`}
              disabled={saving}
              placeholder={hint}
              maxLength={kind === "script" ? 20000 : 100000}
              onChange={(event) => {
                markDirty();
                setText(event.target.value);
              }}
              spellCheck={false}
              value={text}
            />
          </label>
          <p className="text-muted-foreground text-xs">
            保存后锁定原稿，不调用模型。需要解析和审核时可单独发起。
          </p>
          {dirty && editBaseVersion !== snapshot.version && (
            <p className="text-sm text-amber-200">
              服务器已有较新版本。请复制本地输入，再重新载入。
            </p>
          )}
          <WritingActionButton
            className={WRITING_PRIMARY}
            disabled={
              busy ||
              !text.trim() ||
              (dirty && editBaseVersion !== snapshot.version)
            }
            onClick={() => void patch({}, "save", true)}
            pending={savingAction === "save"}
            pendingLabel={`保存${draftLabel}首稿中…`}
          >
            保存{draftLabel}首稿
          </WritingActionButton>
          {draftError && (
            <p role="alert" className="text-destructive text-sm">
              <span>{draftError}</span>。已保留输入，可重试。
            </p>
          )}
        </div>
      )}
      {firstDraftWaitingFor && !dirty && (
        <p className="text-sm text-amber-200">
          {draftLabel}首稿已保存。完成「{firstDraftWaitingFor}
          」当前版本审核后可解析。
        </p>
      )}
      {artifact ? (
        <>
          {hasCurrent && artifact.stale && (
            <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">
              上游设定已更新，本稿仍保留；相关审核需要重新完成。
            </p>
          )}
          {dirty && editBaseVersion !== snapshot.version && (
            <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">
              服务器已有较新版本；当前输入仍保留。保存冲突时可先复制文本，再重新载入。
            </p>
          )}
          {!firstDraft && editorField}
          {!firstDraft && (
            <>
              {" "}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-muted-foreground text-xs">
                  {text.length.toLocaleString()} 字符 ·
                  人工修改保存后会锁定当前稿
                </p>
                <div className="flex gap-2">
                  <button
                    className={WRITING_BUTTON}
                    disabled={saving}
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(text)
                        .catch(() => onError("复制失败，请在编辑区手动复制"));
                    }}
                  >
                    复制正文
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {!(planning && hasCurrent && artifact.locked) && (
                  <WritingActionButton
                    pending={savingAction === "lock"}
                    pendingLabel={artifact.locked ? "解锁中…" : "锁定中…"}
                    className={`${WRITING_BUTTON} flex items-center gap-1`}
                    disabled={busy || dirty}
                    onClick={() =>
                      void patch({ locked: !artifact.locked }, "lock")
                    }
                  >
                    {artifact.locked ? (
                      <Unlock size={14} />
                    ) : (
                      <Lock size={14} />
                    )}{" "}
                    {artifact.locked ? "解锁此对象" : "锁定此对象"}
                  </WritingActionButton>
                )}
                {(kind === "skeleton" ||
                  kind === "plan" ||
                  kind === "script") && (
                  <WritingActionButton
                    pending={savingAction === "confirm"}
                    pendingLabel={
                      artifact.confirmed ? "撤回确认中…" : `确认${label}中…`
                    }
                    className={WRITING_BUTTON}
                    disabled={
                      busy ||
                      dirty ||
                      (!artifact.confirmed && !currentReview(artifact))
                    }
                    onClick={() => {
                      const confirmed = !artifact.confirmed;
                      void patch(
                        {
                          confirmed,
                          ...(confirmed && kind !== "script"
                            ? { locked: true }
                            : {}),
                        },
                        "confirm"
                      );
                    }}
                  >
                    {artifact.confirmed
                      ? "撤回人工确认"
                      : kind === "script"
                        ? "确认当前脚本"
                        : `确认并锁定${label}`}
                  </WritingActionButton>
                )}
                <button
                  className={WRITING_BUTTON}
                  disabled={saving}
                  onClick={() => setAdvanced(!advanced)}
                >
                  {advanced ? "收起结构化编辑" : "结构化内容"}
                </button>
              </div>
              {advanced && (
                <label className="block text-xs">
                  结构化内容（修改后需重新核对）
                  <textarea
                    aria-label={`${label}结构化内容`}
                    className={`${WRITING_INPUT} mt-2 min-h-64 font-mono text-xs`}
                    value={structured}
                    onChange={(e) => {
                      markDirty();
                      setStructured(e.target.value);
                    }}
                  />
                </label>
              )}
            </>
          )}
          {!!artifact.skeletonCandidates?.length && (
            <section
              aria-label="骨架候选方案"
              className="border-primary/30 space-y-3 rounded-xl border p-4"
            >
              <h3 className="font-medium">骨架候选方案</h3>
              <p className="text-muted-foreground text-xs">
                选定一套后，以该方案启动独立审核。
                {artifact.locked && " 当前稿已人工锁定，采用前需解锁。"}
              </p>
              <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                {artifact.skeletonCandidates.map((option) => (
                  <div
                    key={option.revisionId}
                    className="border-border min-w-0 space-y-2 rounded-lg border p-3"
                  >
                    <details>
                      <summary className="cursor-pointer text-sm font-medium">
                        方案 {option.option}
                        {typeof option.content.title === "string" &&
                          ` · ${option.content.title}`}
                      </summary>
                      <pre className="bg-background mt-2 max-h-80 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
                        {option.text}
                      </pre>
                    </details>
                    {typeof option.content.logline === "string" && (
                      <p className="text-muted-foreground text-xs break-words">
                        {option.content.logline}
                      </p>
                    )}
                    <WritingActionButton
                      pending={savingAction === option.revisionId}
                      pendingLabel={`采用方案 ${option.option} 中…`}
                      className={WRITING_PRIMARY}
                      disabled={
                        generationBlocked || artifact.locked || option.stale
                      }
                      onClick={() =>
                        void patch(
                          {
                            applyCandidateRevisionId: option.revisionId,
                          },
                          option.revisionId
                        )
                      }
                    >
                      采用方案 {option.option}
                    </WritingActionButton>
                    {option.stale && (
                      <p className="text-muted-foreground text-xs">
                        需求或资料已更新，请重新生成方案。
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
          {!skeleton && !hasCurrent && artifact.candidate && (
            <div className="border-primary/30 space-y-3 rounded-xl border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">生成结果已保留</p>
                <button
                  className={WRITING_BUTTON}
                  onClick={() => setCandidateOpen(!candidateOpen)}
                >
                  {candidateOpen ? "收起候选" : "对比修改候选"}
                </button>
              </div>
              {candidateOpen && (
                <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                  <div>
                    <p className="mb-2 text-xs">当前稿</p>
                    <pre className="bg-background max-h-96 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
                      {artifact.text}
                    </pre>
                  </div>
                  <div>
                    <p className="mb-2 text-xs">修订候选</p>
                    <pre className="bg-background max-h-96 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
                      {artifact.candidate.text ||
                        JSON.stringify(artifact.candidate.content, null, 2)}
                    </pre>
                  </div>
                </div>
              )}
              {artifact.candidate.content.rejectedDraft === true ||
              artifact.candidate.content.rejectedSkeletonAlternatives ===
                true ||
              artifact.candidate.content.rejectedSkeletonRevision === true ? (
                <p className="text-muted-foreground text-xs">
                  校验未通过。请核对原始返回或审核意见后重试。
                </p>
              ) : (
                <WritingActionButton
                  pending={savingAction === artifact.candidate?.revisionId}
                  pendingLabel="应用候选中…"
                  className={WRITING_PRIMARY}
                  disabled={generationBlocked || artifact.locked}
                  onClick={() =>
                    void patch(
                      {
                        applyCandidateRevisionId:
                          artifact.candidate!.revisionId,
                      },
                      artifact.candidate!.revisionId
                    )
                  }
                >
                  应用候选版本
                </WritingActionButton>
              )}
              {artifact.locked && (
                <p className="text-muted-foreground text-xs">
                  请先明确解锁，再应用候选；旧稿会保留在版本记录中。
                </p>
              )}
            </div>
          )}
          {hasCurrent && (
            <WritingReviewPanel
              id={reportId}
              artifact={artifact}
              label="十维自检"
              reviewDimensions={
                skeleton
                  ? usesStoryDoctor
                    ? STORY_DOCTOR_DIMENSIONS
                    : SKELETON_DIMENSIONS
                  : planning
                    ? PLAN_DIMENSIONS
                    : UNIT_DIMENSIONS
              }
              latestFailed={latestReviewFailed}
              revisionSelection={artifact.locked ? undefined : selection}
              onLocateEpisode={onLocateEpisode}
              onLocate={(evidence) => {
                const field = textArea.current;
                const index = text.indexOf(evidence);
                if (!field || index < 0) {
                  onError("当前编辑稿已改动，找不到这条审核引用。");
                  return;
                }
                field.scrollIntoView({ block: "center" });
                field.focus({ preventScroll: true });
                field.setSelectionRange(index, index + evidence.length);
              }}
            />
          )}
          {!skeleton && (!hasCurrent || !statusText) && (
            <p role="status" className="text-muted-foreground text-sm">
              {statusText ?? reviewText}
            </p>
          )}
          {hasCurrent && (
            <div className="space-y-2">
              <div
                className="grid gap-2 sm:flex sm:flex-wrap"
                role="group"
                aria-label={skeleton ? "骨架审核与修复" : `${label}审核与修复`}
              >
                <WritingActionButton
                  pending={reviewing && !repairReviewing}
                  pendingLabel="审核中…"
                  className={WRITING_BUTTON}
                  disabled={
                    generationBlocked ||
                    missingReviewModel ||
                    needsParse ||
                    unknownCall
                  }
                  onClick={() => void onJob("review", kind, unitKey)}
                >
                  {artifact.review ? "重新审核" : "审核当前版本"}
                </WritingActionButton>
                <WritingActionButton
                  id={reviseButtonId}
                  pending={
                    (revising || repairReviewing) && !selectedRepairRunning
                  }
                  pendingLabel={
                    repairReviewing
                      ? "自动审核中…"
                      : skeleton
                        ? "修复骨架中…"
                        : "修复当前稿中…"
                  }
                  className={WRITING_PRIMARY}
                  disabled={repairDisabled}
                  onClick={revise}
                >
                  {supportsRepairPlan ? "查看修复方案" : "按审核修复"}
                </WritingActionButton>
                {planning && artifact.locked && (
                  <WritingActionButton
                    pending={savingAction === "lock"}
                    pendingLabel="正在解锁全剧规划…"
                    className={WRITING_BUTTON}
                    disabled={generationBlocked}
                    onClick={() => void patch({ locked: false }, "lock")}
                  >
                    解锁全剧规划
                  </WritingActionButton>
                )}
                {(hasSelectable || selectedRepairRunning) && (
                  <WritingActionButton
                    id={selectedButtonId}
                    pending={selectedRepairRunning}
                    pendingLabel={
                      repairReviewing || candidateReviewRunning
                        ? "正在复审选中问题的修复…"
                        : "正在修复选中问题…"
                    }
                    className={WRITING_BUTTON}
                    disabled={repairUnavailable || !selectedRepair}
                    onClick={() =>
                      selectedRepair &&
                      void onJob(
                        "revise",
                        kind,
                        unitKey,
                        undefined,
                        undefined,
                        supportsRepairPlan
                          ? selectedRepair.reviewId
                          : undefined,
                        selectedRepair
                      )
                    }
                  >
                    仅修复选中问题
                  </WritingActionButton>
                )}
              </div>
              <p role="status" className="text-muted-foreground text-sm">
                {statusText ??
                  (missingReviewModel
                    ? planning
                      ? "请在上方选择并保存规划模型。"
                      : skeleton
                        ? "请在上方选择并保存骨架审核模型。"
                        : "请在故事与需求选择并保存文字 AI 模型。"
                    : artifact.locked
                      ? "当前稿已锁定。可审核稿件，解锁后可修复。"
                      : artifact.stale || reviewStatus === "stale"
                        ? "请重新审核当前版本后再修复。"
                        : selection?.selected.length
                          ? `已选 ${selection.selected.length} 项，修复后会自动审核。`
                          : hasSelectable ||
                              (authorChoices.length && !automaticRevision)
                            ? "展开十维评分，勾选需要修复的问题。"
                            : recheckPending ||
                                followUp.onlyOperationalFollowUps
                              ? followUp.description
                              : pass && revisionBlocked
                                ? "当前版本审核通过，暂无可自动修复的问题。"
                                : reviewText)}
              </p>
              {showRepairPlan && (
                <section
                  aria-label="骨架修复方案"
                  className="border-border space-y-3 rounded-xl border p-4"
                >
                  <h3 className="font-medium">骨架修复方案</h3>
                  <ol className="space-y-3 text-sm">
                    {repairPlanIssues.map((issue) => (
                      <li key={issue.number} className="space-y-1">
                        <p className="font-medium">
                          {issue.location} · {issue.message}
                        </p>
                        <p>{issue.proposedChange}</p>
                        <p className="text-muted-foreground text-xs">
                          {issue.episodes?.length
                            ? `复核关联集 ${issue.episodes.join("、")}`
                            : "复核相关叙事节点"}
                          {issue.impact ? ` · ${issue.impact}` : ""}
                        </p>
                        {issue.evidence && (
                          <blockquote className="text-muted-foreground border-l pl-2 text-xs">
                            {issue.evidence}
                          </blockquote>
                        )}
                      </li>
                    ))}
                  </ol>
                  <WritingActionButton
                    className={WRITING_PRIMARY}
                    pending={
                      revising &&
                      !!activeJob?.plannedRepair &&
                      !selectedRepairRunning
                    }
                    pendingLabel="生成修复候选中…"
                    disabled={repairDisabled}
                    onClick={() =>
                      void onJob(
                        "revise",
                        kind,
                        unitKey,
                        undefined,
                        authorSelection.length ? authorSelection : undefined,
                        artifact.review?.id
                      )
                    }
                  >
                    生成修复候选
                  </WritingActionButton>
                </section>
              )}
              {plannedCandidate && candidateDetails && (
                <section
                  aria-label="骨架修复候选"
                  className="border-border space-y-3 rounded-xl border p-4"
                >
                  <h3 className="font-medium">骨架修复候选</h3>
                  <p role="status" className="text-muted-foreground text-sm">
                    {candidateDetails.stale
                      ? "原稿或审核已更新，请重新生成候选。"
                      : candidateReviewRunning
                        ? "正在复审候选，结果会保存在这里。"
                        : !candidateReport
                          ? "候选待复审。"
                          : canAdopt
                            ? "复审通过，可采用候选。"
                            : "复审仍有待处理事项，请展开候选复审报告核对。"}
                  </p>
                  <details>
                    <summary className="cursor-pointer text-sm">
                      修改前后对比
                    </summary>
                    <ol className="mt-2 space-y-3">
                      {candidateDetails.changes.map((change, index) => (
                        <li className="space-y-1 text-sm" key={index}>
                          <p className="font-medium">
                            {candidateDetails.issueLocations?.[change.issue] ??
                              `问题 ${change.issue}`}
                          </p>
                          <p>{change.reason}</p>
                          <dl className="grid min-w-0 gap-2 break-words whitespace-pre-wrap sm:grid-cols-2">
                            <div>
                              <dt className="text-muted-foreground text-xs">
                                改前
                              </dt>
                              <dd>{change.before}</dd>
                            </div>
                            <div>
                              <dt className="text-muted-foreground text-xs">
                                改后
                              </dt>
                              <dd>{change.after}</dd>
                            </div>
                          </dl>
                        </li>
                      ))}
                    </ol>
                    {!!candidateDetails.pending.length && (
                      <ul className="text-muted-foreground mt-3 space-y-1 text-xs">
                        {candidateDetails.pending.map((item, index) => (
                          <li key={index}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </details>
                  {!!scoreComparison.length && (
                    <table className="w-full text-left text-sm">
                      <caption className="pb-2 text-left font-medium">
                        十维复审评分对比
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">维度</th>
                          <th scope="col">原稿</th>
                          <th scope="col">候选</th>
                        </tr>
                      </thead>
                      <tbody>
                        {scoreComparison.map((score) => (
                          <tr
                            key={score.key}
                            className={
                              score.decreased ? "text-amber-500" : undefined
                            }
                          >
                            <th scope="row" className="py-1 font-normal">
                              {score.label}
                              {score.decreased && " · 下降"}
                            </th>
                            <td>{score.before ?? "—"}</td>
                            <td>
                              {score.after ??
                                (candidateReport?.dimensions.some(
                                  (item) =>
                                    item.key === score.key &&
                                    (item.status === "not_applicable" ||
                                      item.status === "NOT_APPLICABLE")
                                )
                                  ? "不适用"
                                  : "这次没评")}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {reviewedCandidate && candidateReport && (
                    <details>
                      <summary className="cursor-pointer text-sm">
                        候选复审报告
                      </summary>
                      <WritingReviewPanel
                        artifact={reviewedCandidate}
                        label="候选复审报告"
                      />
                    </details>
                  )}
                  {reviewedCandidate && !canAdopt && (
                    <WritingActionButton
                      className={WRITING_BUTTON}
                      pending={candidateReviewRunning}
                      pendingLabel="复审候选中…"
                      disabled={
                        generationBlocked || missingReviewModel || unknownCall
                      }
                      onClick={() =>
                        void onJob(
                          "review",
                          kind,
                          unitKey,
                          plannedCandidate.revisionId
                        )
                      }
                    >
                      复审修复候选
                    </WritingActionButton>
                  )}
                  <WritingActionButton
                    className={WRITING_PRIMARY}
                    pending={savingAction === plannedCandidate.revisionId}
                    pendingLabel="采用候选中…"
                    disabled={generationBlocked || artifact.locked || !canAdopt}
                    onClick={() =>
                      void patch(
                        {
                          applyCandidateRevisionId: plannedCandidate.revisionId,
                        },
                        plannedCandidate.revisionId
                      )
                    }
                  >
                    采用已复审候选
                  </WritingActionButton>
                </section>
              )}
              {failedJob && (
                <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">
                  {failedJob.error || "上次操作未完成，已保存内容保留。"}
                  {failedJob.status !== "UNKNOWN" &&
                    (failedJob.action === "review"
                      ? " 可审核当前版本。"
                      : " 可核对当前审核意见后重试修复。")}
                </p>
              )}
              {unknownCall && (
                <a
                  href="#writing-unknown"
                  className="text-primary text-sm underline"
                >
                  核对上次调用后继续
                </a>
              )}
              {onContinueToPlan && (
                <button
                  type="button"
                  className={WRITING_BUTTON}
                  disabled={generationBlocked}
                  onClick={onContinueToPlan}
                >
                  使用当前骨架，继续全剧规划
                </button>
              )}
            </div>
          )}
          <WritingHistory
            snapshot={snapshot}
            artifact={artifact}
            label={label}
            blocked={generationBlocked}
            onSnapshot={onSnapshot}
            onError={onError}
          />
        </>
      ) : firstDraft ? null : (
        <div className="border-border text-muted-foreground rounded-xl border border-dashed p-8 text-center text-sm">
          尚未生成{label}。生成结果会保存为独立版本，可随时回来继续。
        </div>
      )}
    </section>
  );
}
