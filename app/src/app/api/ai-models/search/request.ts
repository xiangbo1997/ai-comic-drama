import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { SearchSettingsError } from "@/services/ai/search-settings";
import type { z } from "zod";

export async function searchRequest(
  action: (userId: string) => Promise<unknown>
) {
  try {
    const userId = (await auth())?.user?.id;
    if (!userId)
      return NextResponse.json({ error: "请先登录。" }, { status: 401 });
    return NextResponse.json(await action(userId), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    if (error instanceof SearchSettingsError)
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "P2025" || error.code === "P2002")
    )
      return NextResponse.json(
        { error: "搜索配置已变化，请刷新后重试。" },
        { status: 409 }
      );
    return NextResponse.json(
      { error: "处理搜索配置失败，请稍后重试。" },
      { status: 500 }
    );
  }
}

export async function parseSearchRequest<T>(
  request: Request,
  schema: z.ZodType<T>
) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new SearchSettingsError(
      field === "model"
        ? "请填写合法的搜索模型 ID（最长 160 个字符）。"
        : field === "baseUrl"
          ? "请填写 HTTPS 网关或已放行的内部地址，去掉凭据和查询参数。"
          : field === "apiKey"
            ? "请检查搜索 API Key 中是否有空格或换行。"
            : "搜索配置参数无效，请刷新后重试。"
    );
  }
  return parsed.data;
}
