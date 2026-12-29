import type { Prisma } from "@prisma/client";

export const requiredDecisions = 60;

export function calibrationSummary(rows: readonly { approved: boolean }[]) {
  let accepted = 0;
  for (const row of rows.slice(0, requiredDecisions)) {
    if (row.approved !== true) break;
    accepted++;
  }
  return {
    accepted,
    required: requiredDecisions,
    ready: accepted === requiredDecisions,
    upper95: accepted ? 1 - Math.pow(0.05, 1 / accepted) : null,
  };
}

// 人工决定落库前即冻结机器的建议。只数同账号、同审查配置、同视频通道的不同原片。
// 按时间倒序遇到一次否决即中断，不能靠反复复审同一条凑足样本。
export async function readCalibration(
  db: Prisma.TransactionClient,
  userId: string,
  auditHash?: string,
  videoIdentity?: string
) {
  if (!auditHash || !videoIdentity) return calibrationSummary([]);
  const rows = await db.$queryRaw<{ approved: boolean }[]>`
    SELECT approved FROM (
      SELECT DISTINCT ON (q."contentHash") q."contentHash",
        q.decision->'approved' = 'true'::jsonb AS approved,
        q.decision->>'decidedAt' AS decided, q.id
      FROM "VideoQualityReview" q
      JOIN "VideoBoardCandidate" c ON c.id=q."targetId" AND c.status='COMPLETED' AND c."contentHash"=q."contentHash"
      JOIN "VideoBoardGeneration" g ON g.id=c."groupId" AND g."projectId"=q."projectId" AND g."userId"=q."userId"
      JOIN "Project" p ON p.id=q."projectId" AND p."userId"=q."userId"
      WHERE q."userId"=${userId} AND q.kind='candidate' AND q.status='completed'
        AND q.decision->>'reviewerId'=q."userId" AND q.decision ? 'decidedAt'
        AND q.report->'wouldApprove'='true'::jsonb
        AND g.snapshot->>'directorAudit'=${auditHash}
        AND g.snapshot->>'configIdentity'=${videoIdentity}
        AND g.snapshot->>'inputHash'=q."inputHash"
      ORDER BY q."contentHash", decided DESC,q.id DESC
    ) ranked ORDER BY decided DESC,id DESC LIMIT ${requiredDecisions}`;
  return calibrationSummary(rows);
}
