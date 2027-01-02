import { blockedDraft, questionForAuthor } from "@/lib/screenplay/desk";
import { storyCardAdvice, wordsForSeconds } from "@/lib/screenplay/story-card";
import type { EpisodeTiming } from "@/lib/creation-duration";
import { directorSkeletonStep } from "../director/tools/writing";
import {
  readPerformanceReviews,
  type PerformanceReview,
} from "@/lib/performance-review";
import { readWritingStop } from "@/lib/screenplay/stop-reason";
import { recordWritingStop } from "./stop-record";
import {
  AUTHOR_ACCEPTED,
  acceptableScript,
  writingFix,
  hasCrossEpisodeGap,
  readthroughLimit,
} from "@/lib/screenplay/writing-options";
import {
  selectWritingSkills,
  skillVersions,
  type SkillUse,
} from "./skill-selection";
import { previewEventMove } from "@/lib/screenplay/plan-checks";
import { resolveScene } from "./scene-range";
import { Prisma, type PrismaClient, type WritingJob } from "@prisma/client";
import {
  isScopedPlanningEventEdit,
  writingPlanningImpact,
} from "@/lib/screenplay/planning-impact";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  writingReferencePurpose,
  type WritingReferencePurpose,
} from "@/lib/screenplay/reference-purpose";
import { writingTagSelectionError } from "@/lib/screenplay/tags";
import { resolveBuiltinWritingSkills } from "./builtin-skills";
import {
  isBundledWritingSkillId,
  writingSkillOptionAvailable,
} from "@/lib/screenplay/skills";
import { resolvePersonalWritingSkills } from "./personal-skills";
import {
  usesSkeletonReviewSettings,
  usesPlanningSettings,
  keepWrittenWith,
  writingDependencySettings,
  writingSettingsForJob,
} from "@/lib/screenplay/settings";
import { WRITING_SKILL_MODULES } from "@/lib/screenplay/skills";
import {
  selectWritingContinuity,
  writingUnitKeyOrder,
} from "@/lib/screenplay/continuity";
import {
  selectWritingStoryFacts,
  writingFactLedger,
} from "@/lib/screenplay/story-facts";
import {
  writingCausalLinks,
  writingDependencyImpact,
  writingPlanEpisodeInput,
} from "@/lib/screenplay/story-dependencies";
import {
  STORY_BRIEF_FIELDS,
  STORY_CONSTRAINT_FIELDS,
  upgradeWritingRequirements,
  writingBaselineSettings,
  writingCreativeSettings,
  writingIdeaContent,
  writingStoryRequirements,
  type WritingConfirmedRequirements,
} from "@/lib/screenplay/story-requirements";
import {
  readWritingRequirementsAnalysis,
  confirmedSuggestion,
  readWritingRequirementsSuggestions,
} from "@/lib/screenplay/requirements-suggestions";
import {
  WritingSettingsZ,
  defaultWritingSettings,
  WritingRepairSelectionZ,
  selectedWritingRepairIssues,
  WritingPlanZ,
  currentReview,
  canAdoptSkeletonRepair,
  writingRevisionIssues,
  answeredSkeletonIssues,
  guidedSkeletonIssues,
  directorDraftIssues,
  crossEpisodeIssue,
  blockingCrossEpisodeIssue,
  directorFinalReviewIssues,
  blocksDirectorWriting,
  canRepairReadthrough,
  groundedReadthroughIssue,
  isReadthroughIssue,
  writingReviewCanContinue,
  skeletonCandidateArtifact,
  planningCandidateArtifact,
  batchCandidateArtifact,
  writingReviewMatchesArtifact,
  WritingRunScopeZ,
  writingScopeMatchesPlan,
  writingScopeFullyReviewed,
  finalReviewMatchesScripts,
  hasCurrentFinalReview,
  writingUpstreamKinds,
  writingUpstreamReady,
  nextWritingStep,
  writingProgress,
  scriptStatus,
  writingReferenceSearchTerms,
  validateEpisodeText,
  WritingScriptTextZ,
  writingUnitKey,
  writingUnitCount,
  WRITING_ARTIFACT_KINDS,
  directorWrites,
} from "@/lib/screenplay/contracts";
import { type SkeletonRevisionDetails } from "@/lib/screenplay/skeleton-revision";
import type {
  WritingArtifactKind,
  WritingArtifactSnapshot,
  WritingAuthorSnapshot,
  WritingGenerationContext,
  WritingEngineResult,
  WritingJobRequest,
  WritingJobSnapshot,
  WritingReferenceSnapshot,
  WritingReview,
  WritingSettings,
  WritingSnapshot,
  WritingRunScope,
  WritingUnitSnapshot,
} from "@/lib/screenplay/types";

import type { WritingScriptImport } from "@/lib/screenplay/script-file";
import {
  previousPictureCheck,
  readthroughChecks,
} from "@/lib/screenplay/readthrough";
import { heldRevision, reminderReview } from "./kept-draft";
import { WritingGenerationError } from "./errors";
import {
  readWritingDraftResponse,
  readWritingReviewResponse,
  formatWritingArtifact,
  validateWritingContent,
} from "./generation";
import {
  pictureRecheckBase,
  directorCarryReviewId,
  directorScriptMissingDimensions,
  directorStructureEvidence,
} from "./quality-review";

function scriptSupplementKey(revisionId: string, dependenciesHash: string) {
  return `script-supplement:${revisionId}:${dependenciesHash}`;
}

export class WritingStoreError extends Error {
  constructor(
    message: string,
    public status = 409
  ) {
    super(message);
    this.name = "WritingStoreError";
  }
}
export type WritingTransaction = Prisma.TransactionClient;

