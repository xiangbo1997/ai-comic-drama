import { resolveIdentity } from "./episode-identity";
import type { VideoBoardCard } from "./video-board";
import type { MuseV2Asset } from "./muse-v2-contract";

// 四栏图左栏提供身份，右三栏提供同一套定妆。只增加编译用途，保留原附件数量和审核范围。
export function verifiedCostumes(
  card: VideoBoardCard,
  assets: MuseV2Asset[],
  sheetMediaIds: ReadonlySet<string>
) {
  const costumes: MuseV2Asset[] = [];
  for (const asset of assets) {
    if (
      asset.kind !== "character" ||
      asset.purpose !== "identity" ||
      !asset.mediaId ||
      !sheetMediaIds.has(asset.mediaId) ||
      !asset.contentHash ||
      !asset.variantId ||
      !asset.revisionId
    )
      continue;
    const same = assets.filter(
      (a) =>
        a.kind === "character" &&
        (a.name === asset.name || a.assetId === asset.assetId)
    );
    if (same.length !== 1) continue;
    const shots = card.direction?.shots.filter((s) =>
      s.continuityPlan?.visible.some(
        (name) =>
          resolveIdentity(name, s.continuityPlan!.cast)?.id === asset.assetId
      )
    );
    if (
      !shots?.length ||
      !shots.every((s) => {
        if (!s.referenceIds?.includes(asset.id)) return false;
        const lock = s.continuityPlan?.characterReferences?.find(
          (r) => r.characterId === asset.assetId
        );
        const allowed = lock?.costumeReferenceIds;
        return allowed?.length
          ? allowed.some((id) =>
              [asset.id, asset.mediaId, asset.revisionId].includes(id)
            )
          : !lock?.costumeId && !lock?.appearanceState;
      })
    )
      continue;
    costumes.push({
      ...asset,
      id: "costume-" + asset.id,
      purpose: "costume",
      requirement: "required",
    });
  }
  return costumes;
}
