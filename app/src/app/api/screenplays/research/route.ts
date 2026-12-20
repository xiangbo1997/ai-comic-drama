import { after, type NextRequest } from "next/server";
import { z } from "zod";
import {
  hasScreenplayResearchInput,
  ScreenplayResearchInputZ,
} from "@/lib/screenplay/research";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  readScreenplayResearch,
  startScreenplayResearch,
} from "@/services/screenplay/research-task";

export const maxDuration = 600;
const RequestZ = ScreenplayResearchInputZ.extend({
  operationId: z.uuid(),
}).refine(hasScreenplayResearchInput, "请填写公开关键词或创作需求");

export async function GET(request: NextRequest) {
  return writingApi(request, (userId) =>
    readScreenplayResearch(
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
        { error: "搜索过于频繁，请稍后重试" },
        { status: 429, headers: rateLimitHeaders(limit) }
      );
    const run = await startScreenplayResearch(userId, operationId, input);
    if (run) after(run);
    return readScreenplayResearch(userId, operationId);
  });
}
