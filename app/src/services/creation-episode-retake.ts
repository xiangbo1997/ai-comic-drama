import type { Prisma } from "@prisma/client";
import { stableHash } from "@/lib/stable-hash";
import type { TimedDocument } from "@/lib/timed-storyboard";
import type { VideoBoardDocument } from "@/lib/video-board";
import { storyboardVideoCards } from "@/lib/video-board-file";
import {
  CREATION_PICTURE_ONLY,
  confirmedCreation,
} from "./creation-picture-only";
import {
  episodeVideoCards,
  upgradeSilentCard,
} from "./creation-episode-direction";
import {
  createVideoBoardCardPreflight,
  requireVideoBoardCardPreflight,
} from "./video-board-card-preflight";
import { withEpisodeMentions } from "./episode-shot-mentions";
import { validateVideoBoardReferences } from "./video-board-store";
import { prisma } from "@/lib/prisma";

export type EpisodeRetake = {
  batch: string;
  document: VideoBoardDocument;
};

// 核价和扣费前分别核对旧版 Agent 的同一笔已完成订单。已采用、人工处理或仍在执行的候选一律不覆盖。
export async function silentBatch(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  board: VideoBoardDocument,
  version: number
) {
  const rows = await db.$queryRaw<
    {
      id: string;
      cardId: string;
      cardVersion: number;
      operationId: string;
      eligible: boolean;
      review: string;
      originalCard?: unknown;
    }[]
  >`
 SELECT c.id,g."cardId",g."cardVersion",g."operationId",q.id AS review,
 CASE WHEN g.snapshot->>'boardVersion'<>${String(version)} THEN g.snapshot->'card' END AS "originalCard",
 (g.snapshot->>'soundStrategy'='picture-only' AND (g.snapshot->>'boardVersion'=${String(version)} OR g.snapshot->'card' IS NOT NULL)
   AND c.status='COMPLETED' AND c.charged AND c."attemptNumber"=1
   AND q.status='completed' AND q."contentHash"=c."contentHash" AND q."inputHash"=g.snapshot->>'inputHash'
   AND NOT EXISTS (SELECT 1 FROM "VideoQualityReview" v WHERE v."targetId"=c.id AND v.kind='candidate' AND v.decision IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM "VideoBoardAdoption" a WHERE a."projectId"=g."projectId")
   AND NOT EXISTS (SELECT 1 FROM "VideoBoardVoiceJob" v WHERE v."projectId"=g."projectId")
   AND ${confirmedCreation()}) AS eligible
 FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
 LEFT JOIN LATERAL (SELECT * FROM "VideoQualityReview" q WHERE q."targetId"=c.id AND q."userId"=g."userId"
 AND q."projectId"=g."projectId" AND q.kind='candidate' ORDER BY q."createdAt" DESC,q.id DESC LIMIT 1) q ON true
 WHERE g."projectId"=${projectId} AND g."userId"=${userId} ORDER BY g."cardId",c.id`;
  if (
    rows.length !== board.cards.length ||
    new Set(rows.map((r) => r.operationId)).size !== 1 ||
    !board.cards.every(
      (card) =>
        card.prompt.endsWith("\n" + CREATION_PICTURE_ONLY) &&
        rows.some(
          (r) =>
            r.eligible &&
            r.cardId === card.id &&
            (r.originalCard
              ? stableHash(r.originalCard) ===
                  stableHash({
                    ...card,
                    muse: undefined,
                    version: r.cardVersion,
                  }) && board.cards.some((c) => !!c.muse)
              : r.cardVersion === card.version)
        )
    )
  )
    return;
  // 允许在原画板上只增设已授权的 Muse 附件。所有旧输入必须逐卡相同，修改后单独绑定新报价。
  return stableHash(
    rows.map(({ originalCard, ...row }) =>
      originalCard ? { ...row, originalCard } : row
    )
  );
}

export async function quoteNativeRetake(
  userId: string,
  projectId: string,
  workspace: { version: number; document: VideoBoardDocument },
  doc: TimedDocument,
  style: string,
  voiceAges: ReadonlyMap<string, string>
) {
  const { document: board, version } = workspace;
  const batch = await silentBatch(prisma, userId, projectId, board, version);
  if (!batch || board.defaults.videoConfigId) return;
  const originals = storyboardVideoCards(doc, board.defaults);
  const native = episodeVideoCards(doc, board.defaults, style, voiceAges);
  if (originals.length !== board.cards.length) return;
  const segments = doc.boards.flatMap((b) =>
    b.scenes.flatMap((s) => s.segments)
  );
  const cards = [];
  let budget = 0;
  for (const [i, old] of board.cards.entries()) {
    const card = upgradeSilentCard(old, originals[i], native[i]);
    if (!card || card.videoConfigId || (card.candidateCount ?? 1) !== 1) return;
    cards.push(withEpisodeMentions(card, segments[i].shots));
  }
  const inspect = createVideoBoardCardPreflight(
    userId,
    cards,
    undefined,
    projectId
  );
  for (const card of cards) {
    const { cost } = requireVideoBoardCardPreflight(await inspect(card));
    budget += cost;
  }
  const document = { ...board, cards };
  await validateVideoBoardReferences(userId, projectId, document, prisma, true);
  return { budget, revision: { batch, document } };
}
