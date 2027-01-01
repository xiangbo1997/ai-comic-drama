"use client";
import {
  ScreenplayDirectorPanel,
  type ScriptRange,
} from "./ScreenplayDirectorPanel";

import {
  creationRequirementsStep,
  creationStepLink,
} from "@/lib/screenplay/creation-requirements";
import { timingLabel } from "@/lib/creation-duration";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FullScriptReader } from "./FullScriptReader";
import { WritingHistory } from "./WritingHistory";
import { WritingFactLedger } from "./WritingFactLedger";
import { WritingPlanDeviations } from "./WritingPlanDeviations";
import { WritingRepairBatch } from "./WritingRepairBatch";
import { useWritingRepairSelection } from "./useWritingRepairSelection";
import {
  WritingRequirementsPanel,
  WritingRequirementsSuggestions,
} from "./WritingRequirementsPanel";
import { readWritingDraft, storeWritingDraft } from "./writing-draft-storage";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  STORY_BRIEF_FIELDS,
  STORY_CONSTRAINT_FIELDS,
  upgradeWritingRequirements,
  writingBaselineSettings,
} from "@/lib/screenplay/story-requirements";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Loader2,
  Pause,
  Play,
  BookOpen,
  Download,
} from "lucide-react";
import type {
  WritingAction,
  WritingArtifactKind,
  WritingAuthorSnapshot,
  WritingRepairSelection,
  WritingSettings,
  WritingSnapshot,
  WritingRunScope,
} from "@/lib/screenplay/types";
import {
  nextWritingStep,
  scriptStatus,
  writingProgress,
  writingUpstreamKinds,
  writingUpstreamReady,
  currentReview,
} from "@/lib/screenplay/contracts";
import {
  estimateWritingCalls,
  creationAgentProgress,
  hasCurrentReview,
  isSavedWritingArtifact,
  MAX_WRITING_CALLS,
  writingJobStage,
  writingPartProgress,
  writingQualityOverview,
  writingUpstreamBlockReason,
} from "@/lib/screenplay/presentation";
import {
  WritingSettingsForm,
  writingRequirementsFieldId,
} from "./WritingSettingsForm";
import { writingTagSelectionError } from "@/lib/screenplay/tags";
import { WritingStageSettings } from "./WritingStageSettings";
import { writingSettingsForJob } from "@/lib/screenplay/settings";
import { WritingAuthors } from "./WritingAuthors";
import { WritingReferences } from "./WritingReferences";
import { EpisodeProductionPanel } from "./EpisodeProductionPanel";
import { WritingArtifactEditor } from "./WritingArtifactEditor";
import { SingleEpisodeProgress } from "./SingleEpisodeProgress";
import { WritingStopNotice } from "./WritingStopNotice";
import { WritingActionButton } from "./WritingActionButton";
import { WritingReviewPanel } from "./WritingReviewPanel";
import {
  currentDramaticBeat,
  formatDramaticBeat,
} from "@/lib/screenplay/dramatic-beat";
import { WritingStoryCanvas } from "./WritingStoryCanvas";
import {
  writingRequest,
  writingUrl,
  unitLabel,
  snapshotProgress,
  specificationLabel,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
  type WritingJobTarget,
} from "./writing-api";

const STAGES = [
  "故事需求",
  "骨架与人物",
  "全剧规划",
  "分集写作",
  "审阅与下载",
] as const;
const STAGE_KEYS = [
  "requirements",
  "skeleton",
  "plan",
  "script",
  "review",
] as const;
const SINGLE_STAGES = [
  { stage: 0, label: "故事" },
  { stage: 3, label: "剧本" },
  { stage: 4, label: "下载" },
];
const JOB_ACTIONS: Record<WritingAction | "idea", string> = {
  idea: "故事创意",
  skeleton: "故事骨架",
  plan: "全剧规划",
  outline: "单元大纲",
  beats: "节拍毛坯",
  script: "传统剧本",
  review: "独立文字审核",
  revise: "按审核修复",
  polish: "台词润色",
  parse: "解析人工稿",
  final_review: "全剧十维终审",
  analyze_requirements: "AI 完善创意",
  inspect_requirements: "AI 分析创意",
};
const STATUS_LABELS: Record<string, string> = {
  idle: "草稿已保存",
  running: "后台写作中",
  queued: "正在排队",
  pause_requested: "已请求暂停，当前调用结束后停止推进",
  paused: "已暂停，可从保存处继续",
  needs_review: "有待审阅内容",
  unknown: "上游结果待核对，未自动重复请求",
  failed: "本次任务中断，已保存内容保留",
  completed: "本次写作流程已完成",
  scope_completed: "本段写作与审核已完成，全剧仍按实际进度统计",
};
const ACTIVE_JOB_LABELS: Record<string, string> = {
  QUEUED: "等待处理",
  CLAIMED: "正在准备",
  SUBMITTING: "处理中",
  PROCESSING: "正在处理结果",
  COMMITTING: "正在保存结果",
};

type AutoButton = "header" | "part" | "remaining";

function restoredLocation(key: string): {
  stage: number | null;
  unitKey: string;
  part: string;
} {
  const fallback = { stage: null, unitKey: "", part: "" };
  if (typeof window === "undefined") return fallback;
  let saved: { stage: number | null; unitKey: string; part: string } = fallback;
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      raw &&
      Number.isInteger(raw.stage) &&
      raw.stage >= 0 &&
      raw.stage < STAGES.length
    ) {
      saved = {
        stage: raw.stage,
        unitKey: typeof raw.unitKey === "string" ? raw.unitKey : "",
        part: typeof raw.part === "string" ? raw.part : "",
      };
    }
  } catch {
    // 会话不可读时仍可打开 URL 指定的阶段。
  }
  const params = new URLSearchParams(window.location.search);
  const stage = STAGE_KEYS.findIndex((value) => value === params.get("stage"));
  return {
    stage: stage < 0 ? saved.stage : stage,
    unitKey: params.get("unit") ?? saved.unitKey,
    part: params.get("part") ?? saved.part,
  };
}

