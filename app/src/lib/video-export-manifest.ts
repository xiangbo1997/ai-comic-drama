import { z } from "zod";
import { stableHash } from "@/lib/stable-hash";
import type { VideoCompositionManifest } from "@/lib/video-composition-manifest";

const id = z.string().trim().min(1).max(200);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const count = z.number().int().nonnegative();
const revision = z.number().int().positive();
const format = z.enum(["mp4", "webm"]);
const scope = z.enum(["full", "preview", "timeline"]);
const coverage = z.object({
  planned: count,
  adopted: count,
  missing: z.array(count),
});
const reviewIds = z.array(id).max(500);
const technical = z.enum(["passed", "failed", "unknown"]);
const taskStatus = z.enum([
  "pending",
  "processing",
  "completed",
  "failed",
  "unknown",
]);

// 只公开技术回执中可供复核的字段，避免将任意任务 JSON 或存储配置透传给客户端。
const verificationSchema = z.object({
  version: z.literal(1),
  scope: z.literal("encoded_file_technical"),
  checkedAt: z.string().min(1),
  technicalStatus: technical,
  deliveryStatus: z.literal("needs_review"),
  contentHash: hash.nullable(),
  observed: z.object({
    size: count,
    durationSec: z.number().nullable(),
    width: count.nullable(),
    height: count.nullable(),
    fps: z.number().nullable(),
    hasAudio: z.boolean().nullable(),
  }),
  checks: z.array(
    z.object({ key: z.string(), status: technical, message: z.string() })
  ),
  unverified: z.array(z.string()),
});

const exportInputSchema = z.object({
  manifestHash: hash.optional().catch(undefined),
  manifestRevision: revision.optional().catch(undefined),
  videoEditVersion: count.optional(),
  videoEditScope: scope.optional(),
  timelineAuditKey: hash.optional().catch(undefined),
  qualityReviewIds: reviewIds.optional(),
  coverage: coverage.optional(),
  format: format.optional(),
  includeSubtitles: z.boolean().optional(),
  includeAudio: z.boolean().optional(),
});
const videoUrl = z.string().trim().min(1).max(2048);
const exportOutputSchema = z.object({
  videoUrl: videoUrl.optional().catch(undefined),
  size: count.optional().catch(undefined),
  progress: z.number().optional().catch(undefined),
  plannedDurationSec: z.number().nonnegative().optional().catch(undefined),
  renderPlanHash: hash.optional().catch(undefined),
  verification: verificationSchema.optional().catch(undefined),
});
export const videoExportManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    projectId: id,
    exportTaskId: id.nullable(),
    manifestRevision: revision.nullable(),
    manifestHash: hash.nullable(),
    timelineVersion: count.nullable(),
    timelineAuditKey: hash.nullable(),
    renderPlanHash: hash.nullable(),
    outputType: format.nullable(),
    videoEditScope: scope.nullable(),
    includeSubtitles: z.boolean().nullable(),
    includeAudio: z.boolean().nullable(),
    status: z.enum([
      "ready_for_review",
      "processing",
      "failed",
      "blocked",
      "stale",
      "unbound",
    ]),
    current: z.object({
      manifestRevision: revision,
      manifestHash: hash,
      timelineVersion: count.nullable(),
      status: z.enum(["ready", "blocked", "stale"]),
      shotCount: count,
      audioCueCount: count,
      blockerCount: count,
    }),
    task: z.object({
      status: taskStatus,
      progress: z.number().min(0).max(100),
      error: z.string().optional(),
    }),
    output: z.object({
      videoUrl: videoUrl.optional(),
      size: count.optional(),
      plannedDurationSec: z.number().nonnegative().optional(),
      contentHash: hash.nullable(),
    }),
    verification: verificationSchema.optional(),
    coverage: coverage.extend({ complete: z.boolean() }).nullable(),
    quality: z.object({
      boundReviewIds: reviewIds,
      reviewCount: count,
      approvedCount: count,
      failedCount: count,
      blockingCount: count,
      supersededCount: count,
    }),
    blockers: z.array(
      z.object({ code: id, message: z.string(), blocking: z.boolean() })
    ),
    deliveryHash: hash,
  })
  .strict();

