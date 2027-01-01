import { readCalibration } from "./director/reviewers/calibration";
import { automationEnabled } from "./director-automation";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { stableHash } from "@/lib/stable-hash";
import { prisma } from "@/lib/prisma";
import type {
  DeliveryPlan,
  DeliveryProgress,
  DeliveryReceipt,
} from "@/lib/director-delivery";

export const directorRunId = (
  userId: string,
  projectId: string,
  operationId: string
) => stableHash(["episode-delivery-v1", userId, projectId, operationId]);
export type Run = {
  id: string;
  userId: string;
  projectId: string;
  plan: DeliveryPlan;
  budget: {
    limit: number;
    auto?: boolean;
    base?: number;
    used?: number;
    /** 作者已同意自动扣积分，一路做到成片（文档 F0.3）。 */
    consent?: boolean;
    /** 作者要求接受现有片段，不再重拍。 */
    acceptExisting?: boolean;
    /** 生成失败后最多再试几次，不写就是一次。 */
    retries?: number;
    /** 作者同意换 Muse 账号时的 retries，再次接着做时失效。 */
    switchRetry?: number;
  };
  checkpoint: {
    sequence: number;
    steps: number;
    token?: string;
    leaseUntil?: number;
    wakeAt?: number;
    exportTaskId?: string;
    exportAttempt?: number;
    errors?: number;
    queried?: Record<string, number>;
    /** 审片工具出错时，每段只重新检查一次。 */
    rechecked?: string[];
    /** 固定账号不可用而停下时的 retries，作者说接着做以后才再试。 */
    accountStop?: number;
  };
  results: DeliveryProgress;
  status: string;
  createdAt: Date;
};
type Db = Prisma.TransactionClient;
async function event(
  db: Db,
  id: string,
  sequence: number,
  type: string,
  message: string,
  action?: string
) {
  await db.$executeRaw`INSERT INTO "DirectorEvent"(id,"directorRunId",sequence,type,title,message,"actionTaken") VALUES (${randomUUID()},${id},${sequence},${type}::"DirectorEventType",${message},${message},${action ?? null})`;
}
// 与整批扣款在同一画板锁及事务内写入，进程恰在应答前退出也能凭操作号续查。
export async function createDirectorRun(
  db: Db,
  userId: string,
  projectId: string,
  plan: DeliveryPlan,
  limit: number
) {
  const id = directorRunId(userId, projectId, plan.operationId);
  const message = plan.fullEpisode
    ? "整集已排队，等待片段和审片回执。"
    : "仅跟进本次试拍，不会合成整集。";
  const progress: DeliveryProgress = {
    status: "wait",
    message,
    completed: 0,
    total: plan.cards.length,
    approved: 0,
    limit,
    spent: limit,
  };
  await db.$executeRaw`INSERT INTO "DirectorRun" (id,"userId","projectId",title,mode,stage,status,budget,plan,context,checkpoint,results,"updatedAt")
 VALUES (${id},${userId},${projectId},${"第 " + plan.episode + " 集"} ,'PRODUCE','PRODUCTION','PENDING',${JSON.stringify({ limit })}::jsonb,${JSON.stringify(plan)}::jsonb,'{"kind":"episode-delivery-v1"}','{"sequence":1,"steps":0}',${JSON.stringify(progress)}::jsonb,now())`;
  await event(db, id, 1, "INITIATED", message, "submit");
  return id;
}
export async function claimDirectorRun(id?: string) {
  const now = Date.now();
  const [run] = await prisma.$queryRaw<
    Run[]
  >`UPDATE "DirectorRun" SET status='RUNNING',"startedAt"=COALESCE("startedAt",now()),"updatedAt"=now(),checkpoint=checkpoint || ${JSON.stringify({ token: randomUUID(), leaseUntil: now + 120000 })}::jsonb
 WHERE id=(SELECT id FROM "DirectorRun" WHERE context->>'kind'='episode-delivery-v1'
 AND (${id ?? null}::text IS NULL OR id=${id ?? null}) AND status IN ('PENDING','RUNNING')
 AND COALESCE((checkpoint->>'leaseUntil')::bigint,0)<${now}
 AND COALESCE((checkpoint->>'wakeAt')::bigint,0)<=${now}
 ORDER BY "updatedAt",id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`;
  return run;
}
export async function saveDirectorStep(
  run: Run,
  progress: DeliveryProgress,
  extra: Partial<Run["checkpoint"]> = {}
) {
  const changed = stableHash(progress) !== stableHash(run.results);
  const active = ["wait", "review", "adopt", "export", "unknown"].includes(
    progress.status
  );
  const status = active
    ? "PENDING"
    : progress.status === "done"
      ? "COMPLETED"
      : progress.status === "failed"
        ? "FAILED"
        : "PAUSED";
  const checkpoint = {
    ...run.checkpoint,
    token: undefined,
    leaseUntil: undefined,
    errors: 0,
    ...extra,
    sequence: run.checkpoint.sequence + Number(changed),
    steps: run.checkpoint.steps + Number(changed),
    wakeAt:
      Date.now() +
      (progress.status === "adopt"
        ? 0
        : progress.status === "unknown"
          ? 30000
          : 5000),
  };
  const stage =
    progress.status === "wait"
      ? "PRODUCTION"
      : progress.status === "review"
        ? "REVIEW"
        : "DELIVERY";
  return prisma.$transaction(async (db) => {
    const updated =
      await db.$executeRaw`UPDATE "DirectorRun" SET checkpoint=${JSON.stringify(checkpoint)}::jsonb,results=${JSON.stringify(progress)}::jsonb,status=${status}::"DirectorRunStatus",stage=${stage}::"DirectorStage","updatedAt"=now(),"completedAt"=CASE WHEN ${status} IN ('FAILED','COMPLETED') THEN now() ELSE NULL END WHERE id=${run.id} AND status='RUNNING' AND checkpoint->>'token'=${run.checkpoint.token} AND (checkpoint->>'leaseUntil')::bigint>${Date.now()}`;
    if (updated && changed)
      await event(
        db,
        run.id,
        checkpoint.sequence,
        active
          ? "CHECKPOINT_SAVED"
          : status === "COMPLETED"
            ? "COMPLETED_SUCCESS"
            : status === "FAILED"
              ? "COMPLETED_FAIL"
              : "PAUSED_BY_SYSTEM",
        progress.message,
        progress.status
      );
    return !!updated;
  });
}
export async function readDirectorRuns(userId: string, ids: string[]) {
  if (!ids.length) return [];
  const rows = await prisma.$queryRaw<
    (Run & { events: DeliveryReceipt["events"] })[]
  >`SELECT r.id,r.results,r.status,r.checkpoint,r.budget,r.plan,
 (SELECT jsonb_agg(x ORDER BY x.sequence) FROM (SELECT sequence,message FROM "DirectorEvent" WHERE "directorRunId"=r.id ORDER BY sequence DESC LIMIT 6) x) events
 FROM "DirectorRun" r JOIN "Project" p ON p.id=r."projectId" AND p."userId"=r."userId" WHERE r.id=ANY(${ids}::text[]) AND r."userId"=${userId} AND r.context->>'kind'='episode-delivery-v1'`;
  const eligible = new Set<string>();
  if (automationEnabled()) {
    const calibrated = new Map<string, boolean>();
    for (const r of rows) {
      if (!r.plan.fullEpisode || !r.plan.auditHash || !r.plan.videoIdentity)
        continue;
      const key = r.plan.auditHash + ":" + r.plan.videoIdentity;
      if (!calibrated.has(key))
        calibrated.set(
          key,
          (
            await readCalibration(
              prisma,
              userId,
              r.plan.auditHash,
              r.plan.videoIdentity
            )
          ).ready
        );
      if (calibrated.get(key)) eligible.add(r.id);
    }
  }
  return rows.map(
    (r): DeliveryReceipt => ({
      ...r.results,
      id: r.id,
      automated: !!r.budget.auto && eligible.has(r.id),
      consent: !!r.budget.consent,
      canAuthorize:
        eligible.has(r.id) &&
        !!r.plan.auditHash &&
        r.plan.fullEpisode &&
        !r.budget.auto &&
        !r.budget.consent &&
        ["wait", "review"].includes(r.results.status),
      events: r.events ?? [],
      sequence: r.checkpoint.sequence,
      active: ["PENDING", "RUNNING"].includes(r.status),
    })
  );
}
export async function controlDirectorRun(
  userId: string,
  id: string,
  sequence: number,
  action: "pause" | "resume"
) {
  return prisma.$transaction(async (db) => {
    const [run] = await db.$queryRaw<
      Run[]
    >`SELECT * FROM "DirectorRun" WHERE id=${id} AND "userId"=${userId} AND context->>'kind'='episode-delivery-v1' FOR UPDATE`;
    if (
      !run ||
      run.checkpoint.sequence !== sequence ||
      !!run.results.film ||
      !(
        action === "pause" ? ["PENDING", "RUNNING"] : ["PAUSED", "FAILED"]
      ).includes(run.status)
    )
      return false;
    const pause = action === "pause";
    const message = pause
      ? "已暂停后续采用和合成，已提交的订单继续对账。"
      : "正在核对原任务和当前版本，不会重新拍摄。";
    const cp = {
      ...run.checkpoint,
      token: undefined,
      leaseUntil: undefined,
      wakeAt: 0,
      sequence: sequence + 1,
      errors: 0,
    };
    if (!pause && run.status === "FAILED" && cp.exportTaskId) {
      const failed = await db.generationTask.findFirst({
        where: {
          id: cp.exportTaskId,
          type: "EXPORT",
          projectId: run.projectId,
          status: "FAILED",
        },
      });
      if (failed) {
        cp.exportAttempt = (cp.exportAttempt ?? 0) + 1;
        delete cp.exportTaskId;
      }
    }
    await db.$executeRaw`UPDATE "DirectorRun" SET status=${pause ? "PAUSED" : "PENDING"}::"DirectorRunStatus",checkpoint=${JSON.stringify(cp)}::jsonb,results=${JSON.stringify({ ...run.results, status: pause ? "pause" : "wait", message })}::jsonb,"updatedAt"=now(),"completedAt"=NULL WHERE id=${id}`;
    await event(
      db,
      id,
      cp.sequence,
      pause ? "USER_RESPONSE" : "RESUMED",
      message,
      action
    );
    return true;
  });
}

