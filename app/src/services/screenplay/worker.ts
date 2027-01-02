import {
  noteModelCallContext,
  withModelCallContext,
} from "@/services/ai/model-call";
import { compareRevision } from "./revision-comparison";
import { touchesProtectedScene } from "./scene-range";
import {
  directorScriptMissingDimensions,
  finishScriptSupplement,
  isMissingSkeletonScore,
  pictureRecheckBase,
  recordReadthrough,
} from "./quality-review";
import {
  readthroughChecks,
  type ReadthroughCheck,
} from "@/lib/screenplay/readthrough";
import { sceneData, generateScene, commitScene } from "./scene-edit";
import { writingPlanningImpact } from "@/lib/screenplay/planning-impact";
import {
  canAdoptSkeletonRepair,
  planningCandidateArtifact,
  skeletonCandidateArtifact,
} from "@/lib/screenplay/contracts";
import { STORY_DOCTOR_SKILL } from "@/lib/screenplay/skills";
import {
  usesPlanningSettings,
  usesSkeletonReviewSettings,
} from "@/lib/screenplay/settings";
import { isTruncatedOutputError } from "@/services/ai/errors";
import { isTimeoutAbortError } from "@/services/ai/abort";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import type { WritingJob } from "@prisma/client";
import { stableHash } from "@/lib/stable-hash";
import {
  nextWritingStep,
  currentReview,
  blocksDirectorWriting,
  writingReviewCanContinue,
  WritingPlanZ,
  writingRevisionIssues,
  batchCandidateArtifact,
  writingScopeFullyReviewed,
  writingScopeMatchesPlan,
} from "@/lib/screenplay/contracts";
import {
  generateReadthrough,
  generateWritingArtifact,
  parseSavedWritingPlan,
  preflightWritingGeneration,
  writingOutputRetry,
} from "./generation";
import {
  WritingGenerationError,
  WritingPlanDeviationError,
  WritingRepairRegressionError,
} from "./errors";
import {
  writingJobSkills,
  rebindWritingReview,
  buildWritingGenerationContext,
  findRecheckedScript,
  checkFirstScriptReceipt,
  firstScriptAdvice,
  readWritingRunScope,
  readWritingSkeletonOptionCount,
  readWritingRevisionJob,
  readWritingExecution,
  readWritingJobTitle,
  requireWritingReviewCandidate,
  syncWritingPlanUnits,
  assertWritingRunScope,
  computeWritingDependencies,
  editWritingArtifact,
  enqueueWritingJob,
  saveReminderReview,
  lockWritingWorkspace,
  preserveWritingUnit,
  snapshotWritingWorkspace,
  type WritingTransaction,
  WRITING_LEASE_MS,
  WritingStoreError,
  writingJson,
  writingFullyReviewed,
  writingWorkflowSnapshot,
  confirmWritingRequirementsInTransaction,
  confirmAndStartWriting,
} from "./store";
import { recordWritingEvent } from "../director/plan";
import { recordWritingStop } from "./stop-record";
import { keptOriginalReview } from "./kept-draft";
import { readRejectedNames } from "../rejected-names";
import {
  activeRejections,
  nameSwaps,
  rejectedNames,
} from "@/lib/screenplay/rejected-names";
import { directorSkeletonStep } from "../director/tools/writing";
import type {
  WritingArtifactKind,
  WritingEngineResult,
  WritingGenerationContext,
  WritingJobRequest,
  WritingOutputRetry,
  WritingReview,
} from "@/lib/screenplay/types";

export const WRITING_WORKER_VERSION = "writing-worker-v1";
export const writingEnabled = () =>
  process.env.SCREENPLAY_WRITING_ENABLED === "true";
