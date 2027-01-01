import type { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { prepareVideoEpisode, videoPage } from "@/services/video-page";

const target = z
  .object({
    workspaceId: z.string().min(1).max(128),
    episode: z.number().int().positive().max(9999),
  })
  .strict();

/** 视频页左边的作品、集数和单独片段。 */
export function GET(request: NextRequest) {
  return writingApi(request, (userId) => videoPage(userId), "storyboard");
}
/** 准备拍这一集。 */
export function POST(request: NextRequest) {
  return writingApi(
    request,
    async (userId) =>
      prepareVideoEpisode(userId, target.parse(await writingBody(request))),
    "storyboard"
  );
}
