import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimitHeaders, rateLimiters } from "@/lib/rate-limit";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { recognizeVideoEditSubtitles } from "@/services/video-edit-subtitles";

export const maxDuration = 180;

const requestSchema = z.object({
  sceneId: z.string().min(1).max(128),
  expectedVersion: z.number().int().nonnegative(),
});

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const limit = await rateLimiters.audioGeneration(request, userId);
      if (!limit.success)
        return NextResponse.json(
          { error: "识别过于频繁，请稍后再试" },
          { status: 429, headers: rateLimitHeaders(limit) }
        );
      const input = requestSchema.parse(await writingBody(request, 4 * 1024));
      return recognizeVideoEditSubtitles(userId, (await params).id, input);
    },
    "storyboard"
  );
}
