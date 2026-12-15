import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { assetVoiceDefinition, readAssetVoice } from "@/lib/assets/voice";
import {
  ASSET_FILE_FORMAT,
  ASSET_FILE_LIMIT,
  AssetFileZ,
  type AssetFile,
} from "@/lib/assets/file";
import {
  assetJson,
  assetTransaction,
  AssetStoreError,
  createAssetRecord,
  registerAssetMedia,
} from "./store";
import { readPrivateAssetImage, savePrivateAssetImage } from "./private-media";
import { readAssetSet } from "./sets";

export async function exportAssetFile(userId: string, assetId?: string) {
  const assets = await prisma.libraryAsset.findMany({
    where: { userId, deletedAt: null, projectId: null, id: assetId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 201,
    select: {
      id: true,
      currentRevisionId: true,
      name: true,
      kind: true,
      voice: true,
    },
  });
  if (!assets.length) throw new AssetStoreError("没有可下载的资产。", 404);
  if (assets.length > 200)
    throw new AssetStoreError("单个文件最多 200 项资产，请逐项下载。", 400);
  const revisions = await prisma.libraryAssetRevision.findMany({
    where: {
      id: { in: assets.map(({ currentRevisionId }) => currentRevisionId) },
    },
    include: { variants: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
  });
  const byRevision = new Map(
    revisions.map((revision) => [revision.id, revision])
  );
  const selectedMedia = await prisma.libraryAssetMedia.findMany({
    where: {
      userId,
      id: {
        in: revisions.flatMap(({ variants }) =>
          variants.flatMap(({ selectedMediaId }) =>
            selectedMediaId ? [selectedMediaId] : []
          )
        ),
      },
      technicalStatus: "valid",
    },
  });
  const byMedia = new Map(selectedMedia.map((image) => [image.id, image]));
  let imageBytes = 0;
  const result = [];
  for (const asset of assets) {
    const revision = byRevision.get(asset.currentRevisionId);
    if (!revision)
      throw new AssetStoreError("资产版本已变化，请刷新后重试。", 409);
    const ordered = [...revision.variants].sort(
      (a, b) => Number(b.role === "base") - Number(a.role === "base")
    );
    const variants = [];
    for (const variant of ordered) {
      const media = variant.selectedMediaId
        ? byMedia.get(variant.selectedMediaId)
        : undefined;
      let image;
      if (media?.variantId === variant.id) {
        imageBytes += Math.ceil(media.byteSize / 3) * 4;
        if (imageBytes >= ASSET_FILE_LIMIT)
          throw new AssetStoreError("参考图超过文件容量，请逐项下载。", 413);
        const bytes = await readPrivateAssetImage(
          userId,
          media.objectKey,
          media.contentHash
        );
        image = { mimeType: media.mimeType, data: bytes.toString("base64") };
      }
      variants.push({
        name: variant.name,
        role: variant.role,
        axes: variant.axes,
        image,
      });
    }
    result.push({
      name: asset.name,
      kind: asset.kind,
      definition: assetVoiceDefinition(
        revision.definition as Record<string, unknown>,
        readAssetVoice(asset.voice)
      ),
      variants,
    });
  }
  return serializeAssetFile(result);
}

export async function exportLegacyAssetSet(userId: string, setId: string) {
  const { members } = await readAssetSet(userId, setId);
  if (members.length > 200)
    throw new AssetStoreError("单个文件最多 200 项资产，请逐项下载。", 400);
  const images = await prisma.libraryAssetMedia.findMany({
    where: {
      userId,
      id: {
        in: members.flatMap((member) =>
          member.images.map(({ mediaId }) => mediaId)
        ),
      },
      technicalStatus: "valid",
    },
    include: { variant: { select: { role: true, axes: true } } },
  });
  const byId = new Map(images.map((image) => [image.id, image]));
  let imageBytes = 0;
  const result = [];
  for (const member of members) {
    const variants = [];
    for (const reference of member.images) {
      const media = byId.get(reference.mediaId);
      if (
        !media ||
        media.contentHash !== reference.contentHash ||
        media.variantId !== reference.variantId
      )
        throw new AssetStoreError("有参考图无法读取，请重新保存套装。", 409);
      imageBytes += Math.ceil(media.byteSize / 3) * 4;
      if (imageBytes >= ASSET_FILE_LIMIT)
        throw new AssetStoreError("参考图超过文件容量，请逐项下载。", 413);
      const bytes = await readPrivateAssetImage(
        userId,
        media.objectKey,
        media.contentHash
      );
      variants.push({
        name: reference.variantName,
        role: media.variant.role,
        axes: media.variant.axes,
        image: { mimeType: media.mimeType, data: bytes.toString("base64") },
      });
    }
    const base = variants.find(({ role }) => role === "base") ?? {
      role: "base",
      name: "主参考",
      axes: {},
    };
    result.push({
      name: member.name,
      kind: member.kind,
      definition: member.definition,
      variants: [base, ...variants.filter(({ role }) => role === "derived")],
    });
  }
  return serializeAssetFile(result);
}

function serializeAssetFile(result: unknown) {
  const value = AssetFileZ.parse({
    format: ASSET_FILE_FORMAT,
    version: 1,
    assets: result,
  });
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text) > ASSET_FILE_LIMIT)
    throw new AssetStoreError("资产文件过大，请逐项下载。", 413);
  return text;
}