export type VideoExportManifest = z.infer<typeof videoExportManifestSchema>;
export type VideoExportManifestStatus = VideoExportManifest["status"];
export type ExportReview = {
  id: string;
  status: string;
  approved: boolean;
  current: boolean;
};
export type VideoExportManifestInput = {
  composition: VideoCompositionManifest;
  exportTask: {
    id: string;
    status: string;
    input: unknown;
    output: unknown;
    error?: string | null;
  } | null;
  reviews: ExportReview[];
};

export function boundExportReviewIds(input: unknown) {
  return [
    ...new Set(exportInputSchema.safeParse(input).data?.qualityReviewIds ?? []),
  ];
}

function qualitySummary(boundReviewIds: string[], reviews: ExportReview[]) {
  const byId = new Map(reviews.map((review) => [review.id, review]));
  const bound = boundReviewIds.map((id) => byId.get(id));
  const approvedCount = bound.filter(
    (r) => r?.current && r.status === "completed" && r.approved
  ).length;
  return {
    boundReviewIds,
    reviewCount: bound.length,
    approvedCount,
    failedCount: bound.filter((r) => r?.status === "failed").length,
    blockingCount: bound.length - approvedCount,
    supersededCount: bound.filter((r) => r?.current === false).length,
  };
}

function matchesFile(
  verification: z.infer<typeof verificationSchema>,
  size?: number
) {
  const { observed, checks } = verification;
  return (
    !!verification.contentHash &&
    !!size &&
    size === observed.size &&
    (observed.durationSec ?? 0) > 0 &&
    (observed.width ?? 0) > 0 &&
    (observed.height ?? 0) > 0 &&
    (observed.fps ?? 0) > 0 &&
    observed.hasAudio !== null &&
    checks.length > 0 &&
    checks.every((check) => check.status === "passed")
  );
}

