import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  listVideoBoardGenerations,
  retryVideoBoardResult,
  resumeVideoBoardResult,
  submitVideoBoardGeneration,
  videoBoardGenerateSchema,
} from "@/services/video-board-generation";
type Context = { params: Promise<{ id: string }> };
export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => listVideoBoardGenerations(userId, (await params).id),
    "storyboard"
  );
}
export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const body = await writingBody(request, 64 * 1024);
      if (
        body &&
        typeof body === "object" &&
        "action" in body &&
        body.action === "resume"
      ) {
        const resume = z
          .object({
            action: z.literal("resume"),
            resultId: z.string().min(1).max(160),
          })
          .strict()
          .parse(body);
        return resumeVideoBoardResult(
          userId,
          (await params).id,
          resume.resultId
        );
      }
      if (
        body &&
        typeof body === "object" &&
        "action" in body &&
        body.action === "retry"
      ) {
        const retry = z
          .object({
            action: z.literal("retry"),
            resultId: z.string().min(1).max(160),
            operationId: z.string().min(1).max(160),
            /** 作者确认换 Muse 账号继续。 */
            switchAccount: z.literal(true).optional(),
          })
          .strict()
          .parse(body);
        return retryVideoBoardResult(
          userId,
          (await params).id,
          retry.resultId,
          retry.operationId,
          retry.switchAccount
        );
      }
      const limit = await rateLimiters.videoGeneration(request, userId);
      if (!limit.success)
        return NextResponse.json(
          { error: "视频请求过于频繁，请稍后重试" },
          { status: 429, headers: rateLimitHeaders(limit) }
        );
      return NextResponse.json(
        await submitVideoBoardGeneration(
          userId,
          (await params).id,
          videoBoardGenerateSchema.parse(body)
        ),
        { status: 202, headers: { "Cache-Control": "private, no-store" } }
      );
    },
    "storyboard"
  );
}
