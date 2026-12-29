import { prisma } from "@/lib/prisma";
import type { BoardCandidateRow } from "../../video-board-generation";

// 每次仅在领取时加短事务锁，模型等待期间释放连接。避免两个槽位同时抢到同一账号。
// 同批同场依序推进，已有原单编号的续查优先于新提交。定向验收仍限定作品。
export async function claimBoardVideo(token: string, projectId?: string) {
  return prisma.$transaction(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('video-board-claim-v2',0))`;
    const [candidate] = await db.$queryRaw<BoardCandidateRow[]>`
      WITH activity AS (
        SELECT g."userId",count(*) FILTER (WHERE c.status='PROCESSING') AS running,
               max(c."updatedAt") AS recent
        FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
        WHERE c.status='PROCESSING' OR (c.status IN ('COMPLETED','UNKNOWN','FAILED') AND c."updatedAt">now()-interval '1 hour')
        GROUP BY g."userId"
      )
      UPDATE "VideoBoardCandidate" SET status='PROCESSING',"leaseToken"=${token},"leaseUntil"=now()+interval '90 seconds',"updatedAt"=now()
      WHERE id=(
        SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
        LEFT JOIN activity a ON a."userId"=g."userId"
        WHERE c.status='QUEUED' AND COALESCE(a.running,0)<2
          AND (${projectId ?? null}::text IS NULL OR g."projectId"=${projectId ?? null})
          AND (c."upstreamTaskId" IS NOT NULL OR NOT EXISTS (
            SELECT 1 FROM "VideoBoardGeneration" prev JOIN "VideoBoardCandidate" first ON first."groupId"=prev.id
            WHERE prev."userId"=g."userId" AND prev."projectId"=g."projectId" AND prev."operationId"=g."operationId"
              AND prev.snapshot->>'sceneQueue'=g.snapshot->>'sceneQueue'
              AND (prev.snapshot->>'queueIndex')::int < (g.snapshot->>'queueIndex')::int
              AND first.status IN ('WAITING','QUEUED','PROCESSING','UNKNOWN')
          ))
        ORDER BY COALESCE(a.running,0),a.recent NULLS FIRST,(c."upstreamTaskId" IS NULL),c."createdAt",c.ordinal,c.id
        FOR UPDATE OF c SKIP LOCKED LIMIT 1
      ) AND status='QUEUED' RETURNING *`;
    return candidate;
  });
}
