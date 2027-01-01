import { assetVariantScope, scopeCovers } from "./authoring";
import { imageMethod, type EpisodeItem } from "./episode-list";
import type { AssetSnapshot } from "./types";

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

export function candidateImages(asset?: AssetSnapshot) {
  return (baseVariant(asset)?.media ?? []).filter(
    (media) => media.technicalStatus === "valid" && !media.lateCandidate
  );
}

/** 选为主图，并且看图认可过，才算选好。 */
export function approvedImage(asset?: AssetSnapshot) {
  const base = baseVariant(asset);
  const media = base?.media.find(({ id }) => id === base.selectedMediaId);
  if (!base || !media || media.technicalStatus !== "valid") return;
  const scope = assetVariantScope(base);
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

export function itemState(asset?: AssetSnapshot): ItemState {
  const base = baseVariant(asset);
  if (!asset || !base) return "missing";
  const plans = asset.plans.filter(
    (plan) =>
      plan.variantId === base.id &&
      plan.request.target !== "scene" &&
      plan.status !== "DRAFT"
  );
  if (plans.some(({ status }) => status === "UNKNOWN")) return "unknown";
  if (plans.some(({ status }) => ["QUEUED", "RUNNING"].includes(status)))
    return "drawing";
  if (approvedImage(asset)) return "ready";
  if (candidateImages(asset).length) return "pick";
  return plans.length ? "failed" : "missing";
}

/** 要出图的人物、场景、道具。 */
export const needsImage = (item: EpisodeItem) =>
  item.selected &&
  imageMethod(item.method) &&
  ["character", "location", "prop"].includes(item.kind);
