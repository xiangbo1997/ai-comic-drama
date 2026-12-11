import { type NextRequest, NextResponse } from "next/server";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  readStoryboardSegmentVideo,
  storyboardSegmentVideoQuery,
  storyboardSegmentVideoRequest,
  submitStoryboardSegmentVideo,
} from "@/services/storyboard-segment-video";

type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const { id } = await params;
      const search = request.nextUrl.searchParams;
      const target = storyboardSegmentVideoQuery.parse({
        sceneId: search.get("sceneId"),
        videoConfigId: search.get("videoConfigId") ?? undefined,
      });
      return readStoryboardSegmentVideo(userId, id, target);
    },
    "storyboard"
  );
}

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const limit = await rateLimiters.videoGeneration(request, userId);
      if (!limit.success)
        return NextResponse.json(
          { error: "视频生成请求过于频繁，请稍后重试。" },
          { status: 429, headers: rateLimitHeaders(limit) }
        );
      const body = storyboardSegmentVideoRequest.parse(
        await writingBody(request, 96 * 1024)
      );
      const result = await submitStoryboardSegmentVideo(
        userId,
        (await params).id,
        body
      );
      return NextResponse.json(result, {
        status: 202,
        headers: { "Cache-Control": "private, no-store" },
      });
    },
    "storyboard"
  );
}
