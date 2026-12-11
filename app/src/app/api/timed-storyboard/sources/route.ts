import type { NextRequest } from "next/server";
import { z } from "zod";
import { writingApi } from "@/services/screenplay/http";
import {
  listTimedStoryboardSources,
  readTimedStoryboardSource,
  timedSourceScopeZ,
} from "@/services/timed-storyboard-sources";

export function GET(request: NextRequest) {
  return writingApi(
    request,
    async (userId) => {
      const scope = request.nextUrl.searchParams.get("scope");
      if (scope === null)
        return { items: await listTimedStoryboardSources(userId) };
      const version = z.coerce
        .number()
        .int()
        .positive()
        .parse(request.nextUrl.searchParams.get("version"));
      return readTimedStoryboardSource(
        userId,
        timedSourceScopeZ.parse(scope),
        version
      );
    },
    "storyboard"
  );
}
