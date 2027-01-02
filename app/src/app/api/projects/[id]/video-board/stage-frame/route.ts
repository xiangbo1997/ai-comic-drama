import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  createStageFrame,
  quoteStageFrame,
  stageFrameRequestSchema,
} from "@/services/stage-first-frame";

type Context = { params: Promise<{ id: string }> };
// 画图在请求里完成，留足图片模型的等待时间。
export const maxDuration = 180;

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const projectId = (await params).id;
      const input = stageFrameRequestSchema.parse(
        await writingBody(request, 1024 * 1024)
      );
      return input.action === "quote"
        ? quoteStageFrame(userId, projectId, input)
        : createStageFrame(userId, projectId, input);
    },
    "storyboard"
  );
}
