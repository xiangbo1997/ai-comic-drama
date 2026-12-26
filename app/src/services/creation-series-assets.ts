import { readFile, stat } from "node:fs/promises";
import { SERIES_SHEET_SOURCE } from "@/lib/assets/character-sheet";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  ASSET_IMAGE_MAX_BYTES,
  loadGeneratedAssetImage,
  savePrivateAssetImage,
} from "./assets/private-media";
import {
  type AssetTransaction,
  assetTransaction,
  lockAsset,
  registerAssetMedia,
} from "./assets/store";
import { storageIdentityFromUrl, storageLocalPath } from "./storage";

type Source = {
  userId: string;
  runId: string;
  projectId: string;
  taskId: string;
  characterId?: string;
};

/** 只撤销旧版零集计划对同一批初始档案的误删。部分匹配时整批退出，保留人工改动。 */
export async function restoreSkippedCreationAssets(
  tx: AssetTransaction,
  userId: string,
  runId: string,
  ids: string[],
  deletedAt: Date
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-assets:${userId}:${runId}`}, 0))`;
  for (const id of [...ids].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"library-asset:" + id}, 0))`;
  }
  const where = {
    userId,
    id: { in: ids },
    projectId: null,
    version: 2,
    deletedAt,
    operationId: { startsWith: `creation:${runId}:asset:` },
    instances: { none: {} },
  };
  const rows = await tx.libraryAsset.findMany({
    where,
    select: {
      currentRevisionId: true,
      revisions: {
        select: { id: true },
        where: {
          number: 1,
          AND: [
            { source: { path: ["kind"], equals: "creation_agent" } },
            { source: { path: ["runId"], equals: runId } },
          ],
        },
      },
    },
  });
  if (
    !ids.length ||
    rows.length !== ids.length ||
    rows.some((row) => row.revisions[0]?.id !== row.currentRevisionId)
  )
    throw Error("原资产或删除批次已变化，未恢复任何档案。");
  const changed = await tx.libraryAsset.updateMany({
    where,
    data: { deletedAt: null, version: { increment: 1 } },
  });
  if (changed.count !== ids.length) throw Error("资产有更新，已撤销恢复。");
  return changed.count;
}

async function imageBytes(url: string) {
  if (!url.startsWith("/")) return loadGeneratedAssetImage(url);
  const identity = storageIdentityFromUrl(url);
  if (identity.storageBackend !== "LOCAL") throw Error("无法读取本地资产图片");
  const path = await storageLocalPath(identity.storageKey);
  if ((await stat(path)).size > ASSET_IMAGE_MAX_BYTES)
    throw Error("资产图片过大");
  return readFile(path);
}

// 只信任当前作品下已完成的生图回执，禁止按同名角色跨剧绑定或使用客户端传来的图片地址。
async function resolveImage({
  userId,
  runId,
  projectId,
  taskId,
  characterId,
}: Source) {
  const task = await prisma.generationTask.findFirstOrThrow({
    where: {
      id: taskId,
      projectId,
      type: "IMAGE_GENERATE",
      status: "COMPLETED",
      input: { path: ["userId"], equals: userId },
    },
    select: { input: true, output: true },
  });
  const project = await prisma.project.findFirstOrThrow({
    where: {
      id: projectId,
      userId,
      generationParams: { path: ["creationRunId"], equals: runId },
    },
    select: { generationParams: true },
  });
  const assetIds = (project.generationParams as { assetIds?: string[] })
    .assetIds;
  const input = task.input as { kind?: string; operationKey?: string };
  const output = task.output as {
    imageUrl?: string;
    artifact?: {
      reusedFromTaskId?: string;
      selected?: boolean;
      locationId?: string;
      imageUrl?: string;
    };
  } | null;
  if (characterId) {
    if (
      !input.operationKey?.startsWith(
        "series-cast:" + runId + ":" + characterId + ":"
      ) ||
      !output?.imageUrl
    )
      throw Error("角色卡回执不匹配");
    const actor = await prisma.character.findFirstOrThrow({
      where: { id: characterId, userId, projects: { some: { projectId } } },
      select: { name: true },
    });
    return {
      kind: "character",
      name: actor.name,
      url: output.imageUrl,
      assetIds,
    };
  }
  const plate = output?.artifact;
  if (
    input.kind !== "assistant_location" ||
    plate?.reusedFromTaskId ||
    !plate?.selected ||
    !plate.locationId ||
    !plate.imageUrl
  )
    return null;
  const location = await prisma.projectLocation.findFirst({
    where: { id: plate.locationId, projectId, imageUrl: plate.imageUrl },
    select: { locationKey: true },
  });
  return location
    ? {
        kind: "location",
        name: location.locationKey,
        url: plate.imageUrl,
        assetIds,
      }
    : null;
}

export async function archiveSeriesImage(input: Source) {
  const { userId, runId, taskId } = input;
  const image = await resolveImage(input);
  if (!image) return null;
  const key = image.kind + ":" + image.name.trim().toLocaleLowerCase();
  const asset = await prisma.libraryAsset.findFirst({
    where: {
      userId,
      projectId: null,
      deletedAt: null,
      kind: image.kind,
      operationId: "creation:" + runId + ":asset:" + stableHash(key),
    },
    select: { id: true, currentRevisionId: true },
  });
  if (!asset || (image.assetIds && !image.assetIds.includes(asset.id)))
    return null;
  const attemptId = "creation-series:" + taskId;
  const existing = await prisma.libraryAssetMedia.findFirst({
    where: { userId, attemptId, variant: { assetId: asset.id } },
    select: { id: true },
  });
  if (existing) return existing.id;
  const stored = await savePrivateAssetImage(
    userId,
    await imageBytes(image.url)
  );
  return assetTransaction(async (tx) => {
    const locked = await lockAsset(tx, userId, asset.id);
    if (locked.currentRevisionId !== asset.currentRevisionId) return null;
    const variant = await tx.libraryAssetVariant.findFirst({
      where: {
        assetId: asset.id,
        userId,
        role: "base",
        revisionId: locked.currentRevisionId,
        revision: { number: 1, source: { path: ["runId"], equals: runId } },
      },
      select: {
        id: true,
        selectedMediaId: true,
        selectionVersion: true,
        _count: { select: { media: true } },
      },
    });
    if (!variant) return null;
    const media = await registerAssetMedia(
      userId,
      {
        ...stored,
        variantId: variant.id,
        attemptId,
        source:
          image.kind === "character"
            ? SERIES_SHEET_SOURCE
            : "creation_series_location",
        receipt: { runId, taskId, projectId: input.projectId },
      },
      tx
    );
    // 仅空白初版自动选图。人工主图、已有候选和审核决定都不改动。
    if (
      !variant.selectedMediaId &&
      !variant.selectionVersion &&
      !variant._count.media
    ) {
      const changed = await tx.libraryAssetVariant.updateMany({
        where: {
          id: variant.id,
          userId,
          selectionVersion: 0,
          selectedMediaId: null,
        },
        data: { selectedMediaId: media.id, selectionVersion: 1 },
      });
      if (changed.count)
        await tx.libraryAssetSelection.create({
          data: {
            variantId: variant.id,
            mediaId: media.id,
            contentHash: stored.contentHash,
            number: 1,
          },
        });
    }
    return media.id;
  });
}
