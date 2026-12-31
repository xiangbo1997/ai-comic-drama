import type { Prisma } from "@prisma/client";

// 原生规划和导入作品的编号格式不同，按本人的当前分集表解析，不猜测前缀。
export async function writingEpisodeKeys(
  db: Pick<Prisma.TransactionClient, "writingUnit">,
  userId: string,
  workspaceId: string,
  episodes: number[]
) {
  const units = await db.writingUnit.findMany({
    where: {
      workspaceId,
      workspace: { userId, deletedAt: null },
      unitType: "episode",
      order: { in: episodes },
    },
    select: { order: true, key: true },
  });
  return new Map(units.map((u) => [u.order, u.key]));
}

export async function requireWritingEpisodeKey(
  db: Pick<Prisma.TransactionClient, "writingUnit">,
  userId: string,
  workspaceId: string,
  episode: number
) {
  const key = (
    await writingEpisodeKeys(db, userId, workspaceId, [episode])
  ).get(episode);
  if (!key) throw Error(`第 ${episode} 集尚未保存，请先核对本集正文。`);
  return key;
}
