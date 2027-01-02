import type { Prisma } from "@prisma/client";
import { videoWorkspaceModules } from "@/lib/video-workspaces";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import { assetVariantScope } from "@/lib/assets/authoring";
import {
  CHARACTER_SHEET_INTENT,
  SERIES_SHEET_SOURCE,
} from "@/lib/assets/character-sheet";
import { lookImageNames } from "@/lib/assets/image-name";
import type { AssetKind, AssetScope } from "@/lib/assets/types";
import type { AssetSetMember } from "@/lib/assets/sets";
import { readAssetVoice } from "@/lib/assets/voice";
import { WritingHttpError } from "./screenplay/errors";

type Db = Prisma.TransactionClient;
export const isGenerationBoard = (id: string) =>
  id.startsWith(videoWorkspaceModules["video-generation"].prefix);

export function linkedBoardAssets(params: unknown): string[] {
  const ids = (params as { assetIds?: unknown } | null)?.assetIds;
  return Array.isArray(ids)
    ? ids.filter((v): v is string => typeof v === "string")
    : [];
}

function scope(
  userId: string,
  projectId: string,
  ids: string[]
): Prisma.LibraryAssetWhereInput {
  return {
    userId,
    deletedAt: null,
    kind: { in: ["character", "location", "prop"] },
    OR: [
      { projectId: null },
      { projectId },
      { id: { in: ids } },
      { instances: { some: { userId, projectId } } },
    ],
  };
}

// 同一用户的其他剧只有显式关联后才可借用。禁止客户端直接指定其他作品的媒体。
export async function assertBoardAssetScope(
  db: Db,
  userId: string,
  projectId: string,
  asset: {
    id: string;
    projectId: string | null;
  },
  linked?: string[]
) {
  if (!asset.projectId || asset.projectId === projectId) return;
  const ids =
    linked ??
    linkedBoardAssets(
      (
        await db.project.findFirst({
          where: { id: projectId, userId },
          select: { generationParams: true },
        })
      )?.generationParams
    );
  if (
    !(await db.libraryAsset.findFirst({
      where: { ...scope(userId, projectId, ids), id: asset.id },
      select: { id: true },
    }))
  )
    throw new WritingHttpError("素材未关联到当前作品，请重新选择。", 403);
}

export async function generationBoardAssets(
  userId: string,
  projectId: string,
  ids: string[],
  db: Db
): Promise<AssetSetMember[]> {
  const assets = await db.libraryAsset.findMany({
    where: scope(userId, projectId, ids),
    select: {
      id: true,
      currentRevisionId: true,
      name: true,
      kind: true,
      voice: true,
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  if (!assets.length) return [];
  const variants = await db.libraryAssetVariant.findMany({
    where: {
      userId,
      revisionId: { in: assets.map((a) => a.currentRevisionId) },
    },
    select: {
      id: true,
      name: true,
      role: true,
      axes: true,
      selectedMediaId: true,
      parentMediaIds: true,
      assetId: true,
      revisionId: true,
      revision: { select: { assetId: true, definition: true } },
    },
    // 和素材页同一个先后，图名的编号才对得上。
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const media = await db.libraryAssetMedia.findMany({
    where: {
      userId,
      technicalStatus: "valid",
      id: { in: variants.flatMap((v) => v.selectedMediaId ?? []) },
    },
    select: {
      id: true,
      name: true,
      variantId: true,
      contentHash: true,
      technicalStatus: true,
      source: true,
      reviews: {
        where: { userId, revokedAt: null },
        select: { contentHash: true, status: true, scope: true },
      },
    },
  });
  const byId = new Map(media.map((m) => [m.id, m]));
  const byAsset = new Map<string, typeof variants>();
  for (const v of variants) {
    if (v.assetId !== v.revision.assetId) continue;
    const list = byAsset.get(v.assetId) ?? [];
    list.push(v);
    byAsset.set(v.assetId, list);
  }
  return assets.map((a) => {
    const current = (byAsset.get(a.id) ?? []).filter(
      (v) => v.revisionId === a.currentRevisionId
    );
    const names = lookImageNames(
      { kind: a.kind as AssetKind, name: a.name },
      current.map((v) => ({ ...v, axes: v.axes as Record<string, unknown> }))
    );
    const approved = current.flatMap((v) => {
      const m = v.selectedMediaId && byId.get(v.selectedMediaId);
      const axes = v.axes as Record<string, unknown>;
      if (
        !m ||
        m.variantId !== v.id ||
        !assetApprovedForScope(
          {
            ...m,
            reviews: m.reviews.map((r) => ({
              ...r,
              scope: r.scope as AssetScope,
            })),
          },
          assetVariantScope({ name: v.name, axes })
        )
      )
        return [];
      if (
        m.source === SERIES_SHEET_SOURCE &&
        (a.kind !== "character" ||
          v.role !== "base" ||
          axes.intent === CHARACTER_SHEET_INTENT)
      )
        return [];
      return [{ v, m, sheet: axes?.intent === CHARACTER_SHEET_INTENT }];
    });
    const bases = approved.filter(
      ({ v, sheet }) => !sheet && v.role === "base"
    );
    const sheets = approved.filter(
      ({ v, sheet }) =>
        sheet &&
        a.kind === "character" &&
        v.role === "derived" &&
        bases.length === 1 &&
        Array.isArray(v.parentMediaIds) &&
        v.parentMediaIds.includes(bases[0].m.id)
    );
    // 与时间分镜交接一致。先核对选定主图，再优先使用唯一的同版四栏定妆图。
    const automatic =
      bases.length === 1 && sheets.length <= 1
        ? (sheets[0] ?? bases[0]).m.id
        : undefined;
    const images: AssetSetMember["images"] = approved.flatMap(
      ({ v, m, sheet }) => {
        // 换装、换角度等从主图画出来的样子，作者可以指定，不自动关联。
        const look =
          v.role === "derived" &&
          Array.isArray(v.parentMediaIds) &&
          v.parentMediaIds.length > 0;
        if (
          sheet
            ? !sheets.some((item) => item.v.id === v.id)
            : v.role !== "base" && !look
        )
          return [];
        return [
          {
            variantId: v.id,
            variantName: v.name,
            title: m.name ?? names.get(v.id),
            mediaId: m.id,
            contentHash: m.contentHash,
            autoBind: m.id === automatic,
            ...((sheet || m.source === SERIES_SHEET_SOURCE) && {
              imageLayout: CHARACTER_SHEET_INTENT,
            }),
          },
        ];
      }
    );
    // 目录只向页面返回画板实际使用的音色字段，不附带资产描述、审核批注或存储路径。
    const voice =
      a.kind === "character"
        ? (readAssetVoice(a.voice) ??
          readAssetVoice(current[0]?.revision.definition))
        : undefined;
    return {
      assetId: a.id,
      revisionId: a.currentRevisionId,
      kind: a.kind as AssetSetMember["kind"],
      name: a.name,
      images,
      definition: voice ? { ...voice } : {},
    };
  });
}
