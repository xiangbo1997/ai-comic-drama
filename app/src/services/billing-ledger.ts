import { Prisma } from "@prisma/client";
import { writeAuditLog } from "@/lib/admin-audit";
import {
  billingIssue,
  creditState,
  REFUND_GRACE_MINUTES,
  UNKNOWN_REVIEW_HOURS,
  type BillingAction,
  type BillingEntry,
  type BillingKind,
  type BillingReport,
  type BillingStatus,
  type ProviderBill,
} from "@/lib/billing";
import { refundCredits } from "@/lib/credits";
import { prisma } from "@/lib/prisma";
import {
  lockAssetPlan,
  releaseUnknownAssetPlan,
} from "@/services/assets/store";
import { resumeVideoBoardResult } from "@/services/video-board-generation";

export class BillingError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

const PAGE_SIZE = 50;
/** 退还流水的来源，与各后台自动退还时一致。 */
const REFUND_SOURCE: Record<BillingKind, string> = {
  video: "video-board",
  voice: "video-board-voice",
  asset: "asset-library:rejected",
};

interface LedgerRow {
  kind: BillingKind;
  executionId: string;
  userId: string;
  email: string;
  projectId: string | null;
  operationId: string | null;
  providerOperationId: string | null;
  model: string | null;
  status: BillingStatus;
  cost: number;
  createdAt: Date;
  updatedAt: Date;
  chargeId: string | null;
  chargedAmount: number | null;
  refundId: string | null;
  providerBill: ProviderBill | null;
  providerCost: string | null;
  credits: string | null;
  note: string | null;
}

/**
 * 三类先扣费的外部执行统一成一张表，再对上积分流水和人工登记。
 * 视频每次重试是一条独立执行，已被替换的旧执行从 VideoBoardAttempt 读取。
 */
const LEDGER = Prisma.sql`
  WITH execution AS (
    SELECT 'video' AS kind, c.id || ':attempt:' || c."attemptNumber" AS "executionId",
           g."userId", g."projectId", g."operationId", c."upstreamTaskId" AS "providerOperationId",
           g.snapshot->>'model' AS model,
           CASE WHEN c.status IN ('UNKNOWN','COMPLETED','FAILED') THEN c.status ELSE 'RUNNING' END AS status,
           c.cost, c."createdAt", c."updatedAt"
      FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id = c."groupId"
    UNION ALL
    SELECT 'video', a."candidateId" || ':attempt:' || a."attemptNumber",
           g."userId", g."projectId", g."operationId", a.snapshot->>'upstreamTaskId',
           g.snapshot->>'model', a.snapshot->>'status',
           (a.snapshot->>'cost')::int, a."createdAt", a."createdAt"
      FROM "VideoBoardAttempt" a
      JOIN "VideoBoardCandidate" c ON c.id = a."candidateId" AND a."attemptNumber" < c."attemptNumber"
      JOIN "VideoBoardGeneration" g ON g.id = c."groupId"
    UNION ALL
    SELECT 'voice', j.id, j."userId", j."projectId", j."operationId", NULL, NULL,
           CASE WHEN j.status IN ('UNKNOWN','COMPLETED','FAILED') THEN j.status ELSE 'RUNNING' END,
           j.cost, j."createdAt", j."updatedAt"
      FROM "VideoBoardVoiceJob" j
    UNION ALL
    SELECT 'asset', a.id, j."userId", s."projectId", p."confirmationKey",
           NULL, a.model,
           CASE WHEN a.status IN ('COMMITTED','LATE_CANDIDATE') THEN 'COMPLETED'
                WHEN a.status = 'FAILED_SAFE' THEN 'FAILED'
                WHEN a.status IN ('UNKNOWN','CONFIRMED_FAILED') THEN 'UNKNOWN'
                ELSE 'RUNNING' END,
           coalesce((p.request->>'costPerCall')::numeric, 0)::int, a."createdAt" AT TIME ZONE 'UTC', a."updatedAt" AT TIME ZONE 'UTC'
      FROM "LibraryAssetAttempt" a
      JOIN "LibraryAssetJob" j ON j.id = a."jobId"
      JOIN "LibraryAssetPlan" p ON p.id = j."planId"
      JOIN "LibraryAsset" s ON s.id = p."assetId"
  ), ledger AS (
    SELECT e.*, u.email, charge.id AS "chargeId", -charge.delta AS "chargedAmount",
           refund.id AS "refundId", r."providerBill", r."providerCost", r.credits, r.note
      FROM execution e
      JOIN "User" u ON u.id = e."userId"
      LEFT JOIN LATERAL (
        SELECT id, delta FROM "CreditTransaction" t
         WHERE t."sourceId" = e."executionId" AND t."userId" = e."userId" AND t.delta < 0 LIMIT 1
      ) charge ON true
      LEFT JOIN LATERAL (
        SELECT id FROM "CreditTransaction" t
         WHERE t."sourceId" = e."executionId" AND t."userId" = e."userId" AND t.type = 'REFUND' LIMIT 1
      ) refund ON true
      LEFT JOIN "BillingReview" r ON r.kind = e.kind AND r."executionId" = e."executionId"
  )`;

