import { ScreenplaySeriesActionZ } from "@/lib/screenplay/series";
import type { NextRequest } from "next/server";
import { writingApi, writingBody } from "@/services/screenplay/http";
import {
  controlScreenplaySeries,
  readScreenplaySeries,
} from "@/services/screenplay/series";

type Context = { params: Promise<{ id: string }> };
export const maxDuration = 60;

export function GET(request: NextRequest, context: Context) {
  return writingApi(request, async (userId) =>
    readScreenplaySeries(userId, (await context.params).id)
  );
}

export function POST(request: NextRequest, context: Context) {
  return writingApi(request, async (userId) =>
    controlScreenplaySeries(
      userId,
      (await context.params).id,
      ScreenplaySeriesActionZ.parse(await writingBody(request, 2048))
    )
  );
}
