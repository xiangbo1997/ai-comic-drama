import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import { stageByWords, stageWordsSchema } from "@/services/stage-words";
import { requireVideoBoardProject } from "@/services/video-board-store";

type Context = { params: Promise<{ id: string }> };
export const maxDuration = 120;

/** 导演台里的一句话搭场景。只算出新摆位，作者点保存才写回。 */
export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      await requireVideoBoardProject(userId, (await params).id);
      const { card, stage, shot, words } = stageWordsSchema.parse(
        await writingBody(request)
      );
      return stageByWords(userId, card, stage, shot, words);
    },
    "storyboard"
  );
}
