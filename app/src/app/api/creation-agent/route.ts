import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { checkTextSafety } from "@/lib/content-safety";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import {
  CreationBriefDraftZ,
  CreationBriefZ,
  type CreationMessage,
} from "@/lib/creation-agent";
import {
  chatCreation,
  createCreationRun,
  readCreationRun,
  retryCreationRun,
  stopCreationRun,
} from "@/services/creation-agent";
import { createLogger } from "@/lib/logger";

const log = createLogger("api:creation-agent");

const MessageZ = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(6000),
});
const BodyZ = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("chat"),
    messages: z.array(MessageZ).max(24),
    brief: CreationBriefDraftZ,
    configId: z.string().trim().max(160).optional(),
    modelId: z.string().trim().max(160).optional(),
  }),
  z.object({
    action: z.literal("start"),
    brief: CreationBriefZ,
    configId: z.string().trim().min(1).max(160),
    modelId: z.string().trim().min(1).max(160),
    operationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  }),
  z.object({ action: z.literal("stop"), id: z.string().min(1).max(100) }),
  z.object({
    action: z.literal("retry"),
    id: z.string().min(1).max(100),
    token: z.string().uuid(),
  }),
]);

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") ?? undefined;
  const run = await readCreationRun(session.user.id, id);
  if (id && !run)
    return NextResponse.json({ error: "任务不存在" }, { status: 404 });
  return NextResponse.json({ run });
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id)
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limited = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limited.success)
    return NextResponse.json(
      {
        error: "Agent 请求过于频繁，请稍后重试",
        retryAfter: limited.retryAfter,
      },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  const parsed = BodyZ.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Agent 请求参数无效" }, { status: 400 });
  try {
    if (parsed.data.action === "chat") {
      const safety = checkTextSafety(
        parsed.data.messages.map((message) => message.content).join("\n")
      );
      if (!safety.safe)
        return NextResponse.json(
          { error: "内容不符合安全规范", reason: safety.reason },
          { status: 400 }
        );
      const result = await chatCreation(
        session.user.id,
        parsed.data.messages as CreationMessage[],
        {
          ...parsed.data.brief,
          title: parsed.data.brief.title || "未命名作品",
          requirements:
            parsed.data.brief.requirements || "请根据对话补全短剧创作需求",
        },
        parsed.data.configId,
        parsed.data.modelId
      );
      return NextResponse.json(result);
    }
    if (parsed.data.action === "start") {
      const safety = checkTextSafety(parsed.data.brief.requirements);
      if (!safety.safe)
        return NextResponse.json(
          { error: "故事需求不符合安全规范", reason: safety.reason },
          { status: 400 }
        );
      const run = await createCreationRun(
        session.user.id,
        parsed.data.brief,
        parsed.data.configId,
        parsed.data.modelId,
        parsed.data.operationId
      );
      return NextResponse.json({ run });
    }
    const run =
      parsed.data.action === "retry"
        ? await retryCreationRun(
            session.user.id,
            parsed.data.id,
            parsed.data.token
          )
        : await stopCreationRun(session.user.id, parsed.data.id);
    if (!run)
      return NextResponse.json({ error: "任务不存在" }, { status: 404 });
    return NextResponse.json({ run });
  } catch (error) {
    log.error("Creation agent request failed", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Agent 操作失败，请重试",
      },
      { status: 400 }
    );
  }
}
