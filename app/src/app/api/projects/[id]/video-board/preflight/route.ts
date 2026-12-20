import type { NextRequest } from "next/server";
import { writingApi } from "@/services/screenplay/http";
import { readVideoBoardPreflight } from "@/services/video-composition-preflight";

type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => readVideoBoardPreflight(userId, (await params).id),
    "storyboard"
  );
}
