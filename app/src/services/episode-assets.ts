import {
  assetIdentity,
  imageMethod,
  type EpisodeItem,
} from "@/lib/assets/episode-list";
import type { Prisma } from "@prisma/client";
import { assetVariantScope } from "@/lib/assets/authoring";
import {
  CHARACTER_SHEET_INTENT,
  SERIES_SHEET_SOURCE,
} from "@/lib/assets/character-sheet";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import type { AssetKind, AssetScope } from "@/lib/assets/types";
import { VIDEO_BOARD_MAX_IMAGES } from "@/lib/video-board-generation";
import {
  linkDirectedShots,
  videoBoardAssetRequests,
} from "@/lib/video-board-import-assets";
import type { TimedEpisode } from "@/lib/timed-storyboard";
import type { VideoBoardCard, VideoBoardReference } from "@/lib/video-board";
import {
  allocateVideoBoardReference,
  compileVideoBoardPrompt,
} from "@/lib/video-board-references";
import { WritingHttpError } from "./screenplay/errors";
import { personalStoryboardReferences } from "./screenplay/storyboard-references";

type NamedAsset = { kind: AssetKind; name: string };
type EpisodeAssetWarning = NamedAsset & { cardId: string; message: string };

type EpisodeMedia = {
  id: string;
  userId: string;
  variantId: string;
  contentHash: string;
  technicalStatus: string;
  source?: string;
  reviews: {
    userId: string;
    scope: unknown;
    status: string;
    contentHash: string;
    revokedAt: Date | null;
  }[];
  variant: {
    id: string;
    name: string;
    userId: string;
    role: string;
    selectedMediaId: string | null;
    assetId: string;
    revisionId: string;
    axes: unknown;
    parentMediaIds: unknown;
    revision: {
      id: string;
      assetId: string;
      asset: {
        id: string;
        userId: string;
        projectId: string | null;
        deletedAt: Date | null;
        currentRevisionId: string;
        kind: string;
        name: string;
      };
    };
  };
};

export function assertEpisodeAsset({
  ref,
  media,
  userId,
  start,
  linkedProjectId,
}: {
  ref: VideoBoardReference;
  media: EpisodeMedia;
  userId: string;
  start: boolean;
  /** 仅在服务端完成作品关联校验后传入。 */
  linkedProjectId?: string | null;
}) {
  const { variant } = media;
  const { asset } = variant.revision;
  if (
    media.userId !== userId ||
    variant.userId !== userId ||
    asset.userId !== userId ||
    (asset.projectId !== null && asset.projectId !== linkedProjectId) ||
    asset.deletedAt
  )
    throw new WritingHttpError("请从本人的个人素材库选择参考图。", 403);
  if (
    ref.type !== "image" ||
    ref.assetId !== asset.id ||
    ref.kind !== asset.kind ||
    ref.name !== asset.name ||
    ref.purpose !== variant.name ||
    variant.assetId !== asset.id ||
    variant.revision.assetId !== asset.id ||
    variant.revision.id !== asset.currentRevisionId ||
    variant.revisionId !== asset.currentRevisionId ||
    ref.revisionId !== variant.revisionId ||
    ref.variantId !== variant.id ||
    media.variantId !== variant.id ||
    ref.mediaId !== media.id ||
    variant.selectedMediaId !== media.id ||
    ref.contentHash !== media.contentHash
  )
    throw new WritingHttpError("参考图或所选素材版本已变化，请重新选图。", 409);
  const axes = variant.axes as Record<string, unknown>;
  const baseSheet = media.source === SERIES_SHEET_SOURCE;
  const derivedSheet = axes?.intent === CHARACTER_SHEET_INTENT;
  const isSheet = baseSheet || derivedSheet;
  // 四栏身份由素材版本决定。客户端删除布局标记也不能将四栏图改成起始画面。
  if (
    isSheet !== (ref.imageLayout === CHARACTER_SHEET_INTENT) ||
    (isSheet && asset.kind !== "character") ||
    (baseSheet && derivedSheet) ||
    // 换装、换角度、夜戏等都从主图画出来，必须带着主图来源。
    (variant.role === "derived"
      ? !Array.isArray(variant.parentMediaIds) || !variant.parentMediaIds.length
      : variant.role !== "base" || derivedSheet)
  )
    throw new WritingHttpError("请重新选择已选好的图。", 409);
  if (isSheet && start)
    throw new WritingHttpError(
      "四栏图只能作为角色外观参考，请选择实际开场画面。",
      409
    );
  if (
    !assetApprovedForScope(
      {
        ...media,
        reviews: media.reviews
          .filter((r) => r.userId === userId)
          .map((r) => ({ ...r, scope: r.scope as AssetScope })),
      },
      assetVariantScope({ name: variant.name, axes })
    )
  )
    throw new WritingHttpError(
      "参考图尚未通过当前用途审核，请核对个人素材。",
      409
    );
}

