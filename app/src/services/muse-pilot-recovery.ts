import type { Prisma } from "@prisma/client";
import { stableHash } from "@/lib/stable-hash";
import { chargeCredits } from "@/lib/credits";
import { WritingHttpError } from "./screenplay/errors";

type Attempt = {
  id: string;
  cardId: string;
  operationId: string;
  status: string;
  attemptNumber: number;
  error: string | null;
  charged: boolean;
  sent: boolean;
  settled: boolean;
  cost: number;
  snapshot: {
    inputHash: string;
    configIdentity: string;
    submissionPrompt?: string;
    museRequestSeconds?: number;
    boardVersion: number;
    protocol: string;
    pilotEvidence?: unknown;
    waitingForCardId?: string;
    parentResultId?: string;
    card: {
      shotSources?: Array<{
        shotId: string;
        episodeId: string;
        sceneId: string;
      }>;
    };
  };
};

// 只接受能确定发生在发单前的失败。没有上游编号本身不足以证明没有下单。
export const pilotCancelled =
  "作者已在创作会话要求停止，本段在提交 Muse 前取消。";
const localErrors = new Set([
  "导演状态或参考图已变化，请重新应用 Muse 编排后核对。",
  "生成输入与已保存的图片用途或顺序不一致，请核对后重新生成",
]);

export async function readPilotFailure(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string
) {
  const rows = await db.$queryRaw<Attempt[]>`
    SELECT g."operationId",g."cardId",g.snapshot,c.id,c.status,c.error,c."attemptNumber",c.charged,c.cost,
      (c."upstreamTaskId" IS NOT NULL OR c."outputKey" IS NOT NULL) AS sent,
      (SELECT count(*)=2 AND count(*) FILTER (WHERE t.type='REFUND' AND t.delta=c.cost)=1
         AND count(*) FILTER (WHERE t.type='GENERATE_VIDEO' AND t.delta=-c.cost)=1
       FROM "CreditTransaction" t WHERE t."userId"=g."userId" AND t.source='video-board'
         AND t."sourceId"=c.id||':attempt:'||c."attemptNumber"::text) AS settled
    FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
    WHERE g."userId"=${userId} AND g."projectId"=${projectId} ORDER BY c.id LIMIT 10`;
  if (
    !rows.length ||
    rows.length > 9 ||
    new Set(rows.map((r) => r.cardId)).size !== rows.length ||
    rows.some(
      (r) =>
        r.operationId !== rows[0].operationId ||
        !r.operationId.startsWith("creation:") ||
        r.snapshot.protocol !== "muse2api" ||
        !r.snapshot.pilotEvidence ||
        r.snapshot.parentResultId ||
        r.snapshot.waitingForCardId ||
        r.status !== "FAILED"
    )
  )
    return;
  const shots = rows
    .flatMap((r) => r.snapshot.card.shotSources ?? [])
    .sort((a, b) => a.shotId.localeCompare(b.shotId));
  if (
    shots.length !== 9 ||
    shots.some(
      (s, i) =>
        s.episodeId !== "1" ||
        s.sceneId !== "1-1" ||
        s.shotId !== "1-1/S" + (i + 1)
    )
  )
    return;
  const refunded = rows.every((r) => !r.charged && r.settled);
  const total = rows.reduce((sum, r) => sum + r.cost, 0);
  const cancelled = rows.filter(
    (r) => !r.sent && r.error === pilotCancelled
  ).length;
  if (cancelled)
    return {
      rows,
      key: undefined,
      stopped: true,
      text:
        `第 1 集 1-1 视频生成已停止。${cancelled} 段在提交 Muse 前取消，` +
        (cancelled < rows.length
          ? `其余 ${rows.length - cancelled} 段失败，`
          : "") +
        "没有生成视频。" +
        (refunded
          ? `已退回 ${total} 积分，本次消耗 0 积分。`
          : "退款尚未核实，请稍后查询原任务。"),
    };
  if (rows.some((r) => r.sent || !localErrors.has(r.error ?? ""))) return;
  return {
    rows,
    stopped: false,
    key: refunded ? stableHash(rows) : undefined,
    text:
      `第 1 集 1-1 的 ${rows.length} 段均在提交 Muse 前失败。后台复核的提示词或参考图与保存的版本不一致，没有生成视频。` +
      (refunded
        ? `已退回 ${total} 积分，本次消耗 0 积分。可以在这里重新核价，确认费用后才会重试。`
        : "退款尚未核实，请稍后查询原任务。"),
  };
}

// 调用方已锁定画板并重新完成预算、剧本、模型、提示词和素材核验。整批同一事务，任一段变化全部回滚。
export async function requeuePilot(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  operationId: string,
  key: string,
  prepared: readonly {
    card: { id: string };
    cost: number;
    snapshot: Pick<
      Attempt["snapshot"],
      | "inputHash"
      | "configIdentity"
      | "submissionPrompt"
      | "boardVersion"
      | "museRequestSeconds"
    >;
  }[]
) {
  const failure = await readPilotFailure(db, userId, projectId);
  const changed = () =>
    new WritingHttpError("原任务、素材或费用已变化，请重新核价。", 409);
  if (
    !failure?.key ||
    key !== failure.key ||
    failure.rows.length !== prepared.length
  )
    throw changed();
  for (const row of failure.rows) {
    const current = prepared.find((p) => p.card.id === row.cardId);
    const old = row.snapshot;
    if (
      !current ||
      current.cost !== row.cost ||
      current.snapshot.inputHash !== old.inputHash ||
      current.snapshot.configIdentity !== old.configIdentity ||
      current.snapshot.submissionPrompt !== old.submissionPrompt ||
      current.snapshot.museRequestSeconds !== old.museRequestSeconds ||
      current.snapshot.boardVersion !== old.boardVersion
    )
      throw changed();
  }
  for (const row of failure.rows) {
    const next = row.attemptNumber + 1;
    const saved =
      await db.$executeRaw`INSERT INTO "VideoBoardAttempt" ("candidateId","attemptNumber",snapshot)
      SELECT id,"attemptNumber",to_jsonb(c) FROM "VideoBoardCandidate" c
      WHERE id=${row.id} AND "attemptNumber"=${row.attemptNumber} AND status='FAILED' AND NOT charged
      ON CONFLICT DO NOTHING`;
    if (saved !== 1) throw changed();
    const updated =
      await db.$executeRaw`UPDATE "VideoBoardCandidate" SET status='QUEUED', "attemptNumber"=${next},charged=true,error=NULL,"updatedAt"=now()
      WHERE id=${row.id} AND status='FAILED' AND NOT charged AND "attemptNumber"=${row.attemptNumber} AND "upstreamTaskId" IS NULL AND "outputKey" IS NULL`;
    if (updated !== 1) throw changed();
    await db.$executeRaw`INSERT INTO "VideoBoardRetry" ("candidateId","operationId","attemptNumber") VALUES (${row.id},${operationId},${next})`;
    await chargeCredits(db, {
      userId,
      amount: row.cost,
      type: "GENERATE_VIDEO",
      source: "video-board",
      sourceId: row.id + ":attempt:" + next,
    });
  }
}