export async function importAssetFile(
  userId: string,
  file: AssetFile,
  operationId: string
) {
  const signature = stableHash(file);
  type PreparedVariant = AssetFile["assets"][number]["variants"][number] & {
    media?: Awaited<ReturnType<typeof savePrivateAssetImage>>;
  };
  type PreparedAsset = AssetFile["assets"][number] & {
    variants: PreparedVariant[];
  };
  const prepared: PreparedAsset[] = [];
  for (const asset of file.assets) {
    const variants = [];
    for (const { image, ...variant } of asset.variants) {
      let media;
      if (image) {
        const bytes = Buffer.from(image.data, "base64");
        try {
          if (bytes.toString("base64") !== image.data)
            throw new Error("Invalid encoding");
          media = await savePrivateAssetImage(userId, bytes, image.mimeType);
        } catch {
          throw new AssetStoreError(
            `「${asset.name}」的参考图损坏或格式无效。`,
            400
          );
        }
      }
      variants.push({ ...variant, media });
    }
    prepared.push({ ...asset, variants });
  }
  return assetTransaction(async (tx) => {
    const operation = `asset-file:${userId}:${operationId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${operation},0))`;
    const items = [];
    for (const [index, asset] of prepared.entries()) {
      const key = `asset-file:${operationId}:${index}`;
      const prior = await tx.libraryAsset.findUnique({
        where: { userId_operationId: { userId, operationId: key } },
        select: { id: true },
      });
      const id = await createAssetRecord(tx, userId, {
        kind: asset.kind,
        name: asset.name,
        definition: asset.definition,
        source: { kind: "asset-file", signature },
        operationId: key,
      });
      const voice = readAssetVoice(asset.definition);
      if (voice) {
        await tx.libraryAsset.update({
          where: { id },
          data: { voice: assetJson(voice) },
        });
      }
      items.push({ id, name: asset.name, kind: asset.kind });
      if (prior) continue;
      const entry = await tx.libraryAsset.findUniqueOrThrow({
        where: { id },
        select: { currentRevisionId: true },
      });
      const revisionId = entry.currentRevisionId;
      const base = await tx.libraryAssetVariant.findFirstOrThrow({
        where: { userId, assetId: id, revisionId, role: "base" },
      });
      let anchorId: string | undefined;
      for (const variant of asset.variants) {
        // 文件中的派生参考仅在本资产内重新关联主参考图。
        const row =
          variant.role === "base"
            ? await tx.libraryAssetVariant.update({
                where: { id: base.id },
                data: { name: variant.name, axes: assetJson(variant.axes) },
              })
            : await tx.libraryAssetVariant.create({
                data: {
                  userId,
                  assetId: id,
                  revisionId,
                  role: variant.role,
                  name: variant.name,
                  axes: assetJson(variant.axes),
                  parentMediaIds: anchorId ? [anchorId] : [],
                },
              });
        if (!variant.media) continue;
        const media = await registerAssetMedia(
          userId,
          {
            ...variant.media,
            variantId: row.id,
            source: "upload",
          },
          tx
        );
        await tx.libraryAssetVariant.update({
          where: { id: row.id },
          data: {
            selectedMediaId: media.id,
            selectionVersion: 1,
            selections: {
              create: {
                mediaId: media.id,
                contentHash: media.contentHash,
                number: 1,
              },
            },
          },
        });
        if (variant.role === "base") anchorId = media.id;
      }
    }
    return { items };
  });
}
