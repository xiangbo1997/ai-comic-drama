import { randomUUID } from "node:crypto";
import type {
  LibraryAssetAttempt,
  LibraryAssetJob,
  LibraryAssetPlan,
  Prisma,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { chargeCredits, refundCredits } from "@/lib/credits";
import { getSystemConfigs } from "@/lib/system-config";
import { stableHash } from "@/lib/short-video/hash";
import type {
  AssetBindingItem,
  AssetPlanRequest,
  AssetReferenceEntry,
} from "@/lib/assets/types";
import {
  assetJson,
  assetTransaction,
  lockAssetPlan,
  type AssetTransaction,
  registerAssetMedia,
  requireAssetMedia,
  AssetStoreError,
} from "./store";
import { requireAssetImageConfig } from "./generation";
import {
  AssetProviderError,
  compileAssetImageRequest,
  submitAssetImageRequest,
  type AssetImageReceipt,
  type CompiledAssetImageRequest,
} from "./generation-provider";
import {
  loadGeneratedAssetImage,
  readPrivateAssetImage,
  savePrivateAssetImage,
  type PrivateAssetImage,
} from "./private-media";
import {
  assetRecoveryAction,
  assetResultIsLate,
  validateAssetCallBudget,
} from "./worker-state";

export const ASSET_WORKER_VERSION = "asset-worker-v1";
export const ASSET_LEASE_MS = 90_000;
const active = ["CLAIMED", "SUBMITTING", "RESPONSE_SAVED", "STORAGE_PENDING"];
const terminal = ["COMPLETED", "LATE_CANDIDATE", "FAILED_SAFE", "CANCELLED"];
export const assetsEnabled = () =>
  process.env.UNIFIED_ASSETS_ENABLED === "true";
type ClaimedAssetJob = LibraryAssetJob & { plan: LibraryAssetPlan };
interface SavedAssetResponse {
  output?: string;
  media?: PrivateAssetImage;
  receipt?: AssetImageReceipt | Record<string, unknown>;
  actualSent?: AssetReferenceEntry[];
  renderRevisionId?: string;
  [key: string]: unknown;
}
const responseOf = (attempt: LibraryAssetAttempt): SavedAssetResponse =>
  (attempt.response && typeof attempt.response === "object"
    ? attempt.response
    : {}) as SavedAssetResponse;
export async function claimAssetJob(
  userId?: string
): Promise<ClaimedAssetJob | null> {
  if (!assetsEnabled()) return null;
  return assetTransaction(async (tx) => {
    const users = await tx.$queryRaw<
      Array<{ userId: string }>
    >`SELECT j."userId" FROM "LibraryAssetJob" j JOIN "LibraryAssetPlan" p ON p.id=j."planId" WHERE j.status='QUEUED' AND p.status IN ('QUEUED','RUNNING') AND j."runEpoch"=p."runEpoch" AND j."stopRequestedAt" IS NULL AND (${userId ?? null}::text IS NULL OR j."userId"=${userId ?? null}) GROUP BY j."userId" ORDER BY min(j."createdAt") LIMIT 10`;
    for (const candidate of users) {
      const locked = await tx.$queryRaw<
        Array<{ locked: boolean }>
      >`SELECT pg_try_advisory_xact_lock(hashtextextended(${`library-user:${candidate.userId}`},0)) AS locked`;
      if (!locked[0]?.locked) continue;
      if (
        await tx.libraryAssetJob.count({
          where: { userId: candidate.userId, status: { in: active } },
        })
      )
        continue;
      const rows = await tx.$queryRaw<
        Array<{ id: string }>
      >`SELECT j.id FROM "LibraryAssetJob" j JOIN "LibraryAssetPlan" p ON p.id=j."planId" WHERE j."userId"=${candidate.userId} AND j.status='QUEUED' AND p.status IN ('QUEUED','RUNNING') AND j."runEpoch"=p."runEpoch" AND j."stopRequestedAt" IS NULL ORDER BY j."createdAt",j.ordinal LIMIT 1 FOR UPDATE OF j SKIP LOCKED`;
      if (!rows[0]) continue;
      const claimed = await tx.libraryAssetJob.update({
        where: { id: rows[0].id },
        data: {
          status: "CLAIMED",
          leaseToken: randomUUID(),
          leaseUntil: new Date(Date.now() + ASSET_LEASE_MS),
          fence: { increment: 1 },
        },
        include: { plan: true },
      });
      await tx.libraryAssetPlan.updateMany({
        where: { id: claimed.planId, status: "QUEUED" },
        data: { status: "RUNNING", version: { increment: 1 } },
      });
      return claimed;
    }
    return null;
  });
}
async function heartbeatAssetJob(job: LibraryAssetJob) {
  return prisma.libraryAssetJob.updateMany({
    where: {
      id: job.id,
      leaseToken: job.leaseToken,
      fence: job.fence,
      status: { in: active },
    },
    data: { leaseUntil: new Date(Date.now() + ASSET_LEASE_MS) },
  });
}
async function verifyAssetRequest(job: ClaimedAssetJob) {
  const request = job.plan.request as unknown as AssetPlanRequest;
  const config = await requireAssetImageConfig(
    job.userId,
    request.configId,
    request.modelId
  );
  const compiled = compileAssetImageRequest({
    prompt: request.prompt,
    aspectRatio: request.aspectRatio,
    requestedSize:
      request.exactCanvas === true && typeof request.requestedSize === "string"
        ? request.requestedSize
        : undefined,
    references: request.compiled,
    config,
  });
  const approved = request.compiledRequest as
    | CompiledAssetImageRequest
    | undefined;
  if (
    !approved ||
    compiled.inputHash !== approved.inputHash ||
    stableHash(compiled.capability) !== stableHash(request.capability)
  )
    throw new AssetProviderError(
      "编译参数或模型能力已变化，请重建计划",
      "failed_safe",
      "PLAN_INPUT_CHANGED"
    );
  const references = [];
  for (const reference of request.compiled) {
    const m = await requireAssetMedia(
      job.userId,
      reference.mediaId,
      request.target === "scene" || reference.inputRole === "user_reference"
        ? undefined
        : { purpose: reference.purpose }
    );
    if (
      m.contentHash !== reference.contentHash ||
      m.variantId !== reference.variantId ||
      m.variant.revisionId !== reference.revisionId ||
      m.variant.assetId !== reference.assetId
    )
      throw new AssetStoreError("参考身份或版本链已变化");
    references.push({
      entry: reference,
      bytes: await readPrivateAssetImage(
        job.userId,
        m.objectKey,
        m.contentHash
      ),
      mimeType: m.mimeType,
    });
  }
  if (request.target === "scene") {
    const { validateAssetScenePlanPreflight } =
      await import("./scene-generation");
    await validateAssetScenePlanPreflight(job.userId, request);
  }
  const prices = await getSystemConfigs();
  const currentCost = request.compiled.length
    ? prices.COST_IMAGE_WITH_REF
    : prices.COST_IMAGE_NORMAL;
  return { request, config, compiled, references, currentCost };
}
async function assetParentsAreCurrent(
  tx: AssetTransaction,
  userId: string,
  request: AssetPlanRequest
) {
  for (const parent of (request.parentSelections ?? []) as Array<{
    variantId: string;
    selectedMediaId: string;
    selectionVersion: number;
    contentHash: string;
  }>) {
    const anchor = await tx.libraryAssetVariant.findFirst({
      where: { id: parent.variantId, userId },
    });
    if (
      anchor?.selectedMediaId !== parent.selectedMediaId ||
      anchor.selectionVersion !== parent.selectionVersion
    )
      return false;
    try {
      const media = await requireAssetMedia(
        userId,
        parent.selectedMediaId,
        { purpose: anchor.name },
        tx
      );
      if (media.contentHash !== parent.contentHash) return false;
    } catch (error) {
      if (error instanceof AssetStoreError) return false;
      throw error;
    }
  }
  return true;
}

async function prepareAssetAttempt(job: ClaimedAssetJob, currentCost: number) {
  return assetTransaction(async (tx) => {
    const plan = await lockAssetPlan(tx, job.userId, job.planId);
    const current = await tx.libraryAssetJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    if (
      current.status !== "CLAIMED" ||
      current.leaseToken !== job.leaseToken ||
      current.fence !== job.fence ||
      current.stopRequestedAt ||
      current.runEpoch !== plan.runEpoch ||
      !["QUEUED", "RUNNING"].includes(plan.status)
    )
      throw new AssetStoreError("计划已暂停或任务租约已变更");
    const request = plan.request as unknown as AssetPlanRequest;
    const amount = validateAssetCallBudget({
      maxCalls: plan.maxCalls,
      usedCalls: plan.usedCalls,
      count: request.count,
      costPerCall: Number(request.costPerCall),
      maxCredits: Number(request.maxCredits),
      currentCost,
    });
    const variant = await tx.libraryAssetVariant.findFirst({
      where: { id: plan.variantId, userId: job.userId },
      include: { revision: { include: { asset: true } } },
    });
    if (!variant || variant.revision.asset.deletedAt)
      throw new AssetStoreError("资产版本已不可用");
    if (
      request.target !== "scene" &&
      (variant.revision.asset.version !== plan.baseAssetVersion ||
        variant.selectionVersion !== plan.baseSelectionVersion)
    )
      throw new AssetStoreError("资产设定或选择已变更，请重建计划");
    if (!(await assetParentsAreCurrent(tx, job.userId, request)))
      throw new AssetStoreError("派生主锚已变更，请重建计划");
    const attempt = await tx.libraryAssetAttempt.create({
      data: {
        jobId: job.id,
        number:
          (await tx.libraryAssetAttempt.count({ where: { jobId: job.id } })) +
          1,
        status: "SUBMITTING",
        fence: job.fence,
        inputHash: String(
          (request.compiledRequest as CompiledAssetImageRequest).inputHash
        ),
        configId: request.configId,
        model: request.modelId,
        submissionIntentAt: new Date(),
        budgetUnits: 1,
      },
    });
    if (amount > 0)
      await chargeCredits(tx, {
        userId: job.userId,
        amount,
        type:
          request.target === "scene" ? "GENERATE_IMAGE" : "GENERATE_REFERENCE",
        source: "asset-library:reservation",
        sourceId: attempt.id,
        note: "资产生成单次提交预算预占；未知结果保留待核对",
      });
    await tx.libraryAssetPlan.update({
      where: { id: plan.id },
      data: { usedCalls: { increment: 1 }, version: { increment: 1 } },
    });
    await tx.libraryAssetJob.update({
      where: { id: job.id },
      data: {
        status: "SUBMITTING",
        leaseUntil: new Date(Date.now() + ASSET_LEASE_MS),
      },
    });
    return attempt;
  });
}
export async function recordAssetAttemptActualSent(
  attemptId: string,
  jobId: string,
  token: string,
  fence: number,
  manifest: AssetReferenceEntry[]
) {
  await assetTransaction(async (tx) => {
    const initial = await tx.libraryAssetJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    const plan = await lockAssetPlan(tx, initial.userId, initial.planId);
    const job = await tx.libraryAssetJob.findUniqueOrThrow({
      where: { id: jobId },
    });
    if (
      !assetsEnabled() ||
      job.leaseToken !== token ||
      job.fence !== fence ||
      job.status !== "SUBMITTING" ||
      job.stopRequestedAt ||
      job.runEpoch !== plan.runEpoch ||
      !["RUNNING", "QUEUED"].includes(plan.status)
    )
      throw new AssetProviderError(
        "生成已暂停，未向模型提交",
        "failed_safe",
        "STOPPED_BEFORE_SEND"
      );
    const attempt = await tx.libraryAssetAttempt.findFirst({
      where: { id: attemptId, jobId, fence },
    });
    if (!attempt) throw new AssetStoreError("生成回执与任务不匹配");
    if (responseOf(attempt).localSubmissionAt)
      throw new AssetProviderError(
        "此回执已经提交过，禁止再次发送",
        "unknown",
        "DUPLICATE_SUBMISSION"
      );
    const request = plan.request as unknown as AssetPlanRequest;
    if (request.target === "scene") {
      const sceneId = String(request.targetSceneId ?? request.sceneId ?? "");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`library-shot:${sceneId}`},0))`;
      const pointer = await tx.libraryShotPointer.findFirst({
        where: { sceneId, userId: job.userId },
      });
      if (
        !pointer ||
        pointer.currentBindingId !== request.bindingId ||
        pointer.epoch !== request.bindingEpoch
      )
        throw new AssetProviderError(
          "镜头绑定在提交前已变化",
          "failed_safe",
          "SCENE_CHANGED_BEFORE_SEND"
        );
      const { validateAssetScenePlanPreflight } =
        await import("./scene-generation");
      await validateAssetScenePlanPreflight(job.userId, request);
    }
    if (request.target !== "scene") {
      const target = await tx.libraryAssetVariant.findFirst({
        where: { id: plan.variantId, userId: job.userId },
        include: { revision: { include: { asset: true } } },
      });
      if (
        !target ||
        target.revision.asset.deletedAt ||
        target.revision.asset.version !== plan.baseAssetVersion ||
        target.selectionVersion !== plan.baseSelectionVersion
      )
        throw new AssetProviderError(
          "资产版本在提交前已变化",
          "failed_safe",
          "TARGET_CHANGED_BEFORE_SEND"
        );
    }
    if (!(await assetParentsAreCurrent(tx, job.userId, request)))
      throw new AssetStoreError("派生主锚在提交前已变化");
    const binding =
      request.target === "scene"
        ? await tx.libraryAssetBinding.findFirst({
            where: { id: String(request.bindingId), userId: job.userId },
          })
        : null;
    for (const reference of manifest) {
      const bound = (
        binding?.items as unknown as AssetBindingItem[] | undefined
      )?.find(
        (item) =>
          item.instanceId === reference.instanceId &&
          item.mediaId === reference.mediaId
      );
      const scope =
        request.target === "scene"
          ? bound?.scope
          : { purpose: reference.purpose };
      if (!scope && request.target === "scene")
        throw new AssetProviderError(
          "镜头参考缺少对应用途绑定",
          "failed_safe",
          "REFERENCE_SCOPE_CHANGED"
        );
      const media = await requireAssetMedia(
        job.userId,
        reference.mediaId,
        reference.inputRole === "user_reference" ? undefined : scope,
        tx
      );
      if (media.contentHash !== reference.contentHash)
        throw new AssetProviderError(
          "参考hash已变更",
          "failed_safe",
          "REFERENCE_HASH_CHANGED"
        );
    }
    if (stableHash(manifest) !== stableHash(request.compiled))
      throw new AssetProviderError(
        "最终参考清单与确认输入不同",
        "failed_safe",
        "MANIFEST_CHANGED"
      );
    await tx.libraryAssetAttempt.update({
      where: { id: attemptId },
      data: {
        response: assetJson({
          ...responseOf(attempt),
          actualSent: manifest,
          localSubmissionAt: new Date().toISOString(),
          accepted: null,
        }),
      },
    });
  });
}
async function refreshAssetPlan(planId: string) {
  const initial = await prisma.libraryAssetPlan.findUnique({
    where: { id: planId },
    select: { userId: true },
  });
  if (!initial) return;
  await assetTransaction(async (tx) => {
    const plan = await lockAssetPlan(tx, initial.userId, planId);
    if (["PAUSED", "UNKNOWN", "CANCELLED"].includes(plan.status)) return;
    const jobs = await tx.libraryAssetJob.findMany({ where: { planId } });
    if (jobs.some((j) => j.status === "UNKNOWN")) {
      await tx.libraryAssetPlan.update({
        where: { id: planId },
        data: {
          status: "UNKNOWN",
          error: "调用结果未知，自动流程暂停，核对前不重发",
          version: { increment: 1 },
        },
      });
    } else if (jobs.every((j) => terminal.includes(j.status))) {
      await tx.libraryAssetPlan.update({
        where: { id: planId },
        data: {
          status: jobs.some((j) =>
            ["FAILED_SAFE", "CANCELLED"].includes(j.status)
          )
            ? "NEEDS_REVIEW"
            : "COMPLETED",
          version: { increment: 1 },
        },
      });
    }
  });
}
async function commitSavedAssetResult(
  job: ClaimedAssetJob,
  attempt: LibraryAssetAttempt,
  supplied?: SavedAssetResponse
) {
  const response = supplied ?? responseOf(attempt);
  const request = job.plan.request as unknown as AssetPlanRequest;
  if (request.target === "scene") {
    let result: SavedAssetResponse;
    if (response.renderRevisionId && response.media) {
      // 归档Render之后、更新job之前崩溃：已有产物只恢复指针/状态，不再调用executor生图。
      await readPrivateAssetImage(
        job.userId,
        response.media.objectKey,
        response.media.contentHash
      );
      result = response;
    } else {
      const { executeAssetScenePlan } = await import("./scene-generation");
      const config = response.output
        ? {
            apiKey: "",
            baseUrl: "",
            model: request.modelId,
            protocol: "" as const,
          }
        : await requireAssetImageConfig(
            job.userId,
            request.configId,
            request.modelId
          );
      const generated = await executeAssetScenePlan({
        job,
        attempt: {
          ...attempt,
          response: assetJson(response) as Prisma.JsonValue,
        },
        plan: job.plan,
        config,
      });
      const latest = await prisma.libraryAssetAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      });
      result = { ...responseOf(latest), ...generated };
    }
    const currentPlan = await prisma.libraryAssetPlan.findUniqueOrThrow({
      where: { id: job.planId },
    });
    const currentJob = await prisma.libraryAssetJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    const late =
      currentPlan.runEpoch !== job.runEpoch ||
      currentPlan.status === "PAUSED" ||
      !!currentJob.stopRequestedAt;
    await prisma.libraryAssetAttempt.update({
      where: { id: attempt.id },
      data: {
        status: late ? "LATE_CANDIDATE" : "COMMITTED",
        response: assetJson(result),
        responseSavedAt: new Date(),
      },
    });
    await prisma.libraryAssetJob.updateMany({
      where: { id: job.id, fence: job.fence, leaseToken: job.leaseToken },
      data: {
        status: late ? "LATE_CANDIDATE" : "COMPLETED",
        leaseToken: null,
        leaseUntil: null,
      },
    });
    await refreshAssetPlan(job.planId);
    return;
  }
  if (!response.media && !response.output)
    throw new AssetStoreError("已保存回执中缺少可恢复产物");
  const media =
    response.media ??
    (await savePrivateAssetImage(
      job.userId,
      await loadGeneratedAssetImage(response.output!)
    ));
  await prisma.libraryAssetAttempt.update({
    where: { id: attempt.id },
    data: {
      status: "RESPONSE_SAVED",
      response: assetJson({ ...response, media }),
      responseSavedAt: attempt.responseSavedAt ?? new Date(),
    },
  });
  await assetTransaction(async (tx) => {
    const plan = await lockAssetPlan(tx, job.userId, job.planId);
    const current = await tx.libraryAssetJob.findUniqueOrThrow({
      where: { id: job.id },
    });
    const variant = await tx.libraryAssetVariant.findFirstOrThrow({
      where: { id: plan.variantId, userId: job.userId },
      include: { revision: { include: { asset: true } } },
    });
    const late =
      !(await assetParentsAreCurrent(tx, job.userId, request)) ||
      assetResultIsLate({
        planEpoch: plan.runEpoch,
        jobEpoch: current.runEpoch,
        planStatus: plan.status,
        assetVersion: variant.revision.asset.version,
        baseAssetVersion: plan.baseAssetVersion,
        selectionVersion: variant.selectionVersion,
        baseSelectionVersion: plan.baseSelectionVersion,
        stopped:
          !!current.stopRequestedAt ||
          current.fence !== job.fence ||
          current.leaseToken !== job.leaseToken,
      });
    const registered = await registerAssetMedia(
      job.userId,
      {
        ...media,
        variantId: variant.id,
        source: "generated",
        attemptId: attempt.id,
        receipt: {
          ...response.receipt,
          planned: request.planned,
          compiled: request.compiled,
          lateCandidate: late,
          framing: request.framing,
          requestedSize: request.requestedSize,
          actualSize: `${media.width}x${media.height}`,
        },
      },
      tx
    );
    await tx.libraryAssetAttempt.update({
      where: { id: attempt.id },
      data: {
        status: late ? "LATE_CANDIDATE" : "COMMITTED",
        outputMediaId: registered.id,
        response: assetJson({ ...response, media }),
      },
    });
    // 不自动选主图；晚回仍归档，旧fence不能夺取当前job指针。
    await tx.libraryAssetJob.updateMany({
      where: { id: job.id, fence: job.fence, leaseToken: job.leaseToken },
      data: {
        status: late ? "LATE_CANDIDATE" : "COMPLETED",
        leaseToken: null,
        leaseUntil: null,
      },
    });
  });
  await refreshAssetPlan(job.planId);
}
async function markAssetFailure(
  job: ClaimedAssetJob,
  attempt: LibraryAssetAttempt | null,
  error: unknown
) {
  const currentAttempt = attempt
    ? await prisma.libraryAssetAttempt.findUnique({ where: { id: attempt.id } })
    : null;
  if (
    currentAttempt &&
    ["COMMITTED", "LATE_CANDIDATE"].includes(currentAttempt.status)
  )
    return;
  const saved =
    currentAttempt &&
    assetRecoveryAction(currentAttempt, !!job.stopRequestedAt) ===
      "resume_saved";
  if (saved) {
    await prisma.libraryAssetJob.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken, fence: job.fence },
      data: {
        status: "STORAGE_PENDING",
        error: "结果已保存，等待恢复转存或提交，不会重新调用模型",
        leaseUntil: new Date(Date.now() + 10_000),
      },
    });
    return;
  }
  const safe =
    !attempt ||
    (error instanceof AssetProviderError && error.outcome === "failed_safe") ||
    (error instanceof AssetStoreError &&
      !responseOf(currentAttempt ?? attempt).localSubmissionAt);
  const status = safe ? "FAILED_SAFE" : "UNKNOWN";
  if (attempt) {
    await prisma.libraryAssetAttempt.update({
      where: { id: attempt.id },
      data: {
        status,
        errorCode:
          error instanceof AssetProviderError ? error.code : "RESULT_UNKNOWN",
      },
    });
    const request = job.plan.request as unknown as AssetPlanRequest;
    const amount = Number(request.costPerCall);
    if (safe && amount > 0)
      await refundCredits({
        userId: job.userId,
        amount,
        source: "asset-library:rejected",
        sourceId: attempt.id,
        note: "确定未提交或服务明确拒绝，退还预占积分；供应商费用以回执为准",
      });
  }
  await prisma.libraryAssetJob.updateMany({
    where: { id: job.id, leaseToken: job.leaseToken, fence: job.fence },
    data: {
      status,
      error: safe
        ? "输入、配置或预算需修正，未继续生成"
        : "调用结果未知，已停止自动重发，请核对费用与供应商结果",
      leaseToken: null,
      leaseUntil: null,
    },
  });
  await refreshAssetPlan(job.planId);
}
export async function recoverAssetJobs(userId?: string) {
  const expired = await prisma.libraryAssetJob.findMany({
    where: {
      ...(userId ? { userId } : {}),
      status: { in: active },
      leaseUntil: { lt: new Date() },
    },
    include: { plan: true, attempts: { orderBy: { number: "desc" }, take: 1 } },
    take: 25,
  });
  for (const row of expired) {
    const recovery = await assetTransaction(async (tx) => {
      const plan = await lockAssetPlan(tx, row.userId, row.planId);
      const job = await tx.libraryAssetJob.findUniqueOrThrow({
        where: { id: row.id },
        include: { attempts: { orderBy: { number: "desc" }, take: 1 } },
      });
      if (
        !job.leaseUntil ||
        job.leaseUntil > new Date() ||
        !active.includes(job.status)
      )
        return null;
      const attempt = job.attempts[0] ?? null;
      const action = assetRecoveryAction(
        attempt,
        !!job.stopRequestedAt ||
          plan.status === "PAUSED" ||
          plan.runEpoch !== job.runEpoch
      );
      if (action === "resume_saved" && attempt) {
        const refreshed = await tx.libraryAssetJob.update({
          where: { id: job.id },
          data: {
            leaseToken: randomUUID(),
            leaseUntil: new Date(Date.now() + ASSET_LEASE_MS),
            fence: { increment: 1 },
          },
          include: { plan: true },
        });
        return { job: refreshed, attempt };
      }
      const status =
        action === "unknown"
          ? "UNKNOWN"
          : action === "cancel"
            ? "CANCELLED"
            : "QUEUED";
      await tx.libraryAssetJob.update({
        where: { id: job.id },
        data: {
          status,
          leaseToken: null,
          leaseUntil: null,
          error:
            status === "UNKNOWN"
              ? "请求后租约过期，结果未知，不自动重发"
              : null,
        },
      });
      if (attempt && status === "UNKNOWN")
        await tx.libraryAssetAttempt.update({
          where: { id: attempt.id },
          data: { status: "UNKNOWN", errorCode: "LEASE_EXPIRED_AFTER_INTENT" },
        });
      return null;
    });
    if (recovery) {
      try {
        await commitSavedAssetResult(recovery.job, recovery.attempt);
      } catch (error) {
        await markAssetFailure(recovery.job, recovery.attempt, error);
      }
    }
    await refreshAssetPlan(row.planId);
  }
}
export async function runOneAssetJob(userId?: string): Promise<boolean> {
  if (!assetsEnabled()) return false;
  await recoverAssetJobs(userId);
  const job = await claimAssetJob(userId);
  if (!job) return false;
  let attempt: LibraryAssetAttempt | null = null;
  const timer = setInterval(() => {
    void heartbeatAssetJob(job).catch(() => {});
  }, 20_000);
  try {
    const { request, config, compiled, references, currentCost } =
      await verifyAssetRequest(job);
    attempt = await prepareAssetAttempt(job, currentCost);
    if (request.target === "scene") {
      await commitSavedAssetResult(job, attempt, {});
    } else {
      const result = await submitAssetImageRequest(
        compiled,
        config,
        references,
        {
          onActualSent: (manifest) =>
            recordAssetAttemptActualSent(
              attempt!.id,
              job.id,
              job.leaseToken!,
              job.fence,
              manifest
            ),
        }
      );
      // 先留原结果，再下载转私有；后续失败只补存储，不能重发收费请求。
      const saved: SavedAssetResponse = {
        output: result.output,
        receipt: result.receipt,
        actualSent: result.receipt.actualSent,
      };
      attempt = await prisma.libraryAssetAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "RESPONSE_SAVED",
          response: assetJson(saved),
          responseSavedAt: new Date(),
        },
      });
      await prisma.libraryAssetJob.updateMany({
        where: { id: job.id, fence: job.fence, leaseToken: job.leaseToken },
        data: { status: "RESPONSE_SAVED" },
      });
      await commitSavedAssetResult(job, attempt, saved);
    }
  } catch (error) {
    await markAssetFailure(job, attempt, error);
  } finally {
    clearInterval(timer);
  }
  return true;
}
export async function assetWorkerHeartbeat() {
  const queued = await prisma.libraryAssetJob.count({
    where: { status: "QUEUED" },
  });
  return {
    version: ASSET_WORKER_VERSION,
    enabled: assetsEnabled(),
    queued,
    checkedAt: new Date().toISOString(),
  };
}