const activeStatuses = ["CLAIMED", "SUBMITTING", "PROCESSING", "COMMITTING"];
export async function writingWorkerHeartbeat(id = "global") {
  return prisma.writingWorker.upsert({
    where: { id },
    create: {
      id,
      version: WRITING_WORKER_VERSION,
      heartbeatAt: new Date(),
      metadata: writingJson({
        enabled: writingEnabled(),
        schemaVersion: 1,
        pid: process.pid,
      }),
    },
    update: {
      version: WRITING_WORKER_VERSION,
      heartbeatAt: new Date(),
      metadata: writingJson({
        enabled: writingEnabled(),
        schemaVersion: 1,
        pid: process.pid,
      }),
    },
  });
}
export async function recoverWritingLeases(userId?: string) {
  const rows = await prisma.writingJob.findMany({
    where: {
      ...(userId ? { userId } : {}),
      status: { in: activeStatuses },
      leaseUntil: { lt: new Date() },
    },
    select: { id: true, userId: true, workspaceId: true },
    take: 50,
  });
  for (const row of rows) {
    const recovered = await prisma.$transaction(async (tx) => {
      await lockWritingWorkspace(tx, row.userId, row.workspaceId);
      const job = await tx.writingJob.findUnique({
        where: { id: row.id },
        include: { attempts: { orderBy: { number: "desc" }, take: 2 } },
      });
      if (
        !job ||
        !activeStatuses.includes(job.status) ||
        !job.leaseUntil ||
        job.leaseUntil > new Date()
      )
        return null;
      // 最多两路并行。只要同一轮还有一路未收妥，就不能拿另一路的回执交稿。
      const attempt =
        job.attempts.find(
          (a) =>
            a.fence === job.fence &&
            a.submissionIntentAt &&
            (a.status === "SUBMITTING" || a.status === "UNKNOWN")
        ) ?? job.attempts[0];
      // 响应可能在扫描和取得锁之间落盘；锁内重读凭证，不能用旧快照误判unknown。
      if (attempt?.status === "RESPONSE_SAVED" && attempt.response)
        return {
          id: job.id,
          token: job.leaseToken!,
          fence: job.fence,
          result: attempt.response as unknown as WritingEngineResult,
        };
      const uncertain = !!attempt?.submissionIntentAt;
      await tx.writingJob.update({
        where: { id: job.id },
        data: {
          status: uncertain
            ? "UNKNOWN"
            : job.stopRequestedAt
              ? "CANCELLED"
              : "QUEUED",
          leaseToken: null,
          leaseUntil: null,
          error: uncertain
            ? "模型调用结果未知，已停止自动重发；请核对后显式处理"
            : null,
        },
      });
      if (uncertain) {
        await tx.writingAttempt.updateMany({
          where: {
            jobId: job.id,
            fence: job.fence,
            status: "SUBMITTING",
            submissionIntentAt: { not: null },
          },
          data: { status: "UNKNOWN", errorCode: "LEASE_EXPIRED_AFTER_INTENT" },
        });
        await tx.writingWorkspace.update({
          where: { id: job.workspaceId },
          data: {
            status: "unknown",
            activeJobId: null,
            error: "模型调用结果未知，自动流程已暂停；不自动重复计费",
            version: { increment: 1 },
          },
        });
        if (!sceneData(job).selection)
          await recordWritingEvent(
            tx,
            job.userId,
            await recordWritingStop(
              tx,
              await snapshotWritingWorkspace(tx, job.userId, job.workspaceId),
              job,
              "outcome_unknown"
            ),
            job
          );
      }
      return null;
    });
    if (recovered)
      await commitWritingResult(
        recovered.id,
        recovered.token,
        recovered.fence,
        recovered.result
      );
  }
}
export async function claimWritingJob(userId?: string) {
  if (!writingEnabled()) return null;
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Array<{ id: string; workspaceId: string; userId: string }>
    >`SELECT j.id,j."workspaceId",j."userId" FROM "WritingJob" j JOIN "WritingWorkspace" w ON w.id=j."workspaceId" WHERE j.status='QUEUED' AND (${userId ?? null}::text IS NULL OR j."userId"=${userId ?? null}) AND j."availableAt"<=now() AND j."stopRequestedAt" IS NULL AND w."deletedAt" IS NULL AND w.status='running' AND w."runEpoch"=j."runEpoch" AND NOT EXISTS(SELECT 1 FROM "WritingJob" x WHERE x."userId"=j."userId" AND x.status IN ('CLAIMED','SUBMITTING','PROCESSING','COMMITTING')) ORDER BY j."availableAt",j."createdAt" LIMIT 1`;
    const row = rows[0];
    if (!row) return null;
    // 工作区/用户锁顺序固定，跨worker也只能领取同用户一个文字调用。
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-user:${row.userId}`},0))`;
    const workspace = await lockWritingWorkspace(
      tx,
      row.userId,
      row.workspaceId
    );
    if (workspace.status !== "running") return null;
    const jobs = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM "WritingJob" WHERE id=${row.id} AND status='QUEUED' AND "stopRequestedAt" IS NULL FOR UPDATE SKIP LOCKED`;
    if (!jobs.length) return null;
    if (
      await tx.writingJob.count({
        where: { userId: row.userId, status: { in: activeStatuses } },
      })
    )
      return null;
    return tx.writingJob.update({
      where: { id: row.id },
      data: {
        status: "CLAIMED",
        leaseToken: randomUUID(),
        leaseUntil: new Date(Date.now() + WRITING_LEASE_MS),
        fence: { increment: 1 },
      },
    });
  });
}
export async function heartbeatWritingJob(
  id: string,
  token: string,
  fence: number
) {
  const updated = await prisma.writingJob.updateMany({
    where: { id, leaseToken: token, fence, status: { in: activeStatuses } },
    data: { leaseUntil: new Date(Date.now() + WRITING_LEASE_MS) },
  });
  return updated.count === 1;
}
const autoFinished = writingFullyReviewed;
/** 作者换了集数，新任务已经排上。旧结果只留在历史里，不改作品状态（文档 A20 第 2 条）。 */
async function closeReplacedJob(
  tx: WritingTransaction,
  job: WritingJob,
  result: WritingEngineResult
) {
  const artifact = await tx.writingArtifact.findUnique({
    where: {
      workspaceId_kind_unitKey: {
        workspaceId: job.workspaceId,
        kind: job.artifactKind,
        unitKey: job.unitKey,
      },
    },
    select: { id: true },
  });
  let resultRevisionId: string | undefined;
  if (
    artifact &&
    job.artifactKind !== "idea" &&
    !["review", "final_review", "parse"].includes(job.action) &&
    result.text.trim()
  ) {
    const last = await tx.writingRevision.aggregate({
      where: { artifactId: artifact.id },
      _max: { number: true },
    });
    const { text, content } = result;
    resultRevisionId = (
      await tx.writingRevision.create({
        data: {
          artifactId: artifact.id,
          number: (last._max.number ?? 0) + 1,
          text,
          content: writingJson(content),
          contentHash: stableHash({ content, text }),
          dependenciesHash: job.dependenciesHash,
          inputManifest: writingJson({
            jobId: job.id,
            action: job.action,
            targetRevisionId: job.targetRevisionId,
            schemaVersion: 1,
          }),
          source: "ai",
          jobId: job.id,
        },
      })
    ).id;
  }
  await tx.writingJob.update({
    where: { id: job.id },
    data: {
      status: "CANCELLED",
      resultRevisionId,
      leaseUntil: null,
      leaseToken: null,
      error: "作者已改写作要求，旧结果只留在历史里",
    },
  });
  return snapshotWritingWorkspace(tx, job.userId, job.workspaceId);
}
export async function commitWritingResult(
  jobId: string,
  token: string,
  fence: number,
  result: WritingEngineResult
) {
  return prisma.$transaction(
    async (tx) => {
      const initial = await tx.writingJob.findUnique({ where: { id: jobId } });
      if (!initial) return null;
      const w = await lockWritingWorkspace(
        tx,
        initial.userId,
        initial.workspaceId
      );
      const job = await tx.writingJob.findUnique({ where: { id: jobId } });
      if (
        !job ||
        job.fence !== fence ||
        job.leaseToken !== token ||
        !activeStatuses.includes(job.status)
      )
        return null;
      if (
        job.runEpoch !== w.runEpoch &&
        w.activeJobId &&
        w.activeJobId !== job.id
      )
        return closeReplacedJob(tx, job, result);
      const snapshot = await snapshotWritingWorkspace(tx, w.userId, w.id);
      const current = snapshot.artifacts.find(
        (a) => a.kind === job.artifactKind && a.unitKey === job.unitKey
      );
      const workflow = writingWorkflowSnapshot(snapshot);
      const dependency = computeWritingDependencies(
        snapshot,
        job.artifactKind as WritingArtifactKind,
        job.unitKey
      );
      const scope = readWritingRunScope(job.snapshot);
      const {
        candidateId,
        scriptSupplement,
        reviewId,
        parentRevisionId,
        parentReviewId,
        directRepair,
        reuseScriptRevisionId,
        plannedRepair,
        agentAnswer,
        confirmRequirements,
        completeAfterConfirmation,
        directorGuidance,
        preserveScript,
        pictureRecheck,
      } = readWritingRevisionJob(job.snapshot);
      const reviewCandidate = candidateId
        ? (skeletonCandidateArtifact(current) ??
          planningCandidateArtifact(current) ??
          batchCandidateArtifact(current))
        : undefined;
      const revisionParent = parentRevisionId
        ? skeletonCandidateArtifact(current)
        : undefined;
      const changed =
        ((!!scriptSupplement || pictureRecheck) &&
          (!current ||
            current.locked ||
            current.confirmed ||
            current.authorProtected ||
            !!current.protectedScenes?.length ||
            !!current.candidate ||
            current.stale)) ||
        (!!parentRevisionId &&
          (revisionParent?.revisionId !== parentRevisionId ||
            revisionParent.review?.id !== parentReviewId)) ||
        (!!reviewId && reviewId !== current?.review?.id) ||
        (!!candidateId &&
          (reviewCandidate?.revisionId !== candidateId ||
            (job.artifactKind === "skeleton" &&
              (result.review?.contentHash !== reviewCandidate.contentHash ||
                result.review?.dependenciesHash !== dependency)))) ||
        (!!scope && !writingScopeMatchesPlan(snapshot, scope)) ||
        job.runEpoch !== w.runEpoch ||
        !!job.stopRequestedAt ||
        w.status !== "running" ||
        dependency !== job.dependenciesHash ||
        (current?.revisionId ?? null) !== job.targetRevisionId;
      if (sceneData(job).selection)
        return commitScene(tx, job, snapshot, changed, result.text);
      const reviewing =
        job.action === "review" || job.action === "final_review";
      const preserveText = reviewing || job.action === "parse";
      const text = preserveText && current ? current.text : result.text;
      const content =
        preserveText && current
          ? job.action === "parse"
            ? result.content
            : current.content
          : result.content;
      const contentHash = stableHash({ content, text });
      let artifact = await tx.writingArtifact.findUnique({
        where: {
          workspaceId_kind_unitKey: {
            workspaceId: w.id,
            kind: job.artifactKind,
            unitKey: job.unitKey,
          },
        },
      });
      if (!artifact)
        artifact = await tx.writingArtifact.create({
          data: {
            workspaceId: w.id,
            kind: job.artifactKind,
            unitKey: job.unitKey,
          },
        });
      const hold =
        !changed && job.action === "revise"
          ? result.comparison?.hold
          : undefined;
      // 比不出改稿更好就用原稿接着写，改稿只留在历史里。
      const kept = hold ? keptOriginalReview(snapshot, current) : undefined;
      const director = sceneData(job).directorContinuation === true;
      const candidate =
        changed ||
        (!reviewing &&
          job.action !== "parse" &&
          (artifact.locked || (director && artifact.confirmed)));
      const alternatives = result.skeletonAlternatives;
      const scopedRevision =
        result.skeletonRevision && parentRevisionId
          ? {
              ...result.skeletonRevision,
              directorRound:
                (current?.candidate?.skeletonRevision?.directorRound ?? 1) + 1,
            }
          : result.skeletonRevision;
      const inspectingRequirements = job.action === "inspect_requirements";
      const requirementsCandidate =
        job.artifactKind === "idea" &&
        ["inspect_requirements", "analyze_requirements", "revise"].includes(
          job.action
        );
      const requirementsBaseline =
        job.snapshot &&
        typeof job.snapshot === "object" &&
        !Array.isArray(job.snapshot)
          ? job.snapshot.requirementsBaseline
          : undefined;
      const repairedDraft =
        directRepair && job.action === "revise" && !requirementsCandidate;
      const savedDependencies = job.dependenciesHash;
      const scopedCandidate =
        (scopedRevision || plannedRepair) && !repairedDraft;
      // 导入稿和作者定向修订仅生成候选，不能由自动审核替作者采用。
      const scriptCandidate =
        job.artifactKind === "script" &&
        ((job.action === "revise" && preserveScript) ||
          (!preserveText &&
            w.runMode === "auto" &&
            touchesProtectedScene(current, text)));
      const planningRevision =
        job.action === "revise" &&
        job.artifactKind === "plan" &&
        w.runMode !== "auto" &&
        !repairedDraft;
      const planningImpact =
        job.artifactKind === "plan" && !preserveText
          ? writingPlanningImpact(current?.content, result.content)
          : undefined;
      const priorDepth = current?.automaticRevisionDepth ?? 0;
      const automaticRevisionDepth =
        job.action === "revise" && w.runMode === "auto"
          ? priorDepth + (result.comparison?.retried ? 2 : 1)
          : preserveText
            ? priorDepth
            : 0;
      let revisionNumber = current?.revisionNumber;
      let revisionId = candidateId
        ? reviewCandidate?.revisionId
        : current?.revisionId;
      const rebaseReview =
        reviewing &&
        !candidateId &&
        current &&
        result.review?.status !== "unknown" &&
        !changed &&
        (current.stale || current.dependenciesHash !== job.dependenciesHash);
      if (
        !inspectingRequirements &&
        !candidateId &&
        (!reviewing || !revisionId || rebaseReview)
      ) {
        const last = await tx.writingRevision.aggregate({
          where: { artifactId: artifact.id },
          _max: { number: true },
        });
        for (const [index, draft] of (
          alternatives ?? [{ content, text }]
        ).entries()) {
          const rev = await tx.writingRevision.create({
            data: {
              artifactId: artifact.id,
              number: (last._max.number ?? 0) + index + 1,
              content: writingJson(draft.content),
              text: draft.text,
              contentHash: stableHash(draft),
              dependenciesHash: savedDependencies,
              inputManifest: writingJson({
                ...writingJobSkills(job.snapshot),
                jobId,
                action: job.action,
                targetRevisionId: job.targetRevisionId,
                ...(current?.protectedScenes?.length
                  ? { protectedScenes: current.protectedScenes }
                  : {}),
                ...((rebaseReview ||
                  job.action === "parse" ||
                  scriptCandidate) &&
                current?.authorProtected
                  ? { authorProtected: true }
                  : {}),
                ...(automaticRevisionDepth ? { automaticRevisionDepth } : {}),
                ...(reviewId ? { baseReviewId: reviewId } : {}),
                ...(requirementsBaseline ? { requirementsBaseline } : {}),
                ...(repairedDraft && !scriptCandidate
                  ? { directRepair: true }
                  : {}),
                ...(reuseScriptRevisionId ? { reuseScriptRevisionId } : {}),
                ...(plannedRepair ? { plannedRepair: true } : {}),
                ...(parentRevisionId
                  ? { parentRevisionId, parentReviewId }
                  : {}),
                references: result.referenceManifest ?? [],
                ...(planningImpact ? { planningImpact } : {}),
                ...(planningRevision ? { planningRevision: true } : {}),
                schemaVersion: 1,
                ...(result.comparison && { comparison: result.comparison }),
                ...(result.episodeDrafts && { episodeBundle: true }),
                ...(scopedRevision
                  ? {
                      skeletonRevision: scopedRevision,
                      baseReviewId: reviewId ?? current?.review?.id,
                    }
                  : {}),
                ...(alternatives ? { skeletonOption: index + 1 } : {}),
              }),
              source: "ai",
              jobId,
              candidate:
                candidate ||
                !!hold ||
                !!alternatives ||
                !!scopedCandidate ||
                scriptCandidate ||
                planningRevision ||
                requirementsCandidate,
            },
          });
          if (!alternatives || index === 0) {
            revisionId = rev.id;
            revisionNumber = rev.number;
          }
        }
      }
      let supplementKey: string | undefined;
      if (result.review && revisionId && !(candidateId && changed)) {
        const targetHash = candidateId
          ? result.review.contentHash
          : reviewing && current
            ? current.contentHash
            : contentHash;
        const report: WritingReview = {
          ...(rebaseReview
            ? rebindWritingReview(
                result.review,
                job.targetRevisionId,
                revisionId,
                revisionNumber
              )
            : result.review),
          action: job.action === "final_review" ? "final_review" : "review",
          contentHash: targetHash,
          dependenciesHash: job.dependenciesHash,
          status: changed ? "stale" : result.review.status,
          ...(result.referenceManifest?.length
            ? { referenceManifest: result.referenceManifest }
            : {}),
          createdAt: new Date().toISOString(),
        };
        if (
          !candidate &&
          job.action === "review" &&
          job.artifactKind === "skeleton" &&
          canAdoptSkeletonRepair(report) &&
          report.dimensions.some(isMissingSkeletonScore)
        ) {
          // 同一版本与依赖只补评一次，失败重放和进程重启也沿用这条任务凭证。
          const key = `score-supplement:${revisionId}:${dependency}`;
          const prior = await tx.writingJob.findUnique({
            where: {
              userId_idempotencyKey: { userId: w.userId, idempotencyKey: key },
            },
            select: { id: true },
          });
          if (!prior && w.budgetUsed < w.budgetLimit) supplementKey = key;
          else
            report.dimensions = report.dimensions.map((d) =>
              isMissingSkeletonScore(d)
                ? { ...d, reason: "这次没评。" + d.reason }
                : d
            );
        }
        await tx.writingReview.create({
          data: {
            revisionId,
            contentHash: targetHash,
            dependenciesHash: job.dependenciesHash,
            status: report.status,
            report: writingJson(report),
          },
        });
      }
      if (kept && current)
        await tx.writingReview.create({
          data: {
            revisionId: current.revisionId,
            contentHash: kept.contentHash,
            dependenciesHash: kept.dependenciesHash,
            createdAt: new Date(kept.createdAt),
            status: "pass",
            report: writingJson(kept),
          },
        });
      if (
        !candidate &&
        !hold &&
        !alternatives &&
        !scopedCandidate &&
        !scriptCandidate &&
        !planningRevision &&
        !requirementsCandidate &&
        !candidateId
      ) {
        if (!reviewing || rebaseReview)
          await tx.writingArtifact.update({
            where: { id: artifact.id },
            data: {
              currentRevisionId: revisionId,
              version: { increment: 1 },
              stale: false,
              confirmed: false,
              projectionStatus: result.projectionStatus ?? "current",
            },
          });
        if (result.units) await syncWritingPlanUnits(tx, w.id, result.units);
        if (
          director &&
          result.episodeDrafts &&
          (job.action === "skeleton" || job.action === "plan") &&
          !current
        ) {
          // 保存前在工作区锁内核对所有目标均为空，按上游实际分配的版本逐层计算依赖。
          if (
            snapshot.artifacts.some(
              (a) =>
                a.kind !== "idea" &&
                !(job.action === "plan" && a.kind === "skeleton")
            )
          )
            throw new WritingStoreError("已有结构稿，不能覆盖当前作品。");
          for (const part of result.episodeDrafts) {
            const stage = await snapshotWritingWorkspace(tx, w.userId, w.id);
            const dependenciesHash = computeWritingDependencies(
              stage,
              part.kind,
              part.unitKey
            );
            // 换故事或集数后稿件条目还在，只是没有当前稿。
            const key = {
              workspaceId: w.id,
              kind: part.kind,
              unitKey: part.unitKey,
            };
            const child = await tx.writingArtifact.upsert({
              where: { workspaceId_kind_unitKey: key },
              create: key,
              update: {},
              include: {
                revisions: { orderBy: { number: "desc" }, take: 1 },
              },
            });
            const revision = await tx.writingRevision.create({
              data: {
                artifactId: child.id,
                number: (child.revisions[0]?.number ?? 0) + 1,
                text: part.text,
                content: writingJson(part.content),
                contentHash: stableHash({
                  content: part.content,
                  text: part.text,
                }),
                dependenciesHash,
                inputManifest: writingJson({
                  jobId,
                  action: part.kind,
                  episodeBundle: true,
                  schemaVersion: 1,
                  references: result.referenceManifest ?? [],
                }),
                source: "ai",
                jobId,
              },
            });
            await tx.writingArtifact.update({
              where: { id: child.id },
              data: {
                currentRevisionId: revision.id,
                version: { increment: 1 },
                projectionStatus: "current",
                stale: false,
              },
            });
            if (part.kind === "plan")
              await syncWritingPlanUnits(
                tx,
                w.id,
                WritingPlanZ.parse(part.content).units
              );
          }
        }
        if (
          director &&
          result.episodeReviews &&
          current?.episodeBundleId &&
          job.action === "review" &&
          (job.artifactKind === "skeleton" || job.artifactKind === "plan")
        ) {
          for (const {
            kind,
            revisionId: childId,
            review,
          } of result.episodeReviews) {
            const part = snapshot.artifacts.find((a) => a.kind === kind);
            if (
              part?.revisionId !== childId ||
              part.episodeBundleId !== current.episodeBundleId ||
              part.review ||
              part.stale ||
              part.dependenciesHash !== review.dependenciesHash ||
              part.contentHash !== review.contentHash ||
              review.quality?.revisionId !== childId
            )
              throw new WritingStoreError("单集稿件已更新，请按本版重新检查。");
            await tx.writingReview.create({
              data: {
                revisionId: childId,
                contentHash: part.contentHash,
                dependenciesHash: part.dependenciesHash,
                status: review.status,
                report: writingJson({ ...review, action: "review" }),
              },
            });
          }
        }
        if (
          result.episodeFinal &&
          director &&
          job.action === "review" &&
          job.artifactKind === "script" &&
          current &&
          result.review?.status === "pass"
        ) {
          const plan = snapshot.artifacts.find((a) => a.kind === "plan");
          if (
            plan &&
            currentReview(plan) &&
            passedEpisodeStructure(snapshot.artifacts) &&
            result.review.readManifest.some(
              (m) =>
                m.id === current.revisionId &&
                m.hash === current.contentHash &&
                m.scope === "full"
            )
          ) {
            // 单集只有一份正文。独立视听回执齐备后才写终审索引，引文仍指向真实正文版本。
            const final = {
              ...result.review,
              action: "final_review",
              contentHash: plan.contentHash,
              dependenciesHash: plan.dependenciesHash,
            };
            await tx.writingReview.create({
              data: {
                revisionId: plan.revisionId,
                contentHash: plan.contentHash,
                dependenciesHash: plan.dependenciesHash,
                status: "pass",
                report: writingJson(final),
              },
            });
          }
        }
      }
      await tx.writingJob.update({
        where: { id: jobId },
        data: {
          status: candidate ? "CONFLICT" : "SUCCEEDED",
          resultRevisionId: revisionId,
          ...(inspectingRequirements && {
            snapshot: writingJson({
              ...(job.snapshot as Record<string, unknown>),
              requirementsAnalysis: content.requirementsAnalysis,
              analysisReferences: result.referenceManifest ?? [],
            }),
          }),
          leaseUntil: null,
          leaseToken: null,
          error: candidate
            ? repairedDraft
              ? "稿件、上游设定、人工锁或任务状态已变化，请刷新后核对当前稿件。"
              : "上游、人工锁或暂停状态已变化，结果保留为候选"
            : null,
        },
      });
      await tx.writingWorkspace.update({
        where: { id: w.id },
        data: {
          activeJobId: null,
          version: { increment: 1 },
          ...(candidate
            ? {
                status: "paused",
                error: repairedDraft
                  ? "本次修复未写入，请刷新后核对当前稿件。"
                  : "本次结果已保留为候选，请审阅差异",
              }
            : { error: null }),
        },
      });
      let after = await snapshotWritingWorkspace(tx, w.userId, w.id);
      // 终审没有指出具体问题时算写完，意见留作提醒。
      if (director && !candidate && after.directorReminder?.final) {
        await saveReminderReview(tx, after);
        after = await snapshotWritingWorkspace(tx, w.userId, w.id);
      }
      // 后续入队和状态变更全部结束后才判断是否真正停下。
      const finish = async () => {
        const saved = await recordWritingStop(
          tx,
          await snapshotWritingWorkspace(tx, w.userId, w.id),
          job
        );
        await recordWritingEvent(tx, w.userId, saved, job);
        return saved;
      };
      // 只对授权的同一需求版本生效。暂停或换稿时仍走原来的冲突处理。
      if (
        confirmRequirements &&
        !candidate &&
        job.action === "review" &&
        job.artifactKind === "idea"
      ) {
        let error =
          result.review?.status === "unknown"
            ? "这次审核未能判定故事需求是否通过。正文已保留，可以重新审核。"
            : "故事需求审核未通过，请查看审核意见。正文已保留。";
        if (result.review?.status === "pass" && job.targetRevisionId) {
          try {
            const confirm = completeAfterConfirmation
              ? confirmAndStartWriting
              : confirmWritingRequirementsInTransaction;
            return await confirm(tx, w.userId, w.id, {
              expectedVersion: after.version,
              revisionId: job.targetRevisionId,
              directorGuidance,
            });
          } catch (cause) {
            if (!(cause instanceof WritingStoreError)) throw cause;
            error = cause.message;
          }
        }
        // 仅为明确可自动修复且能定位的需求问题准备一份候选。新方向仍由作者核对采用。
        if (
          completeAfterConfirmation &&
          result.review?.status === "needs_review"
        ) {
          const idea = after.artifacts.find((a) => a.kind === "idea");
          const issues = writingRevisionIssues(idea);
          if (
            idea &&
            !idea.locked &&
            !idea.candidate &&
            issues.some((i) => i.actionable && i.repair === "automatic") &&
            issues.every((i) => i.repair !== "author")
          ) {
            try {
              return await enqueueWritingJob(tx, w.userId, w.id, {
                action: "revise",
                artifactKind: "idea",
                unitKey: "global",
                expectedVersion: after.version,
                idempotencyKey:
                  "agent-brief-repair:" + w.id + ":" + after.version,
              });
            } catch (cause) {
              if (!(cause instanceof WritingStoreError)) throw cause;
              error = cause.message;
            }
          }
        }
        await tx.writingWorkspace.update({
          where: { id: w.id },
          data: { status: "needs_review", error },
        });
        return finish();
      }
      const candidateReviewId = supplementKey
        ? candidateId
        : !hold &&
            !candidateId &&
            scopedCandidate &&
            (plannedRepair ||
              workflow.settings.specification.medium === "short_drama" ||
              (revisionParent?.review ?? current?.review)?.reviewSkill?.id ===
                STORY_DOCTOR_SKILL.id)
          ? revisionId
          : undefined;
      const reviewEdit =
        job.action === "parse" && sceneData(job).reviewAfterParse;
      const reviewPlan =
        job.action === "plan" &&
        workflow.settings.specification.medium === "short_drama" &&
        w.runMode !== "auto";
      const directorStep =
        director &&
        !candidate &&
        !supplementKey &&
        job.action === "review" &&
        job.artifactKind === "skeleton"
          ? directorSkeletonStep(after)
          : undefined;
      const adopting =
        directorStep?.action === "adopt" &&
        directorStep.applyCandidateRevisionId === candidateId;
      if (adopting) {
        // 原稿、候选、两份审核与人工锁都由手动采用路径在同一事务内重新核对。
        after = await editWritingArtifact(
          w.userId,
          w.id,
          {
            artifactId: directorStep.artifactId,
            expectedVersion: after.version,
            applyCandidateRevisionId: directorStep.applyCandidateRevisionId,
          },
          tx
        );
      }
      const repair =
        directorStep?.action === "revise" ? directorStep : undefined;
      if (
        !candidate &&
        !alternatives &&
        // 审核拿到了报告但证据不足时，旧依赖仍会令 nextWritingStep 指回同一稿。
        // 只沿用本次审核的修订、结构补核或待核接续，不能反复送审同一稿件。
        (result.review?.status !== "unknown" ||
          (director &&
            after.directorScriptSupplement?.jobId === job.id &&
            !after.directorScriptSupplement.retry) ||
          (director && after.directorCarryForward?.jobId === job.id) ||
          (director && !!after.directorReminder) ||
          repair ||
          (director && after.directorStructureCheck?.jobId === job.id) ||
          (director && after.directorDraftRepair?.jobId === job.id)) &&
        (!candidateId || adopting || supplementKey || repair) &&
        !requirementsCandidate &&
        !scriptCandidate &&
        (hold ||
          reviewEdit ||
          supplementKey ||
          adopting ||
          repair ||
          repairedDraft ||
          candidateReviewId ||
          reviewPlan ||
          (!scopedCandidate && w.runMode === "auto"))
      ) {
        const planned = hold
          ? // 原稿仍不能放行时停下说明原因，不拿同一份意见再改一遍。
            kept
            ? nextWritingStep(writingWorkflowSnapshot(after), scope)
            : null
          : candidateReviewId
            ? {
                action: "review" as const,
                artifactKind: "skeleton" as const,
                unitKey: "global",
                reviewCandidateRevisionId: candidateReviewId,
                ...(agentAnswer && { agentAnswer }),
              }
            : supplementKey || repairedDraft || reviewEdit
              ? {
                  action: "review" as const,
                  artifactKind: job.artifactKind as WritingArtifactKind,
                  unitKey: job.unitKey,
                }
              : reviewPlan
                ? {
                    action: "review" as const,
                    artifactKind: "plan" as const,
                    unitKey: "global",
                  }
                : (repair ??
                  nextWritingStep(writingWorkflowSnapshot(after), scope));
        // 含糊的复审只自动重审一次。再次指不出位置就停下，由作者决定重审或采用本版。
        const repeated =
          !supplementKey &&
          !candidateReviewId &&
          !repair &&
          job.action === "review" &&
          planned?.action === "review" &&
          planned.artifactKind === job.artifactKind &&
          planned.unitKey === job.unitKey &&
          after.jobs.filter(
            (item) =>
              item.action === "review" &&
              item.status === "SUCCEEDED" &&
              !item.reviewCandidateRevisionId &&
              item.targetRevisionId === job.targetRevisionId
          ).length > 1;
        // 单次画面复核到此为止，不得触发改稿或全剧续写。
        const step = repeated || pictureRecheck ? null : planned;
        if (step && after.budgetUsed < after.budgetLimit) {
          // 后续步骤的业务校验失败时，保留本次已经保存的稿件和审核。
          await tx.$executeRaw`SAVEPOINT writing_continuation`;
          try {
            await enqueueWritingJob(
              tx,
              w.userId,
              w.id,
              {
                ...step,
                expectedVersion: after.version,
                idempotencyKey:
                  supplementKey ??
                  (repair
                    ? `director-repair:${candidateId ?? job.targetRevisionId}:${after.directorRepair?.candidateReviewId ?? repair.repairBaseReviewId}`
                    : `auto:${w.id}:${after.runEpoch}:${after.version}:${step.action}:${step.unitKey}`),
                auto:
                  !candidateReviewId &&
                  !repair &&
                  (!supplementKey || w.runMode === "auto") &&
                  !reviewEdit &&
                  !reviewPlan &&
                  (!repairedDraft || !!hold || w.runMode === "auto"),
                budgetLimit: w.budgetLimit,
                directorContinuation: director,
                directorGuidance,
                preserveScript:
                  after.origin === "creation_agent" || director
                    ? preserveWritingUnit(after, step.unitKey)
                    : preserveScript,
                scope: candidateReviewId || reviewPlan ? null : scope,
              },
              step.action === "review" &&
                step.artifactKind === job.artifactKind &&
                (supplementKey || scopedCandidate || job.action === "plan")
                ? readWritingExecution(job.snapshot)
                : undefined,
              repairedDraft && !hold
            );
          } catch (error) {
            if (!(error instanceof WritingStoreError)) throw error;
            await tx.$executeRaw`ROLLBACK TO SAVEPOINT writing_continuation`;
            await tx.writingWorkspace.update({
              where: { id: w.id },
              data: {
                status: "needs_review",
                error:
                  repairedDraft && !hold
                    ? `修复已保存。自动审核未启动，${error.message}。可审核当前版本。`
                    : error.message,
              },
            });
          }
          await tx.$executeRaw`RELEASE SAVEPOINT writing_continuation`;
        } else {
          const scopeComplete =
            !!scope && writingScopeFullyReviewed(after, scope);
          const complete = !scope && autoFinished(after);
          // 优先解释刚审完的稿件，不能让已经通过的上游锁遮住本集问题。
          const blocked = [...after.artifacts]
            .sort(
              (a, b) =>
                Number(
                  b.kind === job.artifactKind && b.unitKey === job.unitKey
                ) -
                Number(a.kind === job.artifactKind && a.unitKey === job.unitKey)
            )
            .find(
              (item) =>
                item.kind !== "idea" &&
                (!scope || scope.unitKeys.includes(item.unitKey)) &&
                (blocksDirectorWriting(item) ||
                  (item.review?.status !== "pass" &&
                    !writingReviewCanContinue(item)))
            );
          const issue = (
            blocked?.review ?? (hold ? after.finalReview : undefined)
          )?.issues.find(
            (item) =>
              !item.followUp &&
              (item.severity !== "suggestion" ||
                item.status === "INSUFFICIENT_EVIDENCE")
          );
          await tx.writingWorkspace.update({
            where: { id: w.id },
            data: {
              status: scopeComplete
                ? "scope_completed"
                : complete
                  ? "completed"
                  : "needs_review",
              error:
                scopeComplete || complete
                  ? null
                  : step && after.budgetUsed >= after.budgetLimit
                    ? "文字调用预算已用完，已保存稿件；调整累计总上限后可继续"
                    : blocked && blocksDirectorWriting(blocked)
                      ? "当前稿件已锁定或确认。如需改动，请先在剧本页核对。"
                      : repeated
                        ? "两次审核都说有问题，却没有指出是哪一处。正文已保留，可以再审一次，或直接采用这一版。"
                        : issue
                          ? issue.message + "。建议" + issue.proposedChange
                          : "已保存当前稿。请查看写作过程中的检查结果，再继续写。",
            },
          });
        }
      } else if (!candidate)
        await tx.writingWorkspace.update({
          where: { id: w.id },
          data: {
            status:
              job.action === "final_review" && autoFinished(after)
                ? "completed"
                : scriptCandidate ||
                    requirementsCandidate ||
                    alternatives ||
                    scopedRevision ||
                    planningRevision ||
                    candidateId ||
                    result.review?.status === "needs_review" ||
                    result.review?.status === "unknown"
                  ? "needs_review"
                  : "idle",
          },
        });
      return finish();
    },
    { timeout: 20000 }
  );
}
async function prepareAttempt(
  jobId: string,
  token: string,
  fence: number,
  context: WritingGenerationContext,
  check?: ReadthroughCheck,
  second?: ReadthroughCheck,
  comparison?: { input: string; remaining: number }
) {
  return prisma.$transaction(async (tx) => {
    const job = await tx.writingJob.findUnique({ where: { id: jobId } });
    if (!job) throw new Error("JOB_MISSING");
    const w = await lockWritingWorkspace(tx, job.userId, job.workspaceId);
    const user = await tx.user.findFirst({
      where: { id: job.userId, status: "ACTIVE" },
      select: { id: true },
    });
    if (!user) throw new Error("USER_INACTIVE");
    if (
      job.leaseToken !== token ||
      job.fence !== fence ||
      job.stopRequestedAt ||
      job.runEpoch !== w.runEpoch ||
      w.status !== "running" ||
      !writingEnabled()
    )
      throw new Error("JOB_STOPPED");
    if (w.budgetUsed + (comparison?.remaining ?? 1) > w.budgetLimit)
      throw new Error("BUDGET_EXHAUSTED");
    const snapshot = await snapshotWritingWorkspace(tx, w.userId, w.id);
    const scope = readWritingRunScope(job.snapshot);
    if (scope) assertWritingRunScope(snapshot, scope, job.unitKey);
    const {
      candidateId,
      reviewId,
      parentRevisionId,
      parentReviewId,
      scriptSupplement,
      priorRepairReviewId,
      pictureRecheck,
    } = readWritingRevisionJob(job.snapshot);
    const current = snapshot.artifacts.find(
      (item) => item.kind === job.artifactKind && item.unitKey === job.unitKey
    );
    if (
      (current?.revisionId ?? null) !== job.targetRevisionId ||
      (reviewId && current?.review?.id !== reviewId)
    )
      throw new Error("REVISION_CHANGED");
    if (
      pictureRecheck &&
      (!reviewId ||
        !current ||
        !context.unit ||
        job.action !== "review" ||
        candidateId ||
        scope?.unitKeys.length !== 1 ||
        scope.unitKeys[0] !== job.unitKey ||
        check?.channel !== "pictures" ||
        second ||
        !pictureRecheckBase(
          current,
          context.unit.order,
          context.settings.storyBrief?.dialogueMode === "silent"
        ))
    )
      throw new Error("REVISION_CHANGED");
    if (
      scriptSupplement &&
      (!current ||
        !context.unit ||
        job.action !== "review" ||
        candidateId ||
        scope ||
        (priorRepairReviewId &&
          (context.priorRepairReview?.id !== priorRepairReviewId ||
            !context.priorRepairReview.quality)) ||
        stableHash(
          directorScriptMissingDimensions(current, [context.unit.order])
        ) !== stableHash(scriptSupplement))
    )
      throw new Error("REVISION_CHANGED");
    if (candidateId) requireWritingReviewCandidate(current, candidateId);
    if (parentRevisionId) {
      const parent = skeletonCandidateArtifact(current);
      if (
        parent?.revisionId !== parentRevisionId ||
        !parentReviewId ||
        parent.review?.id !== parentReviewId ||
        context.target?.revisionId !== parentRevisionId
      )
        throw new Error("REVISION_CHANGED");
    }
    if (
      computeWritingDependencies(
        snapshot,
        job.artifactKind as WritingArtifactKind,
        job.unitKey
      ) !== job.dependenciesHash
    )
      throw new Error("DEPENDENCIES_CHANGED");
    const last = await tx.writingAttempt.aggregate({
      where: { jobId },
      _max: { number: true },
    });
    // 恢复已返回的报告时按同一份材料重算摘要，日志编号和执行标记不能算进去。
    const {
      traceId: _trace,
      compactFinal: _final,
      nameSwaps: _names,
      ...material
    } = context;
    const reserve = (offset: number, check?: ReadthroughCheck) =>
      tx.writingAttempt.create({
        data: {
          jobId,
          number: (last._max.number ?? 0) + offset,
          status: "SUBMITTING",
          fence,
          inputHash: stableHash(
            comparison
              ? { revisionId: job.targetRevisionId, input: comparison.input }
              : check
                ? {
                    revisionId: job.targetRevisionId,
                    dependenciesHash: job.dependenciesHash,
                    ...check,
                  }
                : material
          ),
          configId: context.settings.configId,
          model: context.settings.modelId,
          submissionIntentAt: new Date(),
        },
      });
    const attempt = await reserve(1, check);
    // 两路独立计费。只有两次预算、租约和同版稿件同时有效才允许并行。
    const parallel =
      check && second && w.budgetUsed + 2 <= w.budgetLimit
        ? await reserve(2, second)
        : undefined;
    await tx.writingWorkspace.update({
      where: { id: w.id },
      data: { budgetUsed: { increment: parallel ? 2 : 1 } },
    });
    await tx.writingJob.update({
      where: { id: jobId },
      data: { status: "SUBMITTING" },
    });
    return { ...attempt, parallelId: parallel?.id };
  });
}
/** 从指定的第一份起，几份结构稿出自同一次合写，且都是当前版本。 */
function sameEpisodeBundle(
  artifacts: WritingGenerationContext["artifacts"],
  kinds: readonly WritingArtifactKind[]
) {
  const bundle = artifacts.find((a) => a.kind === kinds[0])?.episodeBundleId;
  return (
    !!bundle &&
    kinds.every((kind) =>
      artifacts.some(
        (a) =>
          a.kind === kind &&
          !a.stale &&
          a.projectionStatus === "current" &&
          a.episodeBundleId === bundle
      )
    )
  );
}
/** 正文审核能同时承担终审的前提：四份结构稿都是当前版本且已通过审核。 */
function passedEpisodeStructure(
  artifacts: WritingGenerationContext["artifacts"]
) {
  return ["skeleton", "plan", "outline", "beats"].every((kind) => {
    const found = artifacts.filter((a) => a.kind === kind && a.revisionId);
    return found.length === 1 && currentReview(found[0]);
  });
}
const shortEpisode = (ctx: WritingGenerationContext) => {
  const spec = ctx.settings.specification;
  return (
    !ctx.separateEpisodeSteps &&
    spec.medium === "short_drama" &&
    spec.episodeCount === 1 &&
    spec.targetEpisodeSeconds <= 180 &&
    !spec.secondsRange
  );
};
export function compactEpisodeStep(ctx: WritingGenerationContext) {
  if (
    !shortEpisode(ctx) ||
    (ctx.skeletonOptionCount && ctx.skeletonOptionCount > 1)
  )
    return false;
  if (ctx.action === "skeleton")
    return (
      !ctx.target &&
      !ctx.units.length &&
      ctx.artifacts.every((a) => a.kind === "idea")
    );
  const skeleton = ctx.artifacts.find((a) => a.kind === "skeleton");
  // 已有作品的骨架通过后，规划、大纲、节拍一次写完再合审一次（文档 A18 第 2 条）。
  const settled =
    !!skeleton &&
    currentReview(skeleton) &&
    !skeleton.locked &&
    !skeleton.candidate &&
    !skeleton.skeletonCandidates?.some((c) => !c.stale);
  if (ctx.action === "plan")
    return (
      settled &&
      !ctx.target &&
      !ctx.units.length &&
      ctx.artifacts.every((a) => ["idea", "skeleton"].includes(a.kind))
    );
  if (ctx.action !== "review" || !ctx.target?.episodeBundleId) return false;
  const kinds = (["skeleton", "plan", "outline", "beats"] as const).slice(
    ctx.artifactKind === "plan" ? 1 : 0
  );
  return (
    (ctx.artifactKind === "skeleton" ||
      (ctx.artifactKind === "plan" && settled)) &&
    sameEpisodeBundle(ctx.artifacts, kinds) &&
    !ctx.artifacts.some(
      (a) =>
        a.kind !== "idea" &&
        !(a.kind === "skeleton" && ctx.artifactKind === "plan") &&
        (a.review || a.candidate || a.locked)
    )
  );
}
const attemptStops = [
  "JOB_MISSING",
  "USER_INACTIVE",
  "JOB_STOPPED",
  "BUDGET_EXHAUSTED",
  "REVISION_CHANGED",
  "DEPENDENCIES_CHANGED",
];
/** 占用额度前核对未通过的原因。其他错误可能只是数据库暂时不可用。 */
const retryStop = (error: unknown) =>
  error instanceof Error && attemptStops.includes(error.message)
    ? error.message
    : undefined;
/** 已收到但不能用的回执。保留失败类型和已返回字数，便于判断额度用在哪里。 */
function failedReceipt(error: unknown, reason: WritingOutputRetry) {
  return {
    status: "RESPONSE_SAVED",
    responseSavedAt: new Date(),
    errorCode:
      reason === "truncated"
        ? "OUTPUT_TRUNCATED"
        : error instanceof WritingGenerationError && !error.candidateText
          ? "EMPTY_REVIEW"
          : "CONTENT_VALIDATION",
    response: writingJson(
      isTruncatedOutputError(error)
        ? {
            finishReason: error.finishReason,
            requestedMaxTokens: error.requestedMaxTokens,
            partialChars: error.partialContent.length,
          }
        : {
            candidateText:
              error instanceof WritingGenerationError
                ? error.candidateText.slice(0, 100000)
                : "",
          }
    ),
  };
}
export function runOneWritingJob(userId?: string) {
  return withModelCallContext({ taskKind: "writing" }, () =>
    runNextWritingJob(userId)
  );
}

async function runNextWritingJob(userId?: string) {
  await recoverWritingLeases(userId);
  const job = await claimWritingJob(userId);
  if (!job) return false;
  noteModelCallContext({
    userId: job.userId,
    taskId: job.id,
    workspaceId: job.workspaceId,
    unit: [job.action, job.artifactKind, job.unitKey].join("/"),
  });
  let attemptId: string | undefined;
  let responseSaved = false;
  let pending = false;
  const unclearAttempts: string[] = [];
  let outputRetried = false;
  let retryBlocked: string | undefined;
  const skeletonOptionCount = readWritingSkeletonOptionCount(job.snapshot);
  const {
    candidateId,
    parentRevisionId,
    parentReviewId,
    revisionIssueNumbers,
    reuseScriptRevisionId,
    firstScriptJobId,
    scriptRewriteAdvice,
    scriptSupplement,
    repairSelection,
    agentAnswer,
    revisionInstruction,
    revisionAdvice,
    directorGuidance,
    directorDraftRepair,
    directorFinalRepair,
    readthroughOnly,
    pictureRecheck,
  } = readWritingRevisionJob(job.snapshot);
  const revisingSkeleton =
    job.action === "revise" && job.artifactKind === "skeleton";
  const timer = setInterval(() => {
    if (pending) return;
    pending = true;
    void Promise.all([
      heartbeatWritingJob(job.id, job.leaseToken!, job.fence),
      writingWorkerHeartbeat(),
    ])
      .catch(() => {})
      .finally(() => {
        pending = false;
      });
  }, 15000);
  try {
    const context = await buildWritingGenerationContext(
      prisma,
      job.userId,
      job.workspaceId,
      job.action as WritingJobRequest["action"],
      job.artifactKind as WritingArtifactKind,
      job.unitKey,
      candidateId,
      parentRevisionId
        ? { revisionId: parentRevisionId, reviewId: parentReviewId }
        : undefined,
      readWritingExecution(job.snapshot)
    );
    context.traceId = job.id;
    const { requirements } = context.settings;
    // 作者自己写进故事的名字和已经保存的人物照用。
    const names = await readRejectedNames(job.userId);
    // 需求里写明不用的，就算参考资料里有也不用。
    const banned = rejectedNames([requirements]);
    const active = activeRejections(names, [
      requirements,
      ...context.artifacts.filter((a) => a.kind !== "idea").map((a) => a.text),
      ...context.referenceExcerpts.map((r) => r.text),
      context.target?.text ?? "",
    ]);
    const unwanted = names.filter(
      (name) => banned.includes(name) || active.includes(name)
    );
    if (unwanted.length)
      context.nameSwaps = nameSwaps(unwanted, job.workspaceId, requirements);
    if (job.action === "skeleton")
      context.workspaceTitle =
        readWritingJobTitle(job.snapshot) ?? context.workspaceTitle;
    if (skeletonOptionCount > 1)
      context.skeletonOptionCount = skeletonOptionCount;
    if (revisionIssueNumbers)
      context.revisionIssueNumbers = revisionIssueNumbers;
    if (repairSelection) context.repairSelection = repairSelection;
    if (agentAnswer) context.agentAnswer = agentAnswer;
    if (directorGuidance) context.directorGuidance = directorGuidance;
    if (scriptSupplement) context.scriptSupplement = scriptSupplement;
    if (directorDraftRepair) context.directorDraftRepair = directorDraftRepair;
    if (directorFinalRepair) context.directorFinalRepair = directorFinalRepair;
    if (revisionInstruction) context.revisionInstruction = revisionInstruction;
    if (revisionAdvice) context.revisionAdvice = revisionAdvice;
    if (scriptRewriteAdvice && firstScriptJobId && job.action === "script")
      context.scriptRewriteAdvice = scriptRewriteAdvice;
    if (reuseScriptRevisionId && job.action === "script") {
      // 首稿没有当前正文或审核号。按委托、原任务、分集与上游重新核对，失败不发起生成。
      const source =
        firstScriptJobId &&
        (await prisma.writingJob.findFirst({
          where: {
            id: firstScriptJobId,
            userId: job.userId,
            workspaceId: job.workspaceId,
            unitKey: job.unitKey,
            dependenciesHash: job.dependenciesHash,
            baseVersion: job.baseVersion - 2,
            runEpoch: job.runEpoch,
            status: "FAILED_CONTENT",
            stopRequestedAt: null,
          },
        }));
      const saved = source
        ? await checkFirstScriptReceipt(
            prisma,
            source,
            context,
            reuseScriptRevisionId
          )
        : undefined;
      if (!saved?.result) throw Error("SCRIPT_RECEIPT_CHANGED");
      await commitWritingResult(
        job.id,
        job.leaseToken!,
        job.fence,
        saved.result
      );
      return true;
    }
    if (reuseScriptRevisionId) {
      // 复用失败也不能退回模型重写。提交仍由原事务核对版本、审核、人工锁和停止状态。
      const saved = await findRecheckedScript(
        job.userId,
        job.workspaceId,
        job.dependenciesHash,
        context,
        reuseScriptRevisionId
      );
      if (!saved) throw new Error("SCRIPT_RECEIPT_CHANGED");
      await commitWritingResult(
        job.id,
        job.leaseToken!,
        job.fence,
        saved.result
      );
      return true;
    }
    if (job.action === "parse" && job.artifactKind === "plan") {
      const savedPlan = parseSavedWritingPlan(context);
      if (savedPlan) {
        await commitWritingResult(
          job.id,
          job.leaseToken!,
          job.fence,
          savedPlan
        );
        return true;
      }
    }
    if (!context.settings.configId || !context.settings.modelId)
      throw new Error("CONFIG_UNAVAILABLE");
    const config = await getUserLLMConfig(
      job.userId,
      context.settings.configId,
      context.settings.modelId
    ).catch(() => null);
    if (!config) throw new Error("CONFIG_UNAVAILABLE");
    const { selection } = sceneData(job);
    const director = sceneData(job).directorContinuation === true;
    const scoped = !!readWritingRunScope(job.snapshot);
    if (
      director &&
      !selection &&
      !candidateId &&
      !scoped &&
      compactEpisodeStep(context)
    )
      context.compactEpisode = true;
    const reviewsEpisode =
      director &&
      !scoped &&
      job.action === "review" &&
      job.artifactKind === "script" &&
      context.units.length === 1 &&
      shortEpisode(context) &&
      passedEpisodeStructure(context.artifacts);
    const readthroughFinal = readthroughOnly && reviewsEpisode;
    const singleFinal = reviewsEpisode && !scriptSupplement && !candidateId;
    if (singleFinal || readthroughFinal) context.compactFinal = true;
    if (!selection && !pictureRecheck) preflightWritingGeneration(context);
    let result: WritingEngineResult;
    if (pictureRecheck) {
      const target = context.target;
      const silent = context.settings.storyBrief?.dialogueMode === "silent";
      const base =
        target &&
        context.unit &&
        pictureRecheckBase(target, context.unit.order, silent);
      if (!target || !base) throw new Error("REVISION_CHANGED");
      const check = readthroughChecks(
        target.text,
        silent,
        context.settings.writingAgentId
      )[0];
      const attempt = await prepareAttempt(
        job.id,
        job.leaseToken!,
        job.fence,
        context,
        check
      );
      attemptId = attempt.id;
      const answer = await generateReadthrough(check, config);
      result = {
        text: target.text,
        content: target.content,
        review: recordReadthrough(base, target, check, answer),
      };
    } else if (readthroughOnly) {
      const target = context.target;
      if (!target?.review || target.kind !== "script")
        throw new WritingGenerationError(
          "独立读演重试缺少当前正文审核报告",
          "",
          ["invalid_readthrough"]
        );
      const { id: _reviewId, ...review } = target.review;
      result = {
        content: target.content,
        text: target.text,
        // 读演成功前按通过报告继续处理，失败时再写回 unknown 待重试。
        review: { ...review, status: "pass", readthroughPending: undefined },
      };
    } else {
      const attempt = await prepareAttempt(
        job.id,
        job.leaseToken!,
        job.fence,
        context
      );
      attemptId = attempt.id;
      try {
        result = selection
          ? await generateScene(context, selection, config)
          : await generateWritingArtifact(context, config);
      } catch (error) {
        const reason =
          selection || scriptSupplement ? undefined : writingOutputRetry(error);
        if (!reason) throw error;
        context.outputRetry = reason;
        // 重试另占一次额度，并重新核对租约、暂停、版本和上游。核对不过就按首次失败停下。
        const reserve = () =>
          prepareAttempt(job.id, job.leaseToken!, job.fence, context);
        const extra = await reserve()
          // 长时间等待模型后，数据库连接偶发失败只再试一次，核对未通过则不再试。
          .catch((cause) => {
            if (retryStop(cause)) throw cause;
            return reserve();
          })
          .catch((cause) => {
            retryBlocked = retryStop(cause) ?? "DATABASE_ERROR";
            return null;
          });
        if (!extra) throw error;
        await prisma.writingAttempt.update({
          where: { id: attemptId },
          data: failedReceipt(error, reason),
        });
        attemptId = extra.id;
        outputRetried = true;
        result = await generateWritingArtifact(context, config);
      }
    }
    if (scriptSupplement && result.review && context.target && context.unit) {
      // 只处理本次独立模型的新报告。读演仍走下面的逐路校验，单集也必须另做终审。
      const { id: _pendingId, ...checked } = finishScriptSupplement(
        {
          ...context.target,
          review: { ...result.review, id: job.id, action: "review" },
        },
        [context.unit.order]
      );
      result.review = checked;
    }
    const saveReceipt = async (
      receipt: WritingEngineResult,
      errorCode?: string
    ) => {
      await prisma.writingAttempt.update({
        where: { id: attemptId! },
        data: {
          status: "RESPONSE_SAVED",
          responseSavedAt: new Date(),
          response: writingJson(receipt),
          ...(errorCode && { errorCode }),
        },
      });
      responseSaved = true;
    };
    if (
      director &&
      !selection &&
      !candidateId &&
      job.action === "revise" &&
      !(
        job.artifactKind === "script" &&
        readWritingRevisionJob(job.snapshot).preserveScript
      )
    ) {
      result = await compareRevision(
        context,
        result,
        config,
        async (held, input, remaining, truncated) => {
          // 重启只允许恢复为保留原稿。核对回执齐备后，最终回执才能覆盖这条中间结果。
          await saveReceipt(held, truncated ? "OUTPUT_TRUNCATED" : undefined);
          try {
            const extra = await prepareAttempt(
              job.id,
              job.leaseToken!,
              job.fence,
              context,
              undefined,
              undefined,
              { input, remaining }
            );
            attemptId = extra.id;
            responseSaved = false;
            return true;
          } catch (error) {
            if (error instanceof Error && error.message === "BUDGET_EXHAUSTED")
              return false;
            throw error;
          }
        }
      );
    }
    if (
      !pictureRecheck &&
      sceneData(job).directorContinuation === true &&
      job.action === "review" &&
      job.artifactKind === "script" &&
      !candidateId &&
      context.settings.specification.medium === "short_drama" &&
      context.target &&
      result.review?.status === "pass"
    ) {
      const target = context.target;
      const allChecks = readthroughChecks(
        target.text,
        context.settings.storyBrief?.dialogueMode === "silent",
        context.settings.writingAgentId
      );
      const channels = readthroughOnly
        ? (target.review?.readthroughPending ??
          allChecks.map((check) => check.channel))
        : allChecks.map((check) => check.channel);
      type Channel = (typeof channels)[number];
      // 没做成的检查留给提交时记成提醒，不停下等作者（文档 A21 第 2 条）。
      const missed: Channel[] = [];
      const waiting = allChecks
        .filter((check) => channels.includes(check.channel))
        .flatMap((check) => {
          if (check.material.trim()) return [{ check, retried: false }];
          missed.push(check.channel);
          return [];
        });
      const withPending = (): WritingReview => {
        const review = result.review!;
        const readthroughPending = [
          ...missed,
          ...waiting.map(({ check }) => check.channel),
        ];
        if (!readthroughPending.length) return review;
        const passed = review.status === "pass";
        return {
          ...review,
          readthroughPending,
          ...(passed && {
            status: "unknown",
            ...(review.quality && {
              quality: { ...review.quality, nextStage: "evidence_required" },
            }),
          }),
        };
      };
      while (waiting.length) {
        const [first, second] = waiting;
        const together =
          (singleFinal || readthroughFinal) &&
          !first.retried &&
          !second?.retried
            ? second
            : undefined;
        // 两次请求之间发生中断时，恢复只能提交已核对的部分，不能把没检查的记为通过。
        if (attemptId) await saveReceipt({ ...result, review: withPending() });
        const extra = await prepareAttempt(
          job.id,
          job.leaseToken!,
          job.fence,
          context,
          first.check,
          together?.check
        ).catch((error) => {
          if (error instanceof Error && error.message === "BUDGET_EXHAUSTED")
            return null;
          throw error;
        });
        if (!extra) {
          result.review = {
            ...result.review!,
            summary:
              result.review!.summary +
              "\n文字调用预算已用完，还有检查没做。可以增加预算后重新审核。",
          };
          break;
        }
        responseSaved = false;
        const group = extra.parallelId
          ? [
              { ...first, id: extra.id },
              { ...together!, id: extra.parallelId },
            ]
          : [{ ...first, id: extra.id }];
        waiting.splice(0, group.length);
        const answers = await Promise.allSettled(
          group.map(({ check }) => generateReadthrough(check, config))
        );
        const received: string[] = [];
        for (const [i, answer] of answers.entries()) {
          const { check, retried, id } = group[i];
          try {
            if (answer.status === "rejected") throw answer.reason;
            result.review = recordReadthrough(
              result.review!,
              target,
              check,
              answer.value
            );
            received.push(id);
          } catch (error) {
            if (error instanceof WritingGenerationError) {
              // 明确收到但不能用，只把这一项再检查一次。
              received.push(id);
              if (retried) missed.push(check.channel);
              else waiting.push({ check, retried: true });
              await prisma.writingAttempt.update({
                where: { id },
                data: {
                  status: "RESPONSE_SAVED",
                  errorCode: "CONTENT_VALIDATION",
                  responseSavedAt: new Date(),
                },
              });
            } else {
              // 结果不明不重发。收尾以后仍按不明登记用量。
              missed.push(check.channel);
              unclearAttempts.push(id);
            }
          }
        }
        for (const id of received) {
          attemptId = id;
          await saveReceipt({ ...result, review: withPending() });
        }
      }
      result.review = withPending();
      if ((singleFinal || readthroughFinal) && result.review?.status === "pass")
        result.episodeFinal = true;
    }
    if (attemptId) await saveReceipt(result);
    await commitWritingResult(job.id, job.leaseToken!, job.fence, result);
    if (unclearAttempts.length)
      await prisma.writingAttempt.updateMany({
        where: { id: { in: unclearAttempts } },
        data: { status: "UNKNOWN", errorCode: "UPSTREAM_UNKNOWN" },
      });
  } catch (error) {
    if (responseSaved) {
      // 响应已落盘时仅待补提交，不把已知返回改成未知或再次调用模型。
      await prisma.writingJob.updateMany({
        where: {
          id: job.id,
          leaseToken: job.leaseToken,
          fence: job.fence,
          status: { in: activeStatuses },
        },
        data: {
          status: "COMMITTING",
          leaseUntil: new Date(),
          error: "模型结果已保存，等待恢复提交",
        },
      });
      return true;
    }
    const rejected =
      error &&
      typeof error === "object" &&
      "candidateText" in error &&
      typeof error.candidateText === "string"
        ? error.candidateText
        : null;
    // 已收到明确的结束原因，即使没有可用正文也不能把截断归为结果未知。
    const truncated = attemptId && isTruncatedOutputError(error) ? error : null;
    const emptyReview =
      !!attemptId &&
      error instanceof WritingGenerationError &&
      error.issues.includes("empty_review");
    const invalidResponse = !!truncated || !!rejected || emptyReview;
    const timedOut = isTimeoutAbortError(error);
    const reviewing = job.action === "review" || job.action === "final_review";
    await prisma.$transaction(async (tx) => {
      const w = await lockWritingWorkspace(tx, job.userId, job.workspaceId);
      const current = await tx.writingJob.findUnique({ where: { id: job.id } });
      if (
        !current ||
        current.fence !== job.fence ||
        current.leaseToken !== job.leaseToken
      )
        return;
      const beforeSubmit = !attemptId;
      const status = invalidResponse
        ? "FAILED_CONTENT"
        : beforeSubmit
          ? "FAILED"
          : "UNKNOWN";
      const episodeMismatch =
        job.artifactKind === "skeleton" &&
        error instanceof Error &&
        /^(?:方案\d+：)?骨架分集需要\d+集且编号连续，实际列出\d+集$/.test(
          error.message
        )
          ? error.message
          : null;
      const planValidation =
        job.artifactKind === "plan" &&
        job.action === "revise" &&
        error instanceof WritingGenerationError
          ? error.issues.find((issue) =>
              /^(?:规划单元未齐：需要\d+个，实际\d+个|规划修复改动了报告涉及范围外的分集、事件或连续性记录)$/.test(
                issue
              )
            )
          : undefined;
      const stage = {
        idea: "故事需求",
        skeleton: "骨架与人物",
        plan: "全剧规划",
        outline: "分集大纲",
        beats: "节拍",
        script: "正文",
      }[job.artifactKind as WritingArtifactKind];
      const operation =
        job.action === "final_review"
          ? "全剧终审"
          : stage + (reviewing ? "审核" : "");
      const draftAdvice =
        job.action === "script" &&
        rejected &&
        error instanceof WritingGenerationError
          ? firstScriptAdvice(error.issues)
          : [];
      const safeMessage = reuseScriptRevisionId
        ? "已返回的正文未能通过当前核验，原稿已保留。请刷新核对当前版本，未重新调用模型。"
        : draftAdvice.length
          ? draftAdvice.join("") + "已保留本次返回，尚未保存为正文。"
          : truncated
            ? operation +
              "达到输出上限，" +
              (reviewing ? "报告" : "返回内容") +
              "不完整。" +
              (outputRetried ? "已自动精简重试一次。" : "") +
              "原稿已保留，本次调用可能已计费。请核对用量后" +
              (reviewing ? "重新审核。" : "重试。")
            : emptyReview
              ? operation +
                "返回了空报告，原稿和上次意见已保留。请核对用量后决定是否重新审核。"
              : rejected
                ? candidateId
                  ? "候选复审未返回有效报告，请重试复审"
                  : reviewing
                    ? error instanceof WritingGenerationError &&
                      (error.issues.includes("final_script_evidence") ||
                        error.issues.includes("script_recheck_incomplete"))
                      ? error.message
                      : error instanceof WritingGenerationError &&
                          error.issues.includes("invalid_readthrough")
                        ? pictureRecheck
                          ? "画面复核未返回有效报告。已保留正文和原审核，请打开本集核对。"
                          : "独立读演未返回有效报告，正文审核结果已保留。请重试独立读演，不能把这次结果当作正文审核失败。"
                        : error instanceof WritingGenerationError &&
                            error.issues.includes("invalid_json")
                          ? "审核报告格式不完整，未采纳本次结果。当前稿件和上次审核意见已保留。"
                          : "审核未返回有效报告，请重新审核。当前稿件已保留。"
                    : error instanceof WritingPlanDeviationError
                      ? error.message
                      : error instanceof WritingRepairRegressionError
                        ? `${error.message}。当前稿件已保留。`
                        : episodeMismatch
                          ? `${episodeMismatch}。旧稿和本次候选已保留，请按当前需求重新生成。`
                          : planValidation
                            ? `${planValidation}。当前稿件和候选已保留，可勾选具体问题后重新修复。`
                            : revisingSkeleton && error instanceof Error
                              ? error.message
                              : "已保存模型候选，但结构/来源校验仍有问题，请修订"
                : beforeSubmit
                  ? error instanceof Error &&
                    error.message === "CONFIG_UNAVAILABLE"
                    ? usesSkeletonReviewSettings(
                        job.artifactKind as WritingArtifactKind,
                        job.action as WritingJobRequest["action"]
                      )
                      ? "骨架与人物的文字 AI 模型已不可用。请在骨架与人物重新选择可用模型并保存。此次未发起模型调用，现有稿件已保留。"
                      : usesPlanningSettings(
                            job.artifactKind as WritingArtifactKind,
                            job.action as WritingJobRequest["action"]
                          )
                        ? "全局规划的文字 AI 模型已不可用。请在全局规划重新选择模型并保存。此次未发起模型调用。"
                        : "作品保存的文字 AI 模型已不可用。请返回故事需求，重新选择可用模型并保存。此次未发起模型调用，现有稿件已保留。"
                    : error instanceof Error &&
                        error.message === "BUDGET_EXHAUSTED"
                      ? "文字调用预算已用完，请调整预算后继续"
                      : "任务前置条件已变化。请刷新工作区并核对当前需求与稿件后重试。"
                  : timedOut
                    ? "等待模型返回超时，已暂停。请先核对通道用量再决定是否重试。系统不会自动重发。"
                    : "模型调用结果未知，已暂停；不会自动重复计费，请核对后再处理";
      if (rejected && !reviewing && !parentRevisionId) {
        const artifact = await tx.writingArtifact.upsert({
          where: {
            workspaceId_kind_unitKey: {
              workspaceId: w.id,
              kind: job.artifactKind,
              unitKey: job.unitKey,
            },
          },
          create: {
            workspaceId: w.id,
            kind: job.artifactKind,
            unitKey: job.unitKey,
          },
          update: {},
        });
        const last = await tx.writingRevision.aggregate({
          where: { artifactId: artifact.id },
          _max: { number: true },
        });
        await tx.writingRevision.create({
          data: {
            artifactId: artifact.id,
            number: (last._max.number ?? 0) + 1,
            text: rejected.slice(0, 100000),
            content: writingJson({
              rejectedDraft: true,
              ...(error instanceof WritingPlanDeviationError
                ? { planDeviations: error.deviations }
                : {}),
              ...(revisingSkeleton ? { rejectedSkeletonRevision: true } : {}),
              ...(skeletonOptionCount > 1
                ? { rejectedSkeletonAlternatives: true }
                : {}),
              issues:
                "issues" in (error as object)
                  ? (error as { issues: unknown }).issues
                  : [],
            }),
            contentHash: stableHash(rejected),
            dependenciesHash: job.dependenciesHash,
            inputManifest: writingJson({
              ...writingJobSkills(job.snapshot),
              jobId: job.id,
              ...(job.action === "revise" && w.runMode === "auto"
                ? {
                    automaticRevisionFailed: true,
                    targetRevisionId: job.targetRevisionId,
                    baseReviewId: readWritingRevisionJob(job.snapshot).reviewId,
                  }
                : {}),
              ...(revisingSkeleton ? { rejectedSkeletonRevision: true } : {}),
              ...(skeletonOptionCount > 1
                ? { rejectedSkeletonAlternatives: true }
                : {}),
            }),
            source: "ai",
            jobId: job.id,
            candidate: true,
          },
        });
      }
      if (attemptId)
        await tx.writingAttempt.update({
          where: { id: attemptId },
          data: {
            status: invalidResponse ? "RESPONSE_SAVED" : "UNKNOWN",
            errorCode: truncated
              ? "OUTPUT_TRUNCATED"
              : emptyReview
                ? "EMPTY_REVIEW"
                : rejected
                  ? "CONTENT_VALIDATION"
                  : timedOut
                    ? "UPSTREAM_TIMEOUT"
                    : "UPSTREAM_UNKNOWN",
            ...(truncated
              ? {
                  responseSavedAt: new Date(),
                  response: writingJson({
                    finishReason: truncated.finishReason,
                    requestedMaxTokens: truncated.requestedMaxTokens,
                    partialChars: truncated.partialContent.length,
                    ...(retryBlocked && { retryBlocked }),
                  }),
                }
              : emptyReview
                ? {
                    responseSavedAt: new Date(),
                    response: writingJson({ candidateText: "" }),
                  }
                : rejected
                  ? {
                      responseSavedAt: new Date(),
                      response: writingJson({
                        candidateText: rejected.slice(0, 100000),
                      }),
                    }
                  : {}),
          },
        });
      await tx.writingJob.update({
        where: { id: job.id },
        data: {
          status,
          leaseToken: null,
          leaseUntil: null,
          error: safeMessage,
        },
      });
      if (w.activeJobId === job.id)
        await tx.writingWorkspace.update({
          where: { id: w.id },
          data: {
            status: invalidResponse
              ? "needs_review"
              : beforeSubmit
                ? "failed"
                : "unknown",
            activeJobId: null,
            error: safeMessage,
            ...(invalidResponse || beforeSubmit
              ? sceneData(job).previousState
              : {}),
            version: { increment: 1 },
          },
        });
      const after = await snapshotWritingWorkspace(tx, w.userId, w.id);
      const recovery = after.directorScriptRecovery;
      if (
        recovery?.mode === "rewrite" &&
        !recovery.retried &&
        recovery.jobId === job.id &&
        after.budgetLimit - after.budgetUsed >= 2 &&
        w.activeJobId === job.id &&
        w.status === "running" &&
        !current.stopRequestedAt &&
        writingEnabled()
      ) {
        // 唯一一次重写与失败回执一起落库。无法接续时保留失败历史，交还原会话。
        await tx.$executeRaw`SAVEPOINT script_rewrite`;
        try {
          await enqueueWritingJob(tx, w.userId, w.id, {
            action: "script",
            artifactKind: "script",
            unitKey: job.unitKey,
            auto: true,
            directorContinuation: true,
            directorGuidance,
            expectedVersion: after.version,
            rewriteScriptRevisionId: recovery.candidateId,
            idempotencyKey: "director-script-rewrite:" + job.id,
          });
          return;
        } catch (cause) {
          if (!(cause instanceof WritingStoreError)) throw cause;
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT script_rewrite`;
        } finally {
          await tx.$executeRaw`RELEASE SAVEPOINT script_rewrite`;
        }
      }
      // 补评只是补充。没拿到能用的结果时意见留作提醒，接着写下一步。
      const next =
        scriptSupplement &&
        invalidResponse &&
        after.directorReminder &&
        w.activeJobId === job.id &&
        w.status === "running" &&
        !current.stopRequestedAt &&
        after.budgetUsed < after.budgetLimit
          ? nextWritingStep(writingWorkflowSnapshot(after))
          : null;
      if (next) {
        await tx.$executeRaw`SAVEPOINT supplement_skip`;
        try {
          await enqueueWritingJob(tx, w.userId, w.id, {
            ...next,
            auto: true,
            directorContinuation: true,
            directorGuidance,
            expectedVersion: after.version,
            preserveScript: preserveWritingUnit(after, next.unitKey),
            idempotencyKey: "supplement-skip:" + job.id,
          });
          return;
        } catch (cause) {
          if (!(cause instanceof WritingStoreError)) throw cause;
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT supplement_skip`;
        } finally {
          await tx.$executeRaw`RELEASE SAVEPOINT supplement_skip`;
        }
      }
      if (!sceneData(job).selection)
        await recordWritingEvent(
          tx,
          w.userId,
          after.activeJob
            ? after
            : await recordWritingStop(
                tx,
                after,
                job,
                truncated
                  ? "output_truncated"
                  : invalidResponse
                    ? "invalid_output"
                    : !beforeSubmit
                      ? "outcome_unknown"
                      : error instanceof Error &&
                          error.message === "BUDGET_EXHAUSTED"
                        ? "budget_exhausted"
                        : error instanceof Error &&
                            error.message === "CONFIG_UNAVAILABLE"
                          ? "config"
                          : error instanceof Error &&
                              error.message === "JOB_STOPPED" &&
                              current.stopRequestedAt
                            ? "author_paused"
                            : "changed"
              ),
          job
        );
    });
  } finally {
    clearInterval(timer);
  }
  return true;
}
