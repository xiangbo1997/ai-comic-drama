import { after, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { StoryCardInputZ } from "@/lib/screenplay/story-card";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  readStoryCards,
  startStoryCards,
} from "@/services/screenplay/story-card";

export const maxDuration = 240;
const RequestZ = StoryCardInputZ.extend({ operationId: z.uuid() });

export async function GET(request: NextRequest) {
  return writingApi(request, (userId) =>
    readStoryCards(
      userId,
      z.uuid().parse(request.nextUrl.searchParams.get("operationId"))
    )
  );
}

export async function POST(request: NextRequest) {
  return writingApi(request, async (userId) => {
    const { operationId, ...input } = RequestZ.parse(
      await writingBody(request, 128 * 1024)
    );
    const limit = await rateLimiters.strictPerUser(request, userId);
    if (!limit.success)
      return Response.json(
        { error: "点得太快了，请稍后再试" },
        { status: 429, headers: rateLimitHeaders(limit) }
      );
    const run = await startStoryCards(userId, operationId, input);
    if (run) after(run);
    return readStoryCards(userId, operationId);
  });
}
