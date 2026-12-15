import type { NextRequest } from "next/server";
import { z } from "zod";
import { assetApi, assetBody } from "@/services/assets/http";
import {
  getStoryboardAnalysis,
  handleStoryboardAnalysis,
  InternalStoryboardAnalysisSourceZ,
  StoryboardAnalysisRequestZ,
} from "@/services/assets/storyboard-analysis";

export function GET(request: NextRequest) {
  return assetApi(request, (userId) => {
    const q = request.nextUrl.searchParams;
    const source = q.has("scope")
      ? InternalStoryboardAnalysisSourceZ.parse({
          scope: q.get("scope"),
          version: q.get("version"),
          episodeId: q.get("episodeId") ?? undefined,
        })
      : undefined;
    return getStoryboardAnalysis(
      userId,
      z
        .string()
        .min(1)
        .max(256)
        .optional()
        .parse(q.get("projectId") ?? undefined),
      q.get("id") ?? undefined,
      source
    );
  });
}
export function POST(request: NextRequest) {
  return assetApi(request, async (userId) =>
    handleStoryboardAnalysis(
      userId,
      StoryboardAnalysisRequestZ.parse(
        await assetBody(request, 4 * 1024 * 1024)
      )
    )
  );
}
