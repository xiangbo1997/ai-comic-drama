import { assetVariantScope } from "@/lib/assets/authoring";
import {
  CHARACTER_SHEET_INTENT,
  SERIES_SHEET_SOURCE,
} from "@/lib/assets/character-sheet";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import { propContinuity } from "@/lib/assets/prop-continuity";
import {
  mergeContinuityProps,
  mentionedProductionProps,
  productionShotEvidence,
  uniqueProductionShots,
} from "@/lib/assets/production-shot-evidence";
import type { AssetScope } from "@/lib/assets/types";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Prop = { id: string; name: string };
type PropReference = {
  assetId: string;
  revisionId: string;
  variantId: string;
  mediaId: string;
  contentHash: string;
  name: string;
};

function propEvidence<T extends Prop>(
  props: T[],
  scene: Parameters<typeof productionShotEvidence>[0] & { projectId?: string }
) {
  const shot = productionShotEvidence(scene);
  return {
    ...shot,
    episodeId: scene.projectId,
    matches: mentionedProductionProps(props, shot.text),
  };
}

// 只按各道具命中的短句分配优先级。「车钥匙特写，钥匙落地」不能把特写借给短名。
function priorityProps(
  props: Prop[],
  shots: ReturnType<typeof propEvidence>[]
) {
  return props
    .flatMap((prop) => {
      const evidence = shots.flatMap(({ matches, important, episodeId }) => {
        const match = matches.get(prop.id);
        return match ? [{ text: match.text, important, episodeId }] : [];
      });
      const { priority, count } = propContinuity(prop.name, evidence);
      return priority ? [{ prop, priority, count }] : [];
    })
    .sort((a, b) => b.priority - a.priority || b.count - a.count)
    .map(({ prop }) => prop);
}