export async function syncWritingPlanUnits(
  tx: WritingTransaction,
  workspaceId: string,
  units: NonNullable<WritingEngineResult["units"]>
) {
  // 先归档旧单元顺序，再按规划重新启用当前单元，历史稿件继续保留。
  const oldUnits = await tx.writingUnit.findMany({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  for (const [index, unit] of oldUnits.entries()) {
    await tx.writingUnit.update({
      where: { id: unit.id },
      data: { order: -100000 - index },
    });
  }
  // 关键场面归属于规划版本，单元索引表只同步原有导航字段。
  for (const { key, order, title, unitType, parentKey, summary } of units) {
    const unit = { key, order, title, unitType, parentKey, summary };
    await tx.writingUnit.upsert({
      where: { workspaceId_key: { workspaceId, key: unit.key } },
      create: { workspaceId, ...unit },
      update: unit,
    });
  }
}
export const writingJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const jsonObject = (value: Prisma.JsonValue) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};
function splitWritingSettings(raw: Prisma.JsonValue) {
  const { requirementsBaseline, ...settings } = jsonObject(raw);
  return {
    settings: settings as unknown as WritingSettings,
    requirementsBaseline:
      requirementsBaseline &&
      typeof requirementsBaseline === "object" &&
      !Array.isArray(requirementsBaseline) &&
      typeof requirementsBaseline.revisionId === "string" &&
      typeof requirementsBaseline.contentHash === "string"
        ? (requirementsBaseline as unknown as WritingConfirmedRequirements)
        : null,
  };
}

export function preserveWritingUnit(draft: WritingSnapshot, unitKey: string) {
  return draft.artifacts.some(
    (a) =>
      a.kind === "script" && a.unitKey === unitKey && a.authorProtected === true
  );
}
export function writingWorkflowSnapshot(
  snapshot: WritingSnapshot
): WritingSnapshot {
  return {
    ...snapshot,
    settings: writingBaselineSettings(
      snapshot.settings,
      snapshot.requirementsBaseline
    ),
  };
}
export function readWritingSkeletonOptionCount(snapshot: Prisma.JsonValue) {
  const { skeletonOptionCount } = jsonObject(snapshot);
  return skeletonOptionCount === 2 || skeletonOptionCount === 3
    ? skeletonOptionCount
    : 1;
}
export function readWritingJobTitle(snapshot: Prisma.JsonValue) {
  const { workspaceTitle } = jsonObject(snapshot);
  return typeof workspaceTitle === "string" ? workspaceTitle : undefined;
}
export function readWritingRevisionJob(snapshot: Prisma.JsonValue) {
  const fields = jsonObject(snapshot);
  const guidance = jsonObject(fields.directorGuidance ?? null);
  return {
    priorRepairReviewId:
      typeof fields.priorRepairReviewId === "string"
        ? fields.priorRepairReviewId
        : undefined,
    scriptSupplement:
      fields.directorContinuation === true &&
      fields.auto === true &&
      typeof fields.baseReviewId === "string" &&
      typeof fields.supplementSourceJobId === "string" &&
      Array.isArray(fields.scriptSupplement) &&
      fields.scriptSupplement.length &&
      fields.scriptSupplement.every((d): d is string => typeof d === "string")
        ? fields.scriptSupplement
        : undefined,
    pictureRecheck: fields.pictureRecheck === true,
    readthroughOnly: fields.readthroughOnly === true,
    directorDraftRepair:
      fields.directorContinuation === true &&
      fields.auto === true &&
      (fields.directorDraftRepair === "revise" ||
        fields.directorDraftRepair === "rewrite")
        ? (fields.directorDraftRepair as "revise" | "rewrite")
        : undefined,
    directorFinalRepair:
      fields.directorFinalRepair &&
      typeof fields.directorFinalRepair === "object" &&
      !Array.isArray(fields.directorFinalRepair)
        ? (fields.directorFinalRepair as WritingSnapshot["directorFinalRepair"])
        : undefined,
    directorGuidance:
      fields.directorContinuation === true &&
      typeof guidance.instruction === "string" &&
      typeof guidance.advice === "string"
        ? { instruction: guidance.instruction, advice: guidance.advice }
        : undefined,
    firstScriptJobId:
      typeof fields.firstScriptJobId === "string"
        ? fields.firstScriptJobId
        : undefined,
    scriptRewriteAdvice: Array.isArray(fields.scriptRewriteAdvice)
      ? fields.scriptRewriteAdvice.filter(
          (v): v is string => typeof v === "string"
        )
      : undefined,
    reuseScriptRevisionId:
      typeof fields.reuseScriptRevisionId === "string"
        ? fields.reuseScriptRevisionId
        : undefined,
    confirmRequirements: fields.confirmRequirements === true,
    completeAfterConfirmation: fields.completeAfterConfirmation === true,
    preserveScript: fields.preserveScript === true,
    plannedRepair: fields.plannedRepair === true,
    agentAnswer:
      typeof fields.agentAnswer === "string" ? fields.agentAnswer : undefined,
    revisionAdvice:
      typeof fields.revisionAdvice === "string"
        ? fields.revisionAdvice
        : undefined,
    revisionInstruction:
      typeof fields.revisionInstruction === "string"
        ? fields.revisionInstruction
        : undefined,
    directRepair:
      fields.directRepair === true || fields.skeletonRepair === true,
    candidateId:
      typeof fields.reviewCandidateRevisionId === "string"
        ? fields.reviewCandidateRevisionId
        : undefined,
    parentRevisionId:
      typeof fields.parentRevisionId === "string"
        ? fields.parentRevisionId
        : undefined,
    parentReviewId:
      typeof fields.parentReviewId === "string"
        ? fields.parentReviewId
        : undefined,
    reviewId:
      typeof fields.baseReviewId === "string" ? fields.baseReviewId : undefined,
    repairSelection: WritingRepairSelectionZ.safeParse(fields.repairSelection)
      .data,
    revisionIssueNumbers: Array.isArray(fields.revisionIssueNumbers)
      ? fields.revisionIssueNumbers.filter(
          (n): n is number => typeof n === "number"
        )
      : undefined,
  };
}
export const liveJobs = [
  "QUEUED",
  "CLAIMED",
  "SUBMITTING",
  "PROCESSING",
  "COMMITTING",
];
export const WRITING_LEASE_MS = 60_000;
const ownership = (userId: string, id: string) => ({
  id,
  userId,
  deletedAt: null,
});
export async function lockWritingWorkspace(
  tx: WritingTransaction,
  userId: string,
  id: string
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-workspace:${id}`},0))`;
  const workspace = await tx.writingWorkspace.findFirst({
    where: ownership(userId, id),
  });
  if (!workspace) throw new WritingStoreError("找不到剧本工作区", 404);
  return workspace;
}
function checkVersion(actual: number, expected: number) {
  if (actual !== expected)
    throw new WritingStoreError("服务器已有较新版本，请保留本地修改并重新载入");
}
export { writingUnitKeyOrder };
export function computeWritingDependencies(
  snapshot: Pick<WritingSnapshot, "settings" | "artifacts" | "references"> &
    Partial<Pick<WritingSnapshot, "title" | "requirementsBaseline">>,
  kind: WritingArtifactKind,
  unitKey: string,
  useFullPlan = false
) {
  const baseline = kind === "idea" ? null : snapshot.requirementsBaseline;
  const effectiveSettings = writingBaselineSettings(
    snapshot.settings,
    baseline
  );
  const kinds = writingUpstreamKinds(kind);
  const refs = (baseline?.references ?? snapshot.references)
    .filter((r) => effectiveSettings.referenceIds.includes(r.id))
    .map((r) => ({ id: r.id, hash: r.hash }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (kind === "idea" && effectiveSettings.requirementsFormat === 2)
    return stableHash({
      title: snapshot.title,
      settings: writingCreativeSettings(effectiveSettings),
      refs,
    });
  const source = snapshot.artifacts.filter(
    (a) =>
      kinds.includes(a.kind) &&
      (a.unitKey === "global" || a.unitKey === unitKey)
  );
  const scopedPlan =
    !useFullPlan &&
    unitKey !== "global" &&
    effectiveSettings.specification.medium === "short_drama"
      ? writingPlanEpisodeInput(
          source.find((a) => a.kind === "plan"),
          unitKey
        )
      : undefined;
  const previous = snapshot.artifacts
    .filter(
      (a) =>
        a.kind === "script" &&
        unitKey !== "global" &&
        writingUnitKeyOrder(a.unitKey) < writingUnitKeyOrder(unitKey)
    )
    .sort(
      (a, b) => writingUnitKeyOrder(b.unitKey) - writingUnitKeyOrder(a.unitKey)
    )
    .slice(0, 2);
  const continuity = selectWritingContinuity(
    { ...snapshot, settings: effectiveSettings },
    unitKey
  );
  // 保留已有稿件的依赖摘要格式。规划偏好只用于执行，不进入故事版本。
  const settings = writingDependencySettings(effectiveSettings);
  const review = snapshot.settings.skeletonSettings;
  const reviewSettings =
    kind === "skeleton"
      ? {
          ...settings,
          ...review?.model,
          skillIds: review?.skills?.skillIds,
          personalSkills: review?.skills?.personalSkills,
        }
      : settings;
  return stableHash({
    schemaVersion: 1,
    promptVersion: "writing-v1",
    settings,
    ...(settings.storyBrief || baseline
      ? { storyTitle: baseline?.title ?? snapshot.title }
      : {}),
    ...(baseline
      ? {
          requirementsBaseline: {
            revisionId: baseline.revisionId,
            contentHash: baseline.contentHash,
          },
        }
      : {}),
    // 两个任务共用骨架版本；配置相同时沿用已有的依赖摘要。
    ...(stableHash(reviewSettings) !== stableHash(settings)
      ? { reviewSettings }
      : {}),
    ...(kind === "skeleton" &&
    effectiveSettings.specification.medium === "short_drama" &&
    snapshot.settings.skeletonSettings?.storyDoctorEnabled === false
      ? { storyDoctorEnabled: false }
      : {}),
    references: refs,
    ...(continuity.length ? { continuity } : {}),
    // 数据库不同查询计划返回顺序不构成内容变化，依赖集合先规范排序。
    sources: [...source, ...previous]
      .map((a) => ({
        id: a.id,
        revision:
          a.kind === "plan" && scopedPlan ? "episode-plan-v1" : a.revisionId,
        hash: a.kind === "plan" && scopedPlan ? scopedPlan.hash : a.contentHash,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}
export function writingJobContinuationMarkers(snapshot: Prisma.JsonValue) {
  const fields = jsonObject(snapshot ?? null);
  return {
    ...(fields.auto === true ? { auto: true as const } : {}),
    ...(fields.directorContinuation === true
      ? { directorContinuation: true as const }
      : {}),
  };
}
const jobSnapshot = ({
  snapshot,
  ...job
}: {
  id: string;
  action: string;
  artifactKind: string;
  unitKey: string;
  status: string;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  snapshot?: Prisma.JsonValue;
}): WritingJobSnapshot => ({
  ...job,
  ...writingJobSkills(snapshot),
  ...writingJobContinuationMarkers(snapshot ?? null),
  ...(readWritingRevisionJob(snapshot ?? null).pictureRecheck && {
    pictureRecheck: true,
  }),
  ...(readWritingRevisionJob(snapshot ?? null).scriptSupplement && {
    scriptSupplement: true,
    scriptSupplementDimensions: readWritingRevisionJob(snapshot ?? null)
      .scriptSupplement,
  }),
  ...(jsonObject(snapshot ?? null).confirmRequirements === true
    ? { confirmRequirements: true }
    : {}),
  reviewCandidateRevisionId: readWritingRevisionJob(snapshot ?? null)
    .candidateId,
  ...(typeof jsonObject(snapshot ?? null).rewriteScriptRevisionId ===
    "string" && {
    rewriteScriptRevisionId: jsonObject(snapshot ?? null)
      .rewriteScriptRevisionId as string,
  }),
  reuseScriptRevisionId: readWritingRevisionJob(snapshot ?? null)
    .reuseScriptRevisionId,
  repairSelection: readWritingRevisionJob(snapshot ?? null).repairSelection,
  ...(readWritingRevisionJob(snapshot ?? null).directRepair
    ? { directRepair: true }
    : {}),
  ...(readWritingRevisionJob(snapshot ?? null).plannedRepair
    ? { plannedRepair: true }
    : {}),
  ...(readWritingStop(jsonObject(snapshot ?? null).stop) && {
    stop: readWritingStop(jsonObject(snapshot ?? null).stop),
  }),
  action: job.action as WritingJobSnapshot["action"],
  artifactKind: job.artifactKind as WritingArtifactKind,
  createdAt: job.createdAt.toISOString(),
  updatedAt: job.updatedAt.toISOString(),
});
export function writingJobSkills(snapshot?: Prisma.JsonValue) {
  const execution = readWritingExecution(snapshot ?? null);
  if (!execution) return {};
  return {
    skills: skillVersions(execution),
  };
}
const refSnapshot = (ref: {
  id: string;
  title: string;
  text: string;
  contentHash: string;
  blocks: Prisma.JsonValue;
  purpose: string;
  notes: string;
  createdAt: Date;
}): WritingReferenceSnapshot => ({
  id: ref.id,
  title: ref.title,
  length: ref.text.length,
  hash: ref.contentHash,
  purpose: writingReferencePurpose(ref.purpose),
  notes: ref.notes,
  blocks: Array.isArray(ref.blocks) ? ref.blocks.length : 0,
  createdAt: ref.createdAt.toISOString(),
});
export function writingFullyReviewed(snapshot: WritingSnapshot): boolean {
  return (
    writingProgress(snapshot).reviewComplete && hasCurrentFinalReview(snapshot)
  );
}
export function reviewSnapshot(report: {
  id: string;
  report: Prisma.JsonValue;
  status: string;
  contentHash: string;
  dependenciesHash: string;
  createdAt: Date;
}): WritingReview {
  return {
    ...(report.report as unknown as WritingReview),
    id: report.id,
    status: report.status as WritingReview["status"],
    contentHash: report.contentHash,
    dependenciesHash: report.dependenciesHash,
    createdAt: report.createdAt.toISOString(),
  };
}

// 同一文本在新需求下重新绑定时，所有指向原版的引文也必须一并换版。
export function rebindWritingReview(
  review: Omit<WritingReview, "id">,
  prior: string | null,
  revisionId: string,
  number?: number
): WritingReview {
  const bind = <T extends { revisionId: string }>(item: T) =>
    item.revisionId === prior ? { ...item, revisionId } : item;
  return {
    ...review,
    ...(review.quality && {
      quality: {
        ...review.quality,
        revisionId,
        version: number ?? review.quality.version,
        chains: review.quality.chains.map((chain) => ({
          ...chain,
          steps: chain.steps.map((step) => ({
            ...step,
            evidence: bind(step.evidence),
          })),
        })),
      },
      issues: review.issues.map((issue) => ({
        ...issue,
        citations: issue.citations?.map(bind),
      })),
    }),
    ...(review.reviewSkill && {
      reviewSkill: { ...review.reviewSkill, sourceRevisionId: revisionId },
    }),
    readManifest: review.readManifest.map((entry) =>
      entry.id === prior ? { ...entry, id: revisionId } : entry
    ),
  };
}
function isFinalPlanReview(report: WritingReview): boolean {
  // 旧终审使用正文摘要；后续十维终审还包含规划审核没有的完整性维度。
  return report.action
    ? report.action === "final_review"
    : report.readManifest.some((entry) => entry.scope === "summary") ||
        report.dimensions.some((dimension) => dimension.key === "completeness");
}
/** scope 只来自服务端已保存的任务快照；损坏时拒绝恢复，不能默默扩大成全剧。 */
export function readWritingRunScope(value: unknown): WritingRunScope | null {
  const snapshot =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  if (snapshot.scope == null) return null;
  const parsed = WritingRunScopeZ.safeParse(snapshot.scope);
  if (!parsed.success)
    throw new WritingStoreError("已保存的写作范围无效，请重新选择范围");
  return parsed.data;
}
export function assertWritingRunScope(
  snapshot: WritingSnapshot,
  scope: WritingRunScope,
  unitKey?: string
) {
  WritingRunScopeZ.parse(scope);
  if (!writingScopeMatchesPlan(snapshot, scope))
    throw new WritingStoreError(
      "写作范围与当前规划版本或单元顺序不一致，请重新选择范围"
    );
  if (unitKey && !scope.unitKeys.includes(unitKey))
    throw new WritingStoreError("该任务不在本次授权的写作范围内");
  for (const kind of ["skeleton", "plan"] as const) {
    const artifact = snapshot.artifacts.find(
      (a) => a.kind === kind && a.unitKey === "global"
    );
    if (!writingUpstreamReady(artifact))
      throw new WritingStoreError("分段续写需要先完成当前骨架与规划审核");
  }
}
// 一次格式失败不应抹掉同轮委托刚得到的意见。仅接受原稿最近一次有效审核，
// 任务入队和提交各递增一个工作区版本，期间有过人工操作就不能沿用这份委托。
function directorRepairSource(
  draft: WritingSnapshot,
  skeleton: WritingArtifactSnapshot,
  report: WritingReview,
  jobs: WritingJob[]
) {
  if (
    draft.activeJob ||
    draft.runScope ||
    skeleton.automaticRevisionFailed ||
    (skeleton.automaticRevisionDepth ?? 0) >= 2 ||
    (skeleton.candidate && !skeleton.candidate.skeletonRevision?.stale) ||
    skeleton.skeletonCandidates?.some((c) => !c.stale) ||
    report.quality?.coveredEpisodes.length !==
      writingUnitCount(writingWorkflowSnapshot(draft).settings)
  )
    return;
  const [latest, previous] = jobs;
  const reviewed = latest?.status === "FAILED_CONTENT" ? previous : latest;
  if (
    reviewed?.status !== "SUCCEEDED" ||
    reviewed.resultRevisionId !== skeleton.revisionId ||
    latest.baseVersion + 2 !== draft.version ||
    reviewed.createdAt.getTime() > Date.parse(report.createdAt) ||
    reviewed.updatedAt.getTime() < Date.parse(report.createdAt)
  )
    return;
  const matches = (job: WritingJob) => {
    const info = readWritingRevisionJob(job.snapshot);
    return (
      job.action === "review" &&
      job.artifactKind === "skeleton" &&
      job.runEpoch === draft.runEpoch &&
      !job.stopRequestedAt &&
      job.targetRevisionId === skeleton.revisionId &&
      job.dependenciesHash === report.dependenciesHash &&
      !info.candidateId &&
      !!info.directorGuidance?.advice.trim()
    );
  };
  const execution = readWritingExecution(reviewed.snapshot);
  const skill = report.reviewSkill;
  if (
    !matches(reviewed) ||
    (skill &&
      !execution?.builtinSkills.some(
        (s) => s.id === skill.id && s.digest === skill.digest
      ))
  )
    return;
  if (
    latest !== reviewed &&
    (!matches(latest) ||
      reviewed.baseVersion + 2 !== latest.baseVersion ||
      stableHash(readWritingExecution(latest.snapshot)) !==
        stableHash(execution) ||
      stableHash(readWritingRevisionJob(latest.snapshot).directorGuidance) !==
        stableHash(readWritingRevisionJob(reviewed.snapshot).directorGuidance))
  )
    return;
  const target = {
    ...skeleton,
    stale: false,
    dependenciesHash: report.dependenciesHash,
    review: report,
  };
  return guidedSkeletonIssues(target).length ? reviewed : undefined;
}

// 手动点击过“复审”的旧任务没有导演委托。授权和建议只从生成这份候选的原任务恢复。
// 连续两次修订后只允许从已确认需求另写一次，失败或有作者决定时不再排同稿审核。
function candidateRepairSource(
  draft: WritingSnapshot,
  base: WritingArtifactSnapshot,
  jobs: WritingJob[]
): WritingSnapshot["directorRepair"] {
  const details = base.candidate?.skeletonRevision;
  const candidate = skeletonCandidateArtifact(base);
  const report = candidate?.review;
  if (
    draft.activeJob ||
    draft.runScope ||
    !details?.plannedRepair ||
    (details.directorRound ?? 1) >= 3 ||
    !base.review?.id ||
    !writingReviewMatchesArtifact(base) ||
    !candidate ||
    !report?.id ||
    !report.quality ||
    report.quality.coveredEpisodes.length !==
      writingUnitCount(writingWorkflowSnapshot(draft).settings) ||
    !guidedSkeletonIssues(candidate, report, true).length
  )
    return;
  const source = jobs.find(
    (j) => j.action === "revise" && j.resultRevisionId === candidate.revisionId
  );
  if (
    !source ||
    source.status !== "SUCCEEDED" ||
    source.stopRequestedAt ||
    source.artifactKind !== "skeleton" ||
    source.runEpoch !== draft.runEpoch ||
    source.dependenciesHash !== base.dependenciesHash ||
    source.targetRevisionId !== base.revisionId
  )
    return;
  const info = readWritingRevisionJob(source.snapshot);
  if (
    !info.plannedRepair ||
    info.reviewId !== base.review.id ||
    !info.directorGuidance?.advice.trim() ||
    info.agentAnswer
  )
    return;
  const latest = jobs[0];
  if (
    latest.baseVersion + 2 !== draft.version ||
    latest.status !== "SUCCEEDED" ||
    latest.action !== "review" ||
    latest.artifactKind !== "skeleton" ||
    latest.runEpoch !== draft.runEpoch ||
    latest.stopRequestedAt ||
    latest.resultRevisionId !== candidate.revisionId ||
    latest.targetRevisionId !== base.revisionId ||
    latest.dependenciesHash !== candidate.dependenciesHash ||
    readWritingRevisionJob(latest.snapshot).candidateId !== candidate.revisionId
  )
    return;
  return {
    jobId: source.id,
    reviewId: base.review.id,
    candidateId: candidate.revisionId,
    candidateReviewId: report.id,
  };
}

// 旧报告未持久化逐项复核。核对本集的修订任务和实际采用的上一版审核，不能仅凭摘要恢复委托。
async function verifiedScriptRepairReview(
  db: WritingTransaction | PrismaClient,
  workspaceId: string,
  userId: string,
  target: WritingArtifactSnapshot,
  revision: { jobId: string | null; inputManifest: Prisma.JsonValue }
) {
  const manifest = jsonObject(revision.inputManifest);
  if (
    !revision.jobId ||
    revision.jobId !== manifest.jobId ||
    manifest.action !== "revise" ||
    manifest.directRepair !== true ||
    typeof manifest.baseReviewId !== "string" ||
    typeof manifest.targetRevisionId !== "string" ||
    manifest.targetRevisionId === target.revisionId
  )
    return;
  const source = await db.writingJob.findFirst({
    where: {
      id: revision.jobId,
      workspaceId,
      userId,
      action: "revise",
      artifactKind: "script",
      unitKey: target.unitKey,
      status: "SUCCEEDED",
      targetRevisionId: manifest.targetRevisionId,
      resultRevisionId: target.revisionId,
      dependenciesHash: target.dependenciesHash,
    },
    select: { snapshot: true },
  });
  if (
    !source ||
    readWritingRevisionJob(source.snapshot).reviewId !== manifest.baseReviewId
  )
    return;
  const previous = await db.writingReview.findFirst({
    where: {
      id: manifest.baseReviewId,
      revisionId: manifest.targetRevisionId,
      revision: { artifactId: target.id },
    },
    include: {
      revision: {
        select: { number: true, contentHash: true, dependenciesHash: true },
      },
    },
  });
  if (
    !previous ||
    previous.contentHash !== previous.revision.contentHash ||
    previous.dependenciesHash !== previous.revision.dependenciesHash ||
    previous.dependenciesHash !== target.dependenciesHash
  )
    return;
  const prior = reviewSnapshot(previous);
  if (
    prior.action === "review" &&
    prior.quality?.revisionId === manifest.targetRevisionId &&
    prior.quality.version === previous.revision.number
  )
    return prior;
}

export async function snapshotWritingWorkspace(
  db: WritingTransaction | PrismaClient,
  userId: string,
  id: string,
  orderedReview = false
): Promise<WritingSnapshot> {
  const w = await db.writingWorkspace.findFirst({
    where: ownership(userId, id),
    include: {
      units: { orderBy: { order: "asc" } },
      artifacts: {
        // 锁稿再解锁可能改变数据库行的返回顺序。先固定顺序，再构建事实账本和审核上下文。
        ...(orderedReview ? { orderBy: { id: "asc" as const } } : {}),
        include: {
          currentRevision: {
            include: { reviews: { orderBy: { createdAt: "desc" }, take: 1 } },
          },
          revisions: {
            where: { candidate: true },
            include: { reviews: { orderBy: { createdAt: "desc" }, take: 1 } },
            orderBy: { number: "desc" },
            take: 3,
          },
        },
      },
      references: { where: { deletedAt: null }, orderBy: { createdAt: "asc" } },
      jobs: { orderBy: { createdAt: "desc" }, take: 30 },
    },
  });
  if (!w) throw new WritingStoreError("找不到剧本工作区", 404);
  // 手动审稿/解析不是全剧授权；独立读取最近自动授权，不受历史面板30条上限影响。
  // 兼容初版带scope但没有auto标记的任务；旧全剧任务无凭证时不抹掉已有局部授权。
  const authorizations = await db.$queryRaw<Array<{ snapshot: unknown }>>`
    SELECT snapshot FROM "WritingJob"
    WHERE "workspaceId"=${id}
      AND (snapshot->>'auto'='true' OR jsonb_typeof(snapshot->'scope')='object')
    ORDER BY "createdAt" DESC,id DESC LIMIT 1
  `;
  const { settings, requirementsBaseline } = splitWritingSettings(w.settings);
  const sourceTaskId = w.operationId.startsWith("creation:")
    ? w.operationId.slice("creation:".length)
    : "";
  const sourceTask = sourceTaskId
    ? await db.generationTask.findFirst({
        where: {
          id: sourceTaskId,
          input: { path: ["userId"], equals: userId },
        },
        select: { id: true, output: true },
      })
    : null;
  const sourceOutput = jsonObject(sourceTask?.output ?? null);
  const sourceSerial = jsonObject(sourceOutput.serial ?? null);
  const sourcePlan =
    typeof sourceSerial.plan === "string"
      ? sourceSerial.plan.trim().slice(0, 120_000)
      : "";
  const references = w.references.map(refSnapshot);
  const planRevision = w.artifacts.find(
    (a) => a.kind === "plan" && a.unitKey === "global"
  )?.currentRevision;
  const planReviews = planRevision
    ? (
        await db.writingReview.findMany({
          where: { revisionId: planRevision.id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        })
      ).map(reviewSnapshot)
    : [];
  const finalReview = planReviews.find(isFinalPlanReview) ?? null;
  const skeletonDependencies = computeWritingDependencies(
    {
      settings,
      references,
      artifacts: [],
      title: w.title,
      requirementsBaseline,
    },
    "skeleton",
    "global"
  );
  const artifacts: WritingArtifactSnapshot[] = w.artifacts
    .filter((a) => a.currentRevision || a.revisions.length)
    .map((a) => {
      const rev = a.currentRevision;
      const report = rev?.reviews[0];
      const review =
        rev && rev.id === planRevision?.id
          ? (planReviews.find((item) => !isFinalPlanReview(item)) ?? null)
          : report
            ? reviewSnapshot(report)
            : null;
      const candidates = a.revisions.filter((r) => r.id !== rev?.id);
      const newest = candidates[0];
      const skeletonCandidates =
        newest?.jobId &&
        typeof jsonObject(newest.inputManifest).skeletonOption === "number"
          ? candidates
              .flatMap((r) => {
                const option = jsonObject(r.inputManifest).skeletonOption;
                return r.jobId === newest.jobId && typeof option === "number"
                  ? [
                      {
                        revisionId: r.id,
                        text: r.text,
                        content: r.content as Record<string, unknown>,
                        option,
                        stale: r.dependenciesHash !== skeletonDependencies,
                      },
                    ]
                  : [];
              })
              .sort((left, right) => left.option - right.option)
          : undefined;
      // 校验失败的旧版只留历史，不能挡住新正文复审、修订或终审。
      const superseded =
        a.kind === "script" &&
        rev &&
        newest &&
        newest.number < rev.number &&
        jsonObject(newest.content).rejectedDraft === true;
      const candidate =
        skeletonCandidates || superseded || heldRevision(newest?.inputManifest)
          ? undefined
          : newest;
      const manifest = jsonObject(candidate?.inputManifest ?? null);
      // 比稿未能解决跨集断点或审读问题时保留原稿，禁止旧会话对同一份报告重复提交。
      const held =
        heldRevision(newest?.inputManifest) &&
        review?.issues.some(
          (i) =>
            blockingCrossEpisodeIssue(i) ||
            (isReadthroughIssue(i) && !i.followUp)
        )
          ? jsonObject(newest.inputManifest)
          : undefined;
      const currentIdeaCandidate =
        a.kind !== "idea" ||
        (manifest.targetRevisionId === rev?.id &&
          candidate?.dependenciesHash === rev?.dependenciesHash &&
          (!manifest.baseReviewId || manifest.baseReviewId === review?.id));
      const priorDepth = jsonObject(
        rev?.inputManifest ?? null
      ).automaticRevisionDepth;
      const revisionDetails = manifest.skeletonRevision as unknown as
        | SkeletonRevisionDetails
        | undefined;
      const candidateReport = candidate?.reviews?.[0];
      const batch = jsonObject(
        (manifest.batchRepair as Prisma.JsonValue) ?? null
      );
      const revisionStale =
        manifest.targetRevisionId !== rev?.id ||
        (!!manifest.baseReviewId && manifest.baseReviewId !== review?.id) ||
        candidate?.dependenciesHash !==
          (a.kind === "plan" ? rev?.dependenciesHash : skeletonDependencies);
      return {
        id: a.id,
        kind: a.kind as WritingArtifactKind,
        unitKey: a.unitKey,
        revisionId: rev?.id ?? "",
        revisionNumber: rev?.number,
        ...(rev?.jobId && jsonObject(rev.inputManifest).episodeBundle === true
          ? { episodeBundleId: rev.jobId }
          : {}),
        // 人工原稿及其解析结果不能由导演委托自动换稿。
        ...(a.kind === "skeleton" &&
          rev &&
          (rev.source === "human" ||
            jsonObject(rev.inputManifest).authorProtected === true) && {
            authorProtected: true,
          }),
        // 画布与连载共用 ai_agent，只有导入的画布和作者编辑的正文需要自动保护。
        ...(a.kind === "script" &&
          rev && {
            protectedScenes: jsonObject(rev.inputManifest).protectedScenes as
              | number[]
              | undefined,
            authorProtected:
              rev.source === "human" ||
              jsonObject(rev.inputManifest).authorProtected === true,
          }),
        version: a.version,
        content: (rev?.content ?? {}) as Record<string, unknown>,
        text: rev?.text ?? "",
        contentHash: rev?.contentHash ?? "",
        dependenciesHash: rev?.dependenciesHash ?? "",
        locked: a.locked,
        stale: !rev || a.stale,
        confirmed: !!rev && a.confirmed,
        projectionStatus: rev
          ? (a.projectionStatus as "current" | "stale")
          : "stale",
        review,
        ...(a.kind === "plan" &&
        jsonObject(rev?.inputManifest ?? null).planningImpact
          ? {
              planningImpact: jsonObject(rev?.inputManifest ?? null)
                .planningImpact as unknown as WritingArtifactSnapshot["planningImpact"],
            }
          : {}),
        ...(typeof priorDepth === "number"
          ? { automaticRevisionDepth: priorDepth }
          : {}),
        ...(rev &&
        ((manifest.automaticRevisionFailed === true &&
          manifest.targetRevisionId === rev.id &&
          manifest.baseReviewId === review?.id) ||
          (held?.targetRevisionId === rev.id &&
            held.baseReviewId === review?.id))
          ? { automaticRevisionFailed: true }
          : {}),
        skeletonCandidates,
        candidate:
          candidate && currentIdeaCandidate
            ? {
                revisionId: candidate.id,
                revisionNumber: candidate.number,
                contentHash: candidate.contentHash,
                text: candidate.text,
                content: candidate.content as Record<string, unknown>,
                ...(a.kind === "idea" && manifest.action === "revise"
                  ? { requirementsRepair: true }
                  : {}),
                ...(a.kind === "script" &&
                typeof batch.batchId === "string" &&
                typeof batch.reviewId === "string" &&
                typeof batch.issueId === "string" &&
                typeof batch.baseRevisionId === "string"
                  ? {
                      batchRepair: {
                        batchId: batch.batchId,
                        reviewId: batch.reviewId,
                        issueId: batch.issueId,
                        baseRevisionId: batch.baseRevisionId,
                        stale:
                          a.stale ||
                          batch.baseRevisionId !== rev?.id ||
                          candidate.dependenciesHash !== rev?.dependenciesHash,
                        review: candidateReport
                          ? reviewSnapshot(candidateReport)
                          : null,
                      },
                    }
                  : {}),
                ...(a.kind === "plan" && manifest.planningRevision === true
                  ? {
                      planningRevision: {
                        stale: a.stale || revisionStale,
                        review: candidateReport
                          ? reviewSnapshot(candidateReport)
                          : null,
                      },
                    }
                  : {}),
                ...(revisionDetails
                  ? {
                      skeletonRevision: {
                        ...revisionDetails,
                        stale: revisionStale,
                        ...(manifest.plannedRepair === true
                          ? { plannedRepair: true }
                          : {}),
                        parentRevisionId: readWritingRevisionJob(
                          candidate.inputManifest
                        ).parentRevisionId,
                        parentReviewId: readWritingRevisionJob(
                          candidate.inputManifest
                        ).parentReviewId,
                        review: candidateReport
                          ? {
                              ...(candidateReport.report as unknown as WritingReview),
                              id: candidateReport.id,
                              status:
                                candidateReport.status as WritingReview["status"],
                              contentHash: candidateReport.contentHash,
                              dependenciesHash:
                                candidateReport.dependenciesHash,
                            }
                          : null,
                      },
                    }
                  : {}),
              }
            : undefined,
      };
    });
  const activeIdea = artifacts.find((artifact) => artifact.kind === "idea");
  const recentAnalysis = activeIdea?.revisionId
    ? await db.writingJob.findFirst({
        where: {
          workspaceId: id,
          action: "inspect_requirements",
          targetRevisionId: activeIdea.revisionId,
          dependenciesHash: activeIdea.dependenciesHash,
          status: "SUCCEEDED",
        },
        orderBy: { createdAt: "desc" },
        select: { snapshot: true },
      })
    : null;
  const result: WritingSnapshot = {
    id: w.id,
    title: w.title,
    version: w.version,
    runEpoch: w.runEpoch,
    origin: w.operationId.startsWith("creation:")
      ? "creation_agent"
      : "writing_workspace",
    settings,
    storyRequirements: writingStoryRequirements(w.title, settings),
    requirementsAnalysis: readWritingRequirementsAnalysis(
      jsonObject(recentAnalysis?.snapshot ?? null)
    ),
    requirementsBaseline,
    ...(sourceTask && sourcePlan
      ? {
          creationPlan: {
            sourceTaskId: sourceTask.id,
            text: sourcePlan,
            contentHash: stableHash(sourcePlan),
          },
        }
      : {}),
    status: w.status,
    runMode: w.runMode as "step" | "auto",
    runScope: readWritingRunScope(authorizations[0]?.snapshot),
    budgetLimit: w.budgetLimit,
    budgetUsed: w.budgetUsed,
    activeJob: w.jobs.find(
      (j) => j.id === w.activeJobId && liveJobs.includes(j.status)
    )
      ? jobSnapshot(w.jobs.find((j) => j.id === w.activeJobId)!)
      : null,
    error: w.error,
    units: w.units.map((u) => ({
      id: u.id,
      key: u.key,
      order: u.order,
      title: u.title,
      unitType: u.unitType as "episode" | "scene" | "segment",
      parentKey: u.parentKey,
      summary: u.summary,
    })),
    artifacts,
    finalReview,
    references,
    jobs: w.jobs.map(jobSnapshot),
    updatedAt: w.updatedAt.toISOString(),
  };
  // 以前停在挑稿、改稿已转为历史的作品，不再提示有修改稿待选。
  if (
    result.jobs[0]?.stop?.code === "candidate" &&
    !artifacts.some((a) => a.candidate || a.skeletonCandidates?.length)
  )
    delete result.jobs[0].stop;
  const skeleton = artifacts.find((a) => a.kind === "skeleton");
  const priorReview = skeleton?.review;
  const revisionSources = new Map<string, string>();
  const parents = new Map<string, string>();
  for (const artifact of w.artifacts) {
    const revision = artifact.currentRevision;
    if (!revision) continue;
    revisionSources.set(revision.id, revision.source);
    if (!["skeleton", "plan", "outline", "script"].includes(artifact.kind))
      continue;
    const manifest = jsonObject(revision.inputManifest);
    const parentId = manifest.targetRevisionId ?? manifest.parentRevisionId;
    if (typeof parentId === "string") parents.set(revision.id, parentId);
  }
  const projection = currentWritingProjection(result, revisionSources);
  // 投影已将旧基准的稿件标为过时。只读核对新版委托下的原始报告，不改动稿件。
  if (
    skeleton &&
    priorReview?.id &&
    activeIdea &&
    !activeIdea.stale &&
    requirementsBaseline?.revisionId === activeIdea.revisionId
  ) {
    const source =
      skeleton.evidencePending &&
      directorRepairSource(projection, skeleton, priorReview, w.jobs);
    if (source)
      projection.directorRepair = {
        jobId: source.id,
        reviewId: priorReview.id,
      };
    else if (skeleton.candidate?.skeletonRevision?.plannedRepair) {
      const next = candidateRepairSource(projection, skeleton, w.jobs);
      if (next) projection.directorRepair = next;
    }
  }
  // 取当前版本最近一次完整复审。入队和提交各增加一个版本，作者改过稿或暂停后不能继承委托。
  const latest = w.jobs[0];
  const lastReviewJob = latest && readWritingRevisionJob(latest.snapshot);
  // 只有确实以截断材料完成过本次画面审读，才能单独复核。新报告和失败回执不重复发起。
  const scope = projection.runScope;
  if (
    scope?.unitKeys.length === 1 &&
    writingScopeMatchesPlan(projection, scope) &&
    directorWrites(projection) &&
    projection.runMode === "auto" &&
    projection.status === "needs_review" &&
    projection.settings.specification.medium === "short_drama" &&
    !projection.activeJob &&
    !projection.jobs.some((j) => j.status === "UNKNOWN") &&
    activeIdea &&
    !activeIdea.stale &&
    requirementsBaseline?.revisionId === activeIdea.revisionId &&
    latest?.action === "review" &&
    latest.artifactKind === "script" &&
    latest.unitKey === scope.unitKeys[0] &&
    latest.status === "SUCCEEDED" &&
    !latest.stopRequestedAt &&
    latest.baseVersion + 2 === projection.version &&
    latest.runEpoch === projection.runEpoch &&
    latest.targetRevisionId &&
    latest.targetRevisionId === latest.resultRevisionId &&
    latest.dependenciesHash &&
    revisionSources.get(latest.targetRevisionId) === "ai" &&
    projection.jobs[0]?.auto &&
    projection.jobs[0]?.directorContinuation &&
    !lastReviewJob?.candidateId &&
    !lastReviewJob?.pictureRecheck &&
    !projection.artifacts.some(
      (a) => blocksDirectorWriting(a) || a.candidate
    ) &&
    ["skeleton", "plan", "outline", "beats"].every((kind) =>
      writingUpstreamReady(
        projection.artifacts.find(
          (a) =>
            a.kind === kind &&
            (a.unitKey === "global" || a.unitKey === latest.unitKey)
        )
      )
    )
  ) {
    const target = projection.artifacts.find(
      (a) =>
        a.revisionId === latest.targetRevisionId && a.unitKey === latest.unitKey
    );
    const unit = projection.units.find((u) => u.key === latest.unitKey);
    const settings = writingWorkflowSnapshot(projection).settings;
    const silent = settings.storyBrief?.dialogueMode === "silent";
    if (
      target?.review?.id &&
      unit &&
      target.dependenciesHash === latest.dependenciesHash &&
      latest.createdAt.getTime() <= Date.parse(target.review.createdAt) &&
      latest.updatedAt.getTime() >= Date.parse(target.review.createdAt) &&
      pictureRecheckBase(target, unit.order, silent)
    ) {
      const old = previousPictureCheck(target.text, settings.writingAgentId);
      const current = readthroughChecks(
        target.text,
        silent,
        settings.writingAgentId
      )[0];
      if (
        current.material !== old.material &&
        (await db.writingAttempt.findFirst({
          where: {
            jobId: latest.id,
            status: "RESPONSE_SAVED",
            errorCode: null,
            inputHash: stableHash({
              revisionId: target.revisionId,
              dependenciesHash: target.dependenciesHash,
              ...old,
            }),
          },
          select: { id: true },
        }))
      )
        projection.pictureRecheck = {
          jobId: latest.id,
          reviewId: target.review.id,
          revisionId: target.revisionId,
          episode: unit.order,
          unitKey: unit.key,
        };
    }
  }
  const retryAllowed =
    latest?.status === "RESOLVED_RETRY" && projection.status === "paused";
  // 失败回执只供作者在原会话明确重试。核对未知调用会额外增加一次版本与运行代数。
  const retrySupplement =
    latest?.artifactKind === "script" &&
    !!lastReviewJob?.scriptSupplement &&
    (retryAllowed ||
      (latest.status === "FAILED_CONTENT" &&
        projection.status === "needs_review") ||
      (latest.status === "FAILED" && projection.status === "failed"));
  if (
    directorWrites(projection) &&
    !projection.activeJob &&
    !projection.runScope &&
    projection.runMode === "auto" &&
    (["running", "needs_review"].includes(projection.status) ||
      retrySupplement) &&
    activeIdea &&
    !activeIdea.stale &&
    requirementsBaseline?.revisionId === activeIdea.revisionId &&
    latest?.action === "review" &&
    (latest.status === "SUCCEEDED" || retrySupplement) &&
    !latest.stopRequestedAt &&
    latest.baseVersion + (retryAllowed ? 3 : 2) === projection.version &&
    latest.runEpoch + (retryAllowed ? 1 : 0) === projection.runEpoch &&
    latest.targetRevisionId &&
    (retrySupplement || latest.targetRevisionId === latest.resultRevisionId) &&
    revisionSources.get(latest.targetRevisionId) === "ai" &&
    jsonObject(latest.snapshot).auto === true &&
    jsonObject(latest.snapshot).directorContinuation === true &&
    !readWritingRevisionJob(latest.snapshot).candidateId &&
    !projection.artifacts.some(blocksDirectorWriting)
  ) {
    const target = projection.artifacts.find(
      (a) =>
        a.revisionId === latest.targetRevisionId &&
        a.kind === latest.artifactKind &&
        a.unitKey === latest.unitKey
    );
    const report = target?.review;
    if (
      target &&
      report?.id &&
      report.quality &&
      latest.dependenciesHash === target.dependenciesHash &&
      (retrySupplement
        ? lastReviewJob?.reviewId === report.id
        : latest.createdAt.getTime() <= Date.parse(report.createdAt)) &&
      latest.updatedAt.getTime() >= Date.parse(report.createdAt)
    ) {
      const episodes = projection.units
        .filter((u) => target.unitKey === "global" || u.key === target.unitKey)
        .map((u) => u.order);
      const revision =
        target.kind === "script" &&
        (report.status === "unknown" || report.status === "needs_review")
          ? w.artifacts.find((a) => a.currentRevisionId === target.revisionId)
              ?.currentRevision
          : undefined;
      const repaired =
        revision && jsonObject(revision.inputManifest).action === "revise";
      const priorRepairReview = repaired
        ? await verifiedScriptRepairReview(db, id, userId, target, revision)
        : undefined;
      const priorRepairReviewId = priorRepairReview?.id;
      // 来源核实不了时照样补评，只是不对照上次意见。
      const missing = directorScriptMissingDimensions(target, episodes);
      if (
        missing.length &&
        !projection.jobs.some((job) => job.status === "UNKNOWN") &&
        !projection.artifacts.some((a) => a.kind === "script" && a.candidate) &&
        (retrySupplement ||
          !(await db.writingJob.findUnique({
            where: {
              userId_idempotencyKey: {
                userId,
                idempotencyKey: scriptSupplementKey(
                  target.revisionId,
                  target.dependenciesHash
                ),
              },
            },
            select: { id: true },
          })))
      ) {
        projection.directorScriptSupplement = {
          jobId: latest.id,
          revisionId: target.revisionId,
          reviewId: report.id,
          dimensions: missing,
          ...(priorRepairReviewId && { priorRepairReviewId }),
          requiredBudget:
            writingWorkflowSnapshot(projection).settings.storyBrief
              ?.dialogueMode === "silent"
              ? 2
              : 3,
          ...(retrySupplement && { retry: true }),
        };
      }
      const evidence = directorStructureEvidence(target, episodes);
      if (evidence && !projection.jobs.some((j) => j.status === "UNKNOWN"))
        projection.directorStructureCheck = {
          jobId: latest.id,
          revisionId: target.revisionId,
          reviewId: report.id,
          evidence,
        };
      else if (
        !projection.jobs.some((j) => j.status === "UNKNOWN") &&
        writingReviewCanContinue(target)
      )
        projection.directorCarryForward = {
          jobId: latest.id,
          revisionId: target.revisionId,
          reviewId: report.id,
        };
      const issues = directorDraftIssues(target, report, projection.units);
      const reading = issues.some(isReadthroughIssue);
      if (
        !projection.jobs.some((j) => j.status === "UNKNOWN") &&
        episodes.length &&
        issues.length &&
        (!reading ||
          (target.automaticRevisionDepth ?? 0) < 2 ||
          canRepairReadthrough(target, report, priorRepairReview)) &&
        episodes.every((n) => report.quality!.coveredEpisodes.includes(n)) &&
        issues.every((i) =>
          !i.episodes?.length
            ? episodes.length === 1
            : i.episodes.every((n) => episodes.includes(n)) ||
              crossEpisodeIssue(i)
        )
      )
        projection.directorDraftRepair = {
          jobId: latest.id,
          revisionId: target.revisionId,
          reviewId: report.id,
          mode:
            !reading && (target.automaticRevisionDepth ?? 0) === 2
              ? "rewrite"
              : "revise",
        };
    }
  }
  // 全剧终审的可定位结构问题不能落成“待核对”后停住。只接收同一轮、同一
  // 规划版本、带原句和明确 automatic 改法的问题，制作与事实待核仍留在报告。
  if (
    directorWrites(projection) &&
    !projection.activeJob &&
    !projection.runScope &&
    projection.runMode === "auto" &&
    ["running", "needs_review"].includes(projection.status) &&
    !projection.jobs.some((job) => job.status === "UNKNOWN") &&
    !projection.artifacts.some(
      (a) => a.kind !== "idea" && (a.locked || a.confirmed)
    )
  ) {
    const latestFinal = projection.jobs[0];
    const plan = projection.artifacts.find(
      (artifact) => artifact.kind === "plan" && artifact.unitKey === "global"
    );
    const report = projection.finalReview;
    const finalIssues = directorFinalReviewIssues(plan, report).filter(
      (issue) => typeof issue.id === "string"
    );
    if (
      latestFinal?.action === "final_review" &&
      latestFinal.status === "SUCCEEDED" &&
      latestFinal.targetRevisionId === plan?.revisionId &&
      latestFinal.resultRevisionId === plan?.revisionId &&
      latestFinal.runEpoch === projection.runEpoch &&
      latestFinal.baseVersion !== undefined &&
      latestFinal.baseVersion + 2 === projection.version &&
      latestFinal.auto === true &&
      latestFinal.directorContinuation === true &&
      report?.id &&
      report.status === "needs_review" &&
      plan &&
      finalIssues.length
    ) {
      projection.directorFinalRepair = {
        jobId: latestFinal.id,
        finalReviewId: report.id,
        revisionId: plan.revisionId,
        issueId: finalIssues[0].id!,
        mode: (plan.automaticRevisionDepth ?? 0) >= 2 ? "rewrite" : "revise",
      };
    }
  }
  if (
    directorWrites(projection) &&
    !projection.activeJob &&
    !projection.runScope &&
    projection.status !== "unknown" &&
    !projection.jobs.some((job) => job.status === "UNKNOWN") &&
    !projection.directorDraftRepair &&
    !projection.directorFinalRepair &&
    (!projection.directorScriptSupplement ||
      projection.directorScriptSupplement.retry)
  )
    projection.directorReminder = directorReminder(projection);
  const previous = parents.size
    ? await db.writingRevision.findMany({
        where: {
          id: { in: [...new Set(parents.values())] },
          artifact: { workspaceId: id },
        },
        select: { id: true, artifactId: true, content: true },
      })
    : [];
  const previousById = new Map(
    previous.map((revision) => [revision.id, revision])
  );
  projection.factLedger = writingFactLedger(projection, revisionSources);
  projection.causalLinks = writingCausalLinks(
    projection.artifacts.find((artifact) => artifact.kind === "plan"),
    projection.units.map((unit) => unit.key)
  );
  projection.dependencyImpact = projection.artifacts.flatMap((artifact) => {
    const parentId = parents.get(artifact.revisionId);
    const source = parentId ? previousById.get(parentId) : undefined;
    if (source?.artifactId !== artifact.id) return [];
    return (
      writingDependencyImpact(
        projection,
        artifact,
        jsonObject(source.content)
      ) ?? []
    );
  });
  if (
    latest?.action === "script" &&
    latest.artifactKind === "script" &&
    latest.status === "FAILED_CONTENT"
  )
    projection.directorScriptRecovery = await projectFirstScriptRecovery(
      db,
      projection,
      latest
    );
  return projection;
}
async function saveWritingIdeaRevision(
  tx: WritingTransaction,
  snapshot: WritingSnapshot,
  provenance?: {
    restoredFromRevisionId?: string;
    requirementsAdoption?: {
      candidateRevisionId: string;
      suggestionIds: string[];
      reviewId?: string;
    };
  }
) {
  const content = writingIdeaContent(snapshot.title, snapshot.settings);
  const { text } = content;
  const current = snapshot.artifacts.find((item) => item.kind === "idea");
  const contentHash = stableHash({ content, text });
  const dependenciesHash = computeWritingDependencies(
    snapshot,
    "idea",
    "global"
  );
  if (
    !provenance?.restoredFromRevisionId &&
    !provenance?.requirementsAdoption &&
    current?.contentHash === contentHash &&
    current.dependenciesHash === dependenciesHash
  )
    return;

  const artifact = await tx.writingArtifact.upsert({
    where: {
      workspaceId_kind_unitKey: {
        workspaceId: snapshot.id,
        kind: "idea",
        unitKey: "global",
      },
    },
    create: { workspaceId: snapshot.id, kind: "idea" },
    update: {},
  });
  const last = await tx.writingRevision.aggregate({
    where: { artifactId: artifact.id },
    _max: { number: true },
  });
  const revision = await tx.writingRevision.create({
    data: {
      artifactId: artifact.id,
      number: (last._max.number ?? 0) + 1,
      content: writingJson(content),
      text,
      contentHash,
      dependenciesHash,
      inputManifest: writingJson({
        workspaceVersion: snapshot.version,
        parentRevisionId: current?.revisionId,
        ...(snapshot.settings.requirementsFormat === 2 &&
        snapshot.settings.storyBrief?.mainCharacters
          ? {
              legacyCharacterNotes: snapshot.settings.storyBrief.mainCharacters,
            }
          : {}),
        ...provenance,
      }),
      source: "human",
    },
  });
  await tx.writingArtifact.update({
    where: { id: artifact.id },
    data: {
      version: { increment: 1 },
      currentRevisionId: revision.id,
      locked: false,
      stale: false,
      confirmed: false,
      projectionStatus: "current",
    },
  });
}

/** 列表与详情共用当前规划和动态依赖口径，历史产物不混入当前完成率。 */
function currentWritingProjection(
  result: WritingSnapshot,
  revisionSources: ReadonlyMap<string, string>
): WritingSnapshot {
  const currentPlan = result.artifacts.find(
    (a) => a.kind === "plan" && a.unitKey === "global"
  );
  const plannedUnits = currentPlan?.content.units;
  if (Array.isArray(plannedUnits)) {
    const keys = new Set(
      plannedUnits.map((unit) =>
        unit && typeof unit === "object"
          ? (unit as Record<string, unknown>).key
          : null
      )
    );
    result.units = result.units.filter((unit) => keys.has(unit.key));
    // 历史稿留在不可变revision中，当前投影/生成/导出只消费现行规划。
    result.artifacts = result.artifacts.filter(
      (a) => a.unitKey === "global" || keys.has(a.unitKey)
    );
  }
  // 前情稿是否有效会影响后续按正文来源计算的依赖。
  const ordered = [...result.artifacts].sort(
    (left, right) =>
      writingUnitKeyOrder(left.unitKey) - writingUnitKeyOrder(right.unitKey)
  );
  for (const a of ordered) {
    if (
      a.kind === "idea" &&
      (a.content.title !== result.title ||
        a.text !== result.settings.requirements)
    )
      a.stale = true;
    const scopedPlan =
      a.unitKey !== "global" &&
      (
        result.requirementsBaseline?.creativeSettings.specification ??
        result.settings.specification
      ).medium === "short_drama" &&
      writingUpstreamKinds(a.kind).includes("plan")
        ? writingPlanEpisodeInput(currentPlan, a.unitKey)
        : undefined;
    const dependencies = computeWritingDependencies(result, a.kind, a.unitKey);
    if (
      a.dependenciesHash !== dependencies &&
      (!scopedPlan ||
        a.dependenciesHash !==
          computeWritingDependencies(result, a.kind, a.unitKey, true))
    )
      a.stale = true;
    if (
      a.review?.readManifest.some(
        (entry) =>
          !entry.historical &&
          (!entry.planUnitHash || entry.planUnitHash !== scopedPlan?.hash) &&
          !result.artifacts.some(
            (other) =>
              other.revisionId === entry.id && other.contentHash === entry.hash
          )
      )
    )
      a.stale = true;
    if (
      a.kind === "skeleton" &&
      a.review?.status === "unknown" &&
      a.review.contentHash === a.contentHash &&
      a.review.dependenciesHash === dependencies &&
      a.review.quality?.revisionId === a.revisionId &&
      a.review.readManifest.every(
        (r) =>
          r.historical ||
          result.artifacts.some(
            (other) => other.revisionId === r.id && other.contentHash === r.hash
          )
      )
    )
      a.evidencePending = true;
    if (a.stale && a.review) a.review = { ...a.review, status: "stale" };
    if (
      directorWrites(result) &&
      a.review?.status === "unknown" &&
      revisionSources.get(a.revisionId) === "ai" &&
      ["plan", "outline", "beats"].includes(a.kind)
    ) {
      const episodes = result.units
        .filter((u) => a.unitKey === "global" || a.unitKey === u.key)
        .map((u) => u.order);
      const verified = directorCarryReviewId(a, episodes);
      if (verified) a.directorCarryReviewId = verified;
    }
    if (a.stale && a.candidate?.planningRevision)
      a.candidate.planningRevision.stale = true;
  }
  if (
    result.finalReview &&
    !finalReviewMatchesScripts(writingWorkflowSnapshot(result))
  )
    result.finalReview = { ...result.finalReview, status: "stale" };
  return result;
}
export const readWritingWorkspace = (userId: string, id: string) =>
  snapshotWritingWorkspace(prisma, userId, id);
export async function listWritingWorkspaces(userId: string) {
  const rows = await prisma.writingWorkspace.findMany({
    where: { userId, deletedAt: null },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: {
      id: true,
      operationId: true,
      title: true,
      version: true,
      settings: true,
      status: true,
      runMode: true,
      budgetLimit: true,
      budgetUsed: true,
      error: true,
      updatedAt: true,
      activeJobId: true,
      jobs: {
        where: {
          status: {
            in: ["QUEUED", "CLAIMED", "SUBMITTING", "PROCESSING", "COMMITTING"],
          },
        },
        select: {
          id: true,
          action: true,
          artifactKind: true,
          unitKey: true,
          status: true,
          error: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      units: { orderBy: { order: "asc" } },
      references: {
        where: { deletedAt: null },
        select: { id: true, contentHash: true },
      },
    },
  });
  if (!rows.length) return [];
  const workspaceIds = rows.map((r) => r.id);
  const [artifacts, plans] = await Promise.all([
    prisma.writingArtifact.findMany({
      where: {
        workspaceId: { in: workspaceIds },
        currentRevisionId: { not: null },
      },
      select: {
        id: true,
        workspaceId: true,
        kind: true,
        unitKey: true,
        version: true,
        stale: true,
        confirmed: true,
        locked: true,
        projectionStatus: true,
        currentRevision: {
          select: {
            id: true,
            text: true,
            source: true,
            number: true,
            contentHash: true,
            dependenciesHash: true,
            reviews: { orderBy: { createdAt: "desc" }, take: 1 },
          },
        },
      },
    }),
    // 只为规划读取结构内容；列表不加载每集正文的重复结构投影。
    prisma.writingArtifact.findMany({
      where: {
        workspaceId: { in: workspaceIds },
        kind: "plan",
        unitKey: "global",
      },
      select: {
        id: true,
        workspaceId: true,
        currentRevision: {
          select: {
            content: true,
            reviews: { orderBy: [{ createdAt: "desc" }, { id: "desc" }] },
          },
        },
      },
    }),
  ]);
  const planContent = new Map(
    plans.map((a) => [a.id, a.currentRevision?.content])
  );
  const planSources = new Map(
    artifacts.flatMap((a) =>
      a.kind === "plan" && a.currentRevision
        ? [[a.currentRevision.id, a.currentRevision.source] as const]
        : []
    )
  );
  return rows.map((item) => {
    const { units, references, activeJobId, jobs, operationId, ...row } = item;
    const reports =
      plans
        .find((p) => p.workspaceId === row.id)
        ?.currentRevision?.reviews.map(reviewSnapshot) ?? [];
    const job = jobs.find((j) => j.id === activeJobId);
    const listed: WritingSnapshot = {
      ...row,
      origin: operationId?.startsWith("creation:")
        ? "creation_agent"
        : "writing_workspace",
      ...splitWritingSettings(row.settings),
      runMode: row.runMode as WritingSnapshot["runMode"],
      updatedAt: row.updatedAt.toISOString(),
      activeJob: job ? jobSnapshot(job) : null,
      finalReview: reports.find(isFinalPlanReview),
      jobs: [],
      units: units.map((u) => ({
        id: u.id,
        key: u.key,
        order: u.order,
        title: u.title,
        unitType: u.unitType as WritingUnitSnapshot["unitType"],
        parentKey: u.parentKey,
        summary: u.summary,
      })),
      references: references.map((r) => ({
        id: r.id,
        hash: r.contentHash,
        title: "",
        length: 0,
        blocks: 0,
        createdAt: "",
      })),
      artifacts: artifacts
        .filter((a) => a.workspaceId === row.id)
        .map((a) => {
          const rev = a.currentRevision!;
          const report = rev.reviews[0];
          return {
            id: a.id,
            kind: a.kind as WritingArtifactKind,
            unitKey: a.unitKey,
            version: a.version,
            revisionId: rev.id,
            revisionNumber: rev.number,
            content: (planContent.get(a.id) ?? {}) as Record<string, unknown>,
            text: rev.text,
            contentHash: rev.contentHash,
            dependenciesHash: rev.dependenciesHash,
            locked: a.locked,
            stale: a.stale,
            confirmed: a.confirmed,
            projectionStatus:
              a.projectionStatus as WritingArtifactSnapshot["projectionStatus"],
            review:
              a.kind === "plan"
                ? (reports.find((r) => !isFinalPlanReview(r)) ?? null)
                : report
                  ? {
                      ...(report.report as unknown as WritingReview),
                      id: report.id,
                      status: report.status as WritingReview["status"],
                      contentHash: report.contentHash,
                      dependenciesHash: report.dependenciesHash,
                      createdAt: report.createdAt.toISOString(),
                    }
                  : null,
          };
        }),
    };
    const snapshot = currentWritingProjection(listed, planSources);
    const { expected, outlines, beats, scripts, reviewed, confirmed } =
      writingProgress(snapshot);
    const savedScriptKeys = new Set(
      snapshot.artifacts
        .filter(
          ({ kind, revisionId, text }) =>
            kind === "script" && revisionId && text.trim()
        )
        .map(({ unitKey }) => unitKey)
    );
    return {
      ...row,
      updatedAt: row.updatedAt.toISOString(),
      scriptStatus: scriptStatus(snapshot),
      waiting: !!blockedDraft(snapshot)?.issue,
      scriptUnits: snapshot.units
        .filter(({ key }) => savedScriptKeys.has(key))
        .map(({ key, order, title, unitType }) => ({
          key,
          order,
          title,
          unitType,
        })),
      progress: {
        total: expected,
        outlines,
        beats,
        scripts,
        reviewed,
        confirmed,
      },
    };
  });
}
async function resolveAuthor(
  tx: WritingTransaction,
  userId: string,
  id: string | null
) {
  if (!id) return null;
  const a = await tx.writingAuthor.findFirst({
    where: { id, userId, deletedAt: null },
  });
  if (!a) throw new WritingStoreError("所选作者设定不存在", 404);
  return { id: a.id, name: a.name, profile: a.profile, version: a.version };
}
async function checkReferences(
  tx: WritingTransaction,
  workspaceId: string,
  ids: string[]
) {
  if (new Set(ids).size !== ids.length)
    throw new WritingStoreError("参考资料选择重复", 400);
  if (
    ids.length &&
    (await tx.writingReference.count({
      where: { id: { in: ids }, workspaceId, deletedAt: null },
    })) !== ids.length
  )
    throw new WritingStoreError("所选参考资料不属于本工作区", 404);
}
function preserveHistoricalWritingSkills(
  settings: WritingSettings,
  saved?: WritingSettings
) {
  settings.personalSkills = saved?.personalSkills;
  const previous = saved?.skeletonSettings?.skills;
  if (settings.skeletonSettings || previous) {
    settings.skeletonSettings = {
      ...settings.skeletonSettings,
      skills: previous,
    };
  }
}
async function resolveModuleWritingSkills(
  tx: WritingTransaction,
  userId: string,
  settings: WritingSettings,
  saved?: WritingSettings
) {
  if (!settings.moduleSkills) return;
  const sharedIds = [
    ...new Set(
      WRITING_SKILL_MODULES.flatMap((module) =>
        (settings.moduleSkills?.[module]?.builtinIds ?? []).filter(
          (id) => !isBundledWritingSkillId(id)
        )
      )
    ),
  ];
  const shared = await resolveBuiltinWritingSkills(tx, sharedIds);
  for (const skillModule of WRITING_SKILL_MODULES) {
    const selection = settings.moduleSkills[skillModule];
    if (!selection) continue;
    for (const id of selection.builtinIds ?? []) {
      if (isBundledWritingSkillId(id)) continue;
      const skill = shared.find((entry) => entry.id === id);
      if (
        skill &&
        writingSkillOptionAvailable(
          skill,
          skillModule,
          settings.specification.medium
        )
      )
        continue;
      if (saved?.moduleSkills?.[skillModule]?.builtinIds?.includes(id))
        continue;
      throw new WritingStoreError(
        "所选内置 Skill 已下架或不适用于当前模块与作品类型",
        400
      );
    }
    selection.personalSkills = await resolvePersonalWritingSkills(
      tx,
      userId,
      selection.personalSkills,
      saved?.moduleSkills?.[skillModule]?.personalSkills
    );
  }
}
export async function createWritingWorkspace(
  userId: string,
  input: { title: string; settings: WritingSettings; operationId: string }
) {
  const requested = WritingSettingsZ.parse(input.settings);
  const tagError = writingTagSelectionError(
    requested.tags,
    requested.primaryConflictTag
  );
  if (tagError) throw new WritingStoreError(tagError, 400);
  if (requested.referenceIds.length)
    throw new WritingStoreError("请先创建工作区再导入参考资料", 400);
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-create:${userId}:${input.operationId}`},0))`;
    const old = await tx.writingWorkspace.findUnique({
      where: { userId_operationId: { userId, operationId: input.operationId } },
    });
    const settings = requested;
    const saved = old?.settings as unknown as WritingSettings | undefined;
    preserveHistoricalWritingSkills(settings, saved);
    await resolveModuleWritingSkills(tx, userId, settings, saved);
    if (old) {
      if (
        stableHash(old.settings) !== stableHash(settings) ||
        old.title !== input.title
      )
        throw new WritingStoreError("同一创建凭证不能使用不同内容");
      return snapshotWritingWorkspace(tx, userId, old.id);
    }
    const author = await resolveAuthor(tx, userId, settings.authorId);
    const w = await tx.writingWorkspace.create({
      data: {
        userId,
        operationId: input.operationId,
        title: input.title.trim() || "未命名剧本",
        settings: writingJson(settings),
        authorSnapshot: author ? writingJson(author) : Prisma.DbNull,
      },
    });
    const snapshot = await snapshotWritingWorkspace(tx, userId, w.id);
    await saveWritingIdeaRevision(tx, snapshot);
    return snapshotWritingWorkspace(tx, userId, w.id);
  });
}
export async function importWritingScript(
  userId: string,
  requestId: string,
  script: WritingScriptImport
) {
  const fileHash = stableHash(script);
  const operationId = `screenplay-file:${requestId}:${fileHash}`;
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-create:${userId}:${operationId}`},0))`;
      const existing = await tx.writingWorkspace.findUnique({
        where: { userId_operationId: { userId, operationId } },
        select: { id: true },
      });
      if (existing) return { id: existing.id };

      const { title, specification, units, notes } = script;
      const settings = {
        ...defaultWritingSettings(specification.medium),
        specification,
        ...(notes && { requirements: notes }),
      };
      const workspace = await tx.writingWorkspace.create({
        data: { userId, operationId, title, settings: writingJson(settings) },
      });
      const unitType =
        specification.medium === "film"
          ? "scene"
          : specification.medium === "spoken_ad"
            ? "segment"
            : "episode";
      const keyFor = (order: number) => `${unitType}-${order}`;
      await tx.writingUnit.createMany({
        data: units.map(({ order, title }) => ({
          workspaceId: workspace.id,
          key: keyFor(order),
          order,
          unitType,
          title,
          summary: "",
        })),
      });
      const snapshot = await snapshotWritingWorkspace(tx, userId, workspace.id);
      await saveWritingIdeaRevision(tx, snapshot);
      const saved: Array<{ id: string; unitKey: string }> = [];
      for (const { order, text } of units) {
        const unitKey = keyFor(order);
        const artifact = await tx.writingArtifact.create({
          data: {
            workspaceId: workspace.id,
            kind: "script",
            unitKey,
            version: 1,
            projectionStatus: "stale",
          },
        });
        const content = { imported: true };
        const revision = await tx.writingRevision.create({
          data: {
            artifactId: artifact.id,
            number: 1,
            text,
            content,
            contentHash: stableHash({ content, text }),
            dependenciesHash: "",
            inputManifest: { importedFileHash: fileHash },
            source: "human",
          },
        });
        await tx.writingArtifact.update({
          where: { id: artifact.id },
          data: { currentRevisionId: revision.id },
        });
        saved.push({ id: revision.id, unitKey });
      }
      // 后面的集依赖前面的正文，全部存好后再算，否则第二集起会被当成过期。
      const complete = await snapshotWritingWorkspace(tx, userId, workspace.id);
      for (const { id, unitKey } of saved)
        await tx.writingRevision.update({
          where: { id },
          data: {
            dependenciesHash: computeWritingDependencies(
              complete,
              "script",
              unitKey
            ),
          },
        });
      return { id: workspace.id };
    },
    { timeout: 30_000 }
  );
}

export async function saveCreationWritingEpisode(
  tx: WritingTransaction,
  userId: string,
  operationId: string,
  input: {
    title: string;
    settings: WritingSettings;
    episodeNumber: number;
    episodeTitle: string;
    text: string;
    skills?: SkillUse[];
    authorProtected?: boolean;
    replacesText?: string;
    newDraft?: boolean;
    hookReview?: import("@/types/drama").DramaHookReview;
  }
) {
  const { episodeNumber, episodeTitle, text } = input;
  if (!WritingScriptTextZ.safeParse(text).success)
    throw new WritingStoreError("分集正文不满足剧本正文长度要求", 400);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-create:${userId}:${operationId}`},0))`;
  const entry = await tx.writingWorkspace.upsert({
    where: { userId_operationId: { userId, operationId } },
    create: {
      userId,
      operationId,
      title: input.title,
      settings: writingJson(input.settings),
    },
    update: {},
    select: { id: true },
  });
  const workspace = await lockWritingWorkspace(tx, userId, entry.id);
  let snapshot = await snapshotWritingWorkspace(tx, userId, workspace.id);
  if (
    !snapshot.settings.requirements.trim() &&
    !snapshot.requirementsBaseline
  ) {
    await tx.writingWorkspace.update({
      where: { id: workspace.id },
      data: {
        settings: writingJson({
          ...snapshot.settings,
          requirements: input.settings.requirements,
          storyBrief: input.settings.storyBrief,
          ...(snapshot.settings.configId
            ? {}
            : {
                configId: input.settings.configId,
                modelId: input.settings.modelId,
              }),
        }),
        version: { increment: 1 },
      },
    });
    snapshot = await snapshotWritingWorkspace(tx, userId, workspace.id);
  }
  if (!snapshot.artifacts.some(({ kind }) => kind === "idea"))
    await saveWritingIdeaRevision(tx, snapshot);

  const unitKey =
    snapshot.units.find(
      (u) => u.order === episodeNumber && u.unitType === "episode"
    )?.key ?? `episode-${episodeNumber}`;
  const current = snapshot.artifacts.find(
    (item) =>
      item.kind === "script" && item.unitKey === unitKey && item.revisionId
  );
  if (current && (current.text === text || !input.newDraft))
    return { id: workspace.id, text: current.text };
  if (
    current &&
    (current.locked || current.confirmed || current.text !== input.replacesText)
  )
    throw new WritingStoreError(
      "分集正文已修改或锁定，请在剧本撰写核对当前版本"
    );

  await tx.writingUnit.upsert({
    where: { workspaceId_key: { workspaceId: workspace.id, key: unitKey } },
    create: {
      workspaceId: workspace.id,
      key: unitKey,
      order: episodeNumber,
      unitType: "episode",
      title: episodeTitle,
      summary: "",
    },
    update: {},
  });
  const artifact = await tx.writingArtifact.upsert({
    where: {
      workspaceId_kind_unitKey: {
        workspaceId: workspace.id,
        kind: "script",
        unitKey,
      },
    },
    create: { workspaceId: workspace.id, kind: "script", unitKey },
    update: {},
  });
  if (artifact.locked || artifact.confirmed)
    throw new WritingStoreError("分集正文已锁定，请在剧本撰写核对当前版本");
  const last = await tx.writingRevision.aggregate({
    where: { artifactId: artifact.id },
    _max: { number: true },
  });
  const content = { creationAgent: true, episodeNumber };
  const revision = await tx.writingRevision.create({
    data: {
      artifactId: artifact.id,
      number: (last._max.number ?? 0) + 1,
      text,
      content,
      contentHash: stableHash({ content, text }),
      dependenciesHash: computeWritingDependencies(snapshot, "script", unitKey),
      inputManifest: writingJson({
        source: "creation_agent",
        authorProtected: input.authorProtected,
        skills: input.skills ?? [],
        episodeNumber,
        ...(current && { parentRevisionId: current.revisionId }),
        ...(input.hookReview && { hookReview: input.hookReview }),
      }),
      source: "ai_agent",
    },
  });
  await tx.writingArtifact.update({
    where: { id: artifact.id },
    data: {
      currentRevisionId: revision.id,
      version: { increment: 1 },
      stale: false,
      projectionStatus: "current",
    },
  });
  await tx.writingWorkspace.update({
    where: { id: workspace.id },
    data: { version: { increment: 1 } },
  });
  return { id: workspace.id, text };
}

export async function updateWritingWorkspace(
  userId: string,
  id: string,
  input: { expectedVersion: number; title?: string; settings?: WritingSettings }
) {
  return prisma.$transaction(async (tx) => {
    const w = await lockWritingWorkspace(tx, userId, id);
    checkVersion(w.version, input.expectedVersion);
    const { settings: saved } = splitWritingSettings(w.settings);
    const settings = input.settings
      ? WritingSettingsZ.parse(input.settings)
      : saved;
    if (input.settings) {
      const tagError = writingTagSelectionError(
        settings.tags,
        settings.primaryConflictTag === undefined &&
          saved.primaryConflictTag !== undefined
          ? null
          : settings.primaryConflictTag
      );
      if (tagError) throw new WritingStoreError(tagError, 400);
      preserveHistoricalWritingSkills(settings, saved);
      await resolveModuleWritingSkills(tx, userId, settings, saved);
    }
    await checkReferences(tx, id, settings.referenceIds);
    const author =
      settings.authorId !== saved.authorId
        ? await resolveAuthor(tx, userId, settings.authorId)
        : w.authorSnapshot;
    const title =
      input.title === undefined ? w.title : input.title.trim() || "未命名剧本";
    return persistWritingRequirementsDraft(tx, w, { title, settings, author });
  });
}

type WritingAdaptationDraft = {
  expectedVersion: number;
  settings: WritingSettings;
  skeleton: Record<string, unknown>;
  plan: Record<string, unknown>;
  episodes: Array<{
    outline: Record<string, unknown>;
    beats: Record<string, unknown>;
    script: Record<string, unknown>;
  }>;
};

/** 在原工作区接收整套改编稿。旧正文留在历史，审核继续绑定各自版本。 */
export async function saveWritingAdaptationDraft(
  userId: string,
  id: string,
  draft: WritingAdaptationDraft
) {
  return prisma.$transaction(
    async (tx) => {
      const workspace = await lockWritingWorkspace(tx, userId, id);
      checkVersion(workspace.version, draft.expectedVersion);
      if (
        workspace.activeJobId ||
        (await tx.writingJob.count({
          where: { workspaceId: id, status: { in: [...liveJobs, "UNKNOWN"] } },
        }))
      )
        throw new WritingStoreError("请先处理当前写作任务，再保存全剧改编稿");
      const settings = WritingSettingsZ.parse(draft.settings);
      if (splitWritingSettings(workspace.settings).requirementsBaseline)
        throw new WritingStoreError("作品已有确认的需求基准，请先核对新需求");
      const plan = WritingPlanZ.parse(draft.plan);
      const before = await snapshotWritingWorkspace(tx, userId, id);
      if (
        settings.specification.medium !== "short_drama" ||
        draft.episodes.length !== plan.units.length ||
        before.units.map((unit) => unit.key).join(",") !==
          plan.units.map((unit) => unit.key).join(",")
      )
        throw new WritingStoreError(
          "改编稿须覆盖当前全部分集并保留分集编号",
          400
        );
      const tagError = writingTagSelectionError(
        settings.tags,
        settings.primaryConflictTag
      );
      if (tagError) throw new WritingStoreError(tagError, 400);
      await checkReferences(tx, id, settings.referenceIds);
      const author =
        settings.authorId !== before.settings.authorId
          ? await resolveAuthor(tx, userId, settings.authorId)
          : workspace.authorSnapshot;
      let snapshot = await persistWritingRequirementsDraft(tx, workspace, {
        title: before.title,
        settings,
        author,
      });
      const save = async (
        kind: "skeleton" | "plan" | "outline" | "beats" | "script",
        unitKey: string,
        content: Record<string, unknown>
      ) => {
        const unit =
          snapshot.units.find((item) => item.key === unitKey) ?? null;
        const target = snapshot.artifacts.find(
          (item) => item.kind === kind && item.unitKey === unitKey
        );
        if (target?.locked)
          throw new WritingStoreError(`稿件已锁定：${unitKey} ${kind}`);
        const issues = validateWritingContent(kind, content, {
          settings,
          action: kind,
          artifactKind: kind,
          unitKey,
          unit,
          units: snapshot.units,
          artifacts: snapshot.artifacts,
          author: null,
          referenceExcerpts: [],
          target: target ?? null,
          review: null,
        });
        if (issues.length) throw new WritingStoreError(issues.join("。"), 400);
        const text = formatWritingArtifact(kind, content);
        const dependenciesHash = computeWritingDependencies(
          snapshot,
          kind,
          unitKey
        );
        const contentHash = stableHash({ content, text });
        if (
          target?.contentHash === contentHash &&
          target.dependenciesHash === dependenciesHash &&
          !target.stale
        )
          return;
        const artifact = await tx.writingArtifact.upsert({
          where: {
            workspaceId_kind_unitKey: { workspaceId: id, kind, unitKey },
          },
          create: { workspaceId: id, kind, unitKey },
          update: {},
        });
        const last = await tx.writingRevision.aggregate({
          where: { artifactId: artifact.id },
          _max: { number: true },
        });
        const revision = await tx.writingRevision.create({
          data: {
            artifactId: artifact.id,
            number: (last._max.number ?? 0) + 1,
            content: writingJson(content),
            text,
            contentHash,
            dependenciesHash,
            inputManifest: writingJson({
              source: "editorial_adaptation",
              parentRevisionId: target?.revisionId,
            }),
            source: "ai_agent",
          },
        });
        await tx.writingArtifact.update({
          where: { id: artifact.id },
          data: {
            currentRevisionId: revision.id,
            version: { increment: 1 },
            stale: false,
            confirmed: false,
            projectionStatus: "current",
          },
        });
        snapshot = await snapshotWritingWorkspace(tx, userId, id);
      };
      await save("skeleton", "global", draft.skeleton);
      await save("plan", "global", plan);
      await syncWritingPlanUnits(tx, id, plan.units);
      snapshot = await snapshotWritingWorkspace(tx, userId, id);
      for (const [index, episode] of draft.episodes.entries()) {
        const { key } = plan.units[index];
        await save("outline", key, episode.outline);
        await save("beats", key, episode.beats);
        await save("script", key, episode.script);
      }
      return snapshot;
    },
    { timeout: 30_000 }
  );
}

type LockedWritingWorkspace = Awaited<ReturnType<typeof lockWritingWorkspace>>;

async function invalidateWritingRequirements(
  tx: WritingTransaction,
  id: string
) {
  await tx.writingArtifact.updateMany({
    where: { workspaceId: id, kind: { not: "idea" } },
    data: { stale: true, confirmed: false },
  });
  await tx.writingJob.updateMany({
    where: { workspaceId: id, status: "QUEUED" },
    data: {
      status: "CANCELLED",
      stopRequestedAt: new Date(),
      error: "上游需求已修改",
    },
  });
}

async function persistWritingRequirementsDraft(
  tx: WritingTransaction,
  workspace: LockedWritingWorkspace,
  {
    title,
    settings: requested,
    author,
    restoredFromRevisionId,
    requirementsAdoption,
  }: {
    title: string;
    settings: WritingSettings;
    author: unknown;
    restoredFromRevisionId?: string;
    requirementsAdoption?: {
      candidateRevisionId: string;
      suggestionIds: string[];
      reviewId?: string;
    };
  }
) {
  const { id, userId } = workspace;
  const { settings: saved, requirementsBaseline } = splitWritingSettings(
    workspace.settings
  );
  const settings = keepWrittenWith(saved, requested);
  const changed = stableHash(settings) !== stableHash(saved);
  const effectiveChanged =
    stableHash(
      writingDependencySettings(
        writingBaselineSettings(settings, requirementsBaseline)
      )
    ) !==
      stableHash(
        writingDependencySettings(
          writingBaselineSettings(saved, requirementsBaseline)
        )
      ) ||
    (!requirementsBaseline && title !== workspace.title);
  // 换模型、画风或画幅不让稿子过期，但正在写的要停下来按新设置继续。
  const restart =
    effectiveChanged ||
    settings.configId !== saved.configId ||
    settings.modelId !== saved.modelId ||
    settings.style !== saved.style ||
    settings.aspectRatio !== saved.aspectRatio;
  const executionChanged =
    stableHash({ ...settings, ...writingCreativeSettings(saved) }) !==
    stableHash(saved);
  if (changed && executionChanged && !restart && workspace.activeJobId)
    throw new WritingStoreError("请等待当前任务结束后再修改阶段设置");
  if (effectiveChanged) await invalidateWritingRequirements(tx, id);
  await tx.writingWorkspace.update({
    where: { id },
    data: {
      title,
      settings: writingJson({
        ...settings,
        ...(requirementsBaseline ? { requirementsBaseline } : {}),
      }),
      authorSnapshot: author ? writingJson(author) : Prisma.DbNull,
      version: { increment: 1 },
      ...(restart
        ? {
            runEpoch: { increment: 1 },
            status: "paused",
            activeJobId: null,
            error: null,
          }
        : {}),
    },
  });
  const snapshot = await snapshotWritingWorkspace(tx, userId, id);
  if (
    title !== workspace.title ||
    stableHash(writingCreativeSettings(settings)) !==
      stableHash(writingCreativeSettings(saved)) ||
    restoredFromRevisionId ||
    requirementsAdoption
  )
    await saveWritingIdeaRevision(tx, snapshot, {
      restoredFromRevisionId,
      requirementsAdoption,
    });
  return snapshotWritingWorkspace(tx, userId, id);
}

export async function confirmWritingRequirementsInTransaction(
  tx: WritingTransaction,
  userId: string,
  id: string,
  input: {
    expectedVersion: number;
    revisionId: string;
    /** 作者在故事卡上亲自确认，不再要求模型先打分。 */
    authorConfirmed?: boolean;
  }
) {
  const workspace = await lockWritingWorkspace(tx, userId, id);
  checkVersion(workspace.version, input.expectedVersion);
  const snapshot = await snapshotWritingWorkspace(tx, userId, id);
  const idea = snapshot.artifacts.find((artifact) => artifact.kind === "idea");
  const content = writingIdeaContent(snapshot.title, snapshot.settings);
  if (
    !idea ||
    idea.revisionId !== input.revisionId ||
    idea.stale ||
    idea.contentHash !== stableHash({ content, text: content.text })
  )
    throw new WritingStoreError("需求草稿已变化，请保存并确认当前版本");
  if (snapshot.requirementsBaseline?.revisionId === idea.revisionId)
    return snapshot;
  if (!input.authorConfirmed && !currentReview(idea))
    throw new WritingStoreError("请先完成当前故事需求的审核，再确认基准");
  if (workspace.activeJobId)
    throw new WritingStoreError("请等待当前任务结束后再确认故事需求基准");
  const creative = upgradeWritingRequirements(snapshot.settings);
  const requirementsBaseline: WritingConfirmedRequirements = {
    revisionId: idea.revisionId,
    contentHash: idea.contentHash,
    confirmedAt: new Date().toISOString(),
    title: snapshot.title,
    requirements: snapshot.settings.requirements,
    storyRequirements: writingStoryRequirements(snapshot.title, creative),
    references: snapshot.references.filter((ref) =>
      snapshot.settings.referenceIds.includes(ref.id)
    ),
    creativeSettings: writingCreativeSettings(creative),
  };
  const source = await tx.writingRevision.findUniqueOrThrow({
    where: { id: idea.revisionId },
    select: { inputManifest: true },
  });
  await tx.writingRevision.update({
    where: { id: idea.revisionId },
    data: {
      inputManifest: writingJson({
        ...jsonObject(source.inputManifest),
        requirementsConfirmedAt: requirementsBaseline.confirmedAt,
        ...(input.authorConfirmed ? { requirementsConfirmedBy: "author" } : {}),
        ...(snapshot.settings.storyBrief?.mainCharacters
          ? {
              legacyCharacterNotes: snapshot.settings.storyBrief.mainCharacters,
            }
          : {}),
      }),
    },
  });
  await tx.writingArtifact.update({
    where: { id: idea.id },
    data: { confirmed: true },
  });
  await invalidateWritingRequirements(tx, id);
  await tx.writingWorkspace.update({
    where: { id },
    data: {
      settings: writingJson({ ...snapshot.settings, requirementsBaseline }),
      version: { increment: 1 },
      runEpoch: { increment: 1 },
      status: "paused",
      activeJobId: null,
      error: null,
    },
  });
  return snapshotWritingWorkspace(tx, userId, id);
}

// 需求审核回写、同版确认和第一步入队共用工作区锁，进程重启不会丢掉接力。
export async function confirmAndStartWriting(
  tx: WritingTransaction,
  userId: string,
  id: string,
  input: {
    expectedVersion: number;
    revisionId: string;
    directorGuidance?: WritingJobRequest["directorGuidance"];
  }
) {
  const confirmed = await confirmWritingRequirementsInTransaction(
    tx,
    userId,
    id,
    input
  );
  if (
    confirmed.runScope ||
    confirmed.settings.specification.medium !== "short_drama" ||
    // 与创作 Agent 的 MAX_CREATION_EPISODES 保持一致，避免 store↔creation-agent 循环导入。
    confirmed.settings.specification.episodeCount > 20 ||
    confirmed.artifacts.some(
      (a) => a.kind !== "idea" && (a.locked || a.confirmed)
    )
  )
    throw new WritingStoreError("当前委托或人工选择已变更，请核对后再继续。");
  const step = nextWritingStep(writingWorkflowSnapshot(confirmed));
  if (!step)
    throw new WritingStoreError("当前稿件需人工核对，请查看剧本页的审核意见。");
  return enqueueWritingJob(tx, userId, id, {
    ...step,
    expectedVersion: confirmed.version,
    directorContinuation: true,
    directorGuidance: input.directorGuidance,
    idempotencyKey: "confirmed-auto:" + id + ":" + confirmed.version,
    auto: true,
    preserveScript: preserveWritingUnit(confirmed, step.unitKey),
  });
}

/** 集数和现有分集对不上时，旧结构和正文都不能接着用（文档 A20 第 3 条）。 */
const unitsChanged = (draft: WritingSnapshot) =>
  draft.settings.specification.medium === "short_drama" &&
  draft.units.length > 0 &&
  draft.units.length !== writingUnitCount(draft.settings);

/** 故事变了、正文还没写时，按旧故事写的结构和规划不再沿用。旧稿留在历史里。 */
async function clearUnwrittenStructure(
  tx: WritingTransaction,
  draft: WritingSnapshot,
  /** 作者确认过，已写的正文也一起换掉。 */
  replaceScripts = false
) {
  if (
    !replaceScripts &&
    (draft.artifacts.some(
      (a) => a.kind === "script" && (a.revisionId || a.candidate)
    ) ||
      draft.artifacts.some(
        (a) =>
          a.kind !== "idea" && (a.locked || a.confirmed || a.authorProtected)
      ))
  )
    return;
  const rows = await tx.writingArtifact.findMany({
    where: { workspaceId: draft.id, kind: { not: "idea" } },
    select: { id: true },
  });
  const ids = rows.map((a) => a.id);
  await tx.writingRevision.updateMany({
    where: { artifactId: { in: ids }, candidate: true },
    data: { candidate: false },
  });
  await tx.writingArtifact.updateMany({
    where: { id: { in: ids } },
    data: {
      currentRevisionId: null,
      ...(replaceScripts && { locked: false, confirmed: false }),
    },
  });
}

/** 作者定稿、锁定或自己写过的正文，以及已经写了几集，换集数前先确认。 */
export const resizeNeedsConsent = (draft: WritingSnapshot) => {
  const written = draft.artifacts.filter(
    (a) => a.kind === "script" && !!a.revisionId
  );
  return (
    written.length > 1 ||
    draft.artifacts.some(
      (a) =>
        a.kind !== "idea" &&
        (a.locked ||
          a.confirmed ||
          a.authorProtected ||
          !!a.protectedScenes?.length)
    )
  );
};

/**
 * 一句话改集数（文档 A20 第 2 条）。停旧任务、改规格、清旧结构和开写在同一事务里。
 * 已经发出的调用照常收尾，结果不影响新任务。
 */
export async function resizeWritingWorkspace(
  userId: string,
  id: string,
  input: {
    expectedVersion: number;
    episodeCount: number;
    timing?: EpisodeTiming;
    requirements: string;
    /** 作者这句原话，交给导演。 */
    instruction: string;
    confirmed: boolean;
  }
) {
  return prisma.$transaction(
    async (tx) => {
      const w = await lockWritingWorkspace(tx, userId, id);
      checkVersion(w.version, input.expectedVersion);
      const before = await snapshotWritingWorkspace(tx, userId, id);
      const spec = before.settings.specification;
      if (spec.medium !== "short_drama")
        throw new WritingStoreError("只有短剧能改集数。");
      if (!input.confirmed && resizeNeedsConsent(before))
        throw new WritingStoreError("请先确认是否换掉已有正文。");
      await tx.writingJob.updateMany({
        where: { workspaceId: id, status: { in: liveJobs } },
        data: { stopRequestedAt: new Date() },
      });
      await tx.writingJob.updateMany({
        where: { workspaceId: id, status: "QUEUED" },
        data: { status: "CANCELLED", error: "作者改了集数，按新集数重新排队" },
      });
      await tx.writingWorkspace.update({
        where: { id },
        data: { runEpoch: { increment: 1 }, activeJobId: null },
      });
      const stopped = { ...w, activeJobId: null };
      const settings = WritingSettingsZ.parse({
        ...before.settings,
        requirements: input.requirements,
        specification: {
          ...spec,
          episodeCount: input.episodeCount,
          ...(input.timing && {
            targetEpisodeSeconds: input.timing.seconds,
            secondsRange: input.timing.secondsRange,
          }),
        },
        ...(input.timing && {
          wordsPerUnit: wordsForSeconds(input.timing.seconds),
        }),
      });
      const changed = await persistWritingRequirementsDraft(tx, stopped, {
        title: before.title,
        settings,
        author: w.authorSnapshot,
      });
      const idea = changed.artifacts.find((a) => a.kind === "idea");
      if (!idea) throw new WritingStoreError("还没有故事，请先说说想写什么。");
      return startFromStory(tx, userId, id, {
        expectedVersion: changed.version,
        revisionId: idea.revisionId,
        replaceScripts: true,
        directorGuidance: {
          instruction: input.instruction.slice(0, 4000),
          advice: `改成共 ${input.episodeCount} 集，从故事骨架重新分集。故事需求里“改集数后的最新要求”优先，旧稿的好台词和关键动作可以沿用。`,
        },
      });
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}

/**
 * 剧本页的“开始写剧本”“就按这个写”和“继续写”。
 * 确认当前故事并排入下一步，两件事同时成功或都不发生。
 */
export async function startWritingFromStory(
  userId: string,
  id: string,
  input: {
    expectedVersion: number;
    revisionId: string;
    budgetLimit?: number;
    /** 作者看过卡住的那个问题，同意按建议改。 */
    acceptAdvice?: boolean;
    /** 已经替作者停下旧任务，不等它收尾就排新的。 */
    replacesActive?: boolean;
  }
) {
  return prisma.$transaction((tx) => startFromStory(tx, userId, id, input));
}
async function startFromStory(
  tx: WritingTransaction,
  userId: string,
  id: string,
  input: Parameters<typeof startWritingFromStory>[2] & {
    /** 换集数时作者已经同意换掉正文。 */
    replaceScripts?: boolean;
    directorGuidance?: WritingJobRequest["directorGuidance"];
  }
) {
  await lockWritingWorkspace(tx, userId, id);
  const before = await snapshotWritingWorkspace(tx, userId, id);
  let draft = await confirmWritingRequirementsInTransaction(tx, userId, id, {
    ...input,
    authorConfirmed: true,
  });
  const resized = input.replaceScripts || unitsChanged(draft);
  if (!input.replaceScripts && resized && resizeNeedsConsent(draft))
    throw new WritingStoreError(
      `集数改了，现有正文要重新分集。已有几集正文，或有你定稿、锁定、亲自写的稿子，不会直接换掉。到创作对话里说“改成 ${writingUnitCount(draft.settings)} 集”，确认后再写，旧稿会留在历史里。`
    );
  if (resized || before.requirementsBaseline?.revisionId !== input.revisionId) {
    await clearUnwrittenStructure(tx, draft, resized);
    draft = await snapshotWritingWorkspace(tx, userId, id);
  }
  const spec = draft.settings.specification;
  // 与创作 Agent 的委托范围一致。更长的作品、电影和广告仍逐步核对。
  const directed = spec.medium === "short_drama" && spec.episodeCount <= 20;
  const directorGuidance = input.directorGuidance ?? {
    instruction:
      "作者已确认故事卡，把剧本交给导演写。没写明的虚构细节由导演按故事卡补全。",
    advice: storyCardAdvice(draft.settings),
  };
  const delegated = directed
    ? { directorContinuation: true, directorGuidance }
    : {};
  const request = {
    budgetLimit: input.budgetLimit,
    idempotencyKey: `story-start:${id}:${draft.version}`,
    ...((input.replaceScripts || input.replacesActive) && {
      replacesActive: true,
    }),
  };
  // 作者在剧本页恢复旧稿时沿用跨集修订判定，避免重审同一稿或直接重写整集。
  const blocked = directed && blockedDraft(draft);
  if (blocked && hasCrossEpisodeGap(blocked.artifact)) {
    const fix = writingFix(draft);
    if (
      !fix?.localEpisode ||
      fix.target.revisionId !== blocked.artifact.revisionId
    )
      throw new WritingStoreError("跨集衔接需要核对，请查看当前稿的审核详情。");
    return enqueueWritingJob(tx, userId, id, {
      ...request,
      ...delegated,
      auto: true,
      action: "revise",
      artifactKind: fix.target.kind,
      unitKey: fix.target.unitKey,
      expectedVersion: draft.version,
    });
  }
  if (
    blocked &&
    readthroughLimit(blocked.artifact) &&
    (!draft.directorDraftRepair ||
      draft.directorDraftRepair.revisionId !== blocked.artifact.revisionId)
  )
    throw new WritingStoreError(
      "当前正文审读意见需要核对，请查看原稿和本版审核详情。"
    );
  if (input.acceptAdvice) {
    const stuck = blockedDraft(draft);
    if (!stuck?.issue)
      throw new WritingStoreError("这个问题已经处理了，请刷新后接着写。");
    const { artifact, issue } = stuck;
    if (artifact.locked || artifact.confirmed)
      throw new WritingStoreError(
        "这份稿子你自己改过，导演不会动。请直接告诉导演怎么改。"
      );
    const advice =
      `${issue.message} ${groundedReadthroughIssue(issue).proposedChange}`.slice(
        0,
        4000
      );
    const target = {
      artifactKind: artifact.kind,
      unitKey: artifact.unitKey,
      expectedVersion: draft.version,
    };
    // 正文只改有问题的地方。正文之前的稿子按建议重写，旧稿留在历史里。
    return enqueueWritingJob(
      tx,
      userId,
      id,
      artifact.kind === "script"
        ? {
            ...request,
            ...target,
            ...delegated,
            auto: true,
            action: "revise",
            revisionInstruction: `作者同意按审核意见修改。${advice}`,
          }
        : {
            ...request,
            ...target,
            ...delegated,
            auto: true,
            action: artifact.kind as WritingJobRequest["action"],
            ...(directed && {
              directorGuidance: {
                instruction: "作者看过审核意见，同意按建议重写这一份。",
                advice,
              },
            }),
          }
    );
  }
  const skeleton = directed ? directorSkeletonStep(draft) : undefined;
  if (skeleton && skeleton.action !== "adopt")
    return enqueueWritingJob(tx, userId, id, {
      ...skeleton,
      ...request,
      expectedVersion: draft.version,
      ...delegated,
    });
  if (skeleton)
    draft = await editWritingArtifact(
      userId,
      id,
      {
        artifactId: skeleton.artifactId,
        expectedVersion: draft.version,
        applyCandidateRevisionId: skeleton.applyCandidateRevisionId,
      },
      tx
    );
  let step = nextWritingStep(writingWorkflowSnapshot(draft));
  const stuck = step ? undefined : blockedDraft(draft);
  // 以前逐步点出来的审核没有授权导演往下写。再查一遍，能补的由导演补上。
  if (
    stuck &&
    directed &&
    !stuck.artifact.locked &&
    !stuck.artifact.confirmed &&
    !stuck.artifact.candidate &&
    !questionForAuthor(draft)
  )
    step = {
      action: "review",
      artifactKind: stuck.artifact.kind,
      unitKey: stuck.artifact.unitKey,
    };
  if (!step)
    throw new WritingStoreError(
      stuck?.issue?.message ?? draft.error ?? "现有稿件需要你先核对，再接着写。"
    );
  return enqueueWritingJob(tx, userId, id, {
    ...step,
    ...request,
    auto: true,
    ...delegated,
    expectedVersion: draft.version,
    preserveScript: preserveWritingUnit(draft, step.unitKey),
  });
}

/** 只隐藏作品。正文、历史和调用记录都保留，误删时可以找回。 */
export async function deleteWritingWorkspace(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    await lockWritingWorkspace(tx, userId, id);
    if (
      await tx.writingJob.count({
        where: {
          workspaceId: id,
          status: { in: liveJobs.filter((status) => status !== "QUEUED") },
        },
      })
    )
      throw new WritingStoreError(
        "这部作品正在写。请先点“暂停”，等当前这一步结束再删。"
      );
    await tx.writingJob.updateMany({
      where: { workspaceId: id, status: "QUEUED" },
      data: { status: "CANCELLED", stopRequestedAt: new Date() },
    });
    await tx.writingWorkspace.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        status: "paused",
        activeJobId: null,
        runEpoch: { increment: 1 },
        version: { increment: 1 },
      },
    });
    return { ok: true };
  });
}

export async function confirmWritingRequirements(
  userId: string,
  id: string,
  input: { expectedVersion: number; revisionId: string }
) {
  return prisma.$transaction((tx) =>
    confirmWritingRequirementsInTransaction(tx, userId, id, input)
  );
}

export async function restoreWritingRequirementsDraft(
  tx: WritingTransaction,
  workspace: LockedWritingWorkspace,
  source: { id: string; content: Prisma.JsonValue; text: string }
) {
  const { settings } = splitWritingSettings(workspace.settings);
  const content = jsonObject(source.content);
  const stored = jsonObject(content.creativeSettings ?? null);
  const savedBrief = writingCreativeSettings(settings).storyBrief;
  const legacyBrief = Object.fromEntries(
    Object.entries(settings.storyBrief ?? {}).filter(
      ([key]) => !(key in (savedBrief ?? {}))
    )
  );
  const historicalBrief =
    stored.storyBrief && typeof stored.storyBrief === "object"
      ? stored.storyBrief
      : {};
  const restored = WritingSettingsZ.parse({
    ...settings,
    ...("specification" in stored
      ? writingCreativeSettings(stored as unknown as WritingSettings)
      : {}),
    ...(Object.keys(stored).length
      ? {
          storyBrief: { ...legacyBrief, ...historicalBrief },
          requirementsFormat: stored.requirementsFormat,
          minimize: stored.minimize,
        }
      : {}),
    requirements: source.text,
  });
  if (Array.isArray(stored.referenceIds)) {
    const ids = restored.referenceIds;
    if (
      new Set(ids).size !== ids.length ||
      (await tx.writingReference.count({
        where: { id: { in: ids }, workspaceId: workspace.id },
      })) !== ids.length
    )
      throw new WritingStoreError("历史需求的参考资料已不可用");
    await tx.writingReference.updateMany({
      where: { workspaceId: workspace.id, id: { notIn: ids }, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    await tx.writingReference.updateMany({
      where: {
        workspaceId: workspace.id,
        id: { in: ids },
        deletedAt: { not: null },
      },
      data: { deletedAt: null },
    });
  }
  await checkReferences(tx, workspace.id, restored.referenceIds);
  return persistWritingRequirementsDraft(tx, workspace, {
    title: typeof content.title === "string" ? content.title : workspace.title,
    settings: restored,
    author: workspace.authorSnapshot,
    restoredFromRevisionId: source.id,
  });
}

export async function applyWritingRequirementsSuggestions(
  userId: string,
  id: string,
  input: {
    expectedVersion: number;
    candidateRevisionId: string;
    suggestionIds: string[];
  }
) {
  return prisma.$transaction(async (tx) => {
    const workspace = await lockWritingWorkspace(tx, userId, id);
    checkVersion(workspace.version, input.expectedVersion);
    const snapshot = await snapshotWritingWorkspace(tx, userId, id);
    const idea = snapshot.artifacts.find(
      (artifact) => artifact.kind === "idea"
    );
    const candidate =
      idea &&
      (await tx.writingRevision.findFirst({
        where: {
          id: input.candidateRevisionId,
          artifactId: idea.id,
          candidate: true,
        },
      }));
    const manifest = jsonObject(candidate?.inputManifest ?? null);
    if (
      !idea ||
      !candidate ||
      manifest.targetRevisionId !== idea.revisionId ||
      candidate.dependenciesHash !==
        computeWritingDependencies(snapshot, "idea", "global") ||
      (manifest.baseReviewId && manifest.baseReviewId !== idea.review?.id) ||
      !["analyze_requirements", "revise"].includes(String(manifest.action))
    )
      throw new WritingStoreError(
        "需求、审核或建议来源已变化，请按当前草稿重新分析"
      );
    const proposed =
      readWritingRequirementsSuggestions(jsonObject(candidate.content))
        ?.suggestions ?? [];
    const selected = proposed.filter(({ id }) =>
      input.suggestionIds.includes(id)
    );
    if (
      !selected.length ||
      selected.length !== input.suggestionIds.length ||
      new Set(selected.map(({ field }) => field)).size !== selected.length
    )
      throw new WritingStoreError("请选择当前候选中各字段的一条建议", 400);
    const settings = upgradeWritingRequirements({
      ...snapshot.settings,
      storyBrief: { ...snapshot.settings.storyBrief },
    });
    for (const { field, value: proposal } of selected) {
      const value = confirmedSuggestion(proposal);
      if (field === "requirements") settings.requirements = value;
      else if (field in STORY_CONSTRAINT_FIELDS)
        settings[field as keyof typeof STORY_CONSTRAINT_FIELDS] = value;
      else
        settings.storyBrief![field as keyof typeof STORY_BRIEF_FIELDS] = value;
    }
    const saved = await persistWritingRequirementsDraft(tx, workspace, {
      title: snapshot.title,
      settings: WritingSettingsZ.parse(settings),
      author: workspace.authorSnapshot,
      requirementsAdoption: {
        candidateRevisionId: candidate.id,
        suggestionIds: selected.map(({ id }) => id),
        ...(typeof manifest.baseReviewId === "string"
          ? { reviewId: manifest.baseReviewId }
          : {}),
      },
    });
    if (manifest.action !== "revise") return saved;
    await tx.$executeRaw`SAVEPOINT adopted_requirements_review`;
    try {
      return await enqueueWritingJob(tx, userId, id, {
        action: "review",
        artifactKind: "idea",
        unitKey: "global",
        expectedVersion: saved.version,
        idempotencyKey: `review-adopted-requirements:${candidate.id}:${saved.version}`,
      });
    } catch (error) {
      if (!(error instanceof WritingStoreError)) throw error;
      await tx.$executeRaw`ROLLBACK TO SAVEPOINT adopted_requirements_review`;
      if (!saved.activeJob)
        await tx.writingWorkspace.update({
          where: { id },
          data: {
            status: "needs_review",
            error: `已保存所选修复。可审核当前需求。${error.message}`,
          },
        });
    } finally {
      await tx.$executeRaw`RELEASE SAVEPOINT adopted_requirements_review`;
    }
    return snapshotWritingWorkspace(tx, userId, id);
  });
}

interface FirstDraft {
  unitKey: string;
  expectedVersion: number;
  text: string;
}

export function saveWritingScriptDraft(
  userId: string,
  id: string,
  input: FirstDraft
) {
  return saveWritingArtifactDraft(userId, id, { ...input, kind: "script" });
}

async function lockManualWriting(
  tx: WritingTransaction,
  userId: string,
  id: string,
  version: number
) {
  const w = await lockWritingWorkspace(tx, userId, id);
  checkVersion(w.version, version);
  if (
    w.activeJobId ||
    (await tx.writingJob.count({
      where: { workspaceId: id, status: { in: liveJobs } },
    }))
  )
    throw new WritingStoreError("本作品有写作任务，请等待完成或暂停后再保存");
  return w;
}

export async function initializeWritingEpisodes(
  userId: string,
  id: string,
  expectedVersion: number
) {
  return prisma.$transaction(async (tx) => {
    const w = await lockManualWriting(tx, userId, id, expectedVersion);
    const { requirementsBaseline } = splitWritingSettings(w.settings);
    const spec = requirementsBaseline?.creativeSettings.specification;
    if (spec?.medium !== "short_drama")
      throw new WritingStoreError("请先确认短剧的故事需求基准");
    // 隐藏的旧分集也要保留，不能用空白单元覆盖。
    if (await tx.writingUnit.count({ where: { workspaceId: id } }))
      throw new WritingStoreError("已有分集，请刷新并在原分集上编辑");
    await tx.writingUnit.createMany({
      data: Array.from({ length: spec.episodeCount }, (_, i) => ({
        workspaceId: id,
        key: writingUnitKey(spec, i + 1),
        order: i + 1,
        title: `第${i + 1}集`,
        unitType: "episode",
        summary: "",
      })),
    });
    await tx.writingWorkspace.update({
      where: { id },
      data: { version: { increment: 1 } },
    });
    return snapshotWritingWorkspace(tx, userId, id);
  });
}

export async function saveWritingArtifactDraft(
  userId: string,
  id: string,
  input: FirstDraft & { kind: Exclude<WritingArtifactKind, "idea"> }
) {
  const { kind, unitKey, expectedVersion, text } = input;
  if (!WRITING_ARTIFACT_KINDS.includes(kind))
    throw new WritingStoreError("稿件类型无效", 400);
  const isScript = kind === "script";
  if (
    !text.trim() ||
    text.length > 100000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text)
  )
    throw new WritingStoreError("请填写有效原稿，长度不超过 100000 字符", 400);
  return prisma.$transaction(async (tx) => {
    const w = await lockManualWriting(tx, userId, id, expectedVersion);
    const snapshot = await snapshotWritingWorkspace(tx, userId, id);
    const unit = snapshot.units.find((item) => item.key === unitKey);
    const global = kind === "skeleton" || kind === "plan";
    if (global ? unitKey !== "global" : unitKey === "global" || !unit)
      throw new WritingStoreError("稿件与当前写作单元不匹配", 404);
    if (isScript) {
      if (!unit || unit.unitType !== "episode")
        throw new WritingStoreError("分集不在当前规划中", 404);
      if (!WritingScriptTextZ.safeParse(text).success)
        throw new WritingStoreError("正文须为 20 到 20000 字符的剧本文本", 400);
      const issues = validateEpisodeText(
        text,
        unit.order,
        snapshot.settings.storyBrief?.dialogueMode
      );
      if (issues.length) throw new WritingStoreError(issues.join("。"), 400);
    }
    const artifact = await tx.writingArtifact.upsert({
      where: {
        workspaceId_kind_unitKey: { workspaceId: id, kind, unitKey },
      },
      create: { workspaceId: id, kind, unitKey },
      update: {},
    });
    if (artifact.currentRevisionId || artifact.locked)
      throw new WritingStoreError(
        isScript
          ? "已有当前正文，请在编辑区核对后修改"
          : "已有当前稿件，请在编辑区核对后修改"
      );
    const last = await tx.writingRevision.aggregate({
      where: { artifactId: artifact.id },
      _max: { number: true },
    });
    const content = { manualFirstDraft: true };
    const revision = await tx.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: (last._max.number ?? 0) + 1,
        text,
        content,
        contentHash: stableHash({ content, text }),
        dependenciesHash: computeWritingDependencies(snapshot, kind, unitKey),
        inputManifest: { manual: true, workspaceVersion: w.version },
        source: "human",
      },
    });
    await tx.writingArtifact.update({
      where: { id: artifact.id },
      data: {
        currentRevisionId: revision.id,
        version: { increment: 1 },
        locked: true,
        stale: false,
        confirmed: false,
        projectionStatus: "stale",
      },
    });
    await tx.writingWorkspace.update({
      where: { id },
      data: { version: { increment: 1 } },
    });
    return snapshotWritingWorkspace(tx, userId, id);
  });
}

export async function editWritingArtifact(
  userId: string,
  id: string,
  input: {
    artifactId: string;
    expectedVersion: number;
    text?: string;
    content?: Record<string, unknown>;
    locked?: boolean;
    confirmed?: boolean;
    applyCandidateRevisionId?: string;
    planningEventId?: string;
    planningMove?: { eventId: string; toUnitKey: string; exchangeId?: string };
    approvedDeviationRevisionId?: string;
  },
  transaction?: WritingTransaction,
  directorEdit?: {
    jobId: string;
    skills: WritingJobSnapshot["skills"];
    authorProtected: boolean;
    protectedScenes: number[];
  }
) {
  const edit = async (tx: WritingTransaction) => {
    const w = await lockWritingWorkspace(tx, userId, id);
    const a = await tx.writingArtifact.findFirst({
      where: { id: input.artifactId, workspaceId: id },
      include: {
        currentRevision: {
          include: { reviews: { orderBy: { createdAt: "desc" }, take: 1 } },
        },
      },
    });
    if (a?.kind === "idea")
      throw new WritingStoreError("请在故事需求中修改创意");
    if (!a || (!a.currentRevision && !input.applyCandidateRevisionId))
      throw new WritingStoreError("稿件不存在，请先查看保留候选", 404);
    checkVersion(w.version, input.expectedVersion);
    let revision = a.currentRevision!;
    let changed = false;
    let verifiedPlanEdit = false;
    // 移动只接收编号。服务端重新计算，不能夹带重写其他集，也不能把未预览的调换自动应用。
    if (input.planningMove) {
      if (
        a.kind !== "plan" ||
        a.projectionStatus !== "current" ||
        a.stale ||
        directorEdit ||
        w.activeJobId ||
        input.text !== undefined ||
        input.content !== undefined ||
        input.planningEventId ||
        input.applyCandidateRevisionId !== undefined ||
        input.confirmed !== undefined ||
        input.locked !== undefined ||
        input.approvedDeviationRevisionId
      )
        throw new WritingStoreError("请等当前操作结束，再单独移动事件。");
      const snap = await snapshotWritingWorkspace(tx, userId, id);
      const current = snap.artifacts.find((item) => item.id === a.id);
      if (
        !current ||
        current.stale ||
        current.revisionId !== revision.id ||
        snap.settings.specification.medium !== "short_drama" ||
        snap.settings.specification.episodeCount !== snap.units.length
      )
        throw new WritingStoreError("全剧规划已变化，请核对本版集数后重试。");
      const { eventId, toUnitKey, exchangeId } = input.planningMove;
      const move = previewEventMove(revision.content, eventId, toUnitKey);
      if (
        !move.plan ||
        move.exchange !== exchangeId ||
        move.plan.units.length !== snap.units.length ||
        move.plan.units.some(
          (u) =>
            !snap.units.some(
              (old) => old.key === u.key && old.order === u.order
            )
        ) ||
        stableHash(WritingPlanZ.parse(revision.content)) !==
          stableHash(revision.content)
      )
        throw new WritingStoreError(
          move.error ?? "事件归属已变化，请重新预览后再移动。"
        );
      input = {
        ...input,
        content: move.plan,
        text: JSON.stringify(move.plan, null, 2),
      };
      await syncWritingPlanUnits(tx, id, move.plan.units);
      verifiedPlanEdit = true;
    }
    if (input.applyCandidateRevisionId) {
      if (a.locked) throw new WritingStoreError("请先明确解锁，再应用修订候选");
      const candidate = await tx.writingRevision.findFirst({
        where: {
          id: input.applyCandidateRevisionId,
          artifactId: a.id,
          candidate: true,
        },
        include: { reviews: { orderBy: { createdAt: "desc" }, take: 1 } },
      });
      if (!candidate) throw new WritingStoreError("候选版本不存在", 404);
      if (jsonObject(candidate.inputManifest).batchRepair)
        throw new WritingStoreError("请从全剧终审一次采用同批复审稿件", 409);
      if (jsonObject(candidate.content).rejectedDraft === true)
        throw new WritingStoreError("该候选未通过校验，请重新生成或修订", 400);
      if (
        jsonObject(candidate.inputManifest).rejectedSkeletonAlternatives ===
          true ||
        jsonObject(candidate.inputManifest).rejectedSkeletonRevision === true
      )
        throw new WritingStoreError(
          "这次返回未通过骨架校验，请核对后再生成候选",
          400
        );
      const snap = await snapshotWritingWorkspace(tx, userId, id);
      if (
        candidate.dependenciesHash !==
        computeWritingDependencies(
          snap,
          a.kind as WritingArtifactKind,
          a.unitKey
        )
      )
        throw new WritingStoreError("候选依赖已变化，请重新审核修订");
      const manifest = jsonObject(candidate.inputManifest);
      if (
        manifest.skeletonRevision ||
        manifest.plannedRepair === true ||
        manifest.planningRevision === true
      ) {
        if (w.activeJobId)
          throw new WritingStoreError("请等待当前任务完成再采用候选");
        if (
          manifest.targetRevisionId !== a.currentRevisionId ||
          (manifest.baseReviewId &&
            manifest.baseReviewId !==
              snap.artifacts.find((item) => item.id === a.id)?.review?.id)
        )
          throw new WritingStoreError(
            "原稿或审核已更新，请按当前审核重新生成候选"
          );
        const report = candidate.reviews[0];
        if (manifest.plannedRepair === true) {
          const base = snap.artifacts.find((item) => item.id === a.id);
          const reviewedCandidate = skeletonCandidateArtifact(base);
          const candidateReport = reviewedCandidate?.review;
          if (
            reviewedCandidate?.revisionId !== candidate.id ||
            !base?.review?.id ||
            manifest.baseReviewId !== base.review.id ||
            !writingReviewMatchesArtifact(base)
          )
            throw new WritingStoreError(
              "原稿或审核已更新，请按当前审核重新生成候选"
            );
          if (!candidateReport || candidateReport.id !== report?.id)
            throw new WritingStoreError("请先完成候选复审并通过，再采用修订");
          if (!canAdoptSkeletonRepair(candidateReport))
            throw new WritingStoreError(
              "复审仍有待解决的问题，请按当前意见修订后再采用"
            );
        }
        if (
          report?.status !== "pass" ||
          report.contentHash !== candidate.contentHash ||
          report.dependenciesHash !== candidate.dependenciesHash
        )
          throw new WritingStoreError("请先完成候选复审并通过，再采用修订");
      }
      // 采用只改变候选分类；原文、结构、hash及生成依据保持不变。
      const adopted = await tx.writingRevision.update({
        where: { id: candidate.id },
        data: { candidate: false },
      });
      revision = { ...adopted, reviews: [] } as typeof revision;
      if (manifest.planningRevision === true) {
        const units = WritingPlanZ.shape.units.parse(
          jsonObject(candidate.content).units
        );
        await syncWritingPlanUnits(tx, id, units);
      }
      changed = true;
    } else if (input.text !== undefined || input.content !== undefined) {
      const text = input.text ?? revision.text;
      // 结构编辑不能提前结束首稿的待解析状态。
      const content =
        input.content && jsonObject(revision.content).manualFirstDraft === true
          ? { ...input.content, manualFirstDraft: true }
          : (input.content ?? revision.content);
      if (text.length > 100000 || JSON.stringify(content).length > 250000)
        throw new WritingStoreError("单份稿件过大，请按单元编辑", 400);
      const last = await tx.writingRevision.aggregate({
        where: { artifactId: a.id },
        _max: { number: true },
      });
      const snap = await snapshotWritingWorkspace(tx, userId, id);
      const planningImpact =
        a.kind === "plan"
          ? writingPlanningImpact(revision.content, content)
          : undefined;
      if (input.planningEventId) {
        const skeleton = snap.artifacts.find(
          (artifact) => artifact.kind === "skeleton"
        );
        if (
          a.kind !== "plan" ||
          a.projectionStatus !== "current" ||
          snap.settings.specification.medium !== "short_drama" ||
          !input.text ||
          input.text !== JSON.stringify(content, null, 2) ||
          !isScopedPlanningEventEdit(
            jsonObject(revision.content),
            content as Record<string, unknown>,
            input.planningEventId,
            skeleton?.content.characters
          )
        )
          throw new WritingStoreError(
            "事件保存仅允许更新当前集所选事件，请核对规划后重试"
          );
        verifiedPlanEdit = true;
      }
      const created = await tx.writingRevision.create({
        data: {
          artifactId: a.id,
          number: (last._max.number ?? 0) + 1,
          text,
          content: writingJson(content),
          contentHash: stableHash({ content, text }),
          dependenciesHash: computeWritingDependencies(
            snap,
            a.kind as WritingArtifactKind,
            a.unitKey
          ),
          inputManifest: writingJson({
            ...(directorEdit ?? { manual: true }),
            parentRevisionId: revision.id,
            ...(input.approvedDeviationRevisionId
              ? {
                  approvedDeviationRevisionId:
                    input.approvedDeviationRevisionId,
                }
              : {}),
            ...(planningImpact ? { planningImpact } : {}),
          }),
          source: directorEdit ? "ai" : "human",
          jobId: directorEdit?.jobId,
        },
      });
      revision = { ...created, reviews: [] } as typeof revision;
      changed = true;
    }
    if (input.confirmed) {
      const qualification = (
        await snapshotWritingWorkspace(tx, userId, id)
      ).artifacts.find((item) => item.id === a.id);
      if (changed || !qualification || !currentReview(qualification))
        throw new WritingStoreError(
          "请先完成当前版本的解析与独立审核，再确认定稿"
        );
    }
    await tx.writingArtifact.update({
      where: { id: a.id },
      data: {
        currentRevisionId: revision.id,
        version: { increment: 1 },
        ...(changed
          ? {
              locked: directorEdit ? a.locked : !input.applyCandidateRevisionId,
              confirmed: false,
              stale: false,
              projectionStatus:
                verifiedPlanEdit ||
                (input.applyCandidateRevisionId &&
                  !(revision.content as Record<string, unknown>).rejectedDraft)
                  ? "current"
                  : "stale",
            }
          : {
              locked: input.locked ?? a.locked,
              confirmed: input.confirmed ?? a.confirmed,
            }),
      },
    });
    if (changed) {
      const order = writingUnitKeyOrder(a.unitKey);
      const others = await tx.writingArtifact.findMany({
        where: { workspaceId: id, id: { not: a.id } },
        select: { id: true, kind: true, unitKey: true },
      });
      const scopedStale = verifiedPlanEdit
        ? new Set(
            (await snapshotWritingWorkspace(tx, userId, id)).artifacts
              .filter((artifact) => artifact.stale)
              .map((artifact) => artifact.id)
          )
        : undefined;
      const ids = others
        .filter(
          (other) =>
            ((!scopedStale || scopedStale.has(other.id)) &&
              (a.unitKey === "global" || a.unitKey === other.unitKey) &&
              writingUpstreamKinds(other.kind as WritingArtifactKind).includes(
                a.kind as WritingArtifactKind
              )) ||
            (a.kind === "script" && writingUnitKeyOrder(other.unitKey) > order)
        )
        .map((o) => o.id);
      if (ids.length)
        await tx.writingArtifact.updateMany({
          where: { id: { in: ids } },
          data: { stale: true, confirmed: false },
        });
    }
    const preserveCompletion =
      !changed && w.status === "completed" && !w.activeJobId;
    await tx.writingWorkspace.update({
      where: { id },
      data: {
        version: { increment: 1 },
        ...(preserveCompletion
          ? {}
          : {
              runEpoch: { increment: 1 },
              status: "paused",
              error: null,
              activeJobId: null,
            }),
      },
    });
    if (!preserveCompletion)
      await tx.writingJob.updateMany({
        where: { workspaceId: id, status: "QUEUED" },
        data: { status: "CANCELLED", stopRequestedAt: new Date() },
      });
    if (verifiedPlanEdit) {
      await tx.$executeRaw`SAVEPOINT planning_event_review`;
      try {
        return await enqueueWritingJob(tx, userId, id, {
          action: "review",
          artifactKind: "plan",
          unitKey: "global",
          expectedVersion: w.version + 1,
          idempotencyKey: `event-review:${revision.id}`,
        });
      } catch (error) {
        if (!(error instanceof WritingStoreError)) throw error;
        await tx.$executeRaw`ROLLBACK TO SAVEPOINT planning_event_review`;
        await tx.writingWorkspace.update({
          where: { id },
          data: {
            status: "needs_review",
            error: `事件已保存。规划待审核。 ${error.message}`,
          },
        });
      } finally {
        await tx.$executeRaw`RELEASE SAVEPOINT planning_event_review`;
      }
    }
    return snapshotWritingWorkspace(tx, userId, id);
  };
  return transaction ? edit(transaction) : prisma.$transaction(edit);
}
function requireAction(
  snapshot: WritingSnapshot,
  request: Pick<
    WritingJobRequest,
    "action" | "artifactKind" | "unitKey" | "selection" | "directorContinuation"
  >
) {
  if (
    request.unitKey !== "global" &&
    !snapshot.units.some((u) => u.key === request.unitKey)
  )
    throw new WritingStoreError("写作单元不存在", 404);
  const target = snapshot.artifacts.find(
    (a) => a.kind === request.artifactKind && a.unitKey === request.unitKey
  );
  if (
    ["review", "revise", "polish", "parse"].includes(request.action) &&
    !target
  )
    throw new WritingStoreError("请先生成或保存当前稿件");
  if (
    // 确认稿仍允许作者在剧本页主动修订，导演不能在自动续写时覆盖。
    (target?.locked || (target?.confirmed && request.directorContinuation)) &&
    !request.selection &&
    !["review", "final_review", "parse"].includes(request.action)
  )
    throw new WritingStoreError("人工锁定的稿件不会被自动覆盖");
  if (
    target &&
    !target.text.trim() &&
    ["parse", "review", "revise", "polish"].includes(request.action)
  )
    throw new WritingStoreError("请先查看并应用保留候选，或保存人工原稿");
  const settings = writingSettingsForJob(
    snapshot.settings,
    request.artifactKind,
    request.action
  );
  if (!settings.configId || !settings.modelId)
    throw new WritingStoreError(
      usesSkeletonReviewSettings(request.artifactKind, request.action)
        ? "请在骨架与人物选择并保存可用的审核模型"
        : usesPlanningSettings(request.artifactKind, request.action)
          ? "请在全局规划选择并保存可用的文字 AI 模型"
          : "请在故事需求选择并保存可用的文字 AI 模型",
      400
    );
  if (request.selection) return;
  const intent = snapshot.settings.referenceIntent;
  if (
    (intent === "rewrite" || intent === "continue") &&
    !["review", "final_review", "parse"].includes(request.action) &&
    !snapshot.settings.referenceIds.length
  )
    throw new WritingStoreError("请先保存参考资料，再开始重写或续写。", 400);
  if (
    target?.revisionId &&
    target.projectionStatus === "stale" &&
    !["parse", "revise", "polish"].includes(request.action)
  )
    throw new WritingStoreError("人工原稿已保存，请先解析确认结构");
  if (request.action === "revise" && !writingReviewMatchesArtifact(target))
    throw new WritingStoreError("请先审核当前版本，再按审核修订");
  if (
    ["plan", "outline", "beats", "script"].includes(request.action) ||
    (request.action === "parse" && target?.content.manualFirstDraft === true)
  ) {
    for (const kind of writingUpstreamKinds(request.artifactKind)) {
      const needed = snapshot.artifacts.find(
        (a) =>
          a.kind === kind &&
          a.unitKey ===
            (kind === "skeleton" || kind === "plan"
              ? "global"
              : request.unitKey)
      );
      if (!writingUpstreamReady(needed))
        throw new WritingStoreError("上游稿件需要先完成当前版本审核");
    }
  }
}
// 在作者授权的入队事务内沿用已审过的文本。只更新依赖绑定，原稿和报告均保留，
// 报告仍为证据不足；必须等修订候选通过独立复审后才允许采用。
async function bindDirectorRepair(
  tx: WritingTransaction,
  draft: WritingSnapshot,
  userId: string,
  source: NonNullable<WritingSnapshot["directorRepair"]>
) {
  const original = draft.artifacts.find((a) => a.kind === "skeleton")!;
  if (!original.stale) return original.review!.id!;
  const stored = await tx.writingReview.findFirstOrThrow({
    where: {
      id: source.reviewId,
      revisionId: original.revisionId,
      status: "unknown",
      contentHash: original.contentHash,
      dependenciesHash: computeWritingDependencies(draft, "skeleton", "global"),
      revision: { artifact: { workspaceId: draft.id, workspace: { userId } } },
    },
  });
  const last = await tx.writingRevision.aggregate({
    where: { artifactId: original.id },
    _max: { number: true },
  });
  const revision = await tx.writingRevision.create({
    data: {
      artifactId: original.id,
      number: (last._max.number ?? 0) + 1,
      text: original.text,
      content: writingJson(original.content),
      contentHash: original.contentHash,
      dependenciesHash: stored.dependenciesHash,
      source: "ai",
      inputManifest: writingJson({
        action: "review",
        targetRevisionId: original.revisionId,
        sourceReviewId: source.reviewId,
        sourceJobId: source.jobId,
        automaticRevisionDepth: original.automaticRevisionDepth,
        requirementsBaseline: {
          revisionId: draft.requirementsBaseline!.revisionId,
          contentHash: draft.requirementsBaseline!.contentHash,
        },
      }),
    },
  });
  const report = rebindWritingReview(
    reviewSnapshot(stored),
    original.revisionId,
    revision.id,
    revision.number
  );
  const rebound = await tx.writingReview.create({
    data: {
      revisionId: revision.id,
      contentHash: stored.contentHash,
      dependenciesHash: stored.dependenciesHash,
      status: stored.status,
      report: writingJson({
        ...report,
        id: undefined,
        sourceReviewId: source.reviewId,
      }),
    },
  });
  await tx.writingArtifact.update({
    where: { id: original.id },
    data: {
      currentRevisionId: revision.id,
      version: { increment: 1 },
      stale: false,
    },
  });
  return rebound.id;
}

/** 第一份没通过的正文，或没通过的终审，是否可以记成提醒往下走（文档 A21 第 1 条）。 */
function directorReminder(
  draft: WritingSnapshot
): WritingSnapshot["directorReminder"] {
  const script = [...draft.units]
    .sort((a, b) => a.order - b.order)
    .map((unit) =>
      draft.artifacts.find((a) => a.kind === "script" && a.unitKey === unit.key)
    )
    .find((a) => !a || !currentReview(a));
  if (script)
    return reminderReview(draft, script)
      ? { revisionId: script.revisionId, reviewId: script.review!.id! }
      : undefined;
  const plan = draft.artifacts.find((a) => a.kind === "plan");
  const final = draft.finalReview;
  return plan &&
    final &&
    finalReviewMatchesScripts(draft) &&
    reminderReview(draft, plan, final)
    ? { revisionId: plan.revisionId, reviewId: final.id!, final: true }
    : undefined;
}

/** 在工作区锁内另存提醒记录。原审核、稿件和调用记录都不改。 */
export async function saveReminderReview(
  tx: WritingTransaction,
  draft: WritingSnapshot
) {
  const { directorReminder: mark } = draft;
  const artifact = draft.artifacts.find(
    (a) => a.revisionId === mark?.revisionId
  );
  const kept = reminderReview(
    draft,
    artifact,
    mark?.final ? draft.finalReview : artifact?.review
  );
  if (!mark || kept?.sourceReviewId !== mark.reviewId)
    throw new WritingStoreError("稿件或审核已变化，请刷新后继续。");
  await tx.writingReview.create({
    data: {
      revisionId: mark.revisionId,
      contentHash: kept.contentHash,
      dependenciesHash: kept.dependenciesHash,
      createdAt: new Date(kept.createdAt),
      status: "pass",
      report: writingJson(kept),
    },
  });
}

export async function enqueueWritingJob(
  tx: WritingTransaction,
  userId: string,
  id: string,
  request: WritingJobRequest,
  inheritedExecution?: WritingExecution,
  reviewingDirectRepair = false
) {
  const skeletonOptionCount = request.skeletonOptionCount ?? 1;
  if (
    !Number.isInteger(skeletonOptionCount) ||
    skeletonOptionCount < 1 ||
    skeletonOptionCount > 3 ||
    (skeletonOptionCount > 1 &&
      (request.action !== "skeleton" ||
        request.artifactKind !== "skeleton" ||
        request.unitKey !== "global" ||
        request.auto))
  )
    throw new WritingStoreError(
      "多套方案只用于单步生成全局故事骨架（1—3套）",
      400
    );
  if (
    (request.readthroughOnly || request.pictureRecheck) &&
    !(
      request.action === "review" &&
      request.artifactKind === "script" &&
      request.unitKey !== "global" &&
      request.auto &&
      request.directorContinuation &&
      request.preserveScript
    )
  )
    throw new WritingStoreError("补做检查必须绑定当前正文版本", 400);
  const w = await lockWritingWorkspace(tx, userId, id);
  let snapshot = await snapshotWritingWorkspace(tx, userId, id);
  const {
    revisionIssueNumbers,
    repairSelection,
    agentAnswer,
    reuseScriptRevisionId,
    rewriteScriptRevisionId,
    revisionInstruction,
    revisionAdvice,
  } = request;
  let directorGuidance = request.directorContinuation
    ? request.directorGuidance
    : undefined;
  let repairBaseReviewId = request.repairBaseReviewId;
  const guided =
    request.directorContinuation &&
    request.action === "revise" &&
    request.artifactKind === "skeleton" &&
    snapshot.directorRepair &&
    snapshot.directorRepair.reviewId === repairBaseReviewId
      ? snapshot.directorRepair
      : undefined;
  const firstScript =
    request.action === "script" &&
    (reuseScriptRevisionId || rewriteScriptRevisionId);
  if (
    (rewriteScriptRevisionId && !firstScript) ||
    (firstScript &&
      (request.artifactKind !== "script" ||
        !request.auto ||
        !request.directorContinuation ||
        request.scope ||
        request.selection ||
        request.preserveScript ||
        revisionInstruction ||
        !snapshot.directorScriptRecovery ||
        snapshot.directorScriptRecovery.unitKey !== request.unitKey ||
        snapshot.directorScriptRecovery.candidateId !== firstScript ||
        snapshot.directorScriptRecovery.mode !==
          (reuseScriptRevisionId ? "reuse" : "rewrite") ||
        (reuseScriptRevisionId && rewriteScriptRevisionId) ||
        snapshot.budgetLimit - snapshot.budgetUsed <
          (reuseScriptRevisionId ? 1 : 2)))
  )
    throw new WritingStoreError(
      "本集正文回执、委托或额度已变化，请刷新后继续。"
    );
  if (
    reuseScriptRevisionId &&
    !firstScript &&
    (snapshot.origin !== "creation_agent" ||
      request.action !== "revise" ||
      request.artifactKind !== "script" ||
      request.auto ||
      repairSelection ||
      revisionIssueNumbers ||
      agentAnswer ||
      snapshot.runScope)
  )
    throw new WritingStoreError("当前任务不能复用修订回执");
  if (
    request.completeAfterConfirmation &&
    (!request.confirmRequirements ||
      (snapshot.origin !== "creation_agent" && !request.directorContinuation) ||
      snapshot.runScope ||
      snapshot.settings.specification.medium !== "short_drama" ||
      snapshot.settings.specification.episodeCount > 20)
  )
    throw new WritingStoreError("该需求没有绑定可自动完稿的剧本工作区");
  if (
    request.preserveScript &&
    request.artifactKind === "script" &&
    !["review", "parse", "revise"].includes(request.action) &&
    snapshot.artifacts.some(
      (a) =>
        a.kind === "script" && a.unitKey === request.unitKey && !!a.revisionId
    )
  )
    throw new WritingStoreError(
      "已有正文需本人确认后再修改。请在剧本页核对正文审核意见。"
    );
  const inputHash = stableHash({
    action: request.action,
    kind: request.artifactKind,
    unitKey: request.unitKey,
    expectedVersion: request.expectedVersion,
    ...(reuseScriptRevisionId ? { reuseScriptRevisionId } : {}),
    ...(rewriteScriptRevisionId && { rewriteScriptRevisionId }),
    auto: !!request.auto,
    ...(request.directorContinuation ? { directorContinuation: true } : {}),
    ...(directorGuidance && { directorGuidance }),
    ...(request.confirmRequirements ? { confirmRequirements: true } : {}),
    ...(request.completeAfterConfirmation
      ? { completeAfterConfirmation: true }
      : {}),
    ...(request.preserveScript ? { preserveScript: true } : {}),
    ...(request.pictureRecheck && { pictureRecheck: request.pictureRecheck }),
    ...(request.readthroughOnly ? { readthroughOnly: true } : {}),
    budgetLimit: request.budgetLimit ?? null,
    scope: request.scope ?? null,
    ...(skeletonOptionCount > 1 ? { skeletonOptionCount } : {}),
    ...(agentAnswer ? { agentAnswer } : {}),
    ...(request.selection ? { selection: request.selection } : {}),
    ...(revisionInstruction ? { revisionInstruction, revisionAdvice } : {}),
    ...(request.handoffOptimization
      ? { handoffOptimization: request.handoffOptimization }
      : {}),
    ...(revisionIssueNumbers ? { revisionIssueNumbers } : {}),
    ...(repairSelection ? { repairSelection } : {}),
    ...(request.repairBaseReviewId
      ? { repairBaseReviewId: request.repairBaseReviewId }
      : {}),
    ...(request.reviewCandidateRevisionId
      ? { reviewCandidateRevisionId: request.reviewCandidateRevisionId }
      : {}),
  });
  const old = await tx.writingJob.findUnique({
    where: {
      userId_idempotencyKey: { userId, idempotencyKey: request.idempotencyKey },
    },
  });
  if (old) {
    if (old.workspaceId !== id || old.inputHash !== inputHash)
      throw new WritingStoreError("同一操作凭证不能用于另一份请求");
    return snapshot;
  }
  checkVersion(w.version, request.expectedVersion);
  const reminder = snapshot.directorReminder;
  if (
    reminder &&
    !reminder.final &&
    request.auto &&
    request.directorContinuation &&
    !request.scope &&
    !(
      request.artifactKind === "script" &&
      snapshot.artifacts.some(
        (a) =>
          a.revisionId === reminder.revisionId && a.unitKey === request.unitKey
      )
    )
  ) {
    await saveReminderReview(tx, snapshot);
    snapshot = await snapshotWritingWorkspace(tx, userId, id);
  }
  if (
    await tx.writingJob.count({ where: { workspaceId: id, status: "UNKNOWN" } })
  )
    throw new WritingStoreError("有调用结果未知，请先核对，不能自动重复提交");
  // 换集数时旧调用已叫停。它收尾以后，后台才会领取新任务。
  const active = await tx.writingJob.findFirst({
    where: {
      workspaceId: id,
      status: { in: liveJobs },
      ...(request.replacesActive && { runEpoch: w.runEpoch }),
    },
  });
  if (active) throw new WritingStoreError("本工作区已有写作任务，请等待或暂停");
  // 只读时不改报告。沿用工作区锁，补核与下一步入队同时成功或一起回滚。
  const check =
    snapshot.directorStructureCheck ?? snapshot.directorCarryForward;
  if (check && request.auto && request.directorContinuation && !request.scope) {
    const next = nextWritingStep(writingWorkflowSnapshot(snapshot));
    const target = snapshot.artifacts.find(
      (a) => a.revisionId === check.revisionId
    );
    const prior = target?.review;
    if (
      !next ||
      next.action !== request.action ||
      next.artifactKind !== request.artifactKind ||
      next.unitKey !== request.unitKey ||
      prior?.id !== check.reviewId ||
      !prior.quality
    )
      throw new WritingStoreError(
        "接续的稿件或下一步已变化，请刷新后继续。",
        409
      );
    const source = await tx.writingJob.findFirstOrThrow({
      where: { id: check.jobId, workspaceId: id, userId, status: "SUCCEEDED" },
      select: { snapshot: true },
    });
    directorGuidance ??= readWritingRevisionJob(
      source.snapshot
    ).directorGuidance;
    // 只有严格补核可以另存报告。其余接续仅沿用原任务的创作要求。
    const evidence = snapshot.directorStructureCheck?.evidence;
    if (evidence) {
      const createdAt = new Date(
        Math.max(Date.now(), Date.parse(prior.createdAt) + 1)
      );
      const { id: sourceReviewId, ...report } = prior;
      const pending =
        prior.issues.length > 0 ||
        prior.dimensions.some((d) => d.status === "VERIFY_REQUIRED");
      await tx.writingReview.create({
        data: {
          revisionId: check.revisionId,
          contentHash: prior.contentHash,
          dependenciesHash: prior.dependenciesHash,
          createdAt,
          status: "pass",
          report: writingJson({
            ...report,
            sourceReviewId,
            sourceJobId: check.jobId,
            createdAt: createdAt.toISOString(),
            status: "pass",
            editorialReviewer: {
              type: "creation_agent",
              name: "导演 · 本版结构核对",
            },
            quality: {
              ...prior.quality,
              nextStage: pending ? "ready_with_verification" : "ready",
            },
            dimensions: prior.dimensions.map((d) =>
              d.key !== "completeness"
                ? d
                : {
                    key: d.key,
                    label: d.label,
                    weight: d.weight,
                    status: "PASS",
                    score: null,
                    reason:
                      "已从本版原稿核对起因、行动和结果。沿用其他维度的审核意见，不另行评分。",
                    evidence,
                  }
            ),
          }),
        },
      });
      snapshot = await snapshotWritingWorkspace(tx, userId, id);
    }
  }
  if (guided) {
    const source = await tx.writingJob.findFirstOrThrow({
      where: { id: guided.jobId, workspaceId: id, userId, status: "SUCCEEDED" },
      select: { snapshot: true },
    });
    directorGuidance ??= readWritingRevisionJob(
      source.snapshot
    ).directorGuidance;
    if (!guided.candidateId) {
      repairBaseReviewId = await bindDirectorRepair(
        tx,
        snapshot,
        userId,
        guided
      );
      snapshot = await snapshotWritingWorkspace(tx, userId, id);
    }
  }
  const scope =
    request.scope == null ? null : WritingRunScopeZ.parse(request.scope);
  if (
    request.pictureRecheck &&
    (!scope ||
      !snapshot.pictureRecheck ||
      request.readthroughOnly ||
      request.reviewCandidateRevisionId ||
      request.unitKey !== snapshot.pictureRecheck.unitKey ||
      stableHash(scope) !== stableHash(snapshot.runScope) ||
      stableHash(request.pictureRecheck) !==
        stableHash(snapshot.pictureRecheck) ||
      snapshot.budgetUsed >= snapshot.budgetLimit ||
      !snapshot.settings.configId ||
      !snapshot.settings.modelId)
  )
    throw new WritingStoreError(
      "画面复核的范围、审核或文字额度有变化，请刷新后核对"
    );
  if (scope && !request.auto)
    throw new WritingStoreError(
      "写作范围只用于自动续写，单步操作不会更改继续范围"
    );
  if (scope) {
    assertWritingRunScope(snapshot, scope, request.unitKey);
    if (
      ["skeleton", "plan"].includes(request.artifactKind) ||
      ["skeleton", "plan", "final_review"].includes(request.action)
    )
      throw new WritingStoreError(
        "分段写作只处理所选单元，不能生成或审核全局规划"
      );
  }
  if (
    request.action === "inspect_requirements" &&
    request.artifactKind !== "idea"
  )
    throw new WritingStoreError("请在故事需求中分析当前创意", 400);
  if (
    request.confirmRequirements &&
    (request.action !== "review" ||
      request.artifactKind !== "idea" ||
      request.unitKey !== "global" ||
      request.auto)
  )
    throw new WritingStoreError("需求基准自动确认只能随故事需求审核提交", 400);
  if (request.artifactKind === "idea") {
    if (
      ![
        "analyze_requirements",
        "inspect_requirements",
        "review",
        "revise",
      ].includes(request.action) ||
      request.unitKey !== "global" ||
      request.auto
    )
      throw new WritingStoreError("故事需求仅支持单步分析、审核与修复", 400);
    const content = writingIdeaContent(snapshot.title, snapshot.settings);
    const { text } = content;
    if (!text.trim()) throw new WritingStoreError("请先保存故事创意", 400);
    const current = snapshot.artifacts.find((item) => item.kind === "idea");
    if (
      current?.contentHash !== stableHash({ content, text }) ||
      current.dependenciesHash !==
        computeWritingDependencies(snapshot, "idea", "global")
    ) {
      if (request.confirmRequirements)
        throw new WritingStoreError("需求草稿已变化，请保存并确认当前版本");
      if (request.action === "revise")
        throw new WritingStoreError("创意已更新，请先审核当前版本");
      await saveWritingIdeaRevision(tx, snapshot);
      snapshot = await snapshotWritingWorkspace(tx, userId, id);
    }
  } else {
    if (
      request.action === "skeleton" ||
      (request.action === "parse" &&
        request.artifactKind === "skeleton" &&
        snapshot.artifacts.some(
          (a) => a.kind === "skeleton" && a.content.manualFirstDraft === true
        ))
    ) {
      const idea = snapshot.artifacts.find(({ kind }) => kind === "idea");
      if (
        !snapshot.requirementsBaseline ||
        (snapshot.settings.requirementsFormat === 2 &&
          idea &&
          snapshot.requirementsBaseline.revisionId !== idea.revisionId)
      )
        throw new WritingStoreError("请先确认故事需求基准，再生成骨架");
    }
    snapshot = writingWorkflowSnapshot(snapshot);
  }
  if (request.selection) {
    if (
      request.artifactKind !== "script" ||
      request.action !== "revise" ||
      request.auto ||
      !revisionInstruction?.trim() ||
      request.unitKey !==
        snapshot.units.find((u) => u.order === request.selection?.episode)
          ?.key ||
      !resolveScene(snapshot, { selection: request.selection })
    )
      throw new WritingStoreError("请重新选择正文。");
  }
  requireAction(snapshot, request);
  const budgetLimit = request.budgetLimit ?? w.budgetLimit;
  if (!Number.isInteger(budgetLimit) || budgetLimit < 1 || budgetLimit > 2000)
    throw new WritingStoreError("文字调用预算须为1—2000次", 400);
  if (w.budgetUsed >= budgetLimit)
    throw new WritingStoreError("文字调用预算已用完，请调整预算后继续");
  const target = snapshot.artifacts.find(
    (a) => a.kind === request.artifactKind && a.unitKey === request.unitKey
  );
  const supplement =
    request.action === "review" &&
    request.artifactKind === "script" &&
    request.auto &&
    !scope &&
    !request.reviewCandidateRevisionId
      ? snapshot.directorScriptSupplement
      : undefined;
  if (supplement) {
    // 入口只传动作。工作区锁内重新绑定同版稿件、原报告、任务与预算，不能让客户端指定漏项。
    const step = nextWritingStep(snapshot);
    if (
      step?.action !== "review" ||
      step.artifactKind !== "script" ||
      step.unitKey !== request.unitKey ||
      target?.revisionId !== supplement.revisionId ||
      target.review?.id !== supplement.reviewId
    )
      throw new WritingStoreError("补评目标已变化，请刷新后核对本集正文。");
    if (budgetLimit - w.budgetUsed < supplement.requiredBudget)
      throw new WritingStoreError(
        `正文补评和视听审读需预留 ${supplement.requiredBudget} 次文字调用，请先调整剩余预算。`
      );
    const source = await tx.writingJob.findFirstOrThrow({
      where: {
        id: supplement.jobId,
        userId,
        workspaceId: id,
        targetRevisionId: target.revisionId,
      },
      select: { snapshot: true },
    });
    directorGuidance ??= readWritingRevisionJob(
      source.snapshot
    ).directorGuidance;
    inheritedExecution ??= readWritingExecution(source.snapshot);
  }
  if (request.reviewCandidateRevisionId) {
    if (
      request.action !== "review" ||
      !["skeleton", "plan", "script"].includes(request.artifactKind) ||
      (request.artifactKind !== "script" && request.unitKey !== "global") ||
      request.auto
    )
      throw new WritingStoreError("请为当前稿件选择有效的单步候选复审", 400);
    requireWritingReviewCandidate(target, request.reviewCandidateRevisionId);
  }
  const revising = request.action === "revise";
  const plannedRepair = repairBaseReviewId !== undefined;
  if (
    plannedRepair &&
    (!revising ||
      request.artifactKind !== "skeleton" ||
      request.unitKey !== "global" ||
      request.auto)
  )
    throw new WritingStoreError("修复方案仅支持故事骨架的单步修复", 400);
  if (
    revising &&
    request.artifactKind === "skeleton" &&
    target?.review?.quality &&
    !plannedRepair
  )
    throw new WritingStoreError("请先查看当前骨架的修复方案，再生成候选");
  if (plannedRepair && target?.review?.id !== repairBaseReviewId)
    throw new WritingStoreError("审核已更新，请重新查看修复方案");
  if (
    revising &&
    !request.selection &&
    !reuseScriptRevisionId &&
    budgetLimit - w.budgetUsed < 2
  )
    throw new WritingStoreError(
      "修复和自动审核需要两次文字调用，请先增加剩余预算"
    );
  if (
    agentAnswer &&
    (snapshot.origin !== "creation_agent" ||
      agentAnswer.length > 4000 ||
      repairSelection ||
      revisionIssueNumbers ||
      request.artifactKind !== "skeleton" ||
      (!request.reviewCandidateRevisionId &&
        (!plannedRepair ||
          !answeredSkeletonIssues(target, target?.review).length)))
  )
    throw new WritingStoreError("当前审核与作者选择不再匹配，请重新核对");
  const parent = guided?.candidateId
    ? skeletonCandidateArtifact(target)
    : undefined;
  const draftRepair =
    revising &&
    request.auto &&
    request.directorContinuation &&
    snapshot.directorDraftRepair &&
    target?.revisionId === snapshot.directorDraftRepair.revisionId &&
    target.review?.id === snapshot.directorDraftRepair.reviewId &&
    !request.scope &&
    !request.preserveScript &&
    !request.selection &&
    !revisionInstruction
      ? snapshot.directorDraftRepair
      : undefined;
  // 恢复旧稿时在工作区锁内重算可改范围，按同一个 directorDraftRepair
  // 生成和复审。调用方不能用自由指令替换审核，也不能绕过 actionable 校验。
  const localFix =
    !draftRepair &&
    revising &&
    request.auto &&
    request.directorContinuation &&
    hasCrossEpisodeGap(target) &&
    !request.scope &&
    !request.preserveScript &&
    !request.selection &&
    !revisionIssueNumbers &&
    !repairSelection &&
    !revisionInstruction
      ? writingFix(snapshot)
      : undefined;
  const draftRepairMode =
    draftRepair?.mode ??
    (localFix?.localEpisode && localFix.target.revisionId === target?.revisionId
      ? (target.automaticRevisionDepth ?? 0) === 2
        ? "rewrite"
        : "revise"
      : undefined);
  if (
    (revisionInstruction && request.artifactKind !== "script") ||
    (revising &&
      request.auto &&
      hasCrossEpisodeGap(target) &&
      !request.preserveScript &&
      !request.handoffOptimization &&
      !draftRepairMode)
  )
    throw new WritingStoreError(
      "本集修改建议已变化，请刷新后核对当前审核",
      409
    );
  const finalRepair =
    revising &&
    request.auto &&
    request.directorContinuation &&
    snapshot.directorFinalRepair &&
    request.artifactKind === "plan" &&
    request.unitKey === "global" &&
    target?.revisionId === snapshot.directorFinalRepair.revisionId &&
    snapshot.finalReview?.id === snapshot.directorFinalRepair.finalReviewId &&
    !request.scope &&
    !request.preserveScript &&
    !request.selection &&
    !revisionInstruction
      ? snapshot.directorFinalRepair
      : undefined;
  if (draftRepair && !directorGuidance) {
    const source = await tx.writingJob.findFirstOrThrow({
      where: {
        id: draftRepair.jobId,
        workspaceId: id,
        userId,
        status: "SUCCEEDED",
      },
      select: { snapshot: true },
    });
    directorGuidance = readWritingRevisionJob(source.snapshot).directorGuidance;
  }
  const finalRepairIssue = finalRepair
    ? directorFinalReviewIssues(target, snapshot.finalReview).find(
        (issue) => issue.id === finalRepair.issueId
      )
    : undefined;
  if (finalRepair && !finalRepairIssue)
    throw new WritingStoreError("全剧终审修订依据已变化，请刷新后核对当前报告");
  if (finalRepair && !directorGuidance) {
    directorGuidance = {
      instruction: "按全剧终审当前问题修正规划",
      advice: finalRepairIssue!.proposedChange,
    };
  }
  const issues = revising
    ? finalRepair
      ? directorFinalReviewIssues(target, snapshot.finalReview)
      : draftRepairMode
        ? directorDraftIssues(target, target?.review, snapshot.units)
        : agentAnswer
          ? answeredSkeletonIssues(target, target?.review)
          : guided && directorGuidance
            ? parent
              ? guidedSkeletonIssues(parent, parent.review, true)
              : guidedSkeletonIssues(target)
            : writingRevisionIssues(target)
    : [];
  if (
    repairSelection &&
    (!revising ||
      request.auto ||
      revisionIssueNumbers ||
      !selectedWritingRepairIssues(target, target?.review, repairSelection)
        .length)
  ) {
    throw new WritingStoreError(
      "所选问题或审核已变化，请在当前稿审核重新选择",
      409
    );
  }
  if (revisionIssueNumbers) {
    const allowed = issues.filter(
      (issue) => issue.canConfirm && revisionIssueNumbers.includes(issue.number)
    );
    if (
      !revising ||
      request.auto ||
      !target?.review?.id ||
      !allowed.length ||
      allowed.length !== revisionIssueNumbers.length
    )
      throw new WritingStoreError(
        "所选建议已变化或无法定位，请核对当前审核后重新选择"
      );
  }
  if (
    revising &&
    !request.selection &&
    !revisionIssueNumbers &&
    !repairSelection &&
    !(
      revisionInstruction?.trim() &&
      request.artifactKind === "script" &&
      (request.preserveScript ||
        request.handoffOptimization ||
        // 作者在停下的进度卡点了“自动修好并继续”，要求由服务端按审核意见整理。
        (request.auto &&
          request.directorContinuation &&
          directorWrites(snapshot)))
    ) &&
    !issues.some((issue) => issue.actionable)
  )
    throw new WritingStoreError(
      "没有可定位的当前审核问题，请核对意见或手动修改"
    );
  const dependency = computeWritingDependencies(
    snapshot,
    request.artifactKind,
    request.unitKey
  );
  const execution =
    inheritedExecution ??
    (await resolveWritingExecution(
      tx,
      snapshot.settings,
      request.artifactKind,
      request.action
    ));
  const job = await tx.writingJob.create({
    data: {
      workspaceId: id,
      userId,
      idempotencyKey:
        supplement && !supplement.retry
          ? scriptSupplementKey(supplement.revisionId, dependency)
          : request.idempotencyKey,
      inputHash,
      action: request.action,
      artifactKind: request.artifactKind,
      unitKey: request.unitKey,
      baseVersion: w.version,
      targetRevisionId: target?.revisionId,
      dependenciesHash: dependency,
      snapshot: writingJson({
        settings: snapshot.settings,
        // 旧回执继续校验原始输入摘要，新审核和终审固定稿件顺序。
        execution:
          request.action === "review" || request.action === "final_review"
            ? { ...execution, orderedReview: true }
            : execution,
        ...(request.artifactKind !== "idea" && snapshot.requirementsBaseline
          ? {
              requirementsBaseline: {
                revisionId: snapshot.requirementsBaseline.revisionId,
                contentHash: snapshot.requirementsBaseline.contentHash,
              },
            }
          : {}),
        ...(request.action === "skeleton"
          ? {
              workspaceTitle:
                snapshot.requirementsBaseline?.title ?? snapshot.title,
            }
          : {}),
        targetRevisionId: target?.revisionId ?? null,
        ...(request.reviewCandidateRevisionId
          ? { reviewCandidateRevisionId: request.reviewCandidateRevisionId }
          : {}),
        ...(request.pictureRecheck && {
          pictureRecheck: true,
          baseReviewId: request.pictureRecheck.reviewId,
        }),
        ...(request.action === "revise" && target?.review?.id
          ? { baseReviewId: target.review.id }
          : {}),
        ...(agentAnswer ? { agentAnswer } : {}),
        ...(request.selection
          ? {
              selection: request.selection,
              previousState: {
                status: w.status,
                error: w.error,
                runMode: w.runMode,
              },
            }
          : {}),
        ...(request.directorContinuation || supplement
          ? { directorContinuation: true }
          : {}),
        ...(supplement && {
          scriptSupplement: supplement.dimensions,
          supplementSourceJobId: supplement.jobId,
          priorRepairReviewId: supplement.priorRepairReviewId,
          baseReviewId: supplement.reviewId,
        }),
        ...(directorGuidance && { directorGuidance }),
        ...(draftRepairMode && { directorDraftRepair: draftRepairMode }),
        ...(finalRepair && { directorFinalRepair: finalRepair }),
        ...(request.reviewAfterParse ? { reviewAfterParse: true } : {}),
        ...(revisionInstruction ? { revisionInstruction, revisionAdvice } : {}),
        ...(request.handoffOptimization
          ? { handoffOptimization: request.handoffOptimization }
          : {}),
        ...(revisionIssueNumbers ? { revisionIssueNumbers } : {}),
        ...(repairSelection ? { repairSelection } : {}),
        ...(reuseScriptRevisionId ? { reuseScriptRevisionId } : {}),
        ...(firstScript && {
          firstScriptJobId: snapshot.directorScriptRecovery!.jobId,
        }),
        ...(rewriteScriptRevisionId && {
          rewriteScriptRevisionId,
          scriptRewriteAdvice: snapshot.directorScriptRecovery!.advice,
        }),
        ...(plannedRepair ? { plannedRepair: true } : {}),
        ...(parent && {
          parentRevisionId: parent.revisionId,
          parentReviewId: parent.review!.id,
        }),
        ...((revising &&
          !request.selection &&
          !plannedRepair &&
          !(request.preserveScript && request.artifactKind === "script")) ||
        reviewingDirectRepair
          ? { directRepair: true }
          : {}),
        auto: !!request.auto,
        ...(request.confirmRequirements ? { confirmRequirements: true } : {}),
        ...(request.completeAfterConfirmation
          ? { completeAfterConfirmation: true }
          : {}),
        ...(request.preserveScript ? { preserveScript: true } : {}),
        ...(request.readthroughOnly ? { readthroughOnly: true } : {}),
        scope,
        ...(skeletonOptionCount > 1 ? { skeletonOptionCount } : {}),
      }),
      runEpoch: w.runEpoch,
    },
  });
  await tx.writingWorkspace.update({
    where: { id },
    data: {
      activeJobId: job.id,
      status: "running",
      error: null,
      runMode: request.auto ? "auto" : "step",
      budgetLimit,
      version: { increment: 1 },
    },
  });
  return snapshotWritingWorkspace(tx, userId, id);
}
export const startWritingJob = (
  userId: string,
  id: string,
  request: WritingJobRequest
) => prisma.$transaction((tx) => enqueueWritingJob(tx, userId, id, request));
export async function pauseWritingWorkspace(
  userId: string,
  id: string,
  expectedVersion?: number
) {
  return prisma.$transaction(async (tx) => {
    const workspace = await lockWritingWorkspace(tx, userId, id);
    if (expectedVersion !== undefined)
      checkVersion(workspace.version, expectedVersion);
    await tx.writingWorkspace.update({
      where: { id },
      data: {
        status: "paused",
        runEpoch: { increment: 1 },
        activeJobId: null,
        version: { increment: 1 },
        error: null,
      },
    });
    const stopped = await tx.writingJob.findFirst({
      where: { workspaceId: id, status: { in: liveJobs } },
      orderBy: { createdAt: "desc" },
    });
    await tx.writingJob.updateMany({
      where: { workspaceId: id, status: { in: liveJobs } },
      data: { stopRequestedAt: new Date() },
    });
    await tx.writingJob.updateMany({
      where: { workspaceId: id, status: "QUEUED" },
      data: { status: "CANCELLED" },
    });
    const paused = await snapshotWritingWorkspace(tx, userId, id);
    return stopped
      ? recordWritingStop(tx, paused, stopped, "author_paused")
      : paused;
  });
}
export async function resumeWritingWorkspace(
  userId: string,
  id: string,
  input: {
    expectedVersion: number;
    budgetLimit?: number;
    /** 导演替作者停下又接着写，沿用原委托。 */
    director?: boolean;
    /** 刚替作者停下了一步。停的是单独检查时只重做检查，不顺带写整部。 */
    interrupted?: boolean;
  }
) {
  return prisma.$transaction(async (tx) => {
    const w = await lockWritingWorkspace(tx, userId, id);
    checkVersion(w.version, input.expectedVersion);
    if (
      await tx.writingJob.count({
        where: { workspaceId: id, status: "UNKNOWN" },
      })
    )
      throw new WritingStoreError(
        "有上游结果未知的调用，请先核对任务；不能自动重复计费"
      );
    let draft = await snapshotWritingWorkspace(tx, userId, id);
    if (draft.directorReminder?.final) {
      await saveReminderReview(tx, draft);
      draft = await snapshotWritingWorkspace(tx, userId, id);
    }
    const stopped = input.interrupted ? draft.jobs[0] : undefined;
    if (stopped && !stopped.auto) {
      const { action, artifactKind, unitKey } = stopped;
      if (action !== "review" && action !== "parse")
        throw new WritingStoreError("那一步是你单独点的，要接着做请再点一次。");
      return enqueueWritingJob(tx, userId, id, {
        action,
        artifactKind,
        unitKey,
        auto: false,
        replacesActive: true,
        expectedVersion: w.version,
        idempotencyKey: `resume:${id}:${w.version}`,
      });
    }
    const snapshot = writingWorkflowSnapshot(draft);
    const scope = snapshot.runScope ?? null;
    if (scope) assertWritingRunScope(snapshot, scope);
    const step = nextWritingStep(snapshot, scope);
    const last = await tx.writingJob.findFirst({
      where: { workspaceId: id },
      orderBy: { createdAt: "desc" },
      select: { snapshot: true },
    });
    if (!step) {
      const scopeComplete =
        !!scope && writingScopeFullyReviewed(snapshot, scope);
      const complete = !scope && writingFullyReviewed(snapshot);
      await tx.writingWorkspace.update({
        where: { id },
        data: {
          status: scopeComplete
            ? "scope_completed"
            : complete
              ? "completed"
              : "needs_review",
          version: { increment: 1 },
          error:
            scopeComplete || complete
              ? null
              : "稿件已保留，请查看审稿、锁定或过时问题",
        },
      });
      return snapshotWritingWorkspace(tx, userId, id);
    }
    return enqueueWritingJob(tx, userId, id, {
      ...step,
      expectedVersion: w.version,
      idempotencyKey: `resume:${id}:${w.version}`,
      auto: true,
      budgetLimit: input.budgetLimit ?? w.budgetLimit,
      scope,
      ...((input.director || draft.directorReminder) && {
        directorContinuation: true,
        replacesActive: true,
        directorGuidance: readWritingRevisionJob(last?.snapshot ?? null)
          .directorGuidance,
        preserveScript: preserveWritingUnit(draft, step.unitKey),
      }),
    });
  });
}
export async function listWritingAuthors(
  userId: string
): Promise<WritingAuthorSnapshot[]> {
  return prisma.writingAuthor.findMany({
    where: { userId, deletedAt: null },
    select: { id: true, name: true, profile: true, version: true },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
}
export async function saveWritingAuthor(
  userId: string,
  input: {
    id?: string;
    name: string;
    profile: string;
    expectedVersion?: number;
  }
): Promise<WritingAuthorSnapshot> {
  if (
    !input.name.trim() ||
    input.name.length > 100 ||
    !input.profile.trim() ||
    input.profile.length > 12000
  )
    throw new WritingStoreError("作者名须1—100字，技法设定须1—12000字", 400);
  if (!input.id)
    return prisma.writingAuthor.create({
      data: { userId, name: input.name.trim(), profile: input.profile },
      select: { id: true, name: true, profile: true, version: true },
    });
  const count = await prisma.writingAuthor.updateMany({
    where: {
      id: input.id,
      userId,
      deletedAt: null,
      version: input.expectedVersion,
    },
    data: {
      name: input.name.trim(),
      profile: input.profile,
      version: { increment: 1 },
    },
  });
  if (!count.count) throw new WritingStoreError("作者设定不存在或已被修改");
  return (await prisma.writingAuthor.findFirst({
    where: { id: input.id, userId },
    select: { id: true, name: true, profile: true, version: true },
  }))!;
}
export async function deleteWritingAuthor(userId: string, id: string) {
  const result = await prisma.writingAuthor.updateMany({
    where: { id, userId, deletedAt: null },
    data: { deletedAt: new Date() },
  });
  if (!result.count) throw new WritingStoreError("作者设定不存在", 404);
  return { ok: true };
}
interface ReferenceBlock {
  index: number;
  start: number;
  end: number;
  text: string;
}
export function splitWritingReferenceText(text: string): ReferenceBlock[] {
  const blocks: ReferenceBlock[] = [];
  for (let start = 0; start < text.length; ) {
    let end = Math.min(start + 2000, text.length);
    // 分段位置使用 UTF-16 偏移，避免把扩展汉字或表情拆成无效 JSON 文本。
    if ((text.codePointAt(end - 1) ?? 0) > 0xffff) end--;
    blocks.push({
      index: blocks.length + 1,
      start,
      end,
      text: text.slice(start, end),
    });
    start = end;
  }
  return blocks;
}
export async function addWritingReference(
  userId: string,
  id: string,
  input: {
    title: string;
    text: string;
    purpose?: WritingReferencePurpose;
    notes?: string;
    replaceId?: string;
    expectedVersion?: number;
  }
) {
  if (
    !input.title.trim() ||
    input.title.length > 200 ||
    !input.text.trim() ||
    input.text.length > 200000 ||
    Buffer.byteLength(input.text, "utf8") > 512 * 1024 ||
    /\p{Surrogate}/u.test(input.text) ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input.text)
  )
    throw new WritingStoreError("参考资料须为512KiB/20万字内的有效纯文本", 400);
  return prisma.$transaction(async (tx) => {
    const w = await lockWritingWorkspace(tx, userId, id);
    if (input.replaceId && input.expectedVersion === undefined)
      throw new WritingStoreError("替换参考资料需要当前作品版本", 400);
    if (input.expectedVersion !== undefined)
      checkVersion(w.version, input.expectedVersion);
    if (w.activeJobId)
      throw new WritingStoreError(
        "请等待当前写作任务结束或暂停后再修改参考资料"
      );
    const rows = await tx.writingReference.findMany({
      where: { workspaceId: id, deletedAt: null },
      select: { id: true, text: true },
    });
    if (input.replaceId && !rows.some((row) => row.id === input.replaceId))
      throw new WritingStoreError("参考资料不存在", 404);
    const retained = rows.filter((row) => row.id !== input.replaceId);
    if (
      retained.length >= 3 ||
      retained.reduce((n, r) => n + r.text.length, 0) + input.text.length >
        500000
    )
      throw new WritingStoreError("最多3本参考资料，合计50万字", 400);
    const ref = await tx.writingReference.create({
      data: {
        workspaceId: id,
        title: input.title.trim(),
        text: input.text,
        contentHash: stableHash(input.text),
        blocks: writingJson(splitWritingReferenceText(input.text)),
        purpose: input.purpose,
        notes: input.notes?.trim(),
      },
    });
    const { settings } = splitWritingSettings(w.settings);
    const referenceIds = settings.referenceIds.includes(input.replaceId ?? "")
      ? settings.referenceIds.map((refId) =>
          refId === input.replaceId ? ref.id : refId
        )
      : [...settings.referenceIds, ref.id];
    const referencePrimaryId =
      input.replaceId && settings.referencePrimaryId === input.replaceId
        ? ref.id
        : settings.referencePrimaryId;
    if (input.replaceId)
      await tx.writingReference.update({
        where: { id: input.replaceId },
        data: { deletedAt: new Date() },
      });
    await persistWritingRequirementsDraft(tx, w, {
      title: w.title,
      settings: {
        ...settings,
        referenceIds,
        referencePrimaryId,
      },
      author: w.authorSnapshot,
    });
    return refSnapshot(ref);
  });
}
export async function readWritingReference(
  userId: string,
  id: string,
  referenceId: string
) {
  const snapshot = await readWritingWorkspace(userId, id);
  const pinned = snapshot.requirementsBaseline?.references?.some(
    (ref) => ref.id === referenceId
  );
  const ref = await prisma.writingReference.findFirst({
    where: {
      id: referenceId,
      workspaceId: id,
      ...(pinned ? {} : { deletedAt: null }),
    },
  });
  if (!ref) throw new WritingStoreError("参考资料不存在", 404);
  return { ...refSnapshot(ref), text: ref.text, sourceBlocks: ref.blocks };
}
export async function deleteWritingReference(
  userId: string,
  id: string,
  referenceId: string
) {
  return prisma.$transaction(async (tx) => {
    const w = await lockWritingWorkspace(tx, userId, id);
    if (w.activeJobId)
      throw new WritingStoreError(
        "请等待当前写作任务结束或暂停后再修改参考资料"
      );
    const deleted = await tx.writingReference.updateMany({
      where: { id: referenceId, workspaceId: id, deletedAt: null },
      data: { deletedAt: new Date() },
    });
    if (!deleted.count) throw new WritingStoreError("参考资料不存在", 404);
    const { settings } = splitWritingSettings(w.settings);
    await persistWritingRequirementsDraft(tx, w, {
      title: w.title,
      settings: {
        ...settings,
        referenceIds: settings.referenceIds.filter((r) => r !== referenceId),
        referencePrimaryId:
          settings.referencePrimaryId === referenceId
            ? undefined
            : settings.referencePrimaryId,
      },
      author: w.authorSnapshot,
    });
    return { ok: true };
  });
}
export function requireWritingReviewCandidate(
  base: WritingArtifactSnapshot | null | undefined,
  id: string
) {
  const candidate = base?.candidate;
  if (
    !candidate ||
    candidate.revisionId !== id ||
    !(
      skeletonCandidateArtifact(base) ||
      planningCandidateArtifact(base) ||
      batchCandidateArtifact(base)
    )
  )
    throw new WritingStoreError("修订候选已过时，请按当前审核重新生成候选");
  return candidate;
}
async function readWritingRevisionMemory(
  db: WritingTransaction | PrismaClient,
  artifactId: string,
  revisionId: string
): Promise<NonNullable<WritingGenerationContext["revisionMemory"]>> {
  const memory: NonNullable<WritingGenerationContext["revisionMemory"]> = [];
  // 完整版本链持久保存。单次调用只读取当前分支最近的记录，避免重复输入旧稿正文。
  for (let depth = 0; revisionId && depth < 5; depth++) {
    const revision = await db.writingRevision.findFirst({
      where: { id: revisionId, artifactId },
      select: {
        inputManifest: true,
        contentHash: true,
        dependenciesHash: true,
        reviews: {
          take: 1,
          orderBy: { createdAt: "desc" },
          select: {
            status: true,
            report: true,
            contentHash: true,
            dependenciesHash: true,
          },
        },
      },
    });
    if (!revision) break;
    const manifest = jsonObject(revision.inputManifest);
    const details = manifest.skeletonRevision as unknown as
      | SkeletonRevisionDetails
      | undefined;
    const latest = revision.reviews[0];
    const report =
      latest?.status !== "stale" &&
      latest?.contentHash === revision.contentHash &&
      latest.dependenciesHash === revision.dependenciesHash
        ? latest
        : undefined;
    if (details || (report && depth > 0)) {
      const review = report?.report as unknown as WritingReview | undefined;
      memory.push({
        revisionId,
        changes:
          details?.changes
            .slice(0, 10)
            .map((change) => change.reason.slice(0, 180)) ?? [],
        pending:
          details?.pending.slice(0, 6).map((item) => item.slice(0, 180)) ?? [],
        ...(review && report
          ? {
              review: {
                status: report.status as WritingReview["status"],
                summary: review.summary.slice(0, 400),
              },
            }
          : {}),
      });
    }
    const parent =
      manifest.parentRevisionId ??
      manifest.restoredFromRevisionId ??
      manifest.targetRevisionId;
    if (typeof parent !== "string" || parent === revisionId) break;
    revisionId = parent;
  }
  return memory;
}

type WritingExecution = Pick<WritingSettings, "configId" | "modelId"> & {
  orderedReview?: boolean;
  builtinSkills: NonNullable<WritingGenerationContext["builtinSkills"]>;
  personalSkills?: WritingGenerationContext["personalSkills"];
};

export function readWritingExecution(
  snapshot: Prisma.JsonValue
): WritingExecution | undefined {
  const { execution } = jsonObject(snapshot);
  return execution ? (execution as unknown as WritingExecution) : undefined;
}

async function resolveWritingExecution(
  db: WritingTransaction | PrismaClient,
  settings: WritingSettings,
  kind: WritingArtifactKind,
  action: WritingJobRequest["action"]
): Promise<WritingExecution> {
  const { configId, modelId } = writingSettingsForJob(settings, kind, action);
  return {
    configId,
    modelId,
    ...(await selectWritingSkills({ settings, kind, action }, db)),
  };
}

/** 前几集发布后的留存。整集画板的导入回执记着它拍的是哪一版正文。 */
async function audienceFeedback(
  db: WritingTransaction | PrismaClient,
  userId: string,
  workspaceId: string,
  before: number
): Promise<NonNullable<WritingGenerationContext["audienceFeedback"]>> {
  const rows = await db.$queryRaw<{ episode: number; params: unknown }[]>`
    SELECT DISTINCT u."order" episode, p."generationParams" params
    FROM "WritingUnit" u
    JOIN "WritingArtifact" a ON a."workspaceId"=u."workspaceId" AND a.kind::text='script' AND a."unitKey"=u.key
    JOIN "WritingRevision" w ON w."artifactId"=a.id
    JOIN "VideoBoardOperation" o ON o.action='timed-import' AND o."userId"=${userId} AND o.receipt->>'scriptRevisionId'=w.id
    JOIN "Project" p ON p.id=o."boardId" AND p."userId"=${userId}
    WHERE u."workspaceId"=${workspaceId} AND u."order"<${before}`;
  const latest = new Map<number, PerformanceReview>();
  for (const { episode, params } of rows)
    for (const review of readPerformanceReviews(params)) {
      const prior = latest.get(episode);
      if (!prior || review.createdAt >= prior.createdAt)
        latest.set(episode, review);
    }
  return [...latest]
    .sort(([x], [y]) => x - y)
    .slice(-5)
    .map(([episode, review]) => ({
      episode,
      biggestDrop: review.biggestDrop,
      completedPercent: review.completedPercent,
      threeSecondPercent: review.threeSecondPercent,
      averageWatchSeconds: review.averageWatchSeconds,
      interactionPercent: review.interactionPercent,
      sharePercent: review.sharePercent,
      recommendation: review.recommendation,
      change: review.change,
    }));
}

export async function buildWritingGenerationContext(
  db: WritingTransaction | PrismaClient,
  userId: string,
  id: string,
  action: WritingJobRequest["action"],
  artifactKind: WritingArtifactKind,
  unitKey: string,
  candidateId?: string,
  parent?: { revisionId: string; reviewId?: string },
  execution?: WritingExecution,
  // 只读预检复用本次投影，避免递归读取同一份工作区。
  loaded?: WritingSnapshot
): Promise<WritingGenerationContext> {
  const draft =
    loaded ??
    (await snapshotWritingWorkspace(db, userId, id, execution?.orderedReview));
  const snapshot =
    artifactKind === "idea" ? draft : writingWorkflowSnapshot(draft);
  const baseline = artifactKind === "idea" ? null : draft.requirementsBaseline;
  const w = await db.writingWorkspace.findFirst({
    where: ownership(userId, id),
    select: { authorSnapshot: true },
  });
  const refs = await db.writingReference.findMany({
    where: {
      workspaceId: id,
      id: { in: snapshot.settings.referenceIds },
      ...(baseline ? {} : { deletedAt: null }),
    },
  });
  const unit = snapshot.units.find((u) => u.key === unitKey) ?? null;
  const target =
    snapshot.artifacts.find(
      (a) => a.kind === artifactKind && a.unitKey === unitKey
    ) ?? null;
  const candidate = candidateId
    ? requireWritingReviewCandidate(target, candidateId)
    : undefined;
  const candidateTarget =
    candidate || parent
      ? (skeletonCandidateArtifact(target) ??
        planningCandidateArtifact(target) ??
        batchCandidateArtifact(target))
      : undefined;
  if (
    parent &&
    (candidateTarget?.revisionId !== parent.revisionId ||
      !parent.reviewId ||
      candidateTarget?.review?.id !== parent.reviewId)
  )
    throw new WritingStoreError("上一份候选或复审已变化，请重新载入");
  const generationTarget = candidateTarget ?? target;
  const parentReport =
    candidate?.skeletonRevision?.parentRevisionId && target
      ? await db.writingReview.findFirst({
          where: {
            id: candidate.skeletonRevision.parentReviewId ?? "",
            revisionId: candidate.skeletonRevision.parentRevisionId,
            dependenciesHash: target.dependenciesHash,
            revision: { artifactId: target.id },
          },
          include: {
            revision: {
              select: {
                id: true,
                number: true,
                text: true,
                content: true,
                contentHash: true,
                dependenciesHash: true,
              },
            },
          },
        })
      : null;
  if (
    candidate?.skeletonRevision?.parentRevisionId &&
    (!parentReport ||
      parentReport.contentHash !== parentReport.revision.contentHash ||
      parentReport.dependenciesHash !== parentReport.revision.dependenciesHash)
  )
    throw new WritingStoreError("找不到上一份候选的复审，请核对历史版本");
  const review =
    action === "final_review"
      ? snapshot.finalReview
      : parentReport
        ? reviewSnapshot(parentReport)
        : parent
          ? candidateTarget?.review
          : target?.review;
  let priorRepairReview = candidate?.skeletonRevision?.plannedRepair
    ? (review ?? undefined)
    : undefined;
  let skeletonRepairChanges: SkeletonRevisionDetails | undefined;
  let originalSkeleton = candidate?.skeletonRevision ? target : undefined;
  // 候选续修后，复审必须看到上一轮实际修改的版本，避免拿最初原稿对照最新意见。
  if (parentReport && target) {
    const previous = parentReport.revision;
    originalSkeleton = {
      ...target,
      revisionId: previous.id,
      revisionNumber: previous.number,
      text: previous.text,
      content: jsonObject(previous.content),
      contentHash: previous.contentHash,
      dependenciesHash: previous.dependenciesHash,
      review: reviewSnapshot(parentReport),
      candidate: undefined,
    };
  }
  if (action === "review" && !candidate && generationTarget) {
    const revision = await db.writingRevision.findUnique({
      where: { id: generationTarget.revisionId },
      select: { inputManifest: true },
    });
    const manifest = jsonObject(revision?.inputManifest ?? null);
    const adoption = jsonObject(manifest.requirementsAdoption ?? null);
    if (
      artifactKind === "idea" &&
      typeof adoption.reviewId === "string" &&
      typeof manifest.parentRevisionId === "string"
    ) {
      const report = await db.writingReview.findFirst({
        where: {
          id: adoption.reviewId,
          revisionId: manifest.parentRevisionId,
          revision: { artifactId: generationTarget.id },
        },
      });
      if (report) priorRepairReview = reviewSnapshot(report);
    }
    if (
      artifactKind === "skeleton" &&
      readWritingRevisionJob(manifest).directRepair
    )
      skeletonRepairChanges = manifest.skeletonRevision as unknown as
        | SkeletonRevisionDetails
        | undefined;
    if (
      (artifactKind !== "skeleton" || skeletonRepairChanges) &&
      manifest.action === "revise" &&
      typeof manifest.baseReviewId === "string" &&
      typeof manifest.targetRevisionId === "string"
    ) {
      const report = await db.writingReview.findFirst({
        where: {
          id: manifest.baseReviewId,
          revisionId: manifest.targetRevisionId,
          revision: { artifactId: generationTarget.id },
        },
      });
      if (report) priorRepairReview = reviewSnapshot(report);
      if (skeletonRepairChanges) {
        const original = await db.writingRevision.findFirst({
          where: {
            id: manifest.targetRevisionId,
            artifactId: generationTarget.id,
          },
          select: {
            id: true,
            text: true,
            content: true,
            contentHash: true,
            dependenciesHash: true,
          },
        });
        if (original)
          originalSkeleton = {
            ...generationTarget,
            revisionId: original.id,
            text: original.text,
            content: jsonObject(original.content),
            contentHash: original.contentHash,
            dependenciesHash: original.dependenciesHash,
          };
      }
    }
  }
  const revisionMemory =
    generationTarget && (action === "revise" || !!candidate)
      ? await readWritingRevisionMemory(
          db,
          generationTarget.id,
          generationTarget.revisionId
        )
      : undefined;
  const keywords = writingReferenceSearchTerms(
    [unit?.title, unit?.summary, snapshot.settings.requirements]
      .filter(Boolean)
      .join(" ")
  );
  const referenceIntent = snapshot.settings.referenceIntent;
  const primaryReferenceId =
    snapshot.settings.referencePrimaryId ?? snapshot.settings.referenceIds[0];
  const rankedExcerpts = refs
    .flatMap((ref) => {
      const blocks = ref.blocks as unknown as ReferenceBlock[];
      const ending =
        referenceIntent === "continue" && ref.id === primaryReferenceId;
      return blocks.map((block) => ({
        id: ref.id,
        hash: ref.contentHash,
        block: block.index,
        start: block.start,
        end: block.end,
        text: block.text,
        title: ref.title,
        purpose: writingReferencePurpose(ref.purpose),
        notes: ref.notes,
        isEnding: ending && block === blocks.at(-1) ? true : undefined,
        previousEndingBlock: ending && block === blocks.at(-2),
        rank: keywords.reduce(
          (n, k) => n + (block.text.includes(k) ? k.length : 0),
          0
        ),
      }));
    })
    .sort(
      (a, b) =>
        Number(!!b.isEnding) - Number(!!a.isEnding) ||
        Number(b.previousEndingBlock) - Number(a.previousEndingBlock) ||
        b.rank - a.rank ||
        a.block - b.block ||
        a.id.localeCompare(b.id)
    );
  const primaryExcerpt =
    referenceIntent === "rewrite"
      ? rankedExcerpts.find((excerpt) => excerpt.id === primaryReferenceId)
      : undefined;
  const excerpts = (
    primaryExcerpt
      ? [
          primaryExcerpt,
          ...rankedExcerpts.filter((excerpt) => excerpt !== primaryExcerpt),
        ]
      : rankedExcerpts
  )
    .slice(0, 6)
    .map(({ rank: _, previousEndingBlock: _previous, ...excerpt }) => excerpt);
  const {
    builtinSkills,
    personalSkills,
    orderedReview: _orderedReview,
    ...model
  } = execution ??
  (await resolveWritingExecution(db, snapshot.settings, artifactKind, action));
  const storyFacts = selectWritingStoryFacts(
    snapshot,
    artifactKind,
    unitKey,
    generationTarget?.revisionId
  );
  const baselineRevision =
    action === "skeleton" && baseline?.creativeSettings.requirementsFormat === 2
      ? await db.writingRevision.findUnique({
          where: { id: baseline.revisionId },
          select: { inputManifest: true },
        })
      : null;
  const legacyCharacterNotes = jsonObject(
    baselineRevision?.inputManifest ?? null
  ).legacyCharacterNotes;
  // 合并写作和合审不能绕过作者指定的阶段模型或自选技能。
  const feedback =
    unit &&
    unit.order > 1 &&
    ["outline", "beats", "script"].includes(artifactKind)
      ? await audienceFeedback(db, userId, id, unit.order)
      : [];
  const separateEpisodeSteps =
    [
      snapshot.settings.planSettings?.model,
      snapshot.settings.skeletonSettings?.model,
    ].some(
      (choice) =>
        choice &&
        (choice.configId !== snapshot.settings.configId ||
          choice.modelId !== snapshot.settings.modelId)
    ) ||
    !!snapshot.settings.planSettings?.skillId ||
    !!snapshot.settings.skeletonSettings?.skills ||
    Object.keys(snapshot.settings.moduleSkills ?? {}).some((k) =>
      ["skeletonReview", "planning", "screenplay", "finalReview"].includes(k)
    );
  return {
    ...(separateEpisodeSteps && { separateEpisodeSteps: true }),
    settings: {
      ...writingSettingsForJob(snapshot.settings, artifactKind, action),
      ...model,
    },
    ...(baseline || snapshot.settings.storyBrief || artifactKind === "idea"
      ? {
          storyRequirements:
            baseline?.storyRequirements ?? snapshot.storyRequirements,
        }
      : {}),
    ...(baseline
      ? {
          requirementsBaseline: {
            revisionId: baseline.revisionId,
            contentHash: baseline.contentHash,
          },
        }
      : {}),
    ...(action === "skeleton" && baseline && draft.creationPlan
      ? { creationPlan: draft.creationPlan }
      : {}),
    ...(action === "skeleton"
      ? { workspaceTitle: baseline?.title ?? snapshot.title }
      : {}),
    ...(typeof legacyCharacterNotes === "string"
      ? { legacyCharacterNotes }
      : {}),
    builtinSkills,
    personalSkills,
    action,
    artifactKind,
    unitKey,
    unit,
    artifacts: snapshot.artifacts,
    ...(storyFacts.length ? { storyFacts } : {}),
    ...(feedback.length ? { audienceFeedback: feedback } : {}),
    units: snapshot.units,
    author: w?.authorSnapshot as WritingGenerationContext["author"],
    referenceExcerpts: excerpts,
    target: generationTarget,
    ...(parent && {
      skeletonContinuation: target?.candidate?.skeletonRevision
        ?.parentRevisionId
        ? ("rewrite" as const)
        : ("sync" as const),
    }),
    review: review ?? null,
    ...(snapshot.finalReview ? { finalReview: snapshot.finalReview } : {}),
    ...(usesSkeletonReviewSettings(artifactKind, action) &&
    snapshot.settings.skeletonSettings?.storyDoctorEnabled === false
      ? { storyDoctorEnabled: false }
      : {}),
    ...(priorRepairReview ? { priorRepairReview } : {}),
    ...(skeletonRepairChanges ? { skeletonRepairChanges } : {}),
    ...(revisionMemory?.length ? { revisionMemory } : {}),
    ...(originalSkeleton ? { originalSkeleton } : {}),
    ...(candidate
      ? {
          reviewingSkeletonCandidate: candidate.skeletonRevision,
        }
      : {}),
  };
}

/** 用户核对未知调用后才解除阻断；旧attempt与预算占用保留，不抹掉可能已计费事实。 */
export async function acknowledgeWritingUnknown(
  userId: string,
  id: string,
  input: { jobId: string; expectedVersion: number; decision: "retry" | "stop" }
) {
  return prisma.$transaction(async (tx) => {
    const w = await lockWritingWorkspace(tx, userId, id);
    const job = await tx.writingJob.findFirst({
      where: { id: input.jobId, workspaceId: id, userId },
    });
    if (!job) throw new WritingStoreError("调用记录不存在", 404);
    const resolved =
      input.decision === "retry" ? "RESOLVED_RETRY" : "RESOLVED_STOP";
    if (job.status === resolved)
      return snapshotWritingWorkspace(tx, userId, id);
    checkVersion(w.version, input.expectedVersion);
    if (job.status !== "UNKNOWN")
      throw new WritingStoreError("该调用不处于结果未知状态");
    await tx.writingJob.update({
      where: { id: job.id },
      data: {
        status: resolved,
        error:
          input.decision === "retry"
            ? "用户已明确核对并允许重新尝试；原未知调用可能已计费"
            : "用户核对后停止，原未知调用与预算保留",
      },
    });
    await tx.writingWorkspace.update({
      where: { id },
      data: {
        status: "paused",
        version: { increment: 1 },
        runEpoch: { increment: 1 },
        activeJobId: null,
        error:
          input.decision === "retry"
            ? "已记录重复费用风险确认，可显式继续未完成步骤"
            : null,
      },
    });
    return snapshotWritingWorkspace(tx, userId, id);
  });
}

// 把校验器的具体结论转成固定的改法，不能把模型返回的标识或错误文本当作下一轮指令。
export function firstScriptAdvice(issues: unknown): string[] {
  const advice = new Set<string>();
  for (const issue of Array.isArray(issues) ? issues : []) {
    if (typeof issue !== "string") continue;
    if (/场次|场号|编号/.test(issue))
      advice.add("场头编号不规范。按本集集号和连续场号逐场标注。");
    else if (/原句|证据/.test(issue))
      advice.add(
        "事件引文与正文不一致。逐项引用同一场内的连续原句，保留中间的动作和对白。"
      );
    else if (/台词|动作|占位/.test(issue))
      advice.add("表演内容不完整。按已定对白方式补齐可见动作、台词和结尾。");
    else if (/单元|大纲|人物|角色|事件/.test(issue))
      advice.add(
        "人物或事件与已定内容不一致。核对本集人物、动作主体和大纲事件，逐一保留原编号。"
      );
    else if (issue === "plan_deviation")
      advice.add("正文偏离已确认的规划。按本集规划核对事件、人物和结局。");
    else
      advice.add(
        "返回的正文结构不完整。按本集要求补齐全文、人物、事件和估时。"
      );
  }
  return [...advice];
}

// 同一回执在展示前和后台落稿前都要复核。校验失败的稿件本身不能作为写作依据。
export async function checkFirstScriptReceipt(
  db: WritingTransaction | PrismaClient,
  source: WritingJob,
  context: WritingGenerationContext,
  candidateId: string
) {
  const { target, requirementsBaseline: baseline } = context;
  const fields = jsonObject(source.snapshot);
  const original = jsonObject(fields.requirementsBaseline ?? null);
  if (
    source.action !== "script" ||
    source.artifactKind !== "script" ||
    source.status !== "FAILED_CONTENT" ||
    source.stopRequestedAt ||
    source.targetRevisionId ||
    fields.auto !== true ||
    fields.directorContinuation !== true ||
    fields.scope ||
    fields.selection ||
    fields.reuseScriptRevisionId ||
    !baseline ||
    original.revisionId !== baseline.revisionId ||
    original.contentHash !== baseline.contentHash ||
    !target ||
    target.revisionId ||
    target.locked ||
    target.authorProtected ||
    target.confirmed ||
    target.unitKey !== source.unitKey ||
    target.candidate?.revisionId !== candidateId ||
    target.candidate.content.rejectedDraft !== true ||
    target.candidate.contentHash !== stableHash(target.candidate.text)
  )
    return;
  const candidate = await db.writingRevision.findFirst({
    where: {
      id: candidateId,
      artifactId: target.id,
      source: "ai",
      candidate: true,
      jobId: source.id,
      dependenciesHash: source.dependenciesHash,
      contentHash: target.candidate.contentHash,
      artifact: {
        kind: "script",
        unitKey: source.unitKey,
        currentRevisionId: null,
        locked: false,
        confirmed: false,
        stale: false,
        workspace: {
          id: source.workspaceId,
          userId: source.userId,
          deletedAt: null,
        },
      },
    },
    select: { inputManifest: true, text: true },
  });
  if (
    !candidate ||
    jsonObject(candidate.inputManifest).jobId !== source.id ||
    candidate.text !== target.candidate.text
  )
    return;
  const received = await db.writingAttempt.findFirst({
    where: {
      jobId: source.id,
      status: "RESPONSE_SAVED",
      responseSavedAt: { not: null },
      errorCode: "CONTENT_VALIDATION",
    },
    orderBy: { number: "desc" },
    select: { response: true },
  });
  if (
    !received ||
    jsonObject(received.response).candidateText !== candidate.text
  )
    return;
  try {
    return {
      mode: "reuse" as const,
      result: readWritingDraftResponse(candidate.text, context),
      advice: firstScriptAdvice(target.candidate.content.issues),
    };
  } catch (error) {
    if (!(error instanceof WritingGenerationError) || !error.candidateText)
      return;
    return {
      mode: "rewrite" as const,
      advice: firstScriptAdvice(error.issues),
    };
  }
}

async function projectFirstScriptRecovery(
  db: WritingTransaction | PrismaClient,
  draft: WritingSnapshot,
  job: WritingJob
): Promise<WritingSnapshot["directorScriptRecovery"]> {
  const { unitKey } = job;
  const script = draft.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === unitKey
  );
  const idea = draft.artifacts.find((a) => a.kind === "idea");
  if (
    !directorWrites(draft) ||
    draft.status !== "needs_review" ||
    draft.settings.specification.medium !== "short_drama" ||
    draft.activeJob ||
    draft.runScope ||
    draft.runMode !== "auto" ||
    job.runEpoch !== draft.runEpoch ||
    job.baseVersion + 2 !== draft.version ||
    !idea?.revisionId ||
    idea.stale ||
    draft.requirementsBaseline?.revisionId !== idea.revisionId ||
    !script?.candidate ||
    script.revisionId ||
    script.candidate.content.rejectedDraft !== true ||
    draft.jobs.some((j) => j.status === "UNKNOWN") ||
    draft.artifacts.some(
      (a) =>
        a !== script &&
        (blocksDirectorWriting(a) ||
          (a.kind !== "idea" && a.authorProtected) ||
          (a.candidate &&
            !a.candidate.skeletonRevision?.stale &&
            !a.candidate.planningRevision?.stale) ||
          a.skeletonCandidates?.some((c) => !c.stale))
    ) ||
    job.dependenciesHash !==
      computeWritingDependencies(draft, "script", unitKey)
  )
    return;
  const next = nextWritingStep({
    ...writingWorkflowSnapshot(draft),
    artifacts: draft.artifacts.filter((a) => a !== script),
  });
  if (next?.action !== "script" || next.unitKey !== unitKey) return;
  const context = await buildWritingGenerationContext(
    db,
    job.userId,
    draft.id,
    "script",
    "script",
    unitKey,
    undefined,
    undefined,
    readWritingExecution(job.snapshot),
    draft
  );
  context.directorGuidance = readWritingRevisionJob(
    job.snapshot
  ).directorGuidance;
  const checked = await checkFirstScriptReceipt(
    db,
    job,
    context,
    script.candidate.revisionId
  );
  if (!checked) return;
  return {
    mode: checked.mode,
    jobId: job.id,
    candidateId: script.candidate.revisionId,
    unitKey,
    advice: checked.advice,
    retried: !!jsonObject(job.snapshot).rewriteScriptRevisionId,
  };
}

// 仅查同一原稿、同一审核和依赖下已收到的创作 Agent 整稿。界面预检和写入前共用，绝不发起新调用。
export async function findRecheckedScript(
  userId: string,
  workspaceId: string,
  dependenciesHash: string,
  context: WritingGenerationContext,
  revisionId?: string
) {
  const { target, review, unitKey } = context;
  if (
    context.action !== "revise" ||
    context.artifactKind !== "script" ||
    !target?.automaticRevisionFailed ||
    target.locked ||
    target.confirmed ||
    target.stale ||
    !review?.id ||
    review.status !== "needs_review" ||
    target.review?.id !== review.id ||
    !target.revisionNumber
  )
    return;
  const candidates = await prisma.writingRevision.findMany({
    where: {
      artifactId: target.id,
      artifact: {
        workspace: { userId, id: workspaceId, deletedAt: null },
        kind: "script",
        unitKey,
        currentRevisionId: target.revisionId,
        locked: false,
        confirmed: false,
        stale: false,
      },
      dependenciesHash,
      source: "ai",
      candidate: true,
      number: { gt: target.revisionNumber },
      ...(revisionId ? { id: revisionId } : {}),
      jobId: { not: null },
    },
    orderBy: { number: "desc" },
    take: 10,
    select: {
      id: true,
      number: true,
      text: true,
      contentHash: true,
      content: true,
      inputManifest: true,
      jobId: true,
    },
  });
  const jobs = await prisma.writingJob.findMany({
    where: {
      id: { in: candidates.flatMap((c) => (c.jobId ? [c.jobId] : [])) },
      userId,
      workspaceId,
      unitKey,
      artifactKind: "script",
      action: "revise",
      targetRevisionId: target.revisionId,
      dependenciesHash,
      status: "FAILED_CONTENT",
    },
    select: {
      id: true,
      snapshot: true,
      attempts: {
        where: {
          status: "RESPONSE_SAVED",
          errorCode: "CONTENT_VALIDATION",
          responseSavedAt: { not: null },
        },
        select: { response: true },
      },
    },
  });
  for (const candidate of candidates) {
    const job = jobs.find((j) => j.id === candidate.jobId);
    const manifest = jsonObject(candidate.inputManifest);
    if (
      !job ||
      manifest.jobId !== job.id ||
      manifest.automaticRevisionFailed !== true ||
      manifest.baseReviewId !== review.id ||
      manifest.targetRevisionId !== target.revisionId ||
      jsonObject(candidate.content).rejectedDraft !== true ||
      candidate.contentHash !== stableHash(candidate.text) ||
      !job.attempts.some(
        (attempt) =>
          jsonObject(attempt.response).candidateText === candidate.text
      )
    )
      continue;
    const original = readWritingRevisionJob(job.snapshot);
    if (
      jsonObject(job.snapshot).auto !== true ||
      !original.directRepair ||
      original.reviewId !== review.id ||
      original.repairSelection ||
      original.revisionIssueNumbers ||
      original.agentAnswer
    )
      continue;
    try {
      const result = readWritingDraftResponse(candidate.text, context);
      return {
        revisionId: candidate.id,
        number: candidate.number,
        jobId: job.id,
        result,
      };
    } catch (error) {
      if (!(error instanceof WritingGenerationError)) throw error;
    }
  }
}

// 只读取最近一次审核的完整回执。失败后若换过稿、审核或上游资料，不能把旧结论用到新上下文。
export async function findRecheckedReview(
  db: WritingTransaction | PrismaClient,
  userId: string,
  draft: WritingSnapshot
) {
  const latest = draft.jobs[0];
  if (
    !directorWrites(draft) ||
    draft.status !== "needs_review" ||
    draft.runScope ||
    draft.activeJob ||
    latest?.status !== "FAILED_CONTENT" ||
    latest.scriptSupplement ||
    (latest.action !== "review" && latest.action !== "final_review") ||
    latest.reviewCandidateRevisionId ||
    draft.jobs.some((j) => j.status === "UNKNOWN") ||
    draft.artifacts.some(blocksDirectorWriting)
  )
    return;
  const { action, artifactKind, unitKey, targetRevisionId } = latest;
  const idea = draft.artifacts.find((a) => a.kind === "idea");
  if (!targetRevisionId || !idea || idea.stale || idea.candidate) return;
  if (artifactKind === "idea") {
    // 需求报告只可单独恢复，恢复不等于确认新版需求。
    if (
      action !== "review" ||
      idea.locked ||
      idea.revisionId !== targetRevisionId ||
      draft.requirementsBaseline?.revisionId === targetRevisionId
    )
      return;
  } else {
    const next = nextWritingStep(writingWorkflowSnapshot(draft));
    if (
      draft.requirementsBaseline?.revisionId !== idea.revisionId ||
      next?.action !== action ||
      next.artifactKind !== artifactKind ||
      next.unitKey !== unitKey
    )
      return;
  }
  const job = await db.writingJob.findFirst({
    where: {
      id: latest.id,
      userId,
      workspaceId: draft.id,
      status: "FAILED_CONTENT",
      action,
      artifactKind,
      unitKey,
      targetRevisionId,
      stopRequestedAt: null,
      dependenciesHash: computeWritingDependencies(
        draft,
        artifactKind,
        unitKey
      ),
    },
    select: {
      snapshot: true,
      runEpoch: true,
      baseVersion: true,
      dependenciesHash: true,
      attempts: {
        orderBy: { number: "desc" },
        take: 1,
        select: {
          id: true,
          inputHash: true,
          model: true,
          status: true,
          errorCode: true,
          responseSavedAt: true,
          response: true,
        },
      },
    },
  });
  const attempt = job?.attempts[0];
  if (
    !job ||
    !attempt?.responseSavedAt ||
    attempt.status !== "RESPONSE_SAVED" ||
    attempt.errorCode !== "CONTENT_VALIDATION"
  )
    return;
  const raw = jsonObject(attempt.response).candidateText;
  if (typeof raw !== "string" || !raw || raw.length >= 100000) return;
  const ctx = await buildWritingGenerationContext(
    db,
    userId,
    draft.id,
    action,
    artifactKind,
    unitKey,
    undefined,
    undefined,
    readWritingExecution(job.snapshot)
  );
  const target = ctx.target;
  const guidance = readWritingRevisionJob(job.snapshot).directorGuidance;
  if (guidance) ctx.directorGuidance = guidance;
  if (
    !target ||
    target.revisionId !== targetRevisionId ||
    target.stale ||
    target.projectionStatus !== "current" ||
    target.dependenciesHash !== job.dependenciesHash ||
    stableHash(ctx) !== attempt.inputHash
  )
    return;
  try {
    const { review, referenceManifest } = readWritingReviewResponse(
      raw,
      ctx,
      attempt.model
    );
    if (
      !review?.quality ||
      (review.status !== "pass" && review.status !== "needs_review")
    )
      return;
    const director = jsonObject(job.snapshot).directorContinuation === true;
    // 导演审正文还需分别审读画面和声音。第一份原始回执不能代替独立审读。
    if (
      director &&
      action === "review" &&
      artifactKind === "script" &&
      review.status === "pass" &&
      ctx.settings.specification.medium === "short_drama"
    )
      return;
    const report = {
      ...review,
      action,
      sourceJobId: latest.id,
      sourceAttemptId: attempt.id,
      ...(referenceManifest?.length ? { referenceManifest } : {}),
    } as const;
    // 只有同一轮导演自动完稿的规划、大纲和节拍审核，才允许一次委托完成恢复和后续入队。
    // 只读展示用同一个调度函数预览后续动作，报告仍须在锁内按输入摘要重验。
    const projected =
      ["plan", "outline", "beats"].includes(artifactKind) &&
      action === "review" &&
      !target.authorProtected &&
      !target.candidate &&
      job.runEpoch === draft.runEpoch &&
      job.baseVersion + 2 === draft.version &&
      jsonObject(job.snapshot).auto === true &&
      director
        ? nextWritingStep(
            writingWorkflowSnapshot({
              ...draft,
              artifacts: draft.artifacts.map((a) =>
                a.revisionId === targetRevisionId ? { ...a, review: report } : a
              ),
            })
          )
        : null;
    const continuation =
      projected &&
      !(
        projected.artifactKind === artifactKind &&
        projected.unitKey === unitKey &&
        projected.action === "review"
      )
        ? projected
        : undefined;
    return {
      jobId: latest.id,
      revisionId: targetRevisionId,
      report,
      continuation,
      guidance,
    };
  } catch (error) {
    if (!(error instanceof WritingGenerationError)) throw error;
  }
}

// 调用方已锁定工作区，并在同一事务中核对本次回执。
export async function saveRecheckedReview(
  tx: WritingTransaction,
  id: string,
  saved: NonNullable<Awaited<ReturnType<typeof findRecheckedReview>>>
) {
  const { report, revisionId, jobId } = saved;
  await tx.writingReview.create({
    data: {
      revisionId,
      contentHash: report.contentHash,
      dependenciesHash: report.dependenciesHash,
      status: report.status,
      report: writingJson(report),
    },
  });
  await tx.writingJob.update({
    where: { id: jobId },
    data: {
      status: "SUCCEEDED",
      resultRevisionId: revisionId,
      error: null,
    },
  });
  await tx.writingWorkspace.update({
    where: { id },
    data: {
      version: { increment: 1 },
      status:
        report.action === "final_review" && report.status === "pass"
          ? "completed"
          : "needs_review",
      error: null,
    },
  });
  return report;
}

/**
 * 作者决定直接采用当前正文。不调用模型，不改稿，原报告保留。
 * 另存一份标明由作者采用的记录，意见降为提醒，供分镜和终审按已通过的正文处理。
 */
export async function acceptWritingScript(
  userId: string,
  id: string,
  input: { revisionId: string; reviewId?: string; expectedVersion: number }
) {
  return prisma.$transaction(
    async (tx) => {
      const w = await lockWritingWorkspace(tx, userId, id);
      checkVersion(w.version, input.expectedVersion);
      const draft = await snapshotWritingWorkspace(tx, userId, id);
      const target = acceptableScript(draft);
      if (
        w.activeJobId ||
        !target ||
        target.revisionId !== input.revisionId ||
        target.review?.id !== input.reviewId
      )
        throw new WritingStoreError("正文或审核已变化，请刷新后再决定。");
      const prior = writingReviewMatchesArtifact(target)
        ? target.review
        : undefined;
      const createdAt = new Date(
        Math.max(Date.now(), Date.parse(prior?.createdAt ?? "") + 1 || 0)
      );
      const {
        id: sourceReviewId,
        readthroughPending: _,
        ...report
      } = prior ?? ({} as Partial<WritingReview>);
      await tx.writingReview.create({
        data: {
          revisionId: target.revisionId,
          contentHash: target.contentHash,
          dependenciesHash: target.dependenciesHash,
          createdAt,
          status: "pass",
          report: writingJson({
            model: AUTHOR_ACCEPTED,
            readManifest: [],
            ...report,
            action: "review",
            status: "pass",
            contentHash: target.contentHash,
            dependenciesHash: target.dependenciesHash,
            createdAt: createdAt.toISOString(),
            ...(sourceReviewId && { sourceReviewId }),
            editorialReviewer: { type: "human", name: AUTHOR_ACCEPTED },
            summary: [
              report.summary,
              "作者决定采用本版。原审核意见保留为提醒，不代表审核已通过。",
            ]
              .filter(Boolean)
              .join("\n"),
            dimensions: report.dimensions ?? [],
            issues: (report.issues ?? []).map((issue) => ({
              ...issue,
              severity: "suggestion",
            })),
            ...(report.quality && {
              quality: {
                ...report.quality,
                nextStage: "ready_with_verification",
              },
            }),
          }),
        },
      });
      await tx.writingWorkspace.update({
        where: { id },
        data: {
          version: { increment: 1 },
          status: "needs_review",
          error: null,
        },
      });
      return target;
    },
    { timeout: 20000 }
  );
}

// 由原会话明确委托，锁内再校验。保留原调用、回执和预算，恢复失败绝不转为付费重试。
export async function recoverWritingReview(
  userId: string,
  id: string,
  input: { jobId: string; revisionId: string; expectedVersion: number }
) {
  return prisma.$transaction(
    async (tx) => {
      const w = await lockWritingWorkspace(tx, userId, id);
      checkVersion(w.version, input.expectedVersion);
      const draft = await snapshotWritingWorkspace(tx, userId, id);
      const saved = await findRecheckedReview(tx, userId, draft);
      if (
        w.activeJobId ||
        !saved ||
        saved.jobId !== input.jobId ||
        saved.revisionId !== input.revisionId
      )
        throw new WritingStoreError(
          "审核回执或当前稿件已变化，未重新调用模型。请刷新核对。"
        );
      return saveRecheckedReview(tx, id, saved);
    },
    { timeout: 20000 }
  );
}
