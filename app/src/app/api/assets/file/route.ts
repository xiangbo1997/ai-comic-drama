import type { NextRequest } from "next/server";
import { z } from "zod";
import { ASSET_FILE_LIMIT, AssetFileZ } from "@/lib/assets/file";
import {
  exportAssetFile,
  exportLegacyAssetSet,
  importAssetFile,
} from "@/services/assets/file";
import { assetApi, assetBody, AssetHttpError } from "@/services/assets/http";

export function GET(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const id = z
      .string()
      .min(1)
      .max(160)
      .optional()
      .parse(request.nextUrl.searchParams.get("id") ?? undefined);
    const setId = z
      .string()
      .min(1)
      .max(160)
      .optional()
      .parse(request.nextUrl.searchParams.get("set") ?? undefined);
    const content = setId
      ? await exportLegacyAssetSet(userId, setId)
      : await exportAssetFile(userId, id);
    return new Response(content, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="assets.json"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}

export function POST(request: NextRequest) {
  return assetApi(request, async (userId) => {
    const operationId = z
      .uuid()
      .parse(request.nextUrl.searchParams.get("operationId"));
    const file = AssetFileZ.safeParse(
      await assetBody(request, ASSET_FILE_LIMIT)
    );
    if (!file.success)
      throw new AssetHttpError(
        "文件格式无效，请选择资产制作导出的 JSON 文件。"
      );
    return importAssetFile(userId, file.data, operationId);
  });
}
