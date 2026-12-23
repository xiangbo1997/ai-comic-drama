import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { auth } from "@/lib/auth";
import { checkTextSafety } from "@/lib/content-safety";
import { rateLimitHeaders, rateLimiters } from "@/lib/rate-limit";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";

const log = createLogger("api:creation-conversation");
const ThreadZ = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u);
const SessionZ = z.string().uuid().optional();
const MessageZ = z
  .object({
    thread: ThreadZ,
    sessionId: SessionZ,
    requestId: z.string().uuid(),
    retryToken: z.string().uuid().optional(),
    seriesId: ThreadZ.optional(),
    message: z.string().trim().min(1).max(6000),
    configId: z.string().trim().min(1).max(160).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const thread = ThreadZ.safeParse(
    request.nextUrl.searchParams.get("thread") ?? "new"
  );
  if (!thread.success)
    return NextResponse.json({ error: "会话编号无效" }, { status: 400 });
  const chat = SessionZ.safeParse(
    request.nextUrl.searchParams.get("session") ?? undefined
  );
  if (!chat.success)
    return NextResponse.json({ error: "会话编号无效" }, { status: 400 });
  try {
    return NextResponse.json(
      await readCreationConversation(session.user.id, thread.data, chat.data),
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("制作状态读取失败", error);
    return NextResponse.json(
      { error: "暂时无法读取制作状态，请稍后重试。" },
      { status: 503, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limited = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limited.success)
    return NextResponse.json(
      { error: "请求过于频繁，请稍后重试" },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  const body = MessageZ.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return NextResponse.json({ error: "消息参数无效" }, { status: 400 });
  if (!checkTextSafety(body.data.message).safe)
    return NextResponse.json(
      { error: "消息内容不符合内容规范" },
      { status: 400 }
    );
  try {
    return NextResponse.json(
      await submitCreationTurn(session.user.id, body.data),
      { status: 202 }
    );
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "消息未提交，请重试" },
      { status: 409 }
    );
  }
}
