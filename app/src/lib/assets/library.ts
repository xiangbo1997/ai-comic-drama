import type { AssetKind } from "./types";

export const ASSET_LIBRARIES = [
  { kind: "character", slug: "characters", label: "角色库", noun: "角色" },
  { kind: "prop", slug: "props", label: "道具库", noun: "道具" },
  { kind: "location", slug: "locations", label: "场景库", noun: "场景" },
] as const;

export function assetLibraryHref(
  kind: AssetKind,
  options: {
    assetId?: string;
    projectId?: string;
    q?: string;
    variant?: string;
    view?: string;
    action?: string;
  } = {}
) {
  const slug = ASSET_LIBRARIES.find((entry) => entry.kind === kind)?.slug;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options)) {
    if (value) params.set(key, value);
  }
  return `/assets/${slug}${params.size ? `?${params}` : ""}`;
}

export const ASSET_KIND_NAMES: Record<AssetKind, string> = {
  character: "角色",
  location: "场景",
  prop: "道具",
};

/** 素材页的地址。带上作品和集数，过去不用重新选。 */
export function assetsHref(
  options: {
    work?: string;
    episode?: number | string;
    tab?: "all";
    kind?: AssetKind;
    tool?: "sets" | "import" | "list";
    assetId?: string;
    q?: string;
  } = {}
) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(options))
    if (value) params.set(key, String(value));
  return `/assets${params.size ? `?${params}` : ""}`;
}
