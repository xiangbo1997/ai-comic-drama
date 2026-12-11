import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { assetApi, AssetHttpError } from "@/services/assets/http";
import { privateAssetImageResponse } from "@/services/assets/private-media";
import { privateDerivedAssetResponse } from "@/services/assets/derived-media";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: NextRequest, { params }: Context) {
  return assetApi(
    request,
    async (userId) => {
      const render = await prisma.libraryAssetRender.findFirst({
        where: { id: (await params).id, userId },
      });
      if (!render) throw new AssetHttpError("生成版本不存在", 404);
      const scope = render.scope as { mimeType?: string };
      if (render.outputKey.startsWith("derived/"))
        return privateDerivedAssetResponse(
          userId,
          render.outputKey,
          render.outputHash,
          request,
          scope.mimeType || "application/octet-stream"
        );
      return privateAssetImageResponse(
        userId,
        render.outputKey,
        render.outputHash,
        request,
        scope.mimeType || "image/png"
      );
    },
    { historicalRead: true }
  );
}
export const HEAD = GET;