// 只统计本轮全剧实际使用的制作副本，不把同镜多次提及、原项目和旧副本当成跨镜复现。
export async function planSeriesProps(
  userId: string,
  projectIds: string[],
  assetIds: string[]
) {
  if (!assetIds.length || !projectIds.length) return [];
  const assets = await prisma.libraryAsset.findMany({
    where: {
      id: { in: assetIds },
      userId,
      projectId: null,
      kind: "prop",
      deletedAt: null,
    },
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  if (!assets.length) return [];
  const scenes = await prisma.scene.findMany({
    where: { projectId: { in: projectIds }, project: { userId } },
    orderBy: { order: "asc" },
    select: {
      projectId: true,
      shotType: true,
      description: true,
      actionBeat: true,
    },
  });
  const unique = uniqueProductionShots(scenes);
  const canonical = mergeContinuityProps(
    assets.map((asset) => ({ ...asset, kind: "prop" })),
    unique.map(productionShotEvidence)
  );
  const shots = unique.map((scene) => propEvidence(canonical, scene));
  return priorityProps(canonical, shots).map((asset) => asset.id);
}

export async function seriesPropReferences(
  userId: string,
  assetIds: string[],
  visual: string,
  priorityIds?: string[],
  shotType?: string | null
): Promise<PropReference[]> {
  if (
    !userId ||
    !assetIds?.length ||
    !visual?.trim() ||
    priorityIds?.length === 0
  )
    return [];
  const shot = productionShotEvidence({ description: visual, shotType });
  if (!shot.text) return [];
  const props = await matchedPropAssets(
    userId,
    assetIds,
    shot.text,
    priorityIds
  );
  return approvedPropImages(userId, props, prisma);
}

/**
 * 返回本镜实际提及、且通过消歧和全剧道具优先级筛选的候选道具。
 * 生成视频前会用它检查是否有关键道具没有已审核主图，避免静默丢失一致性。
 */
async function matchedPropAssets(
  userId: string,
  assetIds: string[],
  visual: string,
  priorityIds?: string[]
) {
  const owned = { userId, projectId: null, kind: "prop", deletedAt: null };
  const assets = await prisma.libraryAsset.findMany({
    where: { id: { in: assetIds }, ...owned },
    select: { id: true, name: true, currentRevisionId: true },
  });
  // 优先级只在消歧之后应用，低优先级长名也必须挡住短名。
  const matches = mentionedProductionProps(assets, visual, priorityIds);
  const visible = [...matches.values()].map(({ asset }) => asset);
  const props = priorityIds
    ? priorityIds.flatMap((id) => visible.filter((prop) => prop.id === id))
    : visible;
  if (priorityIds && props.length > 1) {
    const shot = productionShotEvidence({ description: visual });
    const focus = priorityProps(props, [
      { ...shot, matches, episodeId: undefined },
    ]);
    const ranks = new Map(focus.map(({ id }, i) => [id, i]));
    props.sort(
      (a, b) =>
        (ranks.get(a.id) ?? focus.length) - (ranks.get(b.id) ?? focus.length)
    );
  }
  return props;
}

/**
 * 只返回本镜真正命中的关键道具中没有可用已审核主图的部分。
 * 普通背景陈设不会因为缺图阻断制作。
 */
export async function missingSeriesPropReferences(
  userId: string,
  assetIds: string[],
  visual: string,
  priorityIds?: string[],
  shotType?: string | null
) {
  if (
    !userId ||
    !assetIds?.length ||
    !visual?.trim() ||
    priorityIds?.length === 0
  )
    return [];
  const shot = productionShotEvidence({ description: visual, shotType });
  if (!shot.text) return [];
  const props = await matchedPropAssets(
    userId,
    assetIds,
    shot.text,
    priorityIds
  );
  if (!props.length) return [];
  const approved = new Set(
    (await approvedPropImages(userId, props, prisma)).map((p) => p.assetId)
  );
  return props
    .filter((prop) => !approved.has(prop.id))
    .map(({ id, name }) => ({ id, name }));
}

// 报价页和逐镜生成共用同一条审核链。计划里出现道具名称，不代表该道具已有可用图片。
export async function missingSeriesPropImages(
  userId: string,
  ids: string[],
  db: Prisma.TransactionClient = prisma
) {
  if (!ids.length) return [];
  const props = await db.libraryAsset.findMany({
    where: {
      userId,
      projectId: null,
      kind: "prop",
      deletedAt: null,
      id: { in: ids },
    },
    select: { id: true, name: true, currentRevisionId: true },
    orderBy: { name: "asc" },
  });
  const approved = new Set(
    (await approvedPropImages(userId, props, db)).map((p) => p.assetId)
  );
  return props
    .filter((p) => !approved.has(p.id))
    .map(({ id, name }) => ({ id, name }));
}

async function approvedPropImages(
  userId: string,
  props: (Prop & { currentRevisionId: string })[],
  db: Prisma.TransactionClient
): Promise<PropReference[]> {
  if (!props.length) return [];
  const owned = { userId, projectId: null, kind: "prop", deletedAt: null };
  const variants = await db.libraryAssetVariant.findMany({
    where: {
      userId,
      role: "base",
      selectedMediaId: { not: null },
      revisionId: { in: props.map((item) => item.currentRevisionId) },
      assetId: { in: props.map((item) => item.id) },
    },
    select: {
      id: true,
      userId: true,
      assetId: true,
      revisionId: true,
      role: true,
      name: true,
      axes: true,
      selectedMediaId: true,
    },
  });
  const selected = props.flatMap((asset) => {
    const bases = variants.filter(
      (variant) =>
        variant.userId === userId &&
        variant.assetId === asset.id &&
        variant.revisionId === asset.currentRevisionId &&
        variant.role === "base" &&
        variant.selectedMediaId
    );
    const [variant] = bases;
    return bases.length === 1 && variant.selectedMediaId
      ? [{ asset, variant, mediaId: variant.selectedMediaId }]
      : [];
  });
  if (!selected.length) return [];

  const media = await db.libraryAssetMedia.findMany({
    where: {
      userId,
      // 主图可能在前两次读取后被替换，取审核证据时复核完整的版本链。
      OR: selected.map(({ asset, variant, mediaId }) => ({
        id: mediaId,
        variant: {
          id: variant.id,
          userId,
          role: "base",
          assetId: asset.id,
          selectedMediaId: mediaId,
          revision: {
            id: asset.currentRevisionId,
            asset: {
              ...owned,
              id: asset.id,
              name: asset.name,
              currentRevisionId: asset.currentRevisionId,
            },
          },
        },
      })),
    },
    select: {
      id: true,
      userId: true,
      variantId: true,
      contentHash: true,
      technicalStatus: true,
      source: true,
      reviews: {
        where: { userId },
        select: {
          userId: true,
          contentHash: true,
          status: true,
          scope: true,
          revokedAt: true,
        },
      },
    },
  });
  return selected.flatMap(({ asset, variant }) => {
    const image = media.find(
      (item) =>
        item.id === variant.selectedMediaId &&
        item.userId === userId &&
        item.variantId === variant.id
    );
    const axes = variant.axes as Record<string, unknown> | null;
    if (
      !image ||
      !axes ||
      !image.contentHash ||
      axes.intent === CHARACTER_SHEET_INTENT ||
      image.source === SERIES_SHEET_SOURCE
    )
      return [];
    const scope = assetVariantScope({ name: variant.name, axes });
    const reviews = image.reviews
      .filter((r) => r.userId === userId && r.scope)
      .map((r) => ({ ...r, scope: r.scope as AssetScope }));
    if (!assetApprovedForScope({ ...image, reviews }, scope)) return [];
    return [
      {
        assetId: asset.id,
        revisionId: variant.revisionId,
        variantId: variant.id,
        mediaId: image.id,
        contentHash: image.contentHash,
        name: asset.name,
      },
    ];
  });
}
