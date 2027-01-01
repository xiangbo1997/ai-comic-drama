import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  makeEpisodeImages,
  openEpisodeItems,
  quoteEpisodeImages,
  readEpisodeAssets,
} from "@/services/assets/episode-make";
import {
  adoptAssetImage,
  rewriteAssetLook,
} from "@/services/assets/episode-item";
import { readAsset } from "@/services/assets/store";
import { assetApi, assetBody } from "@/services/assets/http";

const TargetZ = z.object({
  workspaceId: z.string().min(1).max(128),
  episode: z.coerce.number().int().positive(),
});
const only = z.array(z.string().min(1).max(300)).min(1).max(100).optional();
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
      assetId: z.string().min(1).max(128),
      mediaId: z.string().min(1).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal("rewrite"),
      assetId: z.string().min(1).max(128),
      change: z.string().trim().min(1).max(1000),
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
      case "rewrite":
        return rewriteAssetLook(
          userId,
          await readAsset(userId, input.assetId),
          input.change
        );
    }
  });
}
