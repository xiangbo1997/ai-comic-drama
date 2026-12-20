import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  assistantErrorResponse,
  assistantQuery,
  assistantUser,
} from "@/lib/assistant-api";
import {
  readAssistantDirector,
  resolveAssistantScope,
} from "@/services/assistant-store";

type Params = { params: Promise<{ requestId: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const userId = await assistantUser(request);
    if (userId instanceof NextResponse) return userId;
    const scope = await resolveAssistantScope(userId, assistantQuery(request));
    const requestId = z.uuid().parse((await params).requestId);
    const director = await readAssistantDirector(userId, scope, requestId);
    if (!director)
      return NextResponse.json({ error: "导演计划不存在" }, { status: 404 });
    return NextResponse.json(
      { requestId, plan: director.plan, request: director.request },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return assistantErrorResponse(error);
  }
}
