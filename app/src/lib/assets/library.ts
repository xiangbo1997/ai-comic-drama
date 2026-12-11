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
