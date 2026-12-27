import { type NextRequest, NextResponse } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  qualityCommand,
  readQuality,
  updateQuality,
  evidenceFrame,
} from "@/services/video-quality";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
type Context = { params: Promise<{ id: string }> };
export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const { id } = await params;
      const query = request.nextUrl.searchParams;
      const reviewId = query.get("frame");
      if (!reviewId) return readQuality(userId, id);
      const limit = await rateLimiters.default(request, userId);
      if (!limit.success)
        return NextResponse.json(
          { error: "取帧过于频繁，请稍后再试" },
          { status: 429, headers: rateLimitHeaders(limit) }
        );
      return evidenceFrame(userId, id, reviewId, Number(query.get("atMs")));
    },
    "storyboard"
  );
}
export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const command = qualityCommand.parse(
        await writingBody(request, 4 * 1024 * 1024)
      );
      const data = await updateQuality(userId, (await params).id, command);
      return NextResponse.json(data, {
        status: command.action === "inspect" ? 202 : 200,
        headers: { "Cache-Control": "private, no-store" },
      });
    },
    "storyboard"
  );
}
