import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { videoBoardSaveSchema } from "@/lib/video-board";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "@/services/video-board-store";
import { withClipNeeds } from "@/services/video-page";
type Context = { params: Promise<{ id: string }> };
export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => ({
      board: await withClipNeeds(
        userId,
        await readVideoBoardWorkspace(
          userId,
          (await params).id,
          undefined,
          true
        )
      ),
    }),
    "storyboard"
  );
}
export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const input = videoBoardSaveSchema.parse(
        await writingBody(request, 6 * 1024 * 1024)
      );
      return {
        board: await saveVideoBoardWorkspace(userId, (await params).id, input),
      };
    },
    "storyboard"
  );
}
