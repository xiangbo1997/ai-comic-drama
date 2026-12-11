import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { videoBoardVoiceRequestSchema } from "@/lib/video-board-voice";
import {
  listVideoBoardVoiceJobs,
  submitVideoBoardVoice,
} from "@/services/video-board-voice";
type Context = { params: Promise<{ id: string }> };
export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => listVideoBoardVoiceJobs(userId, (await params).id),
    "storyboard"
  );
}
export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) =>
      submitVideoBoardVoice(
        userId,
        (await params).id,
        videoBoardVoiceRequestSchema.parse(
          await writingBody(request, 128 * 1024)
        )
      ),
    "storyboard"
  );
}