/** 作者同意后交付自己做到底。extra 是已经在上限里占用、只用于重拍的金额。 */
export async function grantDeliveryConsent(
  userId: string,
  id: string,
  extra = 0
) {
  return prisma.$transaction(async (db) => {
    const [run] = await db.$queryRaw<
      Run[]
    >`SELECT * FROM "DirectorRun" WHERE id=${id} AND "userId"=${userId} AND context->>'kind'='episode-delivery-v1' FOR UPDATE`;
    if (!run || run.budget.consent || run.status === "COMPLETED") return false;
    const base = run.budget.base ?? run.budget.limit;
    const budget = {
      ...run.budget,
      base,
      used: run.budget.used ?? 0,
      limit: Math.max(run.budget.limit, base + extra),
      consent: true,
    };
    // 登记同意之前就失败的，也按同意重新判断能不能自己重试。作者点的暂停不动。
    await db.$executeRaw`UPDATE "DirectorRun" SET budget=${JSON.stringify(budget)}::jsonb,checkpoint=checkpoint-'wakeAt',status=CASE WHEN status='FAILED' THEN 'PENDING' ELSE status END,"updatedAt"=now() WHERE id=${id}`;
    return true;
  });
}

/** 作者在对话里叫停。已提交的订单照常对账，不再自动采用或重拍。 */
export async function revokeDeliveryConsent(
  db: Db,
  userId: string,
  ids: string[]
) {
  await db.$executeRaw`UPDATE "DirectorRun" SET budget=budget-'consent',"updatedAt"=now() WHERE "userId"=${userId} AND context->>'kind'='episode-delivery-v1' AND budget->>'consent'='true' AND id=ANY(${ids}::text[])`;
}

