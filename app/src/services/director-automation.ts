import { readCalibration } from "./director/reviewers/calibration";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { consentVerdict, machineAction } from "@/lib/director-automation";
import type { QualityReview } from "@/lib/video-quality";
import type { Run } from "./director-run-store";
import { randomUUID } from "node:crypto";
import { stableHash } from "@/lib/stable-hash";
export const automationEnabled = () => process.env.DIRECTOR_AUTOMATION === "1";
export type Automation = {
  runId: string;
  token: string;
  cardId: string;
  reviewId: string;
  round: number;
  /** 依据是作者在对话里的同意，不是校准样本。 */
  consent?: true;
};
/** 自动重拍的依据。两种授权各用各的判断，提交时和锁内复查必须一致。 */
export const repairAction = (
  review: Pick<QualityReview, "report" | "decision" | "status">,
  auto: Automation
) => {
  const action = auto.consent
    ? consentVerdict(review)
    : machineAction(review, auto.round);
  return action?.kind === "repair" ? action : undefined;
};
export const repairKey = (runId: string, reviewId: string) =>
  "director-retake-" + stableHash([runId, reviewId]);
export async function authorizeDirector(
  userId: string,
  id: string,
  sequence: number,
  extra: number
) {
  if (!automationEnabled() || !Number.isSafeInteger(extra) || extra < 0)
    return false;
  return prisma.$transaction(async (db) => {
    const [run] = await db.$queryRaw<
      Run[]
    >`SELECT * FROM "DirectorRun" WHERE id=${id} AND "userId"=${userId} AND context->>'kind'='episode-delivery-v1' AND status IN ('PENDING','RUNNING') FOR UPDATE`;
    if (
      !run ||
      run.checkpoint.sequence !== sequence ||
      run.budget.auto ||
      !run.plan.auditHash ||
      !run.plan.fullEpisode ||
      !["wait", "review"].includes(run.results.status) ||
      !Number.isSafeInteger(run.budget.limit) ||
      !Number.isSafeInteger(run.budget.limit + extra) ||
      extra > run.budget.limit * 2 ||
      !(
        await readCalibration(
          db,
          userId,
          run.plan.auditHash,
          run.plan.videoIdentity
        )
      ).ready
    )
      return false;
    const limit = run.budget.limit + extra;
    const message =
      `已授权按看片证据采用，整集总上限 ${limit} 积分。` +
      (extra ? "单段最多定向重拍两次。" : "未授权付费重拍。");
    const budget = { limit, base: run.budget.limit, auto: true, used: 0 };
    const checkpoint = {
      ...run.checkpoint,
      sequence: sequence + 1,
      token: undefined,
      leaseUntil: 0,
      wakeAt: 0,
    };
    await db.$executeRaw`UPDATE "DirectorRun" SET status='PENDING',budget=${JSON.stringify(budget)}::jsonb,checkpoint=${JSON.stringify(checkpoint)}::jsonb,results=${JSON.stringify({ ...run.results, limit, message })}::jsonb,"updatedAt"=now() WHERE id=${id}`;
    await db.$executeRaw`INSERT INTO "DirectorEvent"(id,"directorRunId",sequence,type,title,message,context) VALUES (${randomUUID()},${id},${sequence + 1},'APPROVED','作者授权',${message},${JSON.stringify({ limit, quoteHash: run.plan.quoteHash, extra })}::jsonb)`;
    return true;
  });
}
// 扣款和更新单段指向必须与新候选落在同一事务。失败、换版或作者暂停都会回滚。
export async function reserveRepair(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  auto: Automation,
  cost: number,
  oldOperation: string,
  originalId: string
) {
  const [run] = await db.$queryRaw<
    Run[]
  >`SELECT * FROM "DirectorRun" WHERE id=${auto.runId} AND "userId"=${userId} AND "projectId"=${projectId} AND status='RUNNING' AND checkpoint->>'token'=${auto.token} AND (checkpoint->>'leaseUntil')::bigint>${Date.now()} FOR UPDATE`;
  const card = run?.plan.cards.find((c) => c.id === auto.cardId);
  if (
    !run ||
    (auto.consent
      ? !run.budget.consent || auto.round > (run.budget.retries ?? 1)
      : !automationEnabled() || !run.budget.auto || !run.plan.fullEpisode) ||
    !card ||
    (card.operationId ?? run.plan.operationId) !== oldOperation ||
    auto.round !== (card.round ?? 0) + 1 ||
    auto.round > 2 ||
    !Number.isSafeInteger(cost) ||
    cost <= 0 ||
    run.budget.base === undefined ||
    run.budget.used === undefined ||
    ![run.budget.used, run.budget.limit, run.budget.base].every(
      (n) => Number.isSafeInteger(n) && n >= 0
    ) ||
    run.budget.base + run.budget.used + cost > run.budget.limit ||
    (!auto.consent &&
      !(
        await readCalibration(
          db,
          userId,
          run.plan.auditHash,
          run.plan.videoIdentity
        )
      ).ready)
  )
    throw Error("请核对自动重拍授权和预算");
  const conflict = await db.$queryRaw<
    { id: string }[]
  >`SELECT c.id FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id WHERE g."projectId"=${projectId} AND g."userId"=${userId} AND (c.status='UNKNOWN' OR (g."cardId"=${auto.cardId} AND c."createdAt">(SELECT "createdAt" FROM "VideoBoardCandidate" WHERE id=${originalId}))) LIMIT 1`;
  const timeline = await db.videoEditTimeline.findUnique({
    where: { projectId },
    select: { clips: true },
  });
  if (
    conflict.length ||
    (timeline && Array.isArray(timeline.clips) && timeline.clips.length)
  )
    throw Error("请核对原任务和剪辑");
  card.round = auto.round;
  card.operationId = repairKey(run.id, auto.reviewId);
  run.budget.used += cost;
  await db.$executeRaw`UPDATE "DirectorRun" SET plan=${JSON.stringify(run.plan)}::jsonb,budget=${JSON.stringify(run.budget)}::jsonb WHERE id=${run.id}`;
}
export async function authorizedMachineReview(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  review: QualityReview,
  runId?: string
) {
  if (
    !automationEnabled() ||
    !review.report?.wouldApprove ||
    review.decision ||
    machineAction(review)?.kind !== "approve"
  )
    return false;
  const [row] = await db.$queryRaw<
    { audit: string; video: string }[]
  >`SELECT r.plan->>'auditHash' AS audit,r.plan->>'videoIdentity' AS video FROM "DirectorRun" r JOIN "VideoBoardGeneration" g ON g."projectId"=r."projectId" AND g."userId"=r."userId" JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
 WHERE r."userId"=${userId} AND r."projectId"=${projectId} AND r.context->>'kind'='episode-delivery-v1' AND r.budget->>'auto'='true' AND r.plan->>'fullEpisode'='true'
 AND r.plan->>'videoIdentity'=g.snapshot->>'configIdentity' AND r.plan->>'auditHash'=g.snapshot->>'directorAudit' AND c.id=${review.targetId} AND c."contentHash"=${review.contentHash} AND g.snapshot->>'inputHash'=${review.inputHash}
 AND EXISTS(SELECT 1 FROM jsonb_array_elements(r.plan->'cards') item WHERE item->>'id'=g."cardId" AND COALESCE(item->>'operationId',r.plan->>'operationId')=g."operationId" AND item->>'version'=g."cardVersion"::text)
 AND ((${runId ?? null}::text IS NOT NULL AND r.id=${runId ?? null} AND r.status='RUNNING') OR (${runId ?? null}::text IS NULL AND EXISTS(SELECT 1 FROM "VideoBoardAdoption" a WHERE a."projectId"=r."projectId" AND a."userId"=r."userId" AND a.receipt->>'directorRunId'=r.id AND a.receipt->>'reviewId'=${review.id}))) LIMIT 1`;
  return (
    !!row && (await readCalibration(db, userId, row.audit, row.video)).ready
  );
}
