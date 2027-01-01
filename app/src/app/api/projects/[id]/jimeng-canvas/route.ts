import type { NextRequest } from "next/server";
import { z } from "zod";
import {
  pauseJimengImport,
  readJimengCanvas,
  startJimengImport,
  stepJimengImport,
} from "@/services/jimeng-canvas/import";
import { writingApi, writingBody } from "@/services/screenplay/http";

// 上传一张资产图最长等 4 分钟。
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };
const inputSchema = z
  .object({ action: z.enum(["start", "step", "stop", "renew"]) })
  .strict();

export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => readJimengCanvas(userId, (await params).id),
    "storyboard"
  );
}

export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const { id } = await params;
      const { action } = inputSchema.parse(await writingBody(request));
      if (action === "step") return stepJimengImport(userId, id);
      if (action === "stop") return pauseJimengImport(userId, id);
      return startJimengImport(userId, id, action === "renew");
    },
    "storyboard"
  );
}