/** 作者在对话里说“接着做”或“接受现有片段”。 */
export async function continueDelivery(
  userId: string,
  id: string,
  acceptExisting: boolean,
  switchAccount = false
) {
  const [run] = await prisma.$queryRaw<
    Run[]
  >`SELECT * FROM "DirectorRun" WHERE id=${id} AND "userId"=${userId} AND context->>'kind'='episode-delivery-v1'`;
  if (!run || run.results.film) return false;
  const active = ["PENDING", "RUNNING"].includes(run.status);
  if (
    !active &&
    !(await controlDirectorRun(userId, id, run.checkpoint.sequence, "resume"))
  )
    return false;
  const retries = (run.budget.retries ?? 1) + 1;
  const change = acceptExisting
    ? { acceptExisting: true }
    : { retries, ...(switchAccount && { switchRetry: retries }) };
  await prisma.$executeRaw`UPDATE "DirectorRun" SET budget=budget || ${JSON.stringify(change)}::jsonb WHERE id=${id}`;
  return true;
}

// 扣款事务提交后，聊天进程可能尚未来得及写最后一条消息。只寻找会话可见的原请求，不按项目猜最近订单。
export async function recoverInterruptedDeliveries(
  userId: string,
  requestIds: string[]
) {
  const operations = requestIds.map((id) => "creation:" + id);
  if (!operations.length) return [];
  return prisma.$queryRaw<
    {
      id: string;
      operationId: string;
      projectId: string;
      episode: number;
      revisionId: string;
    }[]
  >`
 SELECT r.id,r.plan->>'operationId' AS "operationId",r."projectId",(r.plan->>'episode')::int AS episode,r.plan->>'revisionId' AS "revisionId"
 FROM "DirectorRun" r JOIN "Project" p ON p.id=r."projectId" AND p."userId"=r."userId"
 WHERE r."userId"=${userId} AND r.context->>'kind'='episode-delivery-v1' AND r.plan->>'operationId'=ANY(${operations}::text[])`;
}
