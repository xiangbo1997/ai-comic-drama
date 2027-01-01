import type { NextRequest } from "next/server";
import { z } from "zod";
import { beginJimengAuth, readJimengAuth } from "@/services/jimeng-canvas/auth";
import { writingApi, writingBody } from "@/services/screenplay/http";

const inputSchema = z.object({ restart: z.boolean().optional() }).strict();

export function GET(request: NextRequest) {
  return writingApi(
    request,
    (userId) =>
      readJimengAuth(userId, request.nextUrl.searchParams.has("waiting")),
    "storyboard"
  );
}

export function POST(request: NextRequest) {
  return writingApi(
    request,
    async (userId) =>
      beginJimengAuth(
        userId,
        inputSchema.parse(await writingBody(request)).restart
      ),
    "storyboard"
  );
}
