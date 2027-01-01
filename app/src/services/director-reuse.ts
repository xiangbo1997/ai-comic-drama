import type { Prisma } from "@prisma/client";
import { selectSample } from "@/lib/director-sample";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  isMuseV2PilotCard,
  museV2PilotScope,
} from "@/lib/muse-v2-card-adapter";
import { videoBoardCardInputHash } from "./video-board-store";

const RETAKE = "director-retake-";
export type Reuse = {
  id: string;
  version: number;
  operationId: string;
  resultId: string;
  reviewId: string;
  reused: true;
};
// 只接续同版、同一订单、整场已确认的首场。多候选或其他订单需要先由作者决定，
// 同一订单里由导演自动重拍的那一段，以重拍的一版为准。
export async function readApprovedPilot(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  version: number,
  cards: VideoBoardCard[]
): Promise<Reuse[] | undefined> {
  if (cards.length < 2) return;
  const all = await db.$queryRaw<
    (Reuse & {
      snapshot: {
        card: VideoBoardCard;
        sampleScene?: string;
        preparation?: { baseCardHash: string };
        repair?: { originalId: string; baseCardHash: string };
      };
      ok: boolean;
    })[]
  >`
 SELECT g."operationId",g."cardId" id,g."cardVersion" version,c.id "resultId",q.id "reviewId",g.snapshot,
 (c.status='COMPLETED' AND q.status='completed' AND q.decision->>'approved'='true' AND q."contentHash"=c."contentHash" AND q."inputHash"=g.snapshot->>'inputHash' AND (g.snapshot->>'boardVersion')::int=${version} AND g.snapshot->>'soundStrategy'='native') ok
 FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
 LEFT JOIN LATERAL (SELECT * FROM "VideoQualityReview" v WHERE v."projectId"=g."projectId" AND v."userId"=g."userId" AND v."targetId"=c.id AND v.kind='candidate' ORDER BY v."createdAt" DESC,v.id DESC LIMIT 1) q ON true
 WHERE g."projectId"=${projectId} AND g."userId"=${userId}`;
  const retakes = all.filter((r) => r.operationId.startsWith(RETAKE));
  const replaced = new Set(retakes.map((r) => r.snapshot.repair?.originalId));
  const rows = all.filter((r) => !replaced.has(r.resultId));
  const scene = rows[0]?.snapshot.sampleScene;
  if (rows.some((r) => r.snapshot.sampleScene !== scene)) return;
  if (scene && selectSample(cards)?.scene !== scene) return;
  const pilot = scene
    ? cards.filter((c) => c.shotSources?.[0]?.sceneId === scene)
    : museV2PilotScope(cards) === "complete"
      ? cards.filter(isMuseV2PilotCard)
      : [];
  if (
    !pilot.length ||
    pilot.length === cards.length ||
    rows.length !== pilot.length ||
    new Set(all.flatMap((r) => (retakes.includes(r) ? [] : [r.operationId])))
      .size !== 1 ||
    rows.some((r) => !r.ok)
  )
    return;
  const result: Reuse[] = [];
  for (const c of pilot) {
    const row = rows.find((r) => r.id === c.id && r.version === c.version);
    if (
      !row ||
      (row.snapshot.repair?.baseCardHash ??
        row.snapshot.preparation?.baseCardHash ??
        videoBoardCardInputHash(row.snapshot.card)) !==
        videoBoardCardInputHash(c)
    )
      return;
    result.push({
      id: c.id,
      version: row.version,
      operationId: row.operationId,
      resultId: row.resultId,
      reviewId: row.reviewId,
      reused: true,
    });
  }
  return result;
}
