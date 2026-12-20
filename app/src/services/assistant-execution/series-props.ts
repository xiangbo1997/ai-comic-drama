import { assetVariantScope } from "@/lib/assets/authoring";
import {
  CHARACTER_SHEET_INTENT,
  SERIES_SHEET_SOURCE,
} from "@/lib/assets/character-sheet";
import { assetApprovedForScope } from "@/lib/assets/contracts";
import { normalizeStoryboardAssetName } from "@/lib/assets/storyboard-intake";
import type { AssetScope } from "@/lib/assets/types";
import { prisma } from "@/lib/prisma";

type Prop = { id: string; name: string; currentRevisionId: string };
type PropReference = {
  assetId: string;
  revisionId: string;
  variantId: string;
  mediaId: string;
  contentHash: string;
  name: string;
};

function visibleAction(visual: string) {
  // 导入的动作描述也可能夹带台词。先摘去引语，保留同一行随后的动作。
  return normalizeStoryboardAssetName(
    visual
      .normalize("NFKC")
      .replace(
        /(?::[ \t]*)?(?:“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|"[^"\n]*"|‘[^’\n]*’|《[^》\n]*》)/gu,
        " "
      )
      .replace(/(?:画面|动作|镜头|特写|构图|焦点|道具|场景|机位)[ \t]*:/gu, " ")
      .replace(/(?::|【(?:对白|台词|旁白|画外音)】)[^\n]*/gu, " ")
      .replace(
        /(?:提到|提及|谈起|说起|聊到|提起(?=[^。,!?;\n]*的事))[^。,!?;\n]*/gu,
        " "
      )
  );
}

function mentionedProps(assets: Prop[], visual: string) {
  const names = new Map<string, Prop | null>();
  for (const asset of assets) {
    const name = normalizeStoryboardAssetName(asset.name);
    if (
      [...name].length < 2 ||
      /^(?:道具|物品|物件|东西|暂无|未知|待定|待核对|无道具)$/u.test(name)
    )
      continue;
    names.set(name, names.has(name) ? null : asset);
  }

  // 歧义或未通过审核的长名也要占住其原文，不能把“车钥匙”降级成“钥匙”。
  const matches: Prop[] = [];
  for (const name of [...names.keys()].sort((a, b) => b.length - a.length)) {
    const asset = names.get(name);
    let found = false;
    visual = visual.replaceAll(name, (text, index: number) => {
      const left = visual.slice(0, index);
      const right = visual.slice(index + text.length);
      if (
        (/[a-z0-9_]$/u.test(left) && /^[a-z0-9_]/u.test(name)) ||
        (/[a-z0-9_]$/u.test(name) && /^[a-z0-9_]/u.test(right))
      )
        return text;
      if (
        !/(?:画外的?|未展示|不展示|不出现|不入镜)$/u.test(left) &&
        !/^(?:未入镜|不入镜|不出现|不可见|在画外)/u.test(right)
      )
        found = true;
      return "\0";
    });
    if (asset && found) matches.push(asset);
  }
  return matches;
}

export async function seriesPropReferences(
  userId: string,
  assetIds: string[],
  visual: string
): Promise<PropReference[]> {
  if (!userId || !assetIds?.length || !visual?.trim()) return [];
  const action = visibleAction(visual);
  if (!action) return [];
  const owned = { userId, projectId: null, kind: "prop", deletedAt: null };
  const assets = await prisma.libraryAsset.findMany({
    where: {
      id: { in: assetIds },
      ...owned,
    },
    select: { id: true, name: true, currentRevisionId: true },
  });
  const props = mentionedProps(assets, action);
  if (!props.length) return [];

  const variants = await prisma.libraryAssetVariant.findMany({
    where: {
      userId,
      role: "base",
      selectedMediaId: { not: null },
      revisionId: { in: props.map((item) => item.currentRevisionId) },
      assetId: { in: props.map((item) => item.id) },
    },
    select: {
      id: true,
      userId: true,
      assetId: true,
      revisionId: true,
      role: true,
      name: true,
      axes: true,
      selectedMediaId: true,
    },
  });
  const selected = props.flatMap((asset) => {
    const bases = variants.filter(
      (variant) =>
        variant.userId === userId &&
        variant.assetId === asset.id &&
        variant.revisionId === asset.currentRevisionId &&
        variant.role === "base" &&
        variant.selectedMediaId
    );
    const [variant] = bases;
    return bases.length === 1 && variant.selectedMediaId
      ? [{ asset, variant, mediaId: variant.selectedMediaId }]
      : [];
  });
  if (!selected.length) return [];

  const media = await prisma.libraryAssetMedia.findMany({
    where: {
      userId,
      // 主图可能在前两次读取后被替换，取审核证据时复核完整的版本链。
      OR: selected.map(({ asset, variant, mediaId }) => ({
        id: mediaId,
        variant: {
          id: variant.id,
          userId,
          role: "base",
          assetId: asset.id,
          selectedMediaId: mediaId,
          revision: {
            id: asset.currentRevisionId,
            asset: {
              ...owned,
              id: asset.id,
              name: asset.name,
              currentRevisionId: asset.currentRevisionId,
            },
          },
        },
      })),
    },
    select: {
      id: true,
      userId: true,
      variantId: true,
      contentHash: true,
      technicalStatus: true,
      source: true,
      reviews: {
        where: { userId },
        select: {
          userId: true,
          contentHash: true,
          status: true,
          scope: true,
          revokedAt: true,
        },
      },
    },
  });
  return selected.flatMap(({ asset, variant }) => {
    const image = media.find(
      (item) =>
        item.id === variant.selectedMediaId &&
        item.userId === userId &&
        item.variantId === variant.id
    );
    const axes = variant.axes as Record<string, unknown> | null;
    if (
      !image ||
      !axes ||
      !image.contentHash ||
      axes.intent === CHARACTER_SHEET_INTENT ||
      image.source === SERIES_SHEET_SOURCE
    )
      return [];
    const scope = assetVariantScope({ name: variant.name, axes });
    const reviews = image.reviews
      .filter((r) => r.userId === userId && r.scope)
      .map((r) => ({ ...r, scope: r.scope as AssetScope }));
    if (!assetApprovedForScope({ ...image, reviews }, scope)) return [];
    return [
      {
        assetId: asset.id,
        revisionId: variant.revisionId,
        variantId: variant.id,
        mediaId: image.id,
        contentHash: image.contentHash,
        name: asset.name,
      },
    ];
  });
}
