import { z } from "zod";
import type { StoryboardState } from "./storyboard-analysis";
import type { AssetKind } from "./types";

const IdZ = z.string().trim().min(1).max(160);

export const SaveAssetSetZ = z
  .object({
    name: z.string().trim().min(1).max(120),
    operationId: IdZ,
  })
  .strict();

export const storyboardAssetSetZ = z.object({
  id: IdZ,
  name: z.string().min(1).max(120),
});

export type StoryboardAssetSet = z.infer<typeof storyboardAssetSetZ>;
export interface AssetSetMember {
  assetId: string;
  revisionId: string;
  kind: AssetKind;
  name: string;
  definition: Record<string, unknown>;
  storyboardStates?: (StoryboardState & {
    scope?: string;
    version?: number;
    shotHash?: string;
    sceneId?: string;
    episodeId: string;
    shotId: string;
  })[];
  images: Array<{
    variantId: string;
    variantName: string;
    /** 素材库里这张图的名字，“王秀莲-常态”。 */
    title?: string;
    mediaId: string;
    contentHash: string;
    imageLayout?: "character-sheet";
    /** 服务器确认是当前版本、用途已审的选定主图或同版四栏图。 */
    autoBind?: boolean;
  }>;
}

export interface AssetSet extends StoryboardAssetSet {
  projectId: string;
  projectTitle: string;
  members: AssetSetMember[];
}

export function assetSetVoice(member: AssetSetMember) {
  if (member.kind !== "character") return null;
  const { voiceId, voiceName, voiceProvider } = member.definition;
  if (typeof voiceId !== "string" || !voiceId.trim()) return null;
  return {
    id: voiceId.trim(),
    name:
      typeof voiceName === "string" && voiceName.trim()
        ? voiceName.trim()
        : voiceId.trim(),
    provider:
      typeof voiceProvider === "string" && voiceProvider.trim()
        ? voiceProvider.trim()
        : "volcano",
  };
}

export const projectAssetsHref = (id: string) =>
  `/assets/project/${encodeURIComponent(id)}`;

const normalizeName = (name: string) =>
  name.normalize("NFKC").trim().toLowerCase();

export function matchStoryboardAssets(
  set: AssetSet,
  scene: { location: string; characters: string[]; props: string[] },
  action: string
) {
  const names = {
    location: [scene.location],
    character: scene.characters,
    prop: scene.props,
  };
  const normalizedAction = normalizeName(action);
  const location = normalizeName(scene.location);
  return set.members.filter((member) => {
    const name = normalizeName(member.name);
    return (
      names[member.kind].some((value) => normalizeName(value) === name) ||
      (member.kind === "location" &&
        name.length > 1 &&
        location.includes(name)) ||
      (member.kind === "prop" &&
        name.length > 1 &&
        normalizedAction.includes(name))
    );
  });
}
