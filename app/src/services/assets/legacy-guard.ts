import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";
export class AssetLegacyWriteConflict extends Error {
  status = 409;
}

export async function legacySceneHasFrozenAssets(
  userId: string,
  sceneId: string,
  db: Prisma.TransactionClient | PrismaClient = prisma
): Promise<boolean> {
  if (!db.libraryShotPointer) {
    if (process.env.UNIFIED_ASSETS_ENABLED === "true")
      throw new Error("资产数据客户端尚未就绪");
    return false;
  }
  if (
    process.env.UNIFIED_ASSETS_ENABLED !== "true" &&
    typeof db.$queryRaw === "function"
  ) {
    // missing relation会中止PG事务，须在访问新表前安全探测，而不是catch后继续写旧表。
    const rows = await db.$queryRaw<
      Array<{ installed: boolean }>
    >`SELECT to_regclass('"LibraryShotPointer"') IS NOT NULL AS installed`;
    if (!rows?.[0]?.installed) return false;
  }
  const pointer = await db.libraryShotPointer.findFirst({
    where: { sceneId, userId },
  });
  if (!pointer?.currentBindingId) return false;
  const binding = await db.libraryAssetBinding.findFirst({
    where: { id: pointer.currentBindingId, sceneId, userId },
    select: { items: true },
  });
  return Array.isArray(binding?.items) && binding.items.length > 0;
}
export async function lockLegacySceneWriter(
  tx: Prisma.TransactionClient,
  sceneId: string
) {
  if (typeof tx.$executeRaw === "function")
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`library-shot:${sceneId}`},0))`;
  else if (process.env.UNIFIED_ASSETS_ENABLED === "true")
    throw new Error("资产事务尚未就绪");
}
