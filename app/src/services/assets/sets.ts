import type { LibraryAssetSet } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AssetSet, AssetSetMember } from "@/lib/assets/sets";
import { confirmedStoryboardStates } from "./storyboard-analysis";
import { assetVoiceDefinition } from "@/lib/assets/voice";
import {
  AssetStoreError,
  assetJson,
  assetSnapshot,
  assetTransaction,
  lockAsset,
  snapshotInclude,
} from "./store";
import { assetImageName } from "@/lib/assets/image-name";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";

function view(row: LibraryAssetSet): AssetSet {
  return {
    id: row.id,
    name: row.name,
    projectId: row.projectId,
    projectTitle: row.projectTitle,
    members: row.members as unknown as AssetSetMember[],
  };
}

export async function listAssetSets(userId: string) {
  const sets = await prisma.libraryAssetSet.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, name: true, projectTitle: true },
  });
  return sets;
}

export async function readAssetSet(userId: string, id: string) {
  const row = await prisma.libraryAssetSet.findFirst({ where: { id, userId } });
  if (!row) throw new AssetStoreError("找不到这套素材，请重新选择。", 404);
  return view(row);
}

export async function saveProjectAssetSet(
  userId: string,
  projectId: string,
  { name, operationId }: { name: string; operationId: string }
) {
  return assetTransaction(async (tx) => {
    const project = await tx.project.findFirst({
      where: { id: projectId, userId },
      select: { title: true },
    });
    if (!project) throw new AssetStoreError("剧不存在", 404);
    const key = `asset-set:${userId}:${operationId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
    const prior = await tx.libraryAssetSet.findUnique({
      where: { userId_operationId: { userId, operationId } },
    });
    if (prior) {
      if (prior.projectId !== projectId || prior.name !== name)
        throw new AssetStoreError(
          "同一保存操作已用于其他套装，请重新打开入库表单。"
        );
      return view(prior);
    }
    const where = { userId, projectId, deletedAt: null };
    const ids = await tx.libraryAsset.findMany({
      where,
      select: { id: true },
      orderBy: { id: "asc" },
    });
    if (!ids.length)
      throw new AssetStoreError("请先从分镜或剧本准备剧内素材。", 400);
    for (const { id } of ids) await lockAsset(tx, userId, id);
    const rows = await tx.libraryAsset.findMany({
      where: { ...where, id: { in: ids.map(({ id }) => id) } },
      include: snapshotInclude,
      orderBy: [{ kind: "asc" }, { name: "asc" }, { id: "asc" }],
    });
    const states = await confirmedStoryboardStates(userId, projectId, tx);
    const members = rows.map((row): AssetSetMember => {
      const { id, kind, name, revision, voice } = assetSnapshot(row);
      return {
        assetId: id,
        revisionId: revision.id,
        kind,
        name,
        definition: assetVoiceDefinition(revision.definition, voice),
        ...(states.some((state) => state.assetId === id)
          ? { storyboardStates: states.filter((state) => state.assetId === id) }
          : {}),
        images: revision.variants.flatMap((variant) => {
          const valid = variant.media.filter(
            (image) => image.technicalStatus === "valid" && !image.lateCandidate
          );
          const image =
            valid.find(({ id }) => id === variant.selectedMediaId) ?? valid[0];
          return image
            ? [
                {
                  variantId: variant.id,
                  variantName: variant.name,
                  title: assetImageName(
                    { kind, name },
                    revision.variants,
                    variant,
                    image
                  ),
                  mediaId: image.id,
                  contentHash: image.contentHash,
                  ...(kind === "character" &&
                    variant.axes.intent === CHARACTER_SHEET_INTENT && {
                      imageLayout: CHARACTER_SHEET_INTENT,
                    }),
                },
              ]
            : [];
        }),
      };
    });
    if (!members.some((member) => member.images.length))
      throw new AssetStoreError(
        "请先在素材卡片上生成或上传参考图，再保存套装。",
        400
      );
    return view(
      await tx.libraryAssetSet.create({
        data: {
          userId,
          projectId,
          projectTitle: project.title,
          name,
          operationId,
          members: assetJson(members),
        },
      })
    );
  });
}
