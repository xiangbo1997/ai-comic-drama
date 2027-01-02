import type { Prisma } from "@prisma/client";
import { sceneProductionFacts } from "@/lib/screenplay/production-manifest";
import { locationIdentity } from "@/lib/assets/subject-evidence";
import { prisma } from "@/lib/prisma";
import { assetVariantScope } from "@/lib/assets/authoring";
import {
  CHARACTER_SHEET_INTENT,
  SERIES_SHEET_SOURCE,
} from "@/lib/assets/character-sheet";
import { lookImageName } from "@/lib/assets/image-name";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import type { AssetKind, AssetScope } from "@/lib/assets/types";
import { parseTraditionalScript } from "@/lib/timed-storyboard";

export async function screenplayStoryboardReferences(
  userId: string,
  source: string
) {
  const scenes = parseTraditionalScript(source).episodes.flatMap(
    (episode) => episode.scenes
  );
  const groups = scenes.map((scene) => {
    const requested = [
      ...sceneProductionFacts(scene).characters.map((name) => ({
        name,
        kind: "character" as const,
      })),
      ...(scene.location
        ? [{ name: scene.location, kind: "location" as const }]
        : []),
      ...scene.props.map((name) => ({ name, kind: "prop" as const })),
    ];
    return { sceneId: scene.id, requested };
  });
  const references = await personalStoryboardReferences(
    userId,
    groups,
    prisma,
    "preview"
  );
  return references.map(({ sceneId, entries }) => ({
    sceneId,
    entries: entries.map((entry) => {
      if (!("assetId" in entry)) return entry;
      const { variantId: _variantId, isSheet: _isSheet, ...summary } = entry;
      return summary;
    }),
  }));
}

// 预览允许给出近似地点，写入视频卡时仅绑定同类同名且唯一的已审素材。
export async function personalStoryboardReferences(
  userId: string,
  groups: { sceneId: string; requested: { kind: AssetKind; name: string }[] }[],
  db: Prisma.TransactionClient,
  mode: "preview" | "bind",
  assetIds?: ReadonlySet<string>
) {
  const assets = await db.libraryAsset.findMany({
    where: {
      userId,
      projectId: null,
      deletedAt: null,
      ...(assetIds && { id: { in: [...assetIds] } }),
    },
    select: { id: true, kind: true, name: true, currentRevisionId: true },
  });
  const normalize = (name: string) =>
    name.normalize("NFKC").trim().toLowerCase();
  const matches = groups.map(({ sceneId, requested }) => {
    return {
      sceneId,
      entries: requested.map((entry) => {
        const name = normalize(entry.name);
        const sameKind = assets.filter((asset) => asset.kind === entry.kind);
        const exact = sameKind.filter(
          (asset) => normalize(asset.name) === name
        );
        // 场头的内外、时段是拍摄信息。优先精确同名，去掉场头后仍须唯一同名。
        const place =
          entry.kind === "location"
            ? normalize(locationIdentity(entry.name).name)
            : name;
        const matched =
          exact.length || place === name
            ? exact
            : sameKind.filter((asset) => normalize(asset.name) === place);
        const candidates =
          mode === "bind" || matched.length || entry.kind !== "location"
            ? matched
            : sameKind.filter(
                (asset) =>
                  normalize(asset.name).length > 1 &&
                  name.includes(normalize(asset.name))
              );
        return { ...entry, candidates };
      }),
    };
  });
  const revisionIds = [
    ...new Set(
      matches.flatMap(({ entries }) =>
        entries.flatMap(({ candidates }) =>
          candidates.length === 1 ? [candidates[0].currentRevisionId] : []
        )
      )
    ),
  ];
  const variants = await db.libraryAssetVariant.findMany({
    where: {
      userId,
      revisionId: { in: revisionIds },
      selectedMediaId: { not: null },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const media = await db.libraryAssetMedia.findMany({
    where: {
      userId,
      id: {
        in: variants.flatMap(({ selectedMediaId }) => selectedMediaId ?? []),
      },
    },
    include: { reviews: true },
  });
  const byId = new Map(media.map((item) => [item.id, item]));
  return matches.map(({ sceneId, entries }) => ({
    sceneId,
    entries: entries.map(({ name, kind, candidates }) => {
      const asset = candidates.length === 1 ? candidates[0] : undefined;
      const owned = variants.filter(
        (variant) =>
          variant.assetId === asset?.id &&
          variant.revisionId === asset?.currentRevisionId
      );
      const bases = owned.filter(({ role }) => role === "base");
      if (mode === "bind" && bases.length > 1)
        return { name, kind, issue: "有多张主图，请核对" };
      const base = bases[0];
      const options =
        kind === "character" && base?.selectedMediaId
          ? [
              ...owned.filter(
                ({ axes, parentMediaIds }) =>
                  (axes as Record<string, unknown>)?.intent ===
                    CHARACTER_SHEET_INTENT &&
                  Array.isArray(parentMediaIds) &&
                  parentMediaIds.includes(base.selectedMediaId)
              ),
              base,
            ]
          : base
            ? [base]
            : [];
      const eligible = options.flatMap((variant) => {
        const item = byId.get(variant.selectedMediaId ?? "");
        if (!item || item.variantId !== variant.id) return [];
        const scope = assetVariantScope({
          name: variant.name,
          axes: variant.axes as Record<string, unknown>,
        });
        if (
          assetApprovedForScope(
            {
              ...item,
              reviews: item.reviews
                .filter(({ userId: owner }) => owner === userId)
                .map((review) => ({
                  ...review,
                  scope: review.scope as AssetScope,
                })),
            },
            scope
          )
        ) {
          return [
            {
              name,
              kind,
              assetName: asset!.name,
              assetId: asset!.id,
              variant: variant.name,
              title:
                item.name ??
                lookImageName(
                  { kind, name: asset!.name },
                  {
                    ...variant,
                    axes: variant.axes as Record<string, unknown>,
                  }
                ),
              variantId: variant.id,
              isSheet:
                item.source === SERIES_SHEET_SOURCE ||
                (variant.axes as Record<string, unknown>)?.intent ===
                  CHARACTER_SHEET_INTENT,
              mediaId: item.id,
              revisionId: variant.revisionId,
              contentHash: item.contentHash,
            },
          ];
        }
        return [];
      });
      if (
        base &&
        eligible.some(({ mediaId }) => mediaId === base.selectedMediaId)
      ) {
        if (mode === "bind" && eligible.length > 2)
          return { name, kind, issue: "有多张已审核的四栏图，请核对" };
        return eligible[0];
      }
      return {
        name,
        kind,
        issue:
          candidates.length > 1
            ? "有同名素材，请核对"
            : asset
              ? "缺已审核的参考图"
              : "缺素材",
      };
    }),
  }));
}

export type ScreenplayStoryboardReferences = Awaited<
  ReturnType<typeof screenplayStoryboardReferences>
>;
