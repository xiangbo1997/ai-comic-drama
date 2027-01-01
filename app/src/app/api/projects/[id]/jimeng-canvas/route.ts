import type { NextRequest } from "next/server";
import { checkJimengCanvas } from "@/services/jimeng-canvas/check";
import { writingApi } from "@/services/screenplay/http";

type Context = { params: Promise<{ id: string }> };

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => checkJimengCanvas(userId, (await params).id),
    "storyboard"
  );
}
