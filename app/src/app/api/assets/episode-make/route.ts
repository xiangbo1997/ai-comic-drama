import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  makeEpisodeImages,
  quoteEpisodeImages,
  readEpisodeAssets,
} from "@/services/assets/episode-make";
import { assetApi, assetBody } from "@/services/assets/http";

const TargetZ = z.object({
  workspaceId: z.string().min(1).max(128),
  episode: z.coerce.number().int().positive(),
});
const only = z.array(z.string().min(1).max(300)).min(1).max(100).optional();
const ActionZ = z.discriminatedUnion("action", [
  TargetZ.extend({ action: z.literal("quote"), only }).strict(),
  TargetZ.extend({
    action: z.literal("make"),
    only,
    token: z.string().length(64),
    operationId: z.uuid(),
  }).strict(),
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
    return input.action === "quote"
      ? quoteEpisodeImages(userId, input, input.only)
      : makeEpisodeImages(userId, input, input);
  });
}
