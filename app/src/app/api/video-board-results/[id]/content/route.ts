import type { NextRequest } from "next/server";
import { privateDerivedAssetResponse } from "@/services/assets/derived-media";
import { writingApi } from "@/services/screenplay/http";
import { readVideoBoardResult } from "@/services/video-board-generation";
export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const result = await readVideoBoardResult(userId, (await params).id);
      const response = await privateDerivedAssetResponse(
        userId,
        result.outputKey!,
        result.contentHash!,
        request,
        result.mimeType ?? "video/mp4"
      );
      if (request.nextUrl.searchParams.get("download") === "1")
        response.headers.set(
          "Content-Disposition",
          `attachment; filename="video-${result.id}.mp4"`
        );
      return response;
    },
    "storyboard"
  );
}
export const HEAD = GET;
