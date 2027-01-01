import { assetVariantScope, scopeCovers } from "./authoring";
import { imageMethod, type EpisodeItem } from "./episode-list";
import type { AssetSnapshot, AssetVariantSnapshot } from "./types";

/** 一样素材现在到哪一步。页面和创作 Agent 用同一套说法。 */
export type ItemState =
  | "missing"
  | "drawing"
  | "unknown"
  | "failed"
  | "pick"
  | "ready";
export const itemStateLabel: Record<ItemState, string> = {
  missing: "缺图",
  drawing: "正在出图",
  unknown: "结果没返回，先核对",
  failed: "没画成",
  pick: "等你挑",
  ready: "已选好",
};

export const baseVariant = (asset?: AssetSnapshot) =>
  asset?.revision.variants.find(({ role }) => role === "base");

export const variantImages = (variant?: AssetVariantSnapshot) =>
  (variant?.media ?? []).filter(
    (media) => media.technicalStatus === "valid" && !media.lateCandidate
  );
export const candidateImages = (asset?: AssetSnapshot) =>
  variantImages(baseVariant(asset));

/** 选为主图，并且看图认可过，才算选好。 */
export function approvedIn(variant?: AssetVariantSnapshot) {
  const media = variant?.media.find(({ id }) => id === variant.selectedMediaId);
  if (!variant || !media || media.technicalStatus !== "valid") return;
  const scope = assetVariantScope(variant);
  return media.reviews.some(
    (review) =>
      review.status === "approved" &&
      !review.revokedAt &&
      review.contentHash === media.contentHash &&
      scopeCovers(review.scope, { ...scope, style: review.scope.style })
  )
    ? media
    : undefined;
}
export const approvedImage = (asset?: AssetSnapshot) =>
  approvedIn(baseVariant(asset));

/** 主图或某个样子现在到哪一步。 */
export function variantState(
  asset: AssetSnapshot,
  variant: AssetVariantSnapshot
): ItemState {
  const plans = asset.plans.filter(
    (plan) =>
      plan.variantId === variant.id &&
      plan.request.target !== "scene" &&
      plan.status !== "DRAFT"
  );
  if (plans.some(({ status }) => status === "UNKNOWN")) return "unknown";
  if (plans.some(({ status }) => ["QUEUED", "RUNNING"].includes(status)))
    return "drawing";
  if (approvedIn(variant)) return "ready";
  if (variantImages(variant).length) return "pick";
  return plans.length ? "failed" : "missing";
}

export function itemState(asset?: AssetSnapshot): ItemState {
  const base = baseVariant(asset);
  return asset && base ? variantState(asset, base) : "missing";
}

/** 主图换掉以后，照旧主图做的样子就对不上了。 */
export const lookIsStale = (
  asset: AssetSnapshot,
  variant: AssetVariantSnapshot
) => {
  const main = approvedImage(asset);
  return !main || !variant.parentMediaIds.includes(main.id);
};

/** 要出图的人物、场景、道具。 */
export const needsImage = (item: EpisodeItem) =>
  item.selected &&
  imageMethod(item.method) &&
  ["character", "location", "prop"].includes(item.kind);
