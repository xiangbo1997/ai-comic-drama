import { NextResponse, type NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  adoptVideoBoardResult,
  videoBoardAdoptSchema,
  undoReviewedAdoptionSchema,
  undoReviewedAdoption,
  pickVideoBoardResult,
  pickVideoBoardResultSchema,
} from "@/services/video-board-adoption";
export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const body = await writingBody(request);
      if (
        body &&
        typeof body === "object" &&
        "action" in body &&
        body.action === "undo"
      )
        return undoReviewedAdoption(
          userId,
          (await params).id,
          undoReviewedAdoptionSchema.parse(body)
        );
      if (
        body &&
        typeof body === "object" &&
        "action" in body &&
        body.action === "use"
      )
        return pickVideoBoardResult(
          userId,
          (await params).id,
          pickVideoBoardResultSchema.parse(body).resultId
        );
      const result = await adoptVideoBoardResult(
        userId,
        (await params).id,
        videoBoardAdoptSchema.parse(body)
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
