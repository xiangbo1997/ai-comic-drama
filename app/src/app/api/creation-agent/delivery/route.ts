import { authorizeDirector } from "@/services/director-automation";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { controlDirectorRun } from "@/services/director-run-store";
const Control = z
  .object({
    id: z.string().regex(/^[0-9a-f]{64}$/u),
    sequence: z.number().int().positive(),
    action: z.enum(["pause", "resume", "authorize"]),
    extra: z.number().int().nonnegative().optional(),
  })
  .strict();
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limited = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limited.success)
    return NextResponse.json(
      { error: "请稍后重试" },
      { status: 429, headers: rateLimitHeaders(limited) }
    );
  const data = Control.safeParse(await request.json().catch(() => null));
  if (!data.success)
    return NextResponse.json({ error: "请重新读取制作进度" }, { status: 400 });
  const { id, sequence, action } = data.data;
  if (action === "resume" && process.env.DIRECTOR_RUNS !== "1")
    return NextResponse.json(
      { error: "后台跟进已关闭，请在画板核对原订单。" },
      { status: 409 }
    );
  const ok =
    action === "authorize"
      ? await authorizeDirector(
          session.user.id,
          id,
          sequence,
          data.data.extra ?? -1
        )
      : await controlDirectorRun(session.user.id, id, sequence, action);
  return ok
    ? NextResponse.json({ ok })
    : NextResponse.json(
        { error: "进度已更新，请核对最新状态。" },
        { status: 409 }
      );
}
