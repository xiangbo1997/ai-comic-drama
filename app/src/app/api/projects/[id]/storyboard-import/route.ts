import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  readProjectStoryboard,
  saveProjectStoryboard,
  storyboardRequestSchema,
} from "@/services/video-storyboard";

import {
  promptPreviewQuery,
  readProductionPromptPreview,
} from "@/services/storyboard-prompt-preview";

type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const { id } = await params;
      const search = request.nextUrl.searchParams;
      if (!search.has("promptPreview"))
        return readProjectStoryboard(userId, id);
      return readProductionPromptPreview(
        userId,
        id,
        promptPreviewQuery.parse({
          sceneId: search.get("sceneId"),
          videoConfigId: search.get("videoConfigId") ?? undefined,
        })
      );
    },
    "storyboard"
  );
}

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) =>
      saveProjectStoryboard(
        userId,
        (await params).id,
        storyboardRequestSchema.parse(
          await writingBody(request, 4 * 1024 * 1024)
        )
      ),
    "storyboard"
  );
}
