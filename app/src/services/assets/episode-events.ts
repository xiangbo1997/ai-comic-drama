import { stableHash } from "@/lib/stable-hash";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import type { Prisma } from "@prisma/client";
type Db = Prisma.TransactionClient;
export const episodeEventPrefix = "episode-list-event-";
export type EpisodeEvent = {
  userId: string;
  workspaceId: string;
  episode: number;
  revisionId: string;
  boardId?: string;
  manual?: boolean;
  /** 上次返回的内容不能用，重新整理一次。 */
  retry?: boolean;
};
export async function queueEpisodeEvent(db: Db, input: EpisodeEvent) {
  await db.generationTask.createMany({
    skipDuplicates: true,
    data: [
      {
        id: episodeEventPrefix + stableHash(input),
        type: "SCRIPT_PARSE",
        input: { ...input, kind: "episode_asset_event" },
      },
    ],
  });
}
export async function boardSaved(
  db: Db,
  userId: string,
  row: { id: string; scope: string; document: Prisma.JsonValue }
) {
  if (!row.scope.startsWith("standalone:script-")) return;
  const doc = timedDocumentSchema.safeParse(row.document).data;
  if (!doc?.screenplay || !doc.boards.length) return;
  const { workspaceId, revisionId } = doc.screenplay;
  for (const board of doc.boards)
    await queueEpisodeEvent(db, {
      userId,
      workspaceId,
      revisionId,
      boardId: row.id,
      episode: Number(board.episodeId),
    });
}
