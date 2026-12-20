import type { NextRequest } from "next/server";
import { writingApi } from "@/services/screenplay/http";
import { readVideoCompositionManifest } from "@/services/video-composition-manifest";

type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => ({
      manifest: await readVideoCompositionManifest(userId, (await params).id),
    }),
    "storyboard"
  );
}