export function WritingWorkspace({
  id,
  accountId = "component",
}: {
  id: string;
  accountId?: string;
}) {
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const reading = params.get("view") === "full";
  const locationKey = `screenplay-location:${accountId}:${id}`;
  const [initialOverviewOpen] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 1280px)").matches
  );
  const [initialLocation] = useState(() => restoredLocation(locationKey));
  const [requestedStage, setStage] = useState<number | null>(null);
  const [advanced, setAdvanced] = useState(
    () => params.get("advanced") === "1"
  );
  const [initializing, setInitializing] = useState(false);
  const [supplementing, setSupplementing] = useState(false);
  const [selected, setSelected] = useState(initialLocation.unitKey);
  const [selectedPart, setSelectedPart] = useState(initialLocation.part);
  const [skeletonOptionCount, setSkeletonOptionCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [openingStoryboard, setOpeningStoryboard] = useState(false);
  const [storyboardError, setStoryboardError] = useState("");
  const openingStoryboardRef = useRef(false);
  const [pendingJob, setPendingJob] = useState<
    | (WritingJobTarget & { auto: boolean; scope?: WritingRunScope | null })
    | null
  >(null);
  const [pendingControl, setPendingControl] = useState<
    "pause" | "resume" | "confirm" | null
  >(null);
  const [autoButton, setAutoButton] = useState<AutoButton | null>(null);
  const [localError, setLocalError] = useState<{
    message: string;
    version: number;
  } | null>(null);
  const [showAuthors, setShowAuthors] = useState(false);
  const [selectedScene, setSelectedScene] = useState<ScriptRange>();
  const [directorOpen, setDirectorOpen] = useState(false);
  const [localScript, setLocalScript] = useState<string>();
  const [showHistory, setShowHistory] = useState(false);
  const [historyArtifactId, setHistoryArtifactId] = useState("");
  const [editedBudget, setEditedBudget] = useState<{
    id: string;
    value: number;
  } | null>(null);
  const [dirtyIds, setDirtyIds] = useState<Record<string, boolean>>({});
  const hasUnsaved = Object.values(dirtyIds).some(Boolean);
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);
  const queryKey = ["screenplay", id];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      writingRequest<WritingSnapshot>(writingUrl(id), undefined, "GET", signal),
    retry: false,
    refetchInterval: (q) =>
      q.state.data?.activeJob || q.state.data?.status === "running"
        ? 3000
        : 15000,
    refetchOnWindowFocus: true,
  });
  const authors = useQuery({
    queryKey: ["writing-authors"],
    enabled: !reading,
    queryFn: () =>
      writingRequest<WritingAuthorSnapshot[]>("/api/writing-authors"),
    retry: false,
  });
  const draftSnapshot = query.data;
  const creationProgress = creationAgentProgress(draftSnapshot);
  const snapshot = useMemo(
    () =>
      draftSnapshot?.requirementsBaseline
        ? {
            ...draftSnapshot,
            settings: writingBaselineSettings(
              draftSnapshot.settings,
              draftSnapshot.requirementsBaseline
            ),
          }
        : draftSnapshot,
    [draftSnapshot]
  );
  const hasHistoryDownstream = !!draftSnapshot?.artifacts.some(
    ({ kind, revisionId }) => kind !== "idea" && !!revisionId
  );
  const canVisitDownstream =
    !!draftSnapshot?.requirementsBaseline || hasHistoryDownstream;
  const hasLoadedSnapshot = !!draftSnapshot;
  const spec = snapshot?.settings.specification;
  const singleEpisode =
    spec?.medium === "short_drama" && spec.episodeCount === 1;
  const multiEpisode = spec?.medium === "short_drama" && spec.episodeCount > 1;
  const hasScript = snapshot?.artifacts.some(
    (item) =>
      item.kind === "script" &&
      isSavedWritingArtifact(item) &&
      snapshot.units.some((unit) => unit.key === item.unitKey)
  );
  // 指定阶段的链接仍可直达。重新从作品列表进入时优先展示已保存的正文。
  const defaultStage =
    params.has("stage") && initialLocation.stage !== null
      ? initialLocation.stage
      : hasScript
        ? 3
        : singleEpisode
          ? 0
          : (initialLocation.stage ?? 0);
  // 首次按已有稿件决定入口，之后由用户选页。
  if (hasLoadedSnapshot && requestedStage === null) setStage(defaultStage);
  const stage = canVisitDownstream ? (requestedStage ?? defaultStage) : 0;
  const compact = singleEpisode && !advanced && stage !== 1 && stage !== 2;
  useEffect(() => {
    if (!hasLoadedSnapshot || reading) return;
    const url = new URL(window.location.href);
    url.searchParams.set("stage", STAGE_KEYS[stage]);
    if (singleEpisode && !compact) url.searchParams.set("advanced", "1");
    else url.searchParams.delete("advanced");
    if (selected) url.searchParams.set("unit", selected);
    else url.searchParams.delete("unit");
    if (selectedPart) url.searchParams.set("part", selectedPart);
    else url.searchParams.delete("part");
    window.history.replaceState(null, "", url);
    try {
      sessionStorage.setItem(
        locationKey,
        JSON.stringify({ stage, unitKey: selected, part: selectedPart })
      );
    } catch {
      // 关闭会话存储后仍可以通过当前地址恢复位置。
    }
  }, [
    hasLoadedSnapshot,
    reading,
    locationKey,
    selected,
    selectedPart,
    stage,
    compact,
    singleEpisode,
  ]);
  const budget =
    editedBudget?.id === id
      ? editedBudget.value
      : (snapshot?.budgetLimit ?? 12);
  const apply = useCallback(
    (next: WritingSnapshot) => {
      // 先取消正在读取的旧快照，避免它覆盖刚保存的结果。
      void queryClient.cancelQueries({
        queryKey: ["screenplay", id],
        exact: true,
      });
      queryClient.setQueryData(["screenplay", id], next);
      setLocalError(null);
    },
    [id, queryClient]
  );
  const error = (message: string) =>
    setLocalError(
      message ? { message, version: snapshot?.version ?? 0 } : null
    );
  const perform = async (path: string, body: unknown, method = "POST") => {
    setBusy(true);
    try {
      const next = await writingRequest<WritingSnapshot>(path, body, method);
      apply(next);
      return next;
    } catch (e) {
      error(e instanceof Error ? e.message : "操作未完成，请稍后重试");
      return null;
    } finally {
      setBusy(false);
    }
  };
  const job = async (
    action: WritingAction,
    artifactKind: WritingArtifactKind,
    unitKey: string,
    auto = false,
    scope?: WritingRunScope | null,
    skeletonOptionCount?: number,
    reviewCandidateRevisionId?: string,
    revisionIssueNumbers?: number[],
    repairBaseReviewId?: string,
    repairSelection?: WritingRepairSelection
  ) => {
    if (!snapshot || busy || snapshot.activeJob) return;
    if (hasUnsaved) {
      error("有未保存修改，请先保存后再生成或审核。");
      return;
    }
    if (budget <= snapshot.budgetUsed) {
      error("作品累计调用上限已用完，请提高总上限后继续；已保存稿件保留。");
      return;
    }
    setPendingJob({
      action,
      artifactKind,
      unitKey,
      directRepair: action === "revise" && !repairBaseReviewId,
      plannedRepair: !!repairBaseReviewId,
      repairSelection,
      reviewCandidateRevisionId,
      auto,
      scope,
    });
    const next = await perform(`${writingUrl(id)}/jobs`, {
      action,
      artifactKind,
      unitKey,
      idempotencyKey: crypto.randomUUID(),
      expectedVersion: snapshot.version,
      auto,
      budgetLimit: budget,
      ...(auto ? { scope: scope ?? null } : {}),
      ...(skeletonOptionCount ? { skeletonOptionCount } : {}),
      ...(reviewCandidateRevisionId ? { reviewCandidateRevisionId } : {}),
      ...(revisionIssueNumbers ? { revisionIssueNumbers } : {}),
      ...(repairBaseReviewId ? { repairBaseReviewId } : {}),
      ...(repairSelection ? { repairSelection } : {}),
    });
    setPendingJob(null);
    if (next) {
      setEditedBudget(null);
      if (scope && unitKey !== "global") {
        setSelected(unitKey);
        setStage(3);
      }
    }
  };
  const auto = async (
    button: AutoButton,
    scope: WritingRunScope | null = null
  ) => {
    if (!snapshot || busy || snapshot.activeJob) return;
    if (hasUnsaved) {
      error("有未保存修改，请先保存后再生成或审核。");
      return;
    }
    const next = nextWritingStep(snapshot, scope);
    if (next) {
      setAutoButton(button);
      await job(next.action, next.artifactKind, next.unitKey, true, scope);
    } else
      error(
        scope
          ? "本段均已审，或有锁定、未知结果、上游问题需要先处理。"
          : "当前没有可自动推进的步骤，请先处理审核、锁定或待核对问题。"
      );
  };
  const resume = async () => {
    if (!snapshot || hasUnsaved || busy) return;
    if (budget <= snapshot.budgetUsed) {
      error("作品累计调用上限已用完，请提高总上限后继续；已保存稿件保留。");
      return;
    }
    setPendingControl("resume");
    setAutoButton("header");
    const next = await perform(`${writingUrl(id)}/resume`, {
      expectedVersion: snapshot.version,
      budgetLimit: budget,
    });
    setPendingControl(null);
    if (next) setEditedBudget(null);
  };
  const pause = async () => {
    setPendingControl("pause");
    await perform(`${writingUrl(id)}/pause`, {});
    setPendingControl(null);
  };
  const selectStage = (next: number) => {
    if (next > 0 && !canVisitDownstream) {
      error("请在需求审核与确认中确认当前故事需求基线。");
      return;
    }
    if (hasUnsaved) {
      error("请先保存当前修改，再切换写作阶段或单元。");
      return;
    }
    setStage(next);
  };
  const selectUnit = (key: string) => {
    if (hasUnsaved) {
      error("请先保存当前修改，再切换写作单元。");
      return;
    }
    setSelectedScene(undefined);
    setSelected(key);
  };
  const selectedKey = snapshot?.units.some((unit) => unit.key === selected)
    ? selected
    : snapshot?.units[0]?.key || "";
  const currentUnit = snapshot?.units.find((u) => u.key === selectedKey);
  const currentScript = snapshot?.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === selectedKey
  );
  if (query.isPending)
    return (
      <div className="text-muted-foreground flex items-center justify-center gap-2 py-20">
        <Loader2 className="animate-spin" size={20} />
        {reading ? "正在读取完整剧本…" : "正在恢复写作草稿…"}
      </div>
    );
  if (!snapshot || !draftSnapshot)
    return (
      <div className="container mx-auto max-w-xl space-y-4 px-4 py-16">
        <p className="text-destructive" role="alert">
          {query.error?.message || "找不到写作草稿"}
        </p>
        <button className={WRITING_BUTTON} onClick={() => void query.refetch()}>
          重新读取
        </button>
        <Link
          className={`${WRITING_BUTTON} ml-2 inline-block`}
          href="/screenplays"
        >
          返回作品列表
        </Link>
      </div>
    );
  if (reading)
    return (
      <>
        {query.isRefetchError && (
          <div role="status" className="mx-auto max-w-3xl px-4 pt-4 text-sm">
            暂时无法更新，正在显示上次读取的剧本。
            <WritingActionButton
              className={WRITING_BUTTON}
              pending={query.isFetching}
              pendingLabel="正在读取剧本…"
              onClick={() => void query.refetch()}
            >
              重新读取剧本
            </WritingActionButton>
          </div>
        )}
        <FullScriptReader snapshot={snapshot} />
      </>
    );
  const p = snapshotProgress(snapshot);
  const scriptProgress = scriptStatus(snapshot);
  const active = !!snapshot.activeJob;
  const runningAuto = active && snapshot.runMode === "auto";
  const autoRunning = pendingJob?.auto || runningAuto;
  const autoScope = pendingJob?.auto ? pendingJob.scope : snapshot.runScope;
  const partRunning = Boolean(autoRunning && autoScope);
  const fallbackAutoButton =
    stage === 3 ? (partRunning ? "part" : "remaining") : "header";
  const visibleAutoButton =
    autoButton === "header" ||
    ((autoButton === "part" || autoButton === "remaining") && stage === 3);
  const activeAutoButton = autoRunning
    ? visibleAutoButton
      ? autoButton
      : fallbackAutoButton
    : null;
  const manualJob = pendingJob
    ? pendingJob.auto
      ? null
      : pendingJob
    : runningAuto
      ? null
      : snapshot.activeJob;
  const skeleton = snapshot.artifacts.find(
    (a) => a.kind === "skeleton" && a.unitKey === "global"
  );
  const idea = snapshot.artifacts.find((artifact) => artifact.kind === "idea");
  const requirementsBaseline = snapshot.requirementsBaseline;
  const requiresNewBaseline =
    draftSnapshot.settings.requirementsFormat === 2 &&
    !!idea?.revisionId &&
    requirementsBaseline?.revisionId !== idea.revisionId;
  const skeletonModel = writingSettingsForJob(
    snapshot.settings,
    "skeleton",
    "skeleton"
  );
  const skeletonGenerating = manualJob?.action === "skeleton";
  const latestSkeletonJob = snapshot.jobs.find(
    (entry) => entry.action === "skeleton"
  );
  const skeletonFailed =
    !skeletonGenerating &&
    latestSkeletonJob &&
    ["FAILED", "FAILED_CONTENT", "CONFLICT"].includes(latestSkeletonJob.status);
  const plan = snapshot.artifacts.find(
    (a) => a.kind === "plan" && a.unitKey === "global"
  );
  const singleBeat = singleEpisode
    ? currentDramaticBeat(plan, selectedKey)
    : undefined;
  const currentOutline = snapshot.artifacts.find(
    (a) => a.kind === "outline" && a.unitKey === selectedKey
  );
  const currentBeats = snapshot.artifacts.find(
    (a) => a.kind === "beats" && a.unitKey === selectedKey
  );
  const savedScript = isSavedWritingArtifact(currentScript);
  const showSavedScriptFirst =
    savedScript &&
    !(
      isSavedWritingArtifact(currentOutline) &&
      isSavedWritingArtifact(currentBeats)
    );
  const planningDownloads = [
    { kind: "skeleton", label: "故事骨架", artifact: skeleton },
    { kind: "plan", label: "全剧规划", artifact: plan },
    {
      kind: "outline",
      label: `当前${unitLabel(snapshot.settings)}大纲`,
      artifact: currentOutline,
    },
    {
      kind: "beats",
      label: `当前${unitLabel(snapshot.settings)}节拍`,
      artifact: currentBeats,
    },
  ].filter(({ artifact }) => isSavedWritingArtifact(artifact));
  const planApproved = !!plan && hasCurrentReview(plan);
  const finalReady = planApproved && writingProgress(snapshot).reviewComplete;
  const finalReview = snapshot.finalReview;
  const latestJob = snapshot.activeJob ?? snapshot.jobs[0];
  const viewLatestJob = () => {
    if (!latestJob) return;
    if (latestJob.unitKey !== "global") selectUnit(latestJob.unitKey);
    selectStage(writingJobStage(latestJob));
  };
  const quality = writingQualityOverview(snapshot);
  const production =
    (singleEpisode || stage === 4 || stage === 3) &&
    currentUnit &&
    currentScript?.revisionId &&
    currentScript.text.trim()
      ? writingProductionManifest(currentScript, currentUnit, snapshot)
      : null;
  const episodePanel =
    production && currentUnit?.unitType === "episode" ? (
      <EpisodeProductionPanel
        key={`${production.source.revisionId}:${snapshot.version}`}
        manifest={production}
        dirty={hasUnsaved}
        disabled={hasUnsaved || busy || active}
      />
    ) : null;
  const parts = writingPartProgress(snapshot);
  const part =
    parts.find((part) => part.id === selectedPart) ??
    parts.find((part) => part.nextOrder !== null) ??
    parts[0];
  const nextInPart = part ? nextWritingStep(snapshot, part.scope) : null;
  const nextAuto = nextWritingStep(snapshot, snapshot.runScope ?? null);
  const nextAutoSettings = writingSettingsForJob(
    snapshot.settings,
    nextAuto?.artifactKind ?? "plan",
    nextAuto?.action ?? "plan"
  );
  const displayError =
    localError && localError.version === snapshot.version
      ? localError.message
      : snapshot.error;
  const jobHandler = (
    action: WritingAction,
    kind: WritingArtifactKind,
    key: string,
    candidateId?: string,
    revisionIssueNumbers?: number[],
    repairBaseReviewId?: string,
    repairSelection?: WritingRepairSelection
  ) =>
    job(
      action,
      kind,
      key,
      false,
      undefined,
      undefined,
      candidateId,
      revisionIssueNumbers,
      repairBaseReviewId,
      repairSelection
    );
  const selection = (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      当前{unitLabel(snapshot.settings)}
      <select
        aria-label="当前写作单元"
        className={`${WRITING_INPUT} w-full max-w-md`}
        value={selectedKey}
        onChange={(e) => selectUnit(e.target.value)}
      >
        {snapshot.units.map((u) => (
          <option value={u.key} key={u.id}>
            第 {u.order} {unitLabel(snapshot.settings)} · {u.title}
          </option>
        ))}
      </select>
    </label>
  );
  const historyArtifact =
    snapshot.artifacts.find((item) => item.id === historyArtifactId) ??
    (stage === 3 || stage === 4
      ? currentScript
      : stage === 2
        ? plan
        : stage === 1
          ? skeleton
          : idea) ??
    snapshot.artifacts[0];
  const draftSpec = draftSnapshot.settings.specification;
  const draftIdea = draftSnapshot.artifacts.find(
    (artifact) => artifact.kind === "idea"
  );
  const creationStep =
    creationProgress && creationProgress.savedScripts > 0
      ? creationRequirementsStep(draftSnapshot)
      : null;
  const nextStage = creationStepLink(creationStep?.state);
  const confirmCreationRequirements = async () => {
    if (!draftIdea || hasUnsaved || active || busy) return;
    setPendingControl("confirm");
    const version = draftSnapshot.version;
    if (currentReview(draftIdea)) {
      await perform(`${writingUrl(id)}/requirements-baseline`, {
        expectedVersion: version,
        revisionId: draftIdea.revisionId,
      });
    } else {
      const next = await perform(`${writingUrl(id)}/jobs`, {
        action: "review",
        artifactKind: "idea",
        unitKey: "global",
        expectedVersion: version,
        confirmRequirements: true,
        idempotencyKey: `confirm-idea:${id}:${version}`,
        budgetLimit: budget,
      });
      if (next) setEditedBudget(null);
    }
    setPendingControl(null);
  };
  const overviewRows =
    stage === 0
      ? [
          ["项目规格", specificationLabel(draftSnapshot.settings)],
          ...(draftSpec.medium === "short_drama"
            ? [["单集目标时长", timingLabel(draftSpec)]]
            : []),
          [
            "目标字数",
            `${draftSnapshot.settings.wordsPerUnit} 字/${unitLabel(draftSnapshot.settings)}`,
          ],
          [
            "需求版本",
            draftIdea?.revisionNumber ??
              (draftIdea?.revisionId
                ? draftIdea.revisionId.slice(0, 8)
                : "待保存"),
          ],
          [
            "审核状态",
            draftIdea && currentReview(draftIdea)
              ? "已通过"
              : draftIdea?.review
                ? draftIdea.stale ||
                  draftIdea.review.contentHash !== draftIdea.contentHash ||
                  draftIdea.review.dependenciesHash !==
                    draftIdea.dependenciesHash
                  ? "待复审"
                  : "待修复"
                : "待审核",
          ],
          [
            "未解决问题",
            draftIdea?.review?.issues.filter(
              (issue) => !issue.followUp && issue.status !== "VERIFY_REQUIRED"
            ).length ?? 0,
          ],
          ...quality.stages
            .slice(1)
            .map(({ status }, index) => [STAGES[index + 1], status]),
        ]
      : [
          ["体裁", specificationLabel(snapshot.settings)],
          ...(snapshot.settings.tags.length
            ? [["标签", `${snapshot.settings.tags.length} 个`]]
            : []),
          ...(snapshot.references.length
            ? [["参考书", `${snapshot.references.length} 份`]]
            : []),
          [
            "故事骨架",
            skeleton
              ? hasCurrentReview(skeleton)
                ? "当前稿已审"
                : "待核对"
              : "待生成",
          ],
          [
            "故事线 / 人物关系",
            plan
              ? `${Array.isArray(plan.content.storylines) ? plan.content.storylines.length : 0} / ${Array.isArray(plan.content.relationships) ? plan.content.relationships.length : 0}`
              : "待规划",
          ],
          ["节拍毛坯", `${p.beats}/${p.total}`],
          ["剧本 / 已审", `${p.scripts}/${p.total} · ${p.reviewed}/${p.total}`],
        ];
  const qualityOverview = (
    <div
      className="border-border mt-4 space-y-3 border-t pt-3 text-xs"
      aria-label="项目质量"
    >
      <p className="font-medium">项目质量 · 工作区版本 {snapshot.version}</p>
      <dl className="space-y-2">
        {quality.stages.map(({ status, revision }, index) => (
          <div
            className="flex flex-wrap justify-between gap-x-2"
            key={STAGES[index]}
          >
            <dt>{STAGES[index]}</dt>
            <dd className="text-muted-foreground text-right">
              {status}
              {revision !== undefined && ` · 修订 ${revision}`}
            </dd>
          </div>
        ))}
      </dl>
      {quality.latestReview && (
        <>
          <p>
            修复问题 P0 {quality.counts.P0} · P1 {quality.counts.P1} · P2{" "}
            {quality.counts.P2}
          </p>
          <p>
            跨集修复 {quality.counts.crossEpisode} · 待核实{" "}
            {quality.counts.verification}
          </p>
          <p>
            当前审核 {new Date(quality.latestReview).toLocaleString("zh-CN")}
          </p>
        </>
      )}
      {quality.latestRepair && (
        <p>
          最近修复任务 {new Date(quality.latestRepair).toLocaleString("zh-CN")}
        </p>
      )}
    </div>
  );
  const editor = (
    kind: Exclude<WritingArtifactKind, "idea">,
    key: string,
    label: string
  ) => {
    const blockedBy = writingUpstreamKinds(kind).find((upstream) => {
      const global = upstream === "skeleton" || upstream === "plan";
      const artifact = snapshot.artifacts.find(
        (item) =>
          item.kind === upstream && item.unitKey === (global ? "global" : key)
      );
      return !writingUpstreamReady(artifact);
    });
    return (
      <WritingArtifactEditor
        key={`${kind}:${key}`}
        compact={compact && kind === "script"}
        snapshot={snapshot}
        busy={busy}
        jobTarget={manualJob}
        kind={kind}
        unitKey={key}
        label={label}
        blockedBy={
          kind === "skeleton" && (!requirementsBaseline || requiresNewBaseline)
            ? "故事需求基准"
            : blockedBy && JOB_ACTIONS[blockedBy]
        }
        onContinueToPlan={
          kind === "skeleton" && writingUpstreamReady(skeleton)
            ? () => selectStage(2)
            : undefined
        }
        onSnapshot={apply}
        onLocateEpisode={
          key !== "global"
            ? (episode) => {
                const unit = snapshot.units.find(
                  (item) => item.order === episode
                );
                if (unit) selectUnit(unit.key);
              }
            : undefined
        }
        onJob={jobHandler}
        onError={error}
        onSelectScene={kind === "script" ? setSelectedScene : undefined}
        onDraft={kind === "script" ? setLocalScript : undefined}
        onDirtyChange={(dirty) =>
          setDirtyIds((prev) => ({ ...prev, [`${kind}:${key}`]: dirty }))
        }
        hasUnsaved={hasUnsaved}
      />
    );
  };
  const openStoryboard = async () => {
    if (
      openingStoryboardRef.current ||
      !currentScript?.revisionId ||
      hasUnsaved ||
      active ||
      busy ||
      !production ||
      production.blockers.length
    )
      return;
    openingStoryboardRef.current = true;
    setOpeningStoryboard(true);
    setStoryboardError("");
    try {
      const { href } = await writingRequest<{ href: string }>(
        "/api/timed-storyboard",
        {
          action: "prepare-screenplay",
          expectedVersion: snapshot.version,
          workspaceId: id,
          unitKey: selectedKey,
          revisionId: currentScript.revisionId,
        }
      );
      window.location.assign(href);
    } catch (cause) {
      setStoryboardError(
        cause instanceof Error ? cause.message : "未能打开本集分镜，请重试。"
      );
      openingStoryboardRef.current = false;
      setOpeningStoryboard(false);
    }
  };
  const scriptEditor = (
    <div key="script" className="space-y-4">
      {!compact && (
        <WritingPlanDeviations
          candidate={currentScript?.candidate}
          planRevisionId={plan?.revisionId}
          blocked={busy || active || hasUnsaved}
          onAccept={(candidateRevisionId, eventId) =>
            perform(`${writingUrl(id)}/accept-deviation`, {
              unitKey: selectedKey,
              candidateRevisionId,
              eventId,
              expectedVersion: snapshot.version,
            })
          }
        />
      )}
      {editor("script", selectedKey, "传统剧本")}
      {!compact && episodePanel}
      {!compact && savedScript && currentScript && (
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`${writingUrl(id)}/export?format=txt&unitKey=${encodeURIComponent(selectedKey)}`}
            className={`${WRITING_BUTTON} inline-flex items-center gap-1`}
          >
            <Download size={14} />
            下载当前{unitLabel(snapshot.settings)}剧本 TXT
          </a>
          {currentUnit?.unitType === "episode" && (
            <WritingActionButton
              className={WRITING_PRIMARY}
              pending={openingStoryboard}
              pendingLabel="正在打开本集分镜…"
              disabled={
                busy ||
                active ||
                hasUnsaved ||
                !production ||
                production.blockers.length > 0
              }
              onClick={openStoryboard}
            >
              打开本集分镜
            </WritingActionButton>
          )}
          {storyboardError && (
            <p role="alert" className="text-destructive w-full text-sm">
              {storyboardError}
            </p>
          )}
        </div>
      )}
    </div>
  );
  const outlineEditor =
    !savedScript ||
    supplementing ||
    planApproved ||
    isSavedWritingArtifact(currentOutline) ||
    currentOutline?.candidate
      ? editor("outline", selectedKey, "本单元大纲")
      : null;
  const beatsEditor =
    !savedScript ||
    supplementing ||
    planApproved ||
    isSavedWritingArtifact(currentOutline) ||
    isSavedWritingArtifact(currentBeats) ||
    currentBeats?.candidate
      ? editor("beats", selectedKey, "节拍毛坯")
      : null;
  const needsStory = !requirementsBaseline || requiresNewBaseline;
  const storyReviewed = !!draftIdea && currentReview(draftIdea);
  const continueWriting = () => {
    if (needsStory) return confirmCreationRequirements();
    if (
      snapshot.runScope ||
      ["paused", "failed", "needs_review"].includes(snapshot.status)
    )
      return resume();
    return auto("header");
  };
  const taskBlocker = () => {
    if (
      snapshot.status === "unknown" ||
      snapshot.jobs.some((job) => job.status === "UNKNOWN")
    )
      return "上一次调用结果未知，请先核对下方的调用记录。";
    if (
      needsStory &&
      (!draftIdea?.revisionId || !draftSnapshot.settings.requirements.trim())
    )
      return "请先在故事页写下故事需求并保存。";
    if (needsStory && storyReviewed) return;
    if (budget <= snapshot.budgetUsed)
      return "作品累计文字调用上限已用完，请在「高级」中调整上限再继续。";
    const model = needsStory
      ? writingSettingsForJob(draftSnapshot.settings, "idea", "review")
      : nextAutoSettings;
    if (!model.configId || !model.modelId)
      return "请在「高级」的故事设置中选择并保存文字 AI 模型。";
    if (!needsStory && !nextAuto)
      return "请在「高级」的写作过程中核对当前稿件、人工锁和审核意见。";
  };
  const toggleAdvanced = () => {
    if (compact) {
      setAdvanced(true);
      return;
    }
    if (hasUnsaved) {
      error("请先保存当前修改，再收起高级功能。");
      return;
    }
    setAdvanced(false);
    if (stage === 1 || stage === 2) selectStage(savedScript ? 3 : 0);
  };
  const stages = singleEpisode
    ? SINGLE_STAGES
    : STAGES.map((label, stage) => ({ stage, label }));
  return (
    <div className="container mx-auto max-w-[1480px] space-y-4 px-4 py-6 sm:px-6">
      <Link
        href="/screenplays"
        className="text-muted-foreground inline-flex items-center gap-1 text-xs hover:underline"
      >
        <ArrowLeft size={13} />
        返回剧本撰写
      </Link>
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold break-words">{snapshot.title}</h1>
          <p className="text-muted-foreground mt-2 text-xs">
            {specificationLabel(snapshot.settings)} · 版本 {snapshot.version} ·
            最近保存 {new Date(snapshot.updatedAt).toLocaleString("zh-CN")}
          </p>
        </div>
        {!compact && (
          <div className="flex flex-wrap gap-2">
            {singleEpisode && (
              <button
                type="button"
                className={WRITING_BUTTON}
                onClick={toggleAdvanced}
              >
                收起高级
              </button>
            )}
            {multiEpisode && (
              <Link
                className={WRITING_BUTTON}
                href={`/screenplays/${encodeURIComponent(id)}?stage=script&view=full`}
              >
                全剧总览
              </Link>
            )}
            <Link href="/screenplays/new" className={WRITING_BUTTON}>
              新建剧本
            </Link>
            {multiEpisode && (
              <button
                type="button"
                className={WRITING_BUTTON}
                aria-expanded={advanced}
                onClick={() => setAdvanced(!advanced)}
              >
                高级
              </button>
            )}
            {multiEpisode && advanced && (
              <div className="flex flex-wrap gap-2">
                <button
                  className={WRITING_BUTTON}
                  onClick={() => selectStage(1)}
                >
                  骨架复审
                </button>
                <button
                  className={WRITING_BUTTON}
                  onClick={() => selectStage(2)}
                >
                  规划复审
                </button>
                <button
                  className={WRITING_BUTTON}
                  onClick={() => selectStage(3)}
                >
                  分集审核与修订
                </button>
              </div>
            )}
            {(!multiEpisode || advanced) && (
              <Dialog open={showHistory} onOpenChange={setShowHistory}>
                <DialogTrigger asChild>
                  <button type="button" className={WRITING_BUTTON}>
                    历史
                  </button>
                </DialogTrigger>
                <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
                  <DialogHeader>
                    <DialogTitle>作品历史</DialogTitle>
                    <DialogDescription>
                      选择稿件查看、比较或恢复保存过的版本。
                    </DialogDescription>
                  </DialogHeader>
                  {historyArtifact ? (
                    <>
                      <label className="text-sm">
                        稿件
                        <select
                          className={`${WRITING_INPUT} mt-1 w-full`}
                          value={historyArtifact.id}
                          onChange={(event) =>
                            setHistoryArtifactId(event.target.value)
                          }
                        >
                          {snapshot.artifacts.map((item) => (
                            <option value={item.id} key={item.id}>
                              {JOB_ACTIONS[item.kind]}
                              {item.unitKey !== "global" &&
                                ` · ${snapshot.units.find((unit) => unit.key === item.unitKey)?.title ?? item.unitKey}`}
                            </option>
                          ))}
                        </select>
                      </label>
                      <WritingHistory
                        key={historyArtifact.id}
                        initiallyOpen
                        snapshot={snapshot}
                        artifact={historyArtifact}
                        label={JOB_ACTIONS[historyArtifact.kind]}
                        blocked={active || busy || hasUnsaved}
                        onSnapshot={apply}
                        onError={error}
                      />
                    </>
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      保存第一份稿件后，这里会显示它的历史版本。
                    </p>
                  )}
                </DialogContent>
              </Dialog>
            )}
            <WritingActionButton
              pending={pendingControl === "pause"}
              pendingLabel="请求暂停中…"
              className={`${WRITING_BUTTON} flex items-center gap-1`}
              disabled={busy || (!active && snapshot.status !== "running")}
              onClick={() => void pause()}
            >
              <Pause size={14} />
              暂停后续步骤
            </WritingActionButton>
            <WritingActionButton
              className={`${WRITING_PRIMARY} flex items-center gap-1`}
              title={
                !requirementsBaseline || requiresNewBaseline
                  ? "请先在故事需求里审核并确认需求基准"
                  : undefined
              }
              pending={
                pendingControl === "resume" || activeAutoButton === "header"
              }
              pendingLabel={
                (autoRunning ? partRunning : !!snapshot.runScope)
                  ? "本段写作中…"
                  : "自动写作中…"
              }
              disabled={
                busy ||
                active ||
                hasUnsaved ||
                !requirementsBaseline ||
                requiresNewBaseline ||
                !nextAutoSettings.configId ||
                !nextAutoSettings.modelId ||
                snapshot.status === "scope_completed"
              }
              onClick={() =>
                void (snapshot.runScope ||
                ["paused", "failed", "needs_review", "unknown"].includes(
                  snapshot.status
                )
                  ? resume()
                  : auto("header"))
              }
            >
              <Play size={14} />
              {snapshot.runScope
                ? "继续本段写作"
                : snapshot.status === "paused" || snapshot.status === "failed"
                  ? "继续自动写作"
                  : "自动完稿"}
            </WritingActionButton>
          </div>
        )}
      </header>
      {!compact && snapshot.origin === "creation_agent" && (
        <div
          role="status"
          className="border-primary/30 bg-primary/5 space-y-2 rounded-lg border p-3 text-sm"
        >
          <p className="font-medium">
            这是创作 Agent 生成的稿件。
            {creationProgress
              ? ` 已保存 ${creationProgress.savedScripts}/${creationProgress.total} 集正文。`
              : ""}
          </p>
          {creationStep && (
            <>
              <p className="text-muted-foreground">
                {!creationProgress?.hasSkeleton &&
                  creationStep.state !== "generating" &&
                  "正式故事骨架尚未生成。"}
                {creationStep.text}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {["confirm", "retry", "reviewing"].includes(
                  creationStep.state
                ) && (
                  <WritingActionButton
                    type="button"
                    className={WRITING_PRIMARY}
                    pending={
                      pendingControl === "confirm" ||
                      creationStep.state === "reviewing"
                    }
                    pendingLabel={
                      creationStep.state === "reviewing"
                        ? "正在审核故事需求…"
                        : "正在提交确认…"
                    }
                    disabled={
                      busy || active || hasUnsaved || query.isRefetchError
                    }
                    onClick={() => void confirmCreationRequirements()}
                  >
                    {draftIdea && currentReview(draftIdea)
                      ? "确认当前故事需求"
                      : creationStep.state === "retry"
                        ? "重新审核故事需求"
                        : "确认并审核故事需求"}
                  </WritingActionButton>
                )}
                {stage !== 1 &&
                  (creationStep.state === "confirmed" ||
                    creationStep.state === "generating") && (
                    <WritingActionButton
                      type="button"
                      className={WRITING_PRIMARY}
                      pending={skeletonGenerating}
                      pendingLabel="正在生成故事骨架…"
                      disabled={
                        busy || active || hasUnsaved || query.isRefetchError
                      }
                      onClick={() => void job("skeleton", "skeleton", "global")}
                    >
                      生成故事骨架
                    </WritingActionButton>
                  )}
                {nextStage && nextStage.stage !== STAGE_KEYS[stage] ? (
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    onClick={() =>
                      selectStage(STAGE_KEYS.indexOf(nextStage.stage))
                    }
                  >
                    {nextStage.label}
                  </button>
                ) : (
                  stage !== 0 &&
                  !active &&
                  !requirementsBaseline && (
                    <button
                      type="button"
                      className={WRITING_BUTTON}
                      onClick={() => selectStage(0)}
                    >
                      查看故事需求
                    </button>
                  )
                )}
                {hasUnsaved && <span>请先保存当前修改，再继续。</span>}
              </div>
            </>
          )}
          <details className="text-muted-foreground">
            <summary className="cursor-pointer">后续写作流程</summary>
            <p>
              确认故事需求 → 骨架与人物 → 全剧规划 → 核对分集大纲、节拍与正文 →
              全剧终审。
            </p>
            <p>
              原有逐集审读保留在创作记录中。
              {snapshot.creationPlan &&
                "生成骨架时会参考创作 Agent 的原始规划。"}
            </p>
          </details>
        </div>
      )}
      {query.isRefetchError && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/10 p-3 text-sm"
        >
          <p>暂时无法获取最新状态，页面仍显示上次读取的稿件。</p>
          <WritingActionButton
            className={WRITING_BUTTON}
            pending={query.isFetching}
            pendingLabel="读取最新状态中…"
            onClick={() => void query.refetch()}
          >
            读取最新状态
          </WritingActionButton>
        </div>
      )}
      {compact ? (
        <SingleEpisodeProgress
          snapshot={snapshot}
          stage={stage}
          unitKey={selectedKey}
          saved={savedScript}
          active={pendingJob ?? snapshot.activeJob}
          pending={pendingControl === "resume" || pendingControl === "confirm"}
          blocked={
            hasUnsaved
              ? "请先保存当前修改，再继续。"
              : query.isRefetchError
                ? "请先读取最新状态，再继续。"
                : busy
                  ? "正在处理当前操作，请稍候。"
                  : undefined
          }
          taskBlocker={taskBlocker()}
          storyboardBlocker={
            production
              ? production.blockers.length
                ? production.blockers[0] + " 请在「高级」中处理。"
                : undefined
              : "请先保存包含场次和对白的剧本正文。"
          }
          openingStoryboard={openingStoryboard}
          onStoryboard={openStoryboard}
          onRead={() => selectStage(3)}
          onWrite={continueWriting}
          onPause={pause}
          pausing={pendingControl === "pause"}
          onAdvanced={toggleAdvanced}
          needsStory={needsStory}
          storyReviewed={storyReviewed}
        />
      ) : (
        <section
          className="border-border bg-card space-y-3 rounded-xl border p-4"
          aria-label="写作进度"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-medium">
              {active && (
                <Loader2 size={15} className="text-primary animate-spin" />
              )}
              {snapshot.status === "scope_completed" && scriptProgress.saved
                ? STATUS_LABELS.scope_completed
                : snapshot.status === "pause_requested" ||
                    snapshot.status === "paused"
                  ? STATUS_LABELS[snapshot.status]
                  : scriptProgress.state === "blocked" && snapshot.error
                    ? "写作受阻，请核对下方提示。"
                    : scriptProgress.label}
            </p>
            <label className="text-muted-foreground flex items-center gap-2 text-xs">
              作品累计文字调用上限
              <input
                aria-label="作品累计文字调用上限"
                className={`${WRITING_INPUT} w-20 py-1`}
                type="number"
                min={Math.max(1, snapshot.budgetUsed)}
                max={MAX_WRITING_CALLS}
                value={budget}
                disabled={active || busy}
                onChange={(e) =>
                  setEditedBudget({
                    id,
                    value: Math.min(
                      MAX_WRITING_CALLS,
                      Math.max(1, Number(e.target.value) || 1)
                    ),
                  })
                }
              />
            </label>
          </div>
          <WritingStopNotice snapshot={snapshot} />
          {snapshot.activeJob && (
            <p role="status" className="text-muted-foreground text-xs">
              {snapshot.activeJob.directRepair
                ? snapshot.activeJob.action === "review"
                  ? "修复后自动审核"
                  : "按审核修复"
                : JOB_ACTIONS[snapshot.activeJob.action]}{" "}
              ·{" "}
              {snapshot.units.find((u) => u.key === snapshot.activeJob?.unitKey)
                ?.title || JOB_ACTIONS[snapshot.activeJob.artifactKind]}{" "}
              · {ACTIVE_JOB_LABELS[snapshot.activeJob.status] ?? "进行中"}
            </p>
          )}
          {latestJob &&
            (active ||
              snapshot.status === "needs_review" ||
              snapshot.status === "failed") && (
              <button
                type="button"
                className={WRITING_BUTTON}
                onClick={viewLatestJob}
              >
                {active ? "查看正在处理的稿件" : "前往最近的写作任务"}
              </button>
            )}
          {snapshot.runScope && (
            <p className="text-muted-foreground text-xs">
              当前后台计划仅含 {snapshot.runScope.unitKeys.length} 个
              {unitLabel(snapshot.settings)}，绑定规划版本{" "}
              {snapshot.runScope.planRevisionId.slice(0, 12)}
              。暂停后继续保留该范围；切换全剧请使用“自动写完剩余”。
            </p>
          )}
          <div
            className="bg-secondary h-1.5 overflow-hidden rounded-full"
            aria-label="正文覆盖进度"
          >
            <div
              className="bg-primary h-full transition-all"
              style={{
                width: `${Math.min(100, (scriptProgress.saved / scriptProgress.total) * 100)}%`,
              }}
            />
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            后台逐单元写作并保存，关闭页面后可继续。暂停不撤销已提交调用的费用；遇到结果未知或待确认问题会保留稿件。已使用/预占{" "}
            {snapshot.budgetUsed}/{snapshot.budgetLimit} 次文字调用。
          </p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            剩余可用 {Math.max(0, budget - snapshot.budgetUsed)} 次 ·
            待写及待审基础步骤估算：{estimateWritingCalls(snapshot)} 次。
            按当前保存进度推算，未计额外修订、失败重试与重新解析，不是费用报价；锁定或待核对问题会停止自动推进。
          </p>
          {hasUnsaved && (
            <p role="status" className="text-sm text-amber-200">
              有未保存修改，请先保存后再生成或审核。
            </p>
          )}
        </section>
      )}
      {compact && storyboardError && (
        <p role="alert" className="text-destructive text-sm">
          {storyboardError}
        </p>
      )}
      {snapshot.jobs.some((job) => job.status === "UNKNOWN") && (
        <section
          id="writing-unknown"
          className="space-y-3 rounded-xl border border-amber-500/40 p-4 text-sm"
          aria-label="核对未知调用"
        >
          <p>
            上一次模型调用未能确认结果，可能已经产生供应商费用。请先核对通道记录；系统不会自动重发。
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className={WRITING_BUTTON}
              disabled={busy || hasUnsaved}
              onClick={() =>
                void perform(`${writingUrl(id)}/resolve-unknown`, {
                  jobId: snapshot.jobs.find((job) => job.status === "UNKNOWN")!
                    .id,
                  expectedVersion: snapshot.version,
                  decision: "stop",
                })
              }
            >
              保留记录并停止
            </button>
            <button
              className={WRITING_BUTTON}
              disabled={busy || hasUnsaved}
              onClick={() =>
                void perform(`${writingUrl(id)}/resolve-unknown`, {
                  jobId: snapshot.jobs.find((job) => job.status === "UNKNOWN")!
                    .id,
                  expectedVersion: snapshot.version,
                  decision: "retry",
                })
              }
            >
              我已核对，接受可能重复费用后允许重试
            </button>
          </div>
          <p className="text-muted-foreground text-xs">
            确认后不会立即发起调用；请再点击继续自动写作。
          </p>
        </section>
      )}
      {displayError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-xl bg-red-500/10 p-4 text-sm text-red-300"
        >
          <p>{displayError}</p>
          {stage !== 0 &&
            (displayError.includes("文字 AI 模型") ||
              displayError.includes("审核模型")) && (
              <button
                type="button"
                className="shrink-0 underline"
                onClick={() =>
                  selectStage(
                    displayError.includes("全局规划")
                      ? 2
                      : displayError.includes("骨架与人物")
                        ? 1
                        : 0
                  )
                }
              >
                {displayError.includes("全局规划")
                  ? "前往全局规划"
                  : displayError.includes("骨架与人物")
                    ? "前往骨架设置"
                    : "返回故事需求"}
              </button>
            )}
          {localError && (
            <button
              className="shrink-0 underline"
              onClick={() => setLocalError(null)}
            >
              关闭
            </button>
          )}
        </div>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[138px_minmax(0,1fr)_minmax(310px,29%)] xl:grid-cols-[164px_minmax(0,1fr)_minmax(340px,29%)]">
        <ScreenplayDirectorPanel
          key={id}
          workspaceId={id}
          script={currentScript}
          episode={currentUnit?.order}
          dirty={hasUnsaved}
          dirtyScript={!!dirtyIds["script:" + selectedKey]}
          draft={localScript}
          selection={selectedScene}
          select={setSelectedScene}
          open={directorOpen}
          show={setDirectorOpen}
          jump={(episode, scene) => {
            if (hasUnsaved && (stage !== 3 || episode !== currentUnit?.order)) {
              error("请先保存当前修改，再切换稿件。");
              return;
            }
            setDirectorOpen(false);
            const url = new URL(window.location.href);
            url.searchParams.set("scene", String(scene));
            window.history.replaceState(null, "", url);
            if (stage !== 3) selectStage(3);
            if (episode !== currentUnit?.order)
              selectUnit(
                snapshot.units.find((u) => u.order === episode)?.key ??
                  "episode-" + episode
              );
            window.dispatchEvent(new Event("jump-script-scene"));
          }}
        />
        <div className="grid min-w-0 gap-4 lg:sticky lg:top-4 lg:col-start-1 lg:row-start-1">
          <nav
            aria-label="写作阶段"
            className="border-border flex min-w-0 flex-wrap gap-1 rounded-xl border p-2 lg:flex-col"
          >
            {stages.map(({ label, stage: i }, index) => (
              <button
                key={label}
                className={`min-h-11 shrink-0 rounded-lg px-3 py-2 text-left text-sm ${stage === i ? "bg-primary/10 text-primary font-medium" : "text-muted-foreground hover:bg-secondary"}`}
                aria-current={stage === i ? "step" : undefined}
                onClick={() => selectStage(i)}
              >
                {index + 1}. {label}
              </button>
            ))}
          </nav>
          {singleEpisode && (
            <div className="space-y-2">
              <button
                className={WRITING_BUTTON}
                aria-expanded={!compact}
                onClick={toggleAdvanced}
              >
                写作过程
              </button>
              {!compact && (
                <div className="flex flex-wrap gap-2 lg:flex-col">
                  {[1, 2, 3].map((index) => (
                    <button
                      key={index}
                      className={WRITING_BUTTON}
                      aria-current={stage === index ? "step" : undefined}
                      onClick={() => selectStage(index)}
                    >
                      {index === 3 ? "大纲与节拍" : STAGES[index]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!compact && (
            <aside className="border-border bg-card min-w-0 rounded-xl border p-4">
              <details className="group" open={initialOverviewOpen}>
                <summary className="cursor-pointer text-sm font-semibold">
                  项目概要
                </summary>
                <dl className="mt-3 space-y-2 text-xs">
                  {overviewRows.map(([label, value]) => (
                    <div
                      key={label}
                      className="grid grid-cols-[auto_minmax(0,1fr)] gap-4"
                    >
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="text-right">{value}</dd>
                    </div>
                  ))}
                </dl>
                {stage !== 0 && qualityOverview}
              </details>
            </aside>
          )}
        </div>
        <div className="border-border bg-card min-w-0 rounded-2xl border p-4 sm:p-6 lg:col-start-2 lg:row-start-1">
          {!compact &&
            (stage === 2 || stage === 3) &&
            !!snapshot.factLedger?.length && (
              <div className="mb-4">
                <WritingFactLedger
                  key={`${stage}:${selectedKey}`}
                  snapshot={snapshot}
                  unitKey={stage === 3 ? selectedKey : undefined}
                />
              </div>
            )}
          {stage === 0 && (
            <SettingsStage
              key={id}
              compact={compact}
              draftKey={`screenplay:requirements:${accountId}:${id}`}
              snapshot={draftSnapshot}
              authors={authors.data ?? []}
              busy={busy}
              analyzingIdea={manualJob?.action === "inspect_requirements"}
              improvingIdea={manualJob?.action === "analyze_requirements"}
              onAnalyze={() => job("inspect_requirements", "idea", "global")}
              onImprove={() => job("analyze_requirements", "idea", "global")}
              onAdopt={(candidateRevisionId, suggestionIds) =>
                perform(`${writingUrl(id)}/requirements-suggestions`, {
                  expectedVersion: snapshot.version,
                  candidateRevisionId,
                  suggestionIds,
                })
              }
              onConfirm={(revisionId) =>
                perform(`${writingUrl(id)}/requirements-baseline`, {
                  expectedVersion: snapshot.version,
                  revisionId,
                })
              }
              reviewingIdea={
                manualJob?.action === "review" &&
                manualJob.artifactKind === "idea" &&
                !manualJob.directRepair
              }
              onReviewIdea={() => job("review", "idea", "global")}
              repairingIdea={
                manualJob?.artifactKind === "idea" &&
                (manualJob.action === "revise" ||
                  (manualJob.action === "review" && !!manualJob.directRepair))
              }
              repairingSelectedIdea={
                manualJob?.artifactKind === "idea" &&
                !!manualJob.repairSelection
              }
              onRepairIdea={(selection) =>
                jobHandler(
                  "revise",
                  "idea",
                  "global",
                  undefined,
                  undefined,
                  undefined,
                  selection
                )
              }
              onSnapshot={apply}
              onError={error}
              onManageAuthors={() => setShowAuthors(true)}
              onDirtyChange={(dirty) =>
                setDirtyIds((prev) => ({ ...prev, settings: dirty }))
              }
              onReload={() => query.refetch()}
              onReferencesDirtyChange={(dirty) =>
                setDirtyIds((prev) => ({ ...prev, references: dirty }))
              }
              onOpenSkeleton={() => selectStage(1)}
            />
          )}
          {stage === 1 && (
            <div className="space-y-3">
              <section
                aria-label="生成骨架与人物"
                className="border-border space-y-3 rounded-xl border p-4 text-sm"
              >
                <p role="status" className="text-muted-foreground">
                  {requirementsBaseline ? (
                    `使用已确认的故事需求基准 · 修订 ${requirementsBaseline.revisionId.slice(0, 8)}`
                  ) : (
                    <>
                      <span>正式故事骨架尚未生成。</span>{" "}
                      <span>请先确认故事需求基准。</span>{" "}
                      <span>确认后再生成正式骨架。</span>
                    </>
                  )}
                </p>
                {!requirementsBaseline && !creationStep && (
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    onClick={() => selectStage(0)}
                  >
                    前往故事需求审核
                  </button>
                )}
                {requirementsBaseline &&
                  idea &&
                  requirementsBaseline.revisionId !== idea.revisionId && (
                    <p className="text-muted-foreground">
                      需求有较新的待确认草稿，本次仍使用已确认基准。
                    </p>
                  )}
                {skeleton?.stale && (
                  <p className="text-muted-foreground">下方是旧版骨架。</p>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block text-xs">
                    骨架方案数
                    <select
                      value={skeletonOptionCount}
                      disabled={busy || active}
                      className={`${WRITING_INPUT} mt-1`}
                      onChange={(event) =>
                        setSkeletonOptionCount(Number(event.target.value))
                      }
                    >
                      <option value={1}>1 套</option>
                      <option value={2}>2 套</option>
                      <option value={3}>3 套</option>
                    </select>
                  </label>
                  <WritingActionButton
                    pending={skeletonGenerating}
                    pendingLabel={
                      skeleton?.revisionId
                        ? "重新生成故事骨架中…"
                        : "生成故事骨架中…"
                    }
                    className={WRITING_PRIMARY}
                    disabled={
                      !requirementsBaseline ||
                      requiresNewBaseline ||
                      busy ||
                      active ||
                      hasUnsaved ||
                      !!skeleton?.locked ||
                      !skeletonModel.configId ||
                      !skeletonModel.modelId
                    }
                    onClick={() =>
                      void job(
                        "skeleton",
                        "skeleton",
                        "global",
                        false,
                        undefined,
                        skeletonOptionCount
                      )
                    }
                  >
                    {skeleton?.revisionId ? "重新生成故事骨架" : "生成故事骨架"}
                  </WritingActionButton>
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    onClick={() => selectStage(0)}
                  >
                    返回故事需求
                  </button>
                </div>
                {!skeletonModel.configId || !skeletonModel.modelId ? (
                  <p className="text-amber-200">
                    请先在故事需求中保存文字 AI 模型。
                  </p>
                ) : null}
                {skeletonOptionCount > 1 && (
                  <p className="text-muted-foreground text-xs">
                    生成多套骨架使用一次文字模型调用，采用方案后可独立审核。
                  </p>
                )}
                {skeleton?.locked && <p>当前骨架已锁定，解锁后可重新生成。</p>}
                {skeletonFailed && (
                  <p role="alert" className="text-destructive">
                    {latestSkeletonJob.error || "生成故事骨架未完成。"} 可重试。
                  </p>
                )}
              </section>
              {editor("skeleton", "global", "故事骨架")}
              <WritingStageSettings
                key="skeletonReview"
                scope="skeletonReview"
                snapshot={draftSnapshot}
                disabled={
                  busy ||
                  !!snapshot.activeJob ||
                  Object.entries(dirtyIds).some(
                    ([key, dirty]) => key !== "skeletonSettings" && dirty
                  )
                }
                onSnapshot={apply}
                onReload={() => void query.refetch()}
                onDirtyChange={(dirty) =>
                  setDirtyIds((prev) => ({ ...prev, skeletonSettings: dirty }))
                }
              />
            </div>
          )}
          {stage === 2 && (
            <div className="space-y-8">
              {!writingUpstreamReady(skeleton) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/10 p-3 text-sm">
                  <p>
                    {writingUpstreamBlockReason(skeleton, "故事骨架") ??
                      "请先审核当前版本的故事骨架，再生成全剧规划。"}
                  </p>
                  <button
                    className={WRITING_BUTTON}
                    onClick={() => selectStage(1)}
                  >
                    前往故事骨架
                  </button>
                </div>
              )}
              <WritingStageSettings
                key="planning"
                scope="planning"
                snapshot={draftSnapshot}
                disabled={
                  busy ||
                  active ||
                  Object.entries(dirtyIds).some(
                    ([key, dirty]) => key !== "planSettings" && dirty
                  )
                }
                onSnapshot={apply}
                onReload={() => void query.refetch()}
                onDirtyChange={(dirty) =>
                  setDirtyIds((prev) => ({ ...prev, planSettings: dirty }))
                }
              />
              {editor("plan", "global", "全剧规划")}
              {isSavedWritingArtifact(plan) &&
                plan?.projectionStatus === "current" && (
                  <WritingStoryCanvas
                    snapshot={snapshot}
                    selected={selectedKey}
                    onSnapshot={apply}
                    onError={error}
                    onDirtyChange={(dirty) =>
                      setDirtyIds((prev) => ({ ...prev, canvas: dirty }))
                    }
                    blocked={
                      busy ||
                      active ||
                      Object.entries(dirtyIds).some(
                        ([key, dirty]) => key !== "canvas" && dirty
                      )
                    }
                    onSelect={(key) => {
                      if (hasUnsaved) {
                        error("请先保存当前修改，再切换写作单元。");
                        return;
                      }
                      setSelected(key);
                      setStage(3);
                    }}
                  />
                )}
            </div>
          )}
          {stage === 3 && (
            <div className="space-y-7">
              {singleBeat && (
                <details className="rounded-lg border p-3 text-sm">
                  <summary className="cursor-pointer font-medium">
                    本集关键场面
                  </summary>
                  <p className="mt-2 leading-relaxed break-words whitespace-pre-line">
                    {formatDramaticBeat(singleBeat, true)}
                  </p>
                </details>
              )}
              {compact && !savedScript ? (
                <div className="space-y-3 text-sm">
                  <p>第一稿保存后会显示在这里。已有剧本也可以自己填写。</p>
                  <button
                    className={WRITING_BUTTON}
                    onClick={() => setAdvanced(true)}
                  >
                    手写或粘贴剧本
                  </button>
                </div>
              ) : snapshot.units.length ? (
                <>
                  {!compact && selection}
                  {!compact && currentUnit?.summary && (
                    <p className="text-muted-foreground text-sm">
                      {currentUnit.summary}
                    </p>
                  )}
                  {!compact && (!outlineEditor || !beatsEditor) && (
                    <button
                      className={WRITING_BUTTON}
                      onClick={() => setSupplementing(true)}
                    >
                      补写本集大纲与节拍
                    </button>
                  )}
                  <div className="space-y-8">
                    {compact
                      ? [scriptEditor]
                      : showSavedScriptFirst
                        ? [scriptEditor, outlineEditor, beatsEditor]
                        : [outlineEditor, beatsEditor, scriptEditor]}
                  </div>
                </>
              ) : (
                <div className="text-muted-foreground space-y-3 py-12 text-center">
                  <BookOpen size={30} className="mx-auto" />
                  {requirementsBaseline?.creativeSettings.specification
                    .medium === "short_drama" ? (
                    <>
                      <p>
                        可先按确认的集数建立空白分集，直接写大纲、节拍或正文。后续规划按集号关联稿件。
                      </p>
                      <WritingActionButton
                        className={WRITING_PRIMARY}
                        disabled={active || busy || hasUnsaved}
                        pending={initializing}
                        pendingLabel="正在建立空白分集…"
                        onClick={async () => {
                          setInitializing(true);
                          await perform(
                            `${writingUrl(id)}/initialize-episodes`,
                            { expectedVersion: snapshot.version }
                          );
                          setInitializing(false);
                        }}
                      >
                        建立{" "}
                        {
                          requirementsBaseline.creativeSettings.specification
                            .episodeCount
                        }{" "}
                        集空白稿
                      </WritingActionButton>
                    </>
                  ) : (
                    <p>
                      先完成骨架和全剧规划，逐集/场/段写作单元会保存在这里。
                    </p>
                  )}
                  <button
                    className={WRITING_BUTTON}
                    onClick={() => selectStage(2)}
                  >
                    前往全剧规划
                  </button>
                </div>
              )}
              {!singleEpisode && (
                <section
                  className="border-border space-y-3 rounded-xl border p-4"
                  aria-label="分段续写"
                >
                  <h2 className="font-medium">按分段继续写作</h2>
                  {part ? (
                    <>
                      <label className="block text-sm">
                        选择写作分段
                        <select
                          aria-label="选择写作分段"
                          className={`${WRITING_INPUT} mt-2`}
                          value={part.id}
                          disabled={busy || active || hasUnsaved}
                          onChange={(event) =>
                            setSelectedPart(event.target.value)
                          }
                        >
                          {parts.map((part) => (
                            <option key={part.id} value={part.id}>
                              Part {part.number} · {part.title}（{part.start}—
                              {part.end}
                              {unitLabel(snapshot.settings)}）
                            </option>
                          ))}
                        </select>
                      </label>
                      <p className="text-sm">
                        本段正文 {part.written}/{part.total} · 当前已审{" "}
                        {part.reviewed}/{part.total}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {part.nextOrder
                          ? `下一步：第 ${part.nextOrder} ${unitLabel(snapshot.settings)} · 先完成该单元尚缺或待审的步骤`
                          : "本段大纲、节拍和正文已审；可以选择其他分段或继续全剧。"}
                      </p>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-muted-foreground text-sm">
                        {isSavedWritingArtifact(plan)
                          ? "当前规划尚未通过有效审核，请先完成规划审核再按段续写。"
                          : "保存并审核全剧规划后，即可按段续写。"}
                      </p>
                      {snapshot.units.length > 0 && (
                        <button
                          type="button"
                          className={WRITING_BUTTON}
                          onClick={() => selectStage(2)}
                        >
                          前往全剧规划
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <WritingActionButton
                      pending={activeAutoButton === "part"}
                      pendingLabel="本段写作中…"
                      className={WRITING_PRIMARY}
                      disabled={
                        !part ||
                        !nextInPart ||
                        busy ||
                        active ||
                        hasUnsaved ||
                        !snapshot.settings.configId
                      }
                      onClick={() => part && void auto("part", part.scope)}
                    >
                      续写本段
                    </WritingActionButton>
                    <WritingActionButton
                      pending={activeAutoButton === "remaining"}
                      pendingLabel="自动写作中…"
                      className={WRITING_BUTTON}
                      disabled={
                        busy ||
                        active ||
                        hasUnsaved ||
                        !snapshot.settings.configId
                      }
                      onClick={() => void auto("remaining")}
                    >
                      自动写完剩余
                    </WritingActionButton>
                  </div>
                  <p className="text-muted-foreground text-xs">
                    本段按当前规划版本逐单元保存，已完成且审核有效的稿件会跳过；锁定或未知问题先停下核对。自动写完剩余将切换为全剧范围，不覆盖已有有效稿。
                  </p>
                </section>
              )}
              {!compact && (
                <WritingStageSettings
                  key="screenplay"
                  scope="screenplay"
                  snapshot={draftSnapshot}
                  disabled={
                    busy ||
                    active ||
                    Object.entries(dirtyIds).some(
                      ([key, dirty]) => key !== "screenplaySkills" && dirty
                    )
                  }
                  onSnapshot={apply}
                  onReload={() => void query.refetch()}
                  onDirtyChange={(dirty) =>
                    setDirtyIds((prev) => ({
                      ...prev,
                      screenplaySkills: dirty,
                    }))
                  }
                />
              )}
            </div>
          )}
          {stage === 4 && compact && (
            <div className="space-y-3 text-sm">
              <h2 className="font-semibold">下载剧本</h2>
              {savedScript && currentScript ? (
                <>
                  <p>
                    文件包含第 {currentScript.version} 版正文。可选 DOCX、TXT 或
                    JSON 格式。
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {["txt", "json"].map((format) => (
                      <a
                        key={format}
                        className={WRITING_BUTTON}
                        href={`${writingUrl(id)}/export?format=${format}&unitKey=${encodeURIComponent(selectedKey)}`}
                      >
                        下载剧本 {format.toUpperCase()}
                      </a>
                    ))}
                  </div>
                </>
              ) : (
                <p>正文保存后，可在这里下载剧本。</p>
              )}
            </div>
          )}
          {stage === 4 && !compact && (
            <div className="space-y-6">
              <div>
                <h2 className="text-lg font-semibold">审阅与下载</h2>
                <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
                  写齐、AI 已审和人工确认分别统计。已保存的待修稿也可以下载。
                </p>
              </div>
              {snapshot.units.length > 0 && selection}
              <div className="border-border space-y-3 rounded-xl border p-4">
                <h3 className="font-medium">下载剧本正文</h3>
                <p className="text-muted-foreground text-sm">
                  已保存正文 {p.scripts}/{p.total} · 当前已审 {p.reviewed}/
                  {p.total}
                </p>
                <div className="flex flex-wrap gap-2">
                  {savedScript ? (
                    ["txt", "json", "docx"].map((format) => (
                      <a
                        key={format}
                        href={`${writingUrl(id)}/export?format=${format}&unitKey=${encodeURIComponent(selectedKey)}`}
                        className={`${WRITING_BUTTON} flex items-center gap-1`}
                      >
                        <Download size={14} />
                        下载当前{unitLabel(snapshot.settings)} .{format}
                      </a>
                    ))
                  ) : (
                    <p className="text-muted-foreground text-sm">
                      当前{unitLabel(snapshot.settings)}保存正文后即可下载。
                    </p>
                  )}
                </div>
                {p.scripts > 0 && (
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={`${writingUrl(id)}/export?format=txt`}
                      className={WRITING_BUTTON}
                    >
                      下载{p.scripts === p.total ? "全剧" : "已有正文"} TXT
                    </a>
                    <a
                      href={`${writingUrl(id)}/export?format=json`}
                      className={WRITING_BUTTON}
                    >
                      下载{p.scripts === p.total ? "全剧" : "已有正文"} JSON
                    </a>
                    <a
                      href={`${writingUrl(id)}/export?format=docx`}
                      className={WRITING_BUTTON}
                    >
                      下载{p.scripts === p.total ? "全剧" : "已有正文"} DOCX
                    </a>
                  </div>
                )}
                <p className="text-muted-foreground text-xs">
                  文件包含当前已保存的正文。使用「时间分镜」的导入入口可上传
                  TXT、JSON 或 DOCX。
                </p>
              </div>
              {planningDownloads.length > 0 && (
                <section
                  aria-label="下载创作稿"
                  className="border-border space-y-3 rounded-xl border p-4"
                >
                  <h3 className="font-medium">下载创作稿</h3>
                  <div className="flex flex-wrap gap-2">
                    {planningDownloads.map(({ kind, label, artifact }) => (
                      <a
                        key={kind}
                        href={`${writingUrl(id)}/export?format=txt&kind=${kind}${artifact?.unitKey !== "global" ? `&unitKey=${encodeURIComponent(selectedKey)}` : ""}`}
                        className={WRITING_BUTTON}
                      >
                        下载{label} TXT
                      </a>
                    ))}
                  </div>
                </section>
              )}
              <section
                aria-label="全剧终审"
                className="border-border space-y-3 rounded-xl border p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-medium">全剧终审</h3>
                  <WritingActionButton
                    pending={
                      (pendingJob ?? snapshot.activeJob)?.action ===
                      "final_review"
                    }
                    pendingLabel="全剧终审中…"
                    type="button"
                    className={WRITING_PRIMARY}
                    disabled={!finalReady || active || busy || hasUnsaved}
                    onClick={() => void job("final_review", "plan", "global")}
                  >
                    {finalReview ? "重新终审全剧" : "审核全剧十维"}
                  </WritingActionButton>
                </div>
                {!finalReady && (
                  <div className="flex flex-wrap items-center gap-2 text-sm text-amber-200">
                    <p>
                      {planApproved
                        ? "全部单元的稿件通过审核后可进行全剧终审。"
                        : (writingUpstreamBlockReason(plan, "全剧规划") ??
                          "请先完成当前全剧规划的审核。")}
                    </p>
                    <button
                      type="button"
                      className={WRITING_BUTTON}
                      onClick={() => selectStage(planApproved ? 3 : 2)}
                    >
                      {planApproved ? "前往分集写作" : "前往全剧规划"}
                    </button>
                  </div>
                )}
                {plan && finalReview && (
                  <WritingReviewPanel
                    artifact={{ ...plan, review: finalReview }}
                    label="全剧终审意见"
                    actionLabel="全剧终审"
                    onLocateEpisode={(episode) => {
                      const unit = snapshot.units.find(
                        (item) => item.order === episode
                      );
                      if (unit) {
                        selectUnit(unit.key);
                        selectStage(3);
                      }
                    }}
                    onLocateIssue={(issue) => {
                      const order = issue.location.match(
                        /(?:第\s*)?(\d+)\s*(?:集|场|段)/
                      )?.[1];
                      const unit = snapshot.units.find(
                        (item) => item.order === Number(order)
                      );
                      if (!unit) return null;
                      return {
                        label: `前往第 ${unit.order} ${unitLabel(snapshot.settings)}`,
                        go: () => {
                          selectUnit(unit.key);
                          selectStage(3);
                        },
                      };
                    }}
                  />
                )}
              </section>
              <WritingRepairBatch
                snapshot={snapshot}
                blocked={busy || active || hasUnsaved}
                activeJob={snapshot.activeJob}
                onMutate={(request) =>
                  perform(`${writingUrl(id)}/repair-batch`, request)
                }
                onReview={(unitKey, candidateRevisionId) =>
                  jobHandler("review", "script", unitKey, candidateRevisionId)
                }
              />
              {episodePanel}
              {production && !episodePanel && (
                <section
                  aria-label="制作核验"
                  className="border-border space-y-2 rounded-xl border p-4 text-sm"
                >
                  <h3 className="font-medium">制作核验</h3>
                  <p>
                    {production.review.production === "needs_review"
                      ? "需核对剧本正文"
                      : "待读演与制作验证"}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {production.scenes.length} 场 · 角色{" "}
                    {production.assets.characters.length} · 道具{" "}
                    {production.assets.props.length} · 场景地点{" "}
                    {production.assets.locations.length}
                    {` · 对白估时 ${production.minimumSpeechSeconds} 秒 / 目标 ${production.targetSeconds} 秒`}
                  </p>
                  {production.issues.filter(
                    ({ category }) => category === "production"
                  ).length > 0 && (
                    <ul className="text-muted-foreground list-disc space-y-1 pl-4 text-xs">
                      {production.issues
                        .filter(({ category }) => category === "production")
                        .map(({ message }, index) => (
                          <li key={index}>{message}</li>
                        ))}
                    </ul>
                  )}
                </section>
              )}
              {savedScript && currentScript && (
                <>
                  <div className="border-border rounded-xl border p-4">
                    <p className="text-sm font-medium">
                      第 {currentUnit?.order} {unitLabel(snapshot.settings)} ·{" "}
                      {currentUnit?.title}
                    </p>
                    <p className="text-muted-foreground mt-2 text-xs">
                      正文 {currentScript.text.length} 字符 · 版本{" "}
                      {currentScript.version} ·{" "}
                      {currentScript.confirmed ? "已人工确认" : "待人工确认"}
                    </p>
                    <button
                      className={`${WRITING_BUTTON} mt-3`}
                      onClick={() => selectStage(3)}
                    >
                      前往脚本审核与确认
                    </button>
                  </div>
                </>
              )}
              <WritingStageSettings
                key="finalReview"
                scope="finalReview"
                snapshot={draftSnapshot}
                disabled={
                  busy ||
                  active ||
                  Object.entries(dirtyIds).some(
                    ([key, dirty]) => key !== "finalReviewSkills" && dirty
                  )
                }
                onSnapshot={apply}
                onReload={() => void query.refetch()}
                onDirtyChange={(dirty) =>
                  setDirtyIds((prev) => ({ ...prev, finalReviewSkills: dirty }))
                }
              />
            </div>
          )}
        </div>
      </div>
      {!compact && (
        <details className="border-border rounded-xl border p-4">
          <summary className="text-muted-foreground cursor-pointer text-sm">
            任务与恢复记录（{snapshot.jobs.length}）
          </summary>
          <div className="mt-3 space-y-2">
            {snapshot.jobs.map((j) => (
              <div key={j.id} className="border-border border-t pt-2 text-xs">
                <p>
                  {JOB_ACTIONS[j.action]} · {j.unitKey} · {j.status}
                </p>
                <p className="text-muted-foreground mt-1">
                  {new Date(j.createdAt).toLocaleString("zh-CN")} · {j.id}
                </p>
                {j.error && (
                  <p className="mt-1 text-amber-200">历史记录：{j.error}</p>
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {showAuthors && (
        <WritingAuthors
          authors={authors.data ?? []}
          onClose={() => setShowAuthors(false)}
          onRefresh={() => authors.refetch()}
        />
      )}
    </div>
  );
}

function SettingsStage({
  compact,
  draftKey,
  snapshot,
  authors,
  busy,
  analyzingIdea,
  improvingIdea,
  onAnalyze,
  onImprove,
  onAdopt,
  onConfirm,
  reviewingIdea,
  onReviewIdea,
  repairingIdea,
  repairingSelectedIdea,
  onRepairIdea,
  onSnapshot,
  onError,
  onManageAuthors,
  onReload,
  onOpenSkeleton,
  onDirtyChange,
  onReferencesDirtyChange,
}: {
  compact: boolean;
  draftKey: string;
  snapshot: WritingSnapshot;
  authors: WritingAuthorSnapshot[];
  busy: boolean;
  analyzingIdea: boolean;
  improvingIdea: boolean;
  onAnalyze: () => Promise<void>;
  onImprove: () => Promise<void>;
  onAdopt: (
    candidateRevisionId: string,
    suggestionIds: string[]
  ) => Promise<unknown>;
  onConfirm: (revisionId: string) => Promise<unknown>;
  reviewingIdea: boolean;
  onReviewIdea: () => Promise<void>;
  repairingIdea: boolean;
  repairingSelectedIdea: boolean;
  onRepairIdea: (selection?: WritingRepairSelection) => Promise<void>;
  onSnapshot: (s: WritingSnapshot) => void;
  onError: (s: string) => void;
  onManageAuthors: () => void;
  onReload: () => Promise<unknown>;
  onOpenSkeleton: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onReferencesDirtyChange: (dirty: boolean) => void;
}) {
  const [restored] = useState(() => readWritingDraft(draftKey));
  const [title, setTitle] = useState(restored?.title ?? snapshot.title);
  const [settings, setSettings] = useState<WritingSettings>(
    restored?.settings ?? snapshot.settings
  );
  const tagError = writingTagSelectionError(
    settings.tags,
    settings.primaryConflictTag
  );
  const [dirty, setDirty] = useState(!!restored);
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [referencesDirty, setReferencesDirty] = useState(false);
  const [productionOpen, setProductionOpen] = useState(false);
  const [productionDraft, setProductionDraft] = useState<{
    value: WritingSettings;
    version: number;
  }>();
  const [productionSaving, setProductionSaving] = useState(false);
  const [productionError, setProductionError] = useState("");
  const productionConflict =
    !!productionDraft && productionDraft.version !== snapshot.version;

  const modelReady =
    !!snapshot.settings.modelId && !!snapshot.settings.configId;
  const idea = snapshot.artifacts.find((artifact) => artifact.kind === "idea");
  const ideaReview = snapshot.jobs.find(
    (entry) => entry.artifactKind === "idea"
  );
  const ideaRepairUnavailable =
    dirty ||
    !!productionDraft ||
    productionSaving ||
    saving ||
    referencesDirty ||
    busy ||
    !!snapshot.activeJob ||
    snapshot.jobs.some((entry) => entry.status === "UNKNOWN");
  const selectedIdeaButton = "repair-selected-idea";
  const ideaRepair = useWritingRepairSelection(
    idea,
    ideaRepairUnavailable,
    selectedIdeaButton,
    selectedIdeaButton,
    false
  );
  const canRepairIdea = ideaRepair.revisionIssues.some(
    (entry) => entry.actionable
  );
  const recheckingIdea = snapshot.activeJob?.action === "review";
  const [base, setBase] = useState(restored?.version ?? snapshot.version);
  const dirtyRef = useRef(!!restored);
  const conflict = dirty && base !== snapshot.version;
  const onDirty = useRef(onDirtyChange);
  useEffect(() => {
    if (restored) onDirty.current(true);
    // 恢复的需求草稿仍参与工作台的未保存检查。
  }, [restored]);

  useEffect(() => {
    if (!dirtyRef.current) {
      setSettings(snapshot.settings);
      setTitle(snapshot.title);
    }
  }, [snapshot.settings, snapshot.title, snapshot.version]);
  const change = (value: WritingSettings, nextTitle = title) => {
    const version = dirtyRef.current ? base : snapshot.version;
    setBase(version);
    dirtyRef.current = true;
    setDirty(true);
    onDirtyChange(true);
    setSettings(value);
    setTitle(nextTitle);
    setSaveError("");
    storeWritingDraft(draftKey, {
      title: nextTitle,
      settings: value,
      version,
      operationId: "",
    });
  };
  const save = async () => {
    if (tagError) return;
    setSaving(true);
    setSaveError("");
    try {
      const result = await writingRequest<WritingSnapshot>(
        writingUrl(snapshot.id),
        { title, settings, expectedVersion: base },
        "PATCH"
      );
      storeWritingDraft(draftKey, null);
      dirtyRef.current = false;
      setDirty(false);
      onDirtyChange(!!productionDraft);
      onSnapshot(result);
      onError("");
    } catch (e) {
      setSaveError(
        e instanceof Error ? e.message : "保存未完成，当前输入已保留"
      );
      void onReload();
    } finally {
      setSaving(false);
    }
  };
  const updateProduction = (value: WritingSettings) => {
    setProductionDraft({
      value,
      version: productionDraft?.version ?? snapshot.version,
    });
    setProductionError("");
    onDirtyChange(true);
  };
  const saveProduction = async () => {
    if (!productionDraft || productionConflict) return;
    setProductionSaving(true);
    setProductionError("");
    try {
      const result = await writingRequest<WritingSnapshot>(
        writingUrl(snapshot.id),
        {
          settings: productionDraft.value,
          expectedVersion: productionDraft.version,
        },
        "PATCH"
      );
      setProductionDraft(undefined);
      onDirtyChange(dirty);
      onSnapshot(result);
    } catch (error) {
      setProductionError(
        error instanceof Error ? error.message : "保存生产设置失败，请重试。"
      );
      await onReload();
    } finally {
      setProductionSaving(false);
    }
  };
  const reviewControls = (
    <section aria-label="故事需求审核">
      <div className="space-y-2">
        {idea?.review && (
          <WritingReviewPanel
            artifact={{ ...idea, stale: idea.stale || dirty }}
            label="故事创意十维自检"
            revisionSelection={ideaRepair.selection}
            onLocateIssue={(issue) => {
              const field = issue.requirementField;
              if (!field) return null;
              const label =
                field === "requirements"
                  ? "故事需求"
                  : (STORY_CONSTRAINT_FIELDS[
                      field as keyof typeof STORY_CONSTRAINT_FIELDS
                    ] ??
                    STORY_BRIEF_FIELDS[
                      field as keyof typeof STORY_BRIEF_FIELDS
                    ]);
              if (!label) return null;
              return {
                label: `定位到${label}`,
                go: () => {
                  const input = document.getElementById(
                    writingRequirementsFieldId(field)
                  );
                  if (!(input instanceof HTMLTextAreaElement)) return;
                  for (
                    let parent = input.parentElement;
                    parent;
                    parent = parent.parentElement
                  )
                    if (parent instanceof HTMLDetailsElement)
                      parent.open = true;
                  input.scrollIntoView({ block: "center" });
                  input.focus({ preventScroll: true });
                  const at =
                    issue.evidence && input.value.indexOf(issue.evidence);
                  if (typeof at === "number" && at >= 0)
                    input.setSelectionRange(at, at + issue.evidence.length);
                },
              };
            }}
          />
        )}
        <WritingActionButton
          pending={reviewingIdea}
          pendingLabel="审核故事需求中…"
          className={WRITING_BUTTON}
          disabled={
            ideaRepairUnavailable ||
            !settings.requirements.trim() ||
            !modelReady
          }
          onClick={() => void onReviewIdea()}
        >
          审核故事需求
        </WritingActionButton>
        {(canRepairIdea || (repairingIdea && !repairingSelectedIdea)) && (
          <WritingActionButton
            pending={repairingIdea && !repairingSelectedIdea}
            pendingLabel={
              recheckingIdea ? "复审故事需求中…" : "正在生成修复建议…"
            }
            className={WRITING_BUTTON}
            disabled={ideaRepairUnavailable || !modelReady}
            onClick={() => void onRepairIdea()}
          >
            修复审核问题
          </WritingActionButton>
        )}
        {(ideaRepair.hasSelectable || repairingSelectedIdea) && (
          <WritingActionButton
            id={selectedIdeaButton}
            pending={repairingSelectedIdea}
            pendingLabel={
              recheckingIdea
                ? "正在复审选中问题的修复…"
                : "正在生成选中问题的修复建议…"
            }
            className={WRITING_BUTTON}
            disabled={
              ideaRepairUnavailable || !ideaRepair.request || !modelReady
            }
            onClick={() =>
              ideaRepair.request && void onRepairIdea(ideaRepair.request)
            }
          >
            仅修复选中问题
          </WritingActionButton>
        )}
        {dirty && (
          <p className="text-muted-foreground text-xs">
            保存故事需求后可审核当前创意。
          </p>
        )}
        {ideaReview?.error && !reviewingIdea && (
          <p role="alert" className="text-destructive text-xs">
            {ideaReview.error}
          </p>
        )}
      </div>
    </section>
  );
  return (
    <div className="space-y-6">
      {(!compact || dirty) && (
        <div className="border-border bg-card sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
          <p className="text-muted-foreground text-xs">
            {dirty
              ? "尚未保存；启动新任务前请先保存需求。"
              : "需求已保存。修改上游要求会保留现有稿件并使相关审核过时。"}
          </p>
          <WritingActionButton
            pending={saving}
            pendingLabel="保存故事需求中…"
            className={compact ? WRITING_BUTTON : WRITING_PRIMARY}
            disabled={
              !dirty ||
              productionSaving ||
              saving ||
              referencesDirty ||
              !!snapshot.activeJob ||
              !!tagError ||
              !settings.requirements.trim() ||
              conflict
            }
            onClick={() => void save()}
          >
            保存故事需求
          </WritingActionButton>
          {dirty && tagError && (
            <p role="status" className="text-muted-foreground text-xs">
              {tagError}。可在体裁标签中调整。
            </p>
          )}
        </div>
      )}
      {saveError && (
        <p role="alert" className="text-destructive text-sm">
          {saveError}。当前输入仍在此处。
        </p>
      )}
      {conflict && (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-amber-500/40 p-3 text-sm"
        >
          <p>服务器已有较新的故事需求。本地输入已保留，请先比较再保存。</p>
          <details>
            <summary className="cursor-pointer">查看服务器版本</summary>
            <p className="mt-2 font-medium">{snapshot.title}</p>
            <p className="break-words whitespace-pre-wrap">
              {snapshot.settings.requirements}
            </p>
          </details>
          <button
            type="button"
            className={WRITING_BUTTON}
            onClick={() => {
              setBase(snapshot.version);
              storeWritingDraft(draftKey, {
                title,
                settings,
                version: snapshot.version,
                operationId: "",
              });
              setSaveError("");
            }}
          >
            已核对，继续编辑本地稿
          </button>
        </div>
      )}
      {compact ? (
        <label className="block text-sm font-medium">
          故事梗概
          <textarea
            aria-label="故事需求"
            className={`${WRITING_INPUT} mt-2 min-h-44 leading-7`}
            value={settings.requirements}
            maxLength={20000}
            disabled={saving || busy || !!snapshot.activeJob}
            onChange={(event) =>
              change({
                ...upgradeWritingRequirements(settings),
                requirements: event.target.value,
              })
            }
          />
          {!settings.requirements.trim() && (
            <span>请先填写故事梗概，再保存故事需求。</span>
          )}
        </label>
      ) : (
        <WritingSettingsForm
          value={settings}
          onChange={change}
          authors={authors}
          references={snapshot.references}
          disabled={
            saving ||
            productionSaving ||
            referencesDirty ||
            !!snapshot.activeJob
          }
          onManageAuthors={onManageAuthors}
          productionOpen={productionOpen}
          onProductionToggle={setProductionOpen}
          productionValue={productionDraft?.value ?? snapshot.settings}
          onProductionChange={updateProduction}
          productionDisabled={
            productionSaving ||
            saving ||
            referencesDirty ||
            busy ||
            !!snapshot.activeJob
          }
          productionFooter={
            <div className="flex flex-wrap items-center gap-2">
              <WritingActionButton
                className={WRITING_PRIMARY}
                pending={productionSaving}
                pendingLabel="保存生产设置中…"
                disabled={
                  !productionDraft ||
                  productionConflict ||
                  productionSaving ||
                  saving ||
                  referencesDirty ||
                  busy ||
                  !!snapshot.activeJob
                }
                onClick={() => void saveProduction()}
              >
                保存生产设置
              </WritingActionButton>
              {productionDraft && (
                <button
                  type="button"
                  className={WRITING_BUTTON}
                  disabled={productionSaving}
                  onClick={() => {
                    setProductionDraft(undefined);
                    setProductionError("");
                    onDirtyChange(dirty);
                  }}
                >
                  放弃生产设置修改
                </button>
              )}
              {productionConflict && (
                <p role="alert" className="text-sm">
                  作品已更新。请重新核对生产设置后再保存。
                </p>
              )}
              {productionError && (
                <p role="alert" className="text-destructive text-sm">
                  {productionError}
                </p>
              )}
            </div>
          }
          titleField={
            <label className="block text-sm">
              作品名称
              <input
                aria-label="作品名称"
                className={`${WRITING_INPUT} mt-2`}
                value={title}
                maxLength={200}
                disabled={saving || referencesDirty || !!snapshot.activeJob}
                onChange={(event) =>
                  change(
                    upgradeWritingRequirements(settings),
                    event.target.value
                  )
                }
              />
            </label>
          }
          analysis={snapshot.requirementsAnalysis}
          ideaActions={
            <>
              <div className="flex flex-wrap gap-2">
                <WritingActionButton
                  className={WRITING_BUTTON}
                  pending={analyzingIdea}
                  pendingLabel="正在分析创意…"
                  disabled={ideaRepairUnavailable || !modelReady}
                  onClick={() => void onAnalyze()}
                >
                  AI 分析创意
                </WritingActionButton>
                <WritingActionButton
                  className={WRITING_BUTTON}
                  pending={improvingIdea}
                  pendingLabel="正在生成创意完善建议…"
                  disabled={ideaRepairUnavailable || !modelReady}
                  onClick={() => void onImprove()}
                >
                  AI 完善创意
                </WritingActionButton>
              </div>
              {!modelReady && (
                <p className="text-muted-foreground text-sm">
                  请先在
                  <button
                    className="text-primary underline"
                    type="button"
                    onClick={() => {
                      setProductionOpen(true);
                      document
                        .getElementById("writing-production-settings")
                        ?.scrollIntoView({ block: "start" });
                    }}
                  >
                    高级生产设置
                  </button>
                  选择并保存文字 AI 模型。
                </p>
              )}
              <WritingRequirementsSuggestions
                snapshot={snapshot}
                blocked={ideaRepairUnavailable}
                onAdopt={onAdopt}
              />
            </>
          }
          referenceControls={
            <WritingReferences
              snapshot={snapshot}
              onReload={onReload}
              onError={onError}
              blocked={dirty || !!productionDraft || saving || busy}
              onDirtyChange={(value) => {
                setReferencesDirty(value);
                onReferencesDirtyChange(value);
              }}
            />
          }
          reviewControls={
            <WritingRequirementsPanel
              snapshot={snapshot}
              blocked={ideaRepairUnavailable}
              dirty={dirty || referencesDirty}
              onConfirm={onConfirm}
              onOpenSkeleton={onOpenSkeleton}
              reviewControls={
                <>
                  {reviewControls}
                  <WritingRequirementsSuggestions
                    snapshot={snapshot}
                    blocked={ideaRepairUnavailable}
                    repair
                    onAdopt={onAdopt}
                  />
                </>
              }
            />
          }
        />
      )}
    </div>
  );
}
