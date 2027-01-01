import { prisma } from "@/lib/prisma";

/** 每个资产可用的图：主图优先，没有选定时取最新一张可用的候选。只看当前版本的基础图。 */
export async function usableImages(userId: string, assetIds: string[]) {
  const found = new Map<string, string>();
  if (!assetIds.length) return found;
  const assets = await prisma.libraryAsset.findMany({
    where: { userId, id: { in: assetIds }, deletedAt: null },
    select: { currentRevisionId: true },
  });
  const variants = await prisma.libraryAssetVariant.findMany({
    where: {
      role: "base",
      revisionId: { in: assets.map((a) => a.currentRevisionId) },
    },
    select: {
      assetId: true,
      selectedMediaId: true,
      media: {
        where: { technicalStatus: "valid" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true },
      },
    },
  });
  for (const { assetId, selectedMediaId, media } of variants) {
    const mediaId = selectedMediaId ?? media[0]?.id;
    if (mediaId) found.set(assetId, mediaId);
  }
  return found;
}

/** 清单项里已经有图的，返回清单项编号。 */
export async function imagesMade(
  userId: string,
  items: { id: string; assetId?: string; mediaId?: string }[]
) {
  const usable = await usableImages(
    userId,
    items.flatMap((i) => (i.assetId && !i.mediaId ? [i.assetId] : []))
  );
  return new Set(
    items
      .filter((i) => i.mediaId || (i.assetId && usable.has(i.assetId)))
      .map((i) => i.id)
  );
}
