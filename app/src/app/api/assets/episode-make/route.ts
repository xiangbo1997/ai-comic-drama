import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  makeEpisodeImages,
  openEpisodeItems,
  quoteEpisodeImages,
  readEpisodeAssets,
  writeNewLook,
} from "@/services/assets/episode-make";
import {
  adoptAssetImage,
  describeAssetChange,
  renameAssetImage,
} from "@/services/assets/episode-item";
import {
  addAssetLook,
  makeAssetImage,
  quoteAssetImage,
} from "@/services/assets/asset-images";
import { LOOK_KINDS } from "@/lib/assets/looks";
import { readAsset, restoreAssetRevision } from "@/services/assets/store";
import { assetApi, assetBody } from "@/services/assets/http";

const TargetZ = z.object({
  workspaceId: z.string().min(1).max(128),
  episode: z.coerce.number().int().positive(),
});
const only = z.array(z.string().min(1).max(300)).min(1).max(100).optional();
const assetId = z.string().min(1).max(128);
const variantId = z.string().min(1).max(128).optional();
const ActionZ = z.discriminatedUnion("action", [
  TargetZ.extend({ action: z.literal("open") }).strict(),
  TargetZ.extend({ action: z.literal("quote"), only }).strict(),
  TargetZ.extend({
    action: z.literal("make"),
    only,
    token: z.string().length(64),
    operationId: z.uuid(),
  }).strict(),
  z
    .object({
      action: z.literal("adopt"),
      assetId,
      mediaId: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal("rename-image"),
      assetId,
      mediaId: z.string().min(1).max(128),
      name: z.string().trim().max(40),
    })
    .strict(),
  z
    .object({
      action: z.literal("rewrite"),
      assetId,
      change: z.string().trim().min(1).max(1000),
    })
    .strict(),
  TargetZ.partial()
    .extend({
      action: z.literal("write-look"),
      kind: z.enum(["character", "location", "prop"]),
      name: z.string().trim().min(1).max(100),
      facts: z.string().trim().max(4000).default(""),
    })
    .strict(),
  z.object({ action: z.literal("quote-image"), assetId, variantId }).strict(),
  z
    .object({
      action: z.literal("make-image"),
      assetId,
      variantId,
      token: z.string().length(64),
      operationId: z.uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("add-look"),
      assetId,
      kind: z.enum(LOOK_KINDS),
      text: z.string().trim().max(300).default(""),
      name: z.string().trim().max(60).optional(),
      operationId: z.uuid(),
    })
    .strict(),
  z
    .object({
      action: z.literal("restore"),
      assetId,
      revisionId: z.string().min(1).max(128),
      expectedVersion: z.number().int().positive(),
    })
    .strict(),
]);

export function GET(request: NextRequest) {
  return assetApi(request, (userId) =>
    readEpisodeAssets(
      userId,
      TargetZ.parse(Object.fromEntries(request.nextUrl.searchParams))
    )
  );
}

export function POST(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const input = ActionZ.parse(await assetBody(request));
    switch (input.action) {
      case "open":
        return openEpisodeItems(userId, input);
      case "quote":
        return quoteEpisodeImages(userId, input, input.only);
      case "make":
        return makeEpisodeImages(userId, input, input);
      case "adopt":
        return adoptAssetImage(
          userId,
          await readAsset(userId, input.assetId),
          input.mediaId,
          "作者看图后采用"
        );
      case "rename-image":
        return renameAssetImage(
          userId,
          await readAsset(userId, input.assetId),
          input.mediaId,
          input.name
        );
      case "rewrite":
        return {
          description: await describeAssetChange(
            userId,
            await readAsset(userId, input.assetId),
            input.change
          ),
        };
      case "write-look":
        return writeNewLook(userId, input);
      case "quote-image":
        return quoteAssetImage(userId, input.assetId, input.variantId);
      case "make-image":
        return makeAssetImage(userId, input.assetId, input);
      case "add-look":
        return addAssetLook(
          userId,
          await readAsset(userId, input.assetId),
          input
        );
      case "restore":
        return restoreAssetRevision(userId, input.assetId, input);
    }
  });
}