/** 与 lib/billing.ts 的 billingIssue 同一套条件，用于在数据库里筛选。 */
const NEEDS_ATTENTION = Prisma.sql`(
  (status = 'UNKNOWN' AND "updatedAt" < now() - make_interval(hours => ${UNKNOWN_REVIEW_HOURS}::int))
  OR (status = 'FAILED' AND "chargeId" IS NOT NULL AND "refundId" IS NULL AND credits IS DISTINCT FROM 'KEEP'
      AND "updatedAt" < now() - make_interval(mins => ${REFUND_GRACE_MINUTES}::int))
  OR (status = 'COMPLETED' AND ("refundId" IS NOT NULL OR ("chargeId" IS NULL AND cost > 0)))
)`;

function toEntry(row: LedgerRow): BillingEntry {
  const facts = {
    status: row.status,
    cost: row.cost,
    charged: row.chargeId !== null,
    refunded: row.refundId !== null,
    keptByReview: row.credits === "KEEP",
    updatedAt: row.updatedAt,
  };
  return {
    kind: row.kind,
    executionId: row.executionId,
    userId: row.userId,
    userEmail: row.email,
    projectId: row.projectId,
    operationId: row.operationId,
    providerOperationId: row.providerOperationId,
    model: row.model,
    status: row.status,
    cost: row.chargedAmount ?? row.cost,
    creditTransactionId: row.chargeId,
    refundTransactionId: row.refundId,
    creditState: creditState(facts),
    providerBill: row.providerBill ?? "UNVERIFIED",
    providerCost: row.providerCost,
    note: row.note,
    issue: billingIssue(facts),
    canRequery:
      row.kind === "video" &&
      row.status === "UNKNOWN" &&
      row.providerOperationId !== null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function countBillingIssues(): Promise<number> {
  const [row] = await prisma.$queryRaw<
    Array<{ count: number }>
  >`${LEDGER} SELECT count(*)::int AS count FROM ledger WHERE ${NEEDS_ATTENTION}`;
  return row.count;
}

export async function readBillingReport(options: {
  view: "attention" | "unknown" | "all";
  q?: string;
  offset?: number;
}): Promise<BillingReport> {
  const offset = options.offset ?? 0;
  const conditions = [
    options.view === "attention"
      ? NEEDS_ATTENTION
      : options.view === "unknown"
        ? Prisma.sql`status = 'UNKNOWN'`
        : Prisma.sql`true`,
  ];
  if (options.q) {
    const q = options.q;
    conditions.push(
      Prisma.sql`(strpos(lower(email), lower(${q})) > 0 OR ${q} IN ("executionId", "operationId", "providerOperationId", "chargeId", "userId"))`
    );
  }
  const [rows, balanceMismatches] = await Promise.all([
    prisma.$queryRaw<LedgerRow[]>`${LEDGER}
      SELECT * FROM ledger WHERE ${Prisma.join(conditions, " AND ")}
      ORDER BY "updatedAt" DESC, "executionId" LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}`,
    // 同时发生的几笔流水时间可能相同或倒序，余额等于最近五笔中的任意一笔都算对上。
    prisma.$queryRaw<BillingReport["balanceMismatches"]>`
      SELECT u.id AS "userId", u.email, u.credits, last.balances[1] AS "balanceAfter"
        FROM "User" u
        JOIN LATERAL (
          SELECT array_agg(t."balanceAfter") AS balances FROM (
            SELECT "balanceAfter" FROM "CreditTransaction"
             WHERE "userId" = u.id ORDER BY "createdAt" DESC LIMIT 5
          ) t
        ) last ON last.balances IS NOT NULL
       WHERE NOT u.credits = ANY(last.balances) LIMIT 50`,
  ]);
  return {
    items: rows.slice(0, PAGE_SIZE).map(toEntry),
    nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
    balanceMismatches,
  };
}

async function readRow(kind: BillingKind, executionId: string) {
  const [row] = await prisma.$queryRaw<
    LedgerRow[]
  >`${LEDGER} SELECT * FROM ledger WHERE kind = ${kind} AND "executionId" = ${executionId}`;
  if (!row) throw new BillingError("没有找到这条执行记录", 404);
  return row;
}

/** 把结果不明的执行标为失败。返回 false 表示状态已被别人改变。 */
async function failUnknown(
  tx: Prisma.TransactionClient,
  row: LedgerRow,
  keep: boolean
): Promise<boolean> {
  const message = keep
    ? "已人工核对：没有生成成片，本次积分不退回。可以重新生成。"
    : "已人工核对：没有生成成片，积分已退回。可以重新生成。";
  if (row.kind === "video") {
    const [candidateId, attempt] = row.executionId.split(":attempt:");
    return (
      (await tx.$executeRaw`UPDATE "VideoBoardCandidate"
        SET status='FAILED', error=${message}, "updatedAt"=now(), charged=${!keep}
        WHERE id=${candidateId} AND "attemptNumber"=${Number(attempt)} AND status='UNKNOWN'`) ===
      1
    );
  }
  if (row.kind === "voice")
    return (
      (await tx.$executeRaw`UPDATE "VideoBoardVoiceJob"
        SET status='FAILED', error=${message}, "updatedAt"=now(), refunded=${keep}
        WHERE id=${row.executionId} AND status='UNKNOWN'`) === 1
    );
  const attempt = await tx.libraryAssetAttempt.findUniqueOrThrow({
    where: { id: row.executionId },
    include: { job: true },
  });
  await lockAssetPlan(tx, attempt.job.userId, attempt.job.planId);
  const changed = await tx.libraryAssetAttempt.updateMany({
    where: {
      id: attempt.id,
      status: { in: ["UNKNOWN", "CONFIRMED_FAILED"] },
    },
    data: { status: "FAILED_SAFE", errorCode: "ADMIN_CONFIRMED_FAILED" },
  });
  if (changed.count !== 1) return false;
  await tx.libraryAssetJob.updateMany({
    where: { id: attempt.jobId, status: { in: ["UNKNOWN", "FAILED_SAFE"] } },
    data: { status: "FAILED_SAFE", error: message },
  });
  await releaseUnknownAssetPlan(tx, attempt.job.planId);
  return true;
}

async function refund(row: LedgerRow) {
  if (!row.chargedAmount || row.refundId) return;
  await refundCredits({
    userId: row.userId,
    amount: row.chargedAmount,
    source: REFUND_SOURCE[row.kind],
    sourceId: row.executionId,
    note: "人工核对后退还：没有生成成片",
  });
  // 标记已退，后台不必再处理一遍；这里失败也只是由后台按同一编号跳过。
  if (row.kind === "video") {
    const [candidateId, attempt] = row.executionId.split(":attempt:");
    await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET charged=false
      WHERE id=${candidateId} AND "attemptNumber"=${Number(attempt)} AND status='FAILED'`;
  } else if (row.kind === "voice")
    await prisma.$executeRaw`UPDATE "VideoBoardVoiceJob" SET refunded=true
      WHERE id=${row.executionId} AND status='FAILED'`;
}

export async function applyBillingAction(
  actor: { id: string; ip?: string },
  action: BillingAction
): Promise<BillingEntry> {
  const row = await readRow(action.kind, action.executionId);

  if (action.action === "requery") {
    if (!toEntry(row).canRequery || !row.projectId)
      throw new BillingError("没有供应商任务编号，或任务已不是结果不明");
    await resumeVideoBoardResult(
      row.userId,
      row.projectId,
      row.executionId.split(":attempt:")[0]
    );
    await writeAuditLog(prisma, {
      actorId: actor.id,
      action: "billing.requery",
      targetType: "credit",
      targetId: action.executionId,
      ip: actor.ip,
    });
    return toEntry(await readRow(action.kind, action.executionId));
  }

  const credits = action.action === "close" ? action.credits : null;
  if (action.action === "close" && row.status !== "UNKNOWN") {
    // 上次已核对但退还中断时，重新提交同一决定只补退还，不会退两次。
    if (
      row.status !== "FAILED" ||
      credits !== "REFUND" ||
      row.credits === "KEEP"
    )
      throw new BillingError("任务已有结果，请刷新后再看");
  }
  await prisma.$transaction(async (tx) => {
    if (action.action === "close" && row.status === "UNKNOWN") {
      if (!(await failUnknown(tx, row, credits === "KEEP")))
        throw new BillingError("任务状态刚刚变化，请刷新后再看");
    }
    const data = {
      providerBill: action.providerBill,
      providerCost: action.providerCost || null,
      note: action.note,
      actorId: actor.id,
      ...(credits && { credits }),
    };
    await tx.billingReview.upsert({
      where: {
        kind_executionId: {
          kind: action.kind,
          executionId: action.executionId,
        },
      },
      create: {
        ...data,
        kind: action.kind,
        executionId: action.executionId,
        userId: row.userId,
      },
      update: data,
    });
    await writeAuditLog(tx, {
      actorId: actor.id,
      action: action.action === "close" ? "billing.close" : "billing.record",
      targetType: "credit",
      targetId: action.executionId,
      before: { status: row.status, providerBill: row.providerBill },
      after: { providerBill: action.providerBill, credits },
      note: action.note,
      ip: actor.ip,
    });
  });
  if (credits === "REFUND") await refund(row);
  return toEntry(await readRow(action.kind, action.executionId));
}
