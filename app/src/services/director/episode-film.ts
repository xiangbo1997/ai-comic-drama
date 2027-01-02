import { prisma } from "@/lib/prisma";

export type EpisodeVideo = {
  /** 用的是哪一版分镜。 */
  board: string;
  projectId: string;
  /** 已经提交过拍摄，或自己传过片段。 */
  started: boolean;
  /** 全部片段拍好以后合成的最新一份成片。 */
  film?: { url?: string; changed: boolean };
};

/**
 * 各集按当前分镜拍到哪里、有没有成片。Agent 做的和作者在视频页、剪辑页自己做的都算（文档 F0.12）。
 * 只导出了一部分片段的不算，那时还有片段没拍。
 */
export async function episodeVideos(
  userId: string,
  boards: string[]
): Promise<Map<string, EpisodeVideo>> {
  if (!boards.length) return new Map();
  const rows = await prisma.$queryRaw<
    {
      board: string;
      projectId: string;
      started: boolean;
      filmId: string | null;
      url: string | null;
      changed: boolean | null;
    }[]
  >`SELECT o.receipt->>'revisionId' AS board,b."projectId",
      cards.shot>0 OR EXISTS(SELECT 1 FROM "VideoBoardGeneration" g
        WHERE g."projectId"=b."projectId") AS started,
      film.id AS "filmId",film.url,film.version IS DISTINCT FROM t.version AS changed
    FROM "VideoBoardOperation" o
    JOIN "VideoBoard" b ON b.id=o."boardId" AND b."userId"=o."userId"
    LEFT JOIN "VideoEditTimeline" t ON t."projectId"=b."projectId"
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE take.at IS NOT NULL OR edit.used)::int AS shot,
        max(take.at) AS at
      FROM jsonb_array_elements(COALESCE(b.document->'cards','[]')) card
      LEFT JOIN LATERAL (
        SELECT min(c."createdAt") AS at FROM "VideoBoardGeneration" g
          JOIN "VideoBoardCandidate" c ON c."groupId"=g.id AND c.status='COMPLETED'
          WHERE g."projectId"=b."projectId" AND g."cardId"=card->>'id'
      ) take ON true
      LEFT JOIN LATERAL (
        SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(t.clips,'[]')) clip
          WHERE clip->>'cardId'=card->>'id') AS used
      ) edit ON true
    ) cards
    LEFT JOIN LATERAL (
      SELECT e.id,e.output->>'videoUrl' AS url,(e.input->>'videoEditVersion')::int AS version
      FROM "GenerationTask" e
      WHERE e."projectId"=b."projectId" AND e.type='EXPORT' AND e.status='COMPLETED'
        AND e.input->>'videoEditScope' IN ('full','timeline')
        AND cards.total>0 AND cards.shot>=cards.total
        AND (cards.at IS NULL OR e."createdAt">cards.at AT TIME ZONE 'UTC')
      ORDER BY e."createdAt" DESC LIMIT 1
    ) film ON true
    WHERE o."userId"=${userId} AND o.action='timed-import'
      AND o.receipt->>'revisionId'=ANY(${boards}::text[])
    ORDER BY o."createdAt"`;
  return new Map(
    rows.map(({ board, projectId, started, filmId, url, changed }) => [
      board,
      {
        board,
        projectId,
        started,
        ...(filmId && {
          film: { ...(url && { url }), changed: !!changed },
        }),
      },
    ])
  );
}
