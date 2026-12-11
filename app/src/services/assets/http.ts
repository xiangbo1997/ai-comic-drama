import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { createLogger } from "@/lib/logger";

const log = createLogger("api:assets");
const privateHeaders = { "Cache-Control": "private, no-store" };
export class AssetHttpError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
  }
}
export const assetJsonResponse = (data: unknown, status = 200) =>
  NextResponse.json({ data }, { status, headers: privateHeaders });
const failure = (error: string, status: number, extra?: HeadersInit) => {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "private, no-store");
  return NextResponse.json({ error }, { status, headers });
};

export async function assetApi(
  request: NextRequest,
  run: (userId: string) => Promise<unknown | Response>,
  options: { historicalRead?: boolean } = {}
): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) return failure("请先登录", 401);
  const historicalRead =
    options.historicalRead && ["GET", "HEAD"].includes(request.method);
  if (process.env.UNIFIED_ASSETS_ENABLED !== "true" && !historicalRead)
    return failure("资产库尚未启用", 503);
  if (!["GET", "HEAD"].includes(request.method)) {
    const origin = request.headers.get("origin");
    let sameOrigin = true;
    if (origin) {
      try {
        const parsed = new URL(origin);
        sameOrigin =
          ["https:", "http:"].includes(parsed.protocol) &&
          parsed.host ===
            (request.headers.get("host") || new URL(request.url).host);
      } catch {
        sameOrigin = false;
      }
    }
    if (!sameOrigin || request.headers.get("sec-fetch-site") === "cross-site")
      return failure("请求来源无效", 403);
    const limit = await rateLimiters.default(request, session.user.id);
    if (!limit.success)
      return failure("操作过于频繁，请稍后重试", 429, rateLimitHeaders(limit));
  }
  try {
    const result = await run(session.user.id);
    return result instanceof Response ? result : assetJsonResponse(result);
  } catch (error) {
    if (error instanceof z.ZodError)
      return failure("参数无效，请核对字段和版本", 400);
    if (
      error instanceof Error &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status >= 400 &&
      error.status < 500
    )
      return failure(error.message, error.status);
    // 外部模型错误可能包含私有URL、正文或凭据；仅保留错误类型。
    log.error("资产操作未完成", {
      type: error instanceof Error ? error.name : typeof error,
    });
    return failure("操作未完成，请重新读取状态；已有资产仍保留", 500);
  }
}

export async function assetBytes(
  request: NextRequest,
  maxBytes: number
): Promise<Buffer> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > maxBytes) throw new AssetHttpError("提交内容过大", 413);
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
        throw new AssetHttpError("提交内容过大", 413);
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks);
}
export async function assetBody(
  request: NextRequest,
  maxBytes = 256 * 1024
): Promise<unknown> {
  if (!request.headers.get("content-type")?.includes("application/json"))
    throw new AssetHttpError("请提交JSON格式请求", 415);
  const raw = await assetBytes(request, maxBytes);
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw new AssetHttpError("提交内容不是有效JSON");
  }
}
