import { NextResponse, type NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  adoptVideoBoardResult,
  videoBoardAdoptSchema,
} from "@/services/video-board-adoption";
export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const result = await adoptVideoBoardResult(
        userId,
        (await params).id,
        videoBoardAdoptSchema.parse(await writingBody(request))
      );
      if ("conflict" in result)
        return NextResponse.json(result, {
          status: 409,
          headers: { "Cache-Control": "private, no-store" },
        });
      return result;
    },
    "storyboard"
  );
}
