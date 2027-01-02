import { assertBoardAssetScope, isGenerationBoard } from "./video-board-assets";
import { assertEpisodeAsset } from "./episode-assets";
import { assetVariantScope } from "@/lib/assets/authoring";
import { cleanImageName, uploadImageName } from "@/lib/assets/image-name";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_LABEL,
} from "@/lib/assets/character-sheet";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { VideoBoardReference } from "@/lib/video-board-references";
import { requireAssetMedia } from "@/services/assets/store";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import { requireVideoBoardProject } from "./video-board-store";
export type BoardUpload = {
  id: string;
  name: string;
  objectKey: string;
  contentHash: string;
  mimeType: string;
};
export async function readVideoBoardUpload(
  userId: string,
  projectId: string,
  id: string,
  db: Prisma.TransactionClient = prisma
) {
  await requireVideoBoardProject(userId, projectId, db);
  const rows = await db.$queryRaw<
    BoardUpload[]
  >`SELECT id,name,"objectKey","contentHash","mimeType" FROM "VideoBoardUpload" WHERE id=${id} AND "userId"=${userId} AND "projectId"=${projectId}`;
  if (!rows[0]) throw new WritingHttpError("上传图片不存在或没有权限", 404);
  return rows[0];
}
export async function uploadVideoBoardImage(
  userId: string,
  projectId: string,
  file: File,
  imageLayout?: VideoBoardReference["imageLayout"],
  title?: string
) {
  await requireVideoBoardProject(userId, projectId);
  if (file.size > 20 * 1024 * 1024 || !file.size)
    throw new WritingHttpError("图片须为20MB以内的PNG、JPEG或WebP", 413);
  const media = await savePrivateAssetImage(
    userId,
    Buffer.from(await file.arrayBuffer()),
    file.type
  );
  const id = randomUUID();
  const own = file.name.replace(` · ${CHARACTER_SHEET_LABEL}`, "");
  const name =
    cleanImageName(title ?? "") || uploadImageName(own, "自己传的参考图");
  await prisma.$executeRaw`INSERT INTO "VideoBoardUpload" (id,"userId","projectId",name,"objectKey","contentHash","mimeType") VALUES (${id},${userId},${projectId},${name},${media.objectKey},${media.contentHash},${media.mimeType})`;
  const reference: VideoBoardReference = {
    id: randomUUID(),
    type: "image",
    alias: `@${name}`,
    name,
    title: name,
    mediaId: `upload:${id}`,
    contentHash: media.contentHash,
    manual: true,
    kind: imageLayout === CHARACTER_SHEET_INTENT ? "character" : "prop",
    ...(imageLayout && { imageLayout, purpose: CHARACTER_SHEET_LABEL }),
  };
  return { reference };
}
export async function resolveVideoBoardImage(
  userId: string,
  projectId: string,
  ref: VideoBoardReference,
  db: Prisma.TransactionClient = prisma
) {
  if (!ref.mediaId || !ref.contentHash)
    throw new WritingHttpError(`${ref.alias} 尚未选择具体图片`, 409);
  if (ref.mediaId.startsWith("upload:")) {
    const media = await readVideoBoardUpload(
      userId,
      projectId,
      ref.mediaId.slice(7),
      db
    );
    if (
      !media.mimeType.startsWith("image/") ||
      media.contentHash !== ref.contentHash
    )
      throw new WritingHttpError("上传图片哈希不一致", 409);
    return {
      id: ref.mediaId,
      assetId: ref.mediaId,
      instanceId: ref.mediaId,
      revisionId: "upload",
      variantId: "upload",
      name: ref.name,
      kind: ref.kind ?? "prop",
      outputKey: media.objectKey,
      outputHash: media.contentHash,
      mimeType: media.mimeType,
    };
  }
  const media = await requireAssetMedia(userId, ref.mediaId, undefined, db);
  // 先取可信用途，再以该用途复核审核，禁止客户端自行声明已审。
  const verified = await requireAssetMedia(
    userId,
    ref.mediaId,
    assetVariantScope({
      name: media.variant.name,
      axes: media.variant.axes as Record<string, unknown>,
    }),
    db
  );
  if (isGenerationBoard(projectId)) {
    const { asset } = verified.variant.revision;
    await assertBoardAssetScope(db, userId, projectId, asset);
    assertEpisodeAsset({
      userId,
      ref,
      media: verified,
      start: false,
      linkedProjectId: asset.projectId,
    });
    // 进入制作后仍可能更换定妆主图，派生四栏图须继续对应当前已审主图。
    if (
      ref.imageLayout === CHARACTER_SHEET_INTENT &&
      verified.variant.role === "derived"
    ) {
      const base = await db.libraryAssetVariant.findFirst({
        where: {
          userId,
          assetId: verified.variant.assetId,
          revisionId: verified.variant.revisionId,
          role: "base",
        },
        select: { id: true, selectedMediaId: true, name: true },
      });
      const parents = verified.variant.parentMediaIds;
      if (
        !base?.selectedMediaId ||
        !Array.isArray(parents) ||
        !parents.includes(base.selectedMediaId)
      )
        throw new WritingHttpError(
          "角色定妆主图已变化，请重新选择对应的四栏图。",
          409
        );
      const anchor = await requireAssetMedia(
        userId,
        base.selectedMediaId,
        { purpose: base.name },
        db
      );
      if (anchor.variantId !== base.id)
        throw new WritingHttpError(
          "角色定妆引用不一致，请重新选择参考图。",
          409
        );
    }
  }
  if (
    media.contentHash !== ref.contentHash ||
    media.variantId !== ref.variantId ||
    media.variant.revisionId !== ref.revisionId ||
    media.variant.revision.assetId !== ref.assetId
  )
    throw new WritingHttpError(
      `${ref.alias} 图片版本发生变化，请重新选择`,
      409
    );
  return {
    id: media.id,
    assetId: ref.assetId,
    instanceId: ref.assetId,
    revisionId: ref.revisionId,
    variantId: ref.variantId,
    name: ref.name,
    kind: ref.kind ?? "prop",
    outputKey: media.objectKey,
    outputHash: media.contentHash,
    mimeType: media.mimeType,
  };
}