function referencePlan(
  episode: TimedEpisode,
  items?: EpisodeItem[],
  aliases?: ReadonlyMap<string, string>
) {
  if (!items) return { segments: videoBoardAssetRequests([episode]) };
  // 核价按段去重，画板保留每一镜的引用范围，两处共用同一次筛选。
  const byShot = episode.scenes.flatMap((scene) =>
    scene.segments.map((segment) =>
      segment.shots.map((shot) => {
        const key = [episode.episodeId, scene.id, shot.id]
          .map(encodeURIComponent)
          .join("/");
        const requests = new Map<string, NamedAsset>();
        for (const item of items) {
          if (!imageMethod(item.method)) continue;
          if (
            !item.shots.includes(key) &&
            !item.referenced?.includes(key) &&
            !(
              item.manual &&
              (shot.visual.includes(item.name) ||
                shot.direction?.props.includes(item.name) ||
                shot.direction?.characters.some((c) => c.name === item.name))
            )
          )
            continue;
          const { kind } = item;
          const name =
            kind === "character"
              ? (aliases?.get(item.name) ?? item.name)
              : item.name;
          requests.set(assetIdentity(kind, name), { kind, name });
        }
        // 旧版手工道具绑定没有清单项时仍可用，已指定其他处理方式则尊重当前清单。
        for (const binding of scene.propAssets ?? []) {
          if (
            items.some(
              (item) =>
                item.kind === "prop" &&
                (item.name === binding.name || item.assetId === binding.assetId)
            )
          )
            continue;
          if (
            shot.direction?.props.includes(binding.name) ||
            shot.evidenceLayers?.some(
              (layer) => layer.assetId === binding.assetId
            )
          )
            requests.set(assetIdentity("prop", binding.name), {
              kind: "prop",
              name: binding.name,
            });
        }
        return [...requests.values()];
      })
    )
  );
  const segments = byShot.map((shots) => [
    ...new Map(
      shots.flat().map((r) => [assetIdentity(r.kind, r.name), r])
    ).values(),
  ]);
  return { segments, byShot };
}

export function episodeAssetRequests(
  episode: TimedEpisode,
  items?: EpisodeItem[],
  aliases?: ReadonlyMap<string, string>
) {
  return referencePlan(episode, items, aliases).segments;
}
/** 每一镜要用哪些素材，键是“场次/制作段/镜头”。 */
export function shotAssetRequests(
  episode: TimedEpisode,
  items?: EpisodeItem[],
  aliases?: ReadonlyMap<string, string>
) {
  const requests = new Map<string, NamedAsset[]>();
  const segments = episode.scenes.flatMap((scene) =>
    scene.segments.map((segment) => ({ scene, segment }))
  );
  if (!items)
    videoBoardAssetRequests([episode]).forEach((list, index) => {
      const { scene, segment } = segments[index];
      for (const shot of segment.shots)
        requests.set(`${scene.id}/${segment.id}/${shot.id}`, list);
    });
  else
    referencePlan(episode, items, aliases).byShot?.forEach((shots, index) => {
      const { scene, segment } = segments[index];
      shots.forEach((list, shot) =>
        requests.set(
          `${scene.id}/${segment.id}/${segment.shots[shot].id}`,
          list
        )
      );
    });
  return requests;
}
export async function bindEpisodeAssets(
  userId: string,
  episode: TimedEpisode,
  cards: VideoBoardCard[],
  tx: Prisma.TransactionClient,
  assetIds?: ReadonlySet<string>,
  items?: EpisodeItem[],
  aliases?: ReadonlyMap<string, string>
) {
  const { segments, byShot } = referencePlan(episode, items, aliases);
  if (segments.length !== cards.length)
    throw new WritingHttpError("制作段与片段数量不一致，请重新核对分镜。", 409);
  const matches = await personalStoryboardReferences(
    userId,
    segments.map((requested, index) => ({
      sceneId: cards[index].id,
      requested,
    })),
    tx,
    "bind",
    assetIds
  );
  const warnings: EpisodeAssetWarning[] = [];
  const bound = cards.map((card, index) => {
    const references = [...card.references];
    // 已选起画图包含在附件中，前卡尾帧额外占一位。音色不占图片名额。
    const capacity = VIDEO_BOARD_MAX_IMAGES - Number(!!card.predecessorCardId);
    const warn = ({ kind, name }: NamedAsset, message: string) =>
      warnings.push({ cardId: card.id, kind, name, message });
    for (const entry of matches[index].entries) {
      if (!("assetId" in entry)) {
        warn(entry, entry.issue);
        continue;
      }
      if (/[@＠\r\n]/u.test(entry.assetName)) {
        warn(entry, "素材名无法用于引用，请调整名称。");
        continue;
      }
      if (references.length >= 80) {
        warn(entry, "该卡已达到 80 条引用上限，请拆分片段后补齐。");
        continue;
      }
      const ref = allocateVideoBoardReference(references, {
        type: "image",
        manual: true,
        name: entry.assetName,
        kind: entry.kind,
        assetId: entry.assetId,
        revisionId: entry.revisionId,
        variantId: entry.variantId,
        purpose: entry.variant,
        title: entry.title,
        mediaId: entry.mediaId,
        contentHash: entry.contentHash,
        ...(entry.isSheet && { imageLayout: CHARACTER_SHEET_INTENT }),
      });
      if (references.some((item) => item.id === ref.id)) continue;
      if (
        compileVideoBoardPrompt("", [...references, ref]).attachments.length >
        capacity
      ) {
        warn(
          entry,
          `本段已用满 ${VIDEO_BOARD_MAX_IMAGES} 张图片，未自动加入「${entry.name}」。需要时可替换参考图或拆分片段。`
        );
        continue;
      }
      references.push(ref);
    }
    return { ...card, references };
  });
  return { cards: linkDirectedShots([episode], bound, byShot), warnings };
}
