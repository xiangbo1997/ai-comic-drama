import { prisma } from "@/lib/prisma";
import { assetVariantScope } from "@/lib/assets/authoring";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import type { AssetScope } from "@/lib/assets/types";
import { parseTraditionalScript } from "@/lib/timed-storyboard";

export async function screenplayStoryboardReferences(
  userId: string,
  source: string
) {
  const scenes = parseTraditionalScript(source).episodes.flatMap(
    (episode) => episode.scenes
  );
  const assets = await prisma.libraryAsset.findMany({
    where: { userId, projectId: null, deletedAt: null },
    select: { id: true, kind: true, name: true, currentRevisionId: true },
  });
  const normalize = (name: string) =>
    name.normalize("NFKC").trim().toLowerCase();
  const matches = scenes.map((scene) => {
    const requested = [
      ...[
        ...new Set([
          ...scene.characters,
          ...scene.lines.flatMap(({ speaker }) =>
            speaker && !/旁白|口播|画外|电话|\bOS\b|\bVO\b/iu.test(speaker)
              ? [speaker.replace(/[（(].*$/, "")]
              : []
          ),
        ]),
      ].map((name) => ({ name, kind: "character" as const })),
      ...(scene.location
        ? [{ name: scene.location, kind: "location" as const }]
        : []),
      ...scene.props.map((name) => ({ name, kind: "prop" as const })),
    ];
    return {
      sceneId: scene.id,
      entries: requested.map((entry) => {
        const name = normalize(entry.name);
        const sameKind = assets.filter((asset) => asset.kind === entry.kind);
        const exact = sameKind.filter(
          (asset) => normalize(asset.name) === name
        );
        const candidates =
          exact.length || entry.kind !== "location"
            ? exact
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
  const variants = await prisma.libraryAssetVariant.findMany({
    where: {
      userId,
      revisionId: { in: revisionIds },
      selectedMediaId: { not: null },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
  const media = await prisma.libraryAssetMedia.findMany({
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
      const owned = variants.filter((variant) => variant.assetId === asset?.id);
      const base = owned.find(({ role }) => role === "base");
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
              variant: variant.name,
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
      )
        return eligible[0];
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
