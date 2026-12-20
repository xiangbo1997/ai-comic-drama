import type { Prisma } from "@prisma/client";
import { assetVariantScope } from "@/lib/assets/authoring";
import {
  CHARACTER_SHEET_INTENT,
  SERIES_SHEET_SOURCE,
} from "@/lib/assets/character-sheet";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import type { AssetKind, AssetScope } from "@/lib/assets/types";
import { MUSE_VIDEO_MAX_REFERENCES } from "@/lib/muse2api-settings";
import { sceneProductionFacts } from "@/lib/screenplay/production-manifest";
import type {
  TimedEpisode,
  TimedScene,
  TimedSegment,
} from "@/lib/timed-storyboard";
import type { VideoBoardCard, VideoBoardReference } from "@/lib/video-board";
import { allocateVideoBoardReference } from "@/lib/video-board-references";
import { WritingHttpError } from "./screenplay/errors";
import { personalStoryboardReferences } from "./screenplay/storyboard-references";

type NamedAsset = { kind: AssetKind; name: string };
type EpisodeAssetWarning = NamedAsset & { cardId: string; message: string };

type EpisodeMedia = {
  source?: string;
  id: string;
  userId: string;
  variantId: string;
  contentHash: string;
  technicalStatus: string;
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
}: {
  ref: VideoBoardReference;
  media: EpisodeMedia;
  userId: string;
  start: boolean;
}) {
  const { variant } = media;
  const { asset } = variant.revision;
  if (
    media.userId !== userId ||
    variant.userId !== userId ||
    asset.userId !== userId ||
    asset.projectId !== null ||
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
  const seriesSheet =
    media.source === SERIES_SHEET_SOURCE && variant.role === "base";
  const isSheet = seriesSheet || axes?.intent === CHARACTER_SHEET_INTENT;
  // 四栏身份由素材版本决定。客户端删除布局标记也不能将四栏图改成起始画面。
  if (
    isSheet !== (ref.imageLayout === CHARACTER_SHEET_INTENT) ||
    (isSheet &&
      (asset.kind !== "character" ||
        (!seriesSheet &&
          (variant.role !== "derived" ||
            !Array.isArray(variant.parentMediaIds) ||
            !variant.parentMediaIds.length)))) ||
    (!isSheet && variant.role !== "base")
  )
    throw new WritingHttpError("请重新选择已确认的主图或四栏角色参考图。", 409);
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

function requestedAssets(scene: TimedScene, segment: TimedSegment) {
  const wanted = new Map<string, NamedAsset>();
  function add(kind: AssetKind, name: string) {
    const key = kind + ":" + name.normalize("NFKC").trim().toLowerCase();
    if (name.trim() && !wanted.has(key))
      wanted.set(key, { kind, name: name.trim() });
  }
  add("location", scene.location);
  for (const shot of segment.shots) {
    if (shot.direction) {
      for (const person of shot.direction.characters)
        add("character", person.name);
      for (const prop of shot.direction.props) add("prop", prop);
    } else {
      // 本地时序稿没有导演出镜表。只用画面、动作、已注明的角色和当面对白作依据。
      const text = [shot.visual, shot.action].filter(Boolean).join("\n");
      for (const cast of shot.castReferences ?? []) add("character", cast.name);
      for (const name of scene.characters)
        if (text.includes(name)) add("character", name);
      for (const name of scene.props)
        if (text.includes(name)) add("prop", name);
      if (shot.speaker && shot.dialogue) {
        const facts = sceneProductionFacts({
          id: scene.id,
          location: scene.location,
          characters: [],
          props: [],
          lines: [
            {
              line: shot.sourceLine ?? 1,
              kind: "speech",
              speaker: shot.speaker,
              text: shot.dialogue,
            },
          ],
        });
        for (const name of facts.characters) add("character", name);
      }
    }
    for (const layer of shot.evidenceLayers ?? []) add("prop", layer.prop);
  }
  return [...wanted.values()];
}

export async function bindEpisodeAssets(
  userId: string,
  episode: TimedEpisode,
  cards: VideoBoardCard[],
  tx: Prisma.TransactionClient
) {
  const segments = episode.scenes.flatMap((scene) =>
    scene.segments.map((segment) => requestedAssets(scene, segment))
  );
  if (segments.length !== cards.length)
    throw new WritingHttpError("制作段与片段数量不一致，请重新核对分镜。", 409);
  const matches = await personalStoryboardReferences(
    userId,
    segments.map((requested, index) => ({
      sceneId: cards[index].id,
      requested,
    })),
    tx,
    "bind"
  );
  const warnings: EpisodeAssetWarning[] = [];
  const bound = cards.map((card, index) => {
    const references = [...card.references];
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
        mediaId: entry.mediaId,
        contentHash: entry.contentHash,
        ...(entry.isSheet && { imageLayout: CHARACTER_SHEET_INTENT }),
      });
      if (references.some((item) => item.id === ref.id)) continue;
      references.push(ref);
      if (references.length === MUSE_VIDEO_MAX_REFERENCES + 1)
        warn(
          entry,
          "本段参考图已超过 Muse 的 10 张上限，请拆分片段或调整引用。"
        );
    }
    return { ...card, references };
  });
  return { cards: bound, warnings };
}
