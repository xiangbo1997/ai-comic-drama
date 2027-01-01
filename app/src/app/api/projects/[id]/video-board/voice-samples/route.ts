import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  createMuseVoiceSample,
  museVoiceSampleRequestSchema,
  quoteMuseVoiceSamples,
} from "@/services/muse-voice-samples";

type Context = { params: Promise<{ id: string }> };
// 合成在请求内完成，留足语音服务的等待时间。
export const maxDuration = 180;

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const projectId = (await params).id;
      const input = museVoiceSampleRequestSchema.parse(
        await writingBody(request, 16 * 1024)
      );
      return input.action === "quote"
        ? quoteMuseVoiceSamples(userId, projectId, input.assetIds)
        : createMuseVoiceSample(userId, projectId, input);
    },
    "storyboard"
  );
}
