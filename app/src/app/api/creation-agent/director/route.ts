import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { directorRequest } from "@/lib/director-production";
import {
  callDirectorTool,
  DirectorConflict,
} from "@/services/director/gateway";
export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const limit = await rateLimiters.strictPerUser(request, session.user.id);
  if (!limit.success)
    return NextResponse.json(
      { error: "提交过于频繁，请稍后重试。" },
      { status: 429, headers: rateLimitHeaders(limit) }
    );
  const parsed = directorRequest.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: "请核对填写内容和作品版本。" },
      { status: 400 }
    );
  try {
    const result = await callDirectorTool(session.user.id, parsed.data);
    return NextResponse.json(result, {
      status: result.status === "queued" ? 202 : 200,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof DirectorConflict
            ? error.message
            : "暂未核实保存结果，请刷新查看最新记录后再试。",
      },
      { status: error instanceof DirectorConflict ? 409 : 503 }
    );
  }
}
