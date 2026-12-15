import type { NextRequest } from "next/server";
import { videoEditActionSchema } from "@/lib/video-edit";
import {
  readVideoEditWorkspace,
  updateVideoEditTimeline,
} from "@/services/video-edit";
import { writingApi, writingBody } from "@/services/screenplay/http";

type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      return readVideoEditWorkspace(
        userId,
        (await params).id,
        request.nextUrl.searchParams.get("source") !== "files"
      );
    },
    "storyboard"
  );
}

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const action = videoEditActionSchema.parse(
        await writingBody(request, 64 * 1024)
      );
      return updateVideoEditTimeline(userId, (await params).id, action);
    },
    "storyboard"
  );
}
