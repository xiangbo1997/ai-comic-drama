/**
 * 每个模型在本账号的真实结果。只读已有记录，不调用服务商。
 *
 * 只统计记录了模型的任务。早期失败的任务没有记录模型，如果用成功记录反推，
 * 成功率会虚高，所以整条不计入。
 */
import { prisma } from "@/lib/prisma";
import {
  classifyProviderFailure,
  type ProviderFailure,
} from "@/lib/provider-health";

export const METRIC_DAYS = [7, 30, 90] as const;
/** 少于这个数量时不给成功率结论。 */
export const METRIC_MIN_SAMPLES = 10;
const ROW_LIMIT = 5_000;

type Outcome = "success" | "failed" | "unknown";
export interface MetricRow {
  category: string;
  model: string;
  outcome: Outcome;
  reason: string | null;
  durationMs: number | null;
}
export interface ProviderMetric {
  category: string;
  model: string;
  samples: number;
  succeeded: number;
  failed: number;
  unknown: number;
  enough: boolean;
  successRate: number | null;
  medianMs: number | null;
  p95Ms: number | null;
  failures: Array<{ reason: ProviderFailure; count: number }>;
}

/** 最近秩法：样本少时返回真实出现过的值，不做插值。 */
function percentile(sorted: number[], ratio: number) {
  return sorted.length
    ? sorted[Math.max(0, Math.ceil(sorted.length * ratio) - 1)]
    : null;
}

export function summarizeMetrics(rows: MetricRow[]): ProviderMetric[] {
  const groups = new Map<string, MetricRow[]>();
  for (const row of rows) {
    if (
      row.outcome === "failed" &&
      classifyProviderFailure(row.reason) === null
    )
      continue;
    const key = JSON.stringify([row.category, row.model]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .map((items) => {
      const count = (outcome: Outcome) =>
        items.filter((item) => item.outcome === outcome).length;
      const succeeded = count("success");
      const failed = count("failed");
      const samples = succeeded + failed;
      const enough = samples >= METRIC_MIN_SAMPLES;
      const durations = items
        .flatMap(({ outcome, durationMs }) =>
          outcome === "success" && durationMs !== null && durationMs >= 0
            ? [durationMs]
            : []
        )
        .sort((left, right) => left - right);
      const failures = new Map<ProviderFailure, number>();
      for (const item of items) {
        if (item.outcome !== "failed") continue;
        const reason = classifyProviderFailure(item.reason)!;
        failures.set(reason, (failures.get(reason) ?? 0) + 1);
      }
      return {
        category: items[0].category,
        model: items[0].model,
        samples,
        succeeded,
        failed,
        unknown: count("unknown"),
        enough,
        successRate: enough ? succeeded / samples : null,
        medianMs: percentile(durations, 0.5),
        p95Ms: percentile(durations, 0.95),
        failures: [...failures]
          .map(([reason, total]) => ({ reason, count: total }))
          .sort((left, right) => right.count - left.count),
      };
    })
    .sort((left, right) => right.samples - left.samples);
}

export async function readProviderMetrics(
  userId: string,
  days: (typeof METRIC_DAYS)[number]
) {
  const since = new Date(Date.now() - days * 24 * 60 * 60_000);
  const [tasks, candidates, assets] = await Promise.all([
    prisma.$queryRaw<MetricRow[]>`
      SELECT CASE type::text WHEN 'IMAGE_GENERATE' THEN 'IMAGE'
          WHEN 'VIDEO_GENERATE' THEN 'VIDEO' ELSE 'TTS' END AS category,
        input->>'model' AS model,
        CASE WHEN status = 'COMPLETED' THEN 'success'
          WHEN output->>'unknown' = 'true' THEN 'unknown' ELSE 'failed' END AS outcome,
        error AS reason,
        (EXTRACT(EPOCH FROM ("completedAt" - COALESCE("startedAt", "createdAt"))) * 1000)::float8 AS "durationMs"
      FROM "GenerationTask"
      WHERE input->>'userId' = ${userId}
        AND type IN ('IMAGE_GENERATE', 'VIDEO_GENERATE', 'AUDIO_GENERATE')
        AND status IN ('COMPLETED', 'FAILED')
        AND "createdAt" >= ${since} AND COALESCE(input->>'model', '') <> ''
      ORDER BY "createdAt" DESC LIMIT ${ROW_LIMIT}`,
    prisma.$queryRaw<MetricRow[]>`
      SELECT 'VIDEO' AS category, g.snapshot->>'model' AS model,
        CASE c.status WHEN 'COMPLETED' THEN 'success'
          WHEN 'UNKNOWN' THEN 'unknown' ELSE 'failed' END AS outcome,
        c.error AS reason,
        (EXTRACT(EPOCH FROM (c."updatedAt" - c."createdAt")) * 1000)::float8 AS "durationMs"
      FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id = c."groupId"
      WHERE g."userId" = ${userId} AND c.status IN ('COMPLETED', 'FAILED', 'UNKNOWN')
        AND c."createdAt" >= ${since} AND COALESCE(g.snapshot->>'model', '') <> ''
      ORDER BY c."createdAt" DESC LIMIT ${ROW_LIMIT}`,
    prisma.$queryRaw<MetricRow[]>`
      SELECT 'IMAGE' AS category, a.model,
        CASE WHEN a.status IN ('COMMITTED', 'LATE_CANDIDATE') THEN 'success'
          WHEN a.status = 'UNKNOWN' THEN 'unknown' ELSE 'failed' END AS outcome,
        concat_ws(' ', a."errorCode", j.error) AS reason,
        (EXTRACT(EPOCH FROM (a."responseSavedAt" - a."submissionIntentAt")) * 1000)::float8 AS "durationMs"
      FROM "LibraryAssetAttempt" a JOIN "LibraryAssetJob" j ON j.id = a."jobId"
      WHERE j."userId" = ${userId} AND a."submissionIntentAt" IS NOT NULL
        AND a.status IN ('COMMITTED', 'LATE_CANDIDATE', 'FAILED_SAFE', 'UNKNOWN')
        AND a."createdAt" >= ${since} AND a.model <> ''
      ORDER BY a."createdAt" DESC LIMIT ${ROW_LIMIT}`,
  ]);
  return {
    days,
    truncated: [tasks, candidates, assets].some(
      ({ length }) => length === ROW_LIMIT
    ),
    models: summarizeMetrics([...tasks, ...candidates, ...assets]),
  };
}
