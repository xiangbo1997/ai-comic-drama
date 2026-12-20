import type { NextRequest } from "next/server";
import { writingApi } from "@/services/screenplay/http";
import { importVideoEditClip } from "@/services/video-edit-import";

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) =>
      importVideoEditClip(
        userId,
        (await params).id,
        request.nextUrl.searchParams.get("operationId") ?? "",
        request.nextUrl.searchParams.get("name") ?? "",
        request
      ),
    "storyboard"
  );
}
