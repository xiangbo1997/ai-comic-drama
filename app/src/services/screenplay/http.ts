import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { z } from "zod";
import { createLogger } from "@/lib/logger";
import { WritingHttpError } from "./errors";
export { WritingHttpError } from "./errors";
const log = createLogger("api:screenplay");
export const WRITING_SETTINGS_BODY_LIMIT = 2_500_000;
function sameWritingOrigin(origin: string, request: NextRequest) {
  try {
    const parsed = new URL(origin);
    // TLS可在本机反代终止；Host由同源浏览器/反代传递，不把协议差异误拒为跨站。
    return (
      ["https:", "http:"].includes(parsed.protocol) &&
      parsed.host === (request.headers.get("host") || new URL(request.url).host)
    );
  } catch {
    return false;
  }
}
export async function writingApi(
  request: NextRequest,
  run: (userId: string) => Promise<Response | unknown>,
  feature: "writing" | "storyboard" = "writing"
) {
  const session = await auth();
  if (!session?.user?.id || session.user.status === "BANNED")
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  if (
    feature === "writing" &&
    process.env.SCREENPLAY_WRITING_ENABLED !== "true"
  )
    return NextResponse.json(
      { error: "剧本撰写正在准备，请稍后再试" },
      { status: 503 }
    );
  if (request.method !== "GET") {
    const origin = request.headers.get("origin");
    if (
      (origin && !sameWritingOrigin(origin, request)) ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
    const limit = await rateLimiters.default(request, session.user.id);
    if (!limit.success)
      return NextResponse.json(
        { error: "操作过于频繁，请稍后重试" },
        { status: 429, headers: rateLimitHeaders(limit) }
      );
  }
  try {
    const result = await run(session.user.id);
    return result instanceof Response
      ? result
      : NextResponse.json(result, {
          headers: { "Cache-Control": "private, no-store" },
        });
  } catch (error) {
    if (error instanceof z.ZodError)
      return NextResponse.json(
        { error: "参数无效，请核对字段、字数和版本" },
        { status: 400 }
      );
    if (
      error instanceof Error &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status >= 400 &&
      error.status < 500
    )
      return NextResponse.json(
        {
          error: error.message,
          ...("code" in error &&
            typeof error.code === "string" && { code: error.code }),
        },
        { status: error.status }
      );
    log.error("Writing operation failed", {
      type: error instanceof Error ? error.name : typeof error,
    });
    return NextResponse.json(
      { error: "操作未完成，已保存的稿件不受影响，请重新读取状态" },
      { status: 500 }
    );
  }
}
export async function writingBody(
  request: NextRequest,
  maxBytes = 1024 * 1024
): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new WritingHttpError("提交内容过大", 413);
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw new WritingHttpError("请提交JSON格式请求");
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new WritingHttpError("提交内容过大", 413);
      }
      chunks.push(value);
    }
  }
  const raw = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString(
    "utf8"
  );
  try {
    return JSON.parse(raw);
  } catch {
    throw new WritingHttpError("提交内容不是有效JSON");
  }
}
