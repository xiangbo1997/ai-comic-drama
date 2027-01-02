import type { NextRequest } from "next/server";
import { z } from "zod";
import { videoEditActionSchema } from "@/lib/video-edit";
import { editPage, fillEdit } from "@/services/edit-page";
import {
  readVideoEditWorkspace,
  updateVideoEditTimeline,
} from "@/services/video-edit";
import { writingApi, writingBody } from "@/services/screenplay/http";

const fillSchema = z.object({ action: z.literal("fill") });
type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const { searchParams } = request.nextUrl;
      if (searchParams.get("view") === "page")
        return editPage(userId, (await params).id);
      return readVideoEditWorkspace(
        userId,
        (await params).id,
        searchParams.get("source") !== "files"
      );
    },
    "storyboard"
  );
}

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const body = await writingBody(request, 64 * 1024);
      if (fillSchema.safeParse(body).success)
        return fillEdit(userId, (await params).id);
      const action = videoEditActionSchema.parse(body);
      return updateVideoEditTimeline(userId, (await params).id, action);
    },
    "storyboard"
  );
}