/** 只读交付清单。导出来源取任务快照，当前制作状态仅用于对照，不回填历史。 */
export function compileVideoExportManifest({
  composition,
  exportTask,
  reviews,
}: VideoExportManifestInput): VideoExportManifest {
  const input = exportInputSchema.safeParse(exportTask?.input).data;
  const output = exportOutputSchema.safeParse(exportTask?.output).data;
  const rawRenderPlan =
    exportTask?.output && typeof exportTask.output === "object"
      ? (exportTask.output as { renderPlan?: { durationMs?: unknown } })
          .renderPlan
      : undefined;
  const plannedDurationSec =
    typeof rawRenderPlan?.durationMs === "number" &&
    Number.isFinite(rawRenderPlan.durationMs) &&
    rawRenderPlan.durationMs >= 0
      ? rawRenderPlan.durationMs / 1000
      : undefined;
  const verification = output?.verification;
  const state =
    taskStatus.safeParse(exportTask?.status.toLowerCase()).data ?? "unknown";
  const quality = qualitySummary(
    boundExportReviewIds(exportTask?.input),
    reviews
  );
  const sourceCoverage = input?.coverage;
  const coverage = sourceCoverage
    ? {
        ...sourceCoverage,
        complete:
          sourceCoverage.missing.length === 0 &&
          sourceCoverage.planned === sourceCoverage.adopted,
      }
    : null;
  const current = {
    manifestHash: composition.manifestHash,
    manifestRevision: composition.manifestRevision,
    timelineVersion: composition.sources.timelineVersion ?? null,
    status: composition.status,
    shotCount: composition.shots.length,
    audioCueCount: composition.audioCues.length,
    blockerCount: composition.blockers.filter((item) => item.blocking).length,
  };
  const blockers: VideoExportManifest["blockers"] = [];
  function block(code: string, message: string) {
    blockers.push({ code, message, blocking: true });
  }
  if (
    input?.videoEditVersion !== undefined &&
    input.videoEditVersion !== current.timelineVersion
  )
    block("timeline_version_changed", "剪辑时间线已更新，请重新导出当前版本。");
  if (input?.manifestHash && input.manifestHash !== current.manifestHash)
    block(
      "manifest_hash_changed",
      "制作清单已更新，请核对当前镜头后重新导出。"
    );
  if (
    input?.manifestRevision !== undefined &&
    input.manifestRevision !== current.manifestRevision
  )
    block(
      "manifest_revision_changed",
      "导出引用了旧版制作清单，请重新导出当前版本。"
    );
  if (quality.supersededCount)
    block(
      "quality_review_changed",
      "导出引用的片段有更新的审核，请复核后重新导出。"
    );
  const stale = blockers.length > 0;
  if (quality.blockingCount > quality.supersededCount)
    block(
      "quality_review_unapproved",
      "缺少导出时已通过的审核记录，请在质量面板重新核对。"
    );
  if (coverage && !coverage.complete)
    block(
      "coverage_incomplete",
      "导出未覆盖全部分镜，请补齐缺失镜头后导出整集。"
    );
  if (!exportTask) block("missing_export_task", "当前尚未导出，请先导出成片。");
  else if (state === "unknown")
    block("unknown_task_status", "无法确认任务状态，请重新读取导出进度。");
  else if (state === "failed")
    block("export_failed", "导出失败，请核对任务错误后重试。");
  if (verification?.technicalStatus === "failed")
    block(
      "verification_failed",
      "成片技术检查未通过，请查看检查回执后重新导出。"
    );
  const bound = !!input?.manifestHash && !!input.manifestRevision;
  if (state === "completed") {
    if (!bound)
      block(
        "missing_manifest_binding",
        "历史导出缺少制作版本或哈希，请重新导出以确认来源。"
      );
    if (!output?.videoUrl)
      block("missing_output", "任务没有成片地址，请重新导出。");
    if (!verification || verification.technicalStatus === "unknown")
      block(
        "verification_unknown",
        "缺少有效的成片技术检查回执，请重新检查文件。"
      );
    else if (
      verification.technicalStatus === "passed" &&
      !matchesFile(verification, output?.size)
    )
      block(
        "verification_mismatch",
        "成片与技术回执无法核对，请重新导出并检查文件。"
      );
  }

  function deliveryStatus(): VideoExportManifestStatus {
    if (state === "failed" || verification?.technicalStatus === "failed")
      return "failed";
    if (state === "processing" || state === "pending") return "processing";
    if (state !== "completed") return "blocked";
    if (stale) return "stale";
    if (!bound) return "unbound";
    return blockers.length ? "blocked" : "ready_for_review";
  }

  const unsigned = {
    schemaVersion: 1,
    projectId: composition.projectId,
    exportTaskId: exportTask?.id ?? null,
    manifestRevision: input?.manifestRevision ?? null,
    manifestHash: input?.manifestHash ?? null,
    timelineVersion: input?.videoEditVersion ?? null,
    timelineAuditKey: input?.timelineAuditKey ?? null,
    renderPlanHash: output?.renderPlanHash ?? null,
    outputType: input?.format ?? null,
    videoEditScope: input?.videoEditScope ?? null,
    includeSubtitles: input?.includeSubtitles ?? null,
    includeAudio: input?.includeAudio ?? null,
    status: deliveryStatus(),
    current,
    task: {
      status: state,
      progress:
        state === "completed"
          ? 100
          : Math.min(100, Math.max(0, output?.progress ?? 0)),
      ...(exportTask?.error && { error: exportTask.error.slice(0, 1000) }),
    },
    output: {
      ...(output?.videoUrl && { videoUrl: output.videoUrl }),
      ...(output?.size !== undefined && { size: output.size }),
      ...(plannedDurationSec !== undefined && { plannedDurationSec }),
      contentHash: verification?.contentHash ?? null,
    },
    ...(verification && { verification }),
    coverage,
    quality,
    blockers,
  };
  return videoExportManifestSchema.parse({
    ...unsigned,
    deliveryHash: stableHash(unsigned),
  });
}
