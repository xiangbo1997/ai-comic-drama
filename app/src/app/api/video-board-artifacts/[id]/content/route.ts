import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { privateDerivedAssetResponse } from "@/services/assets/derived-media";
import { privateAssetImageResponse } from "@/services/assets/private-media";
import { writingApi, WritingHttpError } from "@/services/screenplay/http";
import { readVideoBoardResult } from "@/services/video-board-generation";
export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const id = (await params).id;
      const rows = await prisma.$queryRaw<
        Array<{
          projectId: string;
          objectKey: string;
          contentHash: string;
          mimeType: string;
          inputSnapshot: { parents: Array<{ id: string; bindingId: string }> };
        }>
      >`SELECT a.* FROM "VideoBoardArtifact" a JOIN "Project" p ON p.id=a."projectId" AND p."userId"=a."userId" WHERE a.id=${id} AND a."userId"=${userId}`;
      const item = rows[0];
      if (!item) throw new WritingHttpError("文件不存在或没有权限", 404);
      for (const parent of item.inputSnapshot.parents)
        if (parent.bindingId.startsWith("board:"))
          await readVideoBoardResult(userId, parent.id);
      const response = await (item.objectKey.startsWith("derived/")
        ? privateDerivedAssetResponse(
            userId,
            item.objectKey,
            item.contentHash,
            request,
            item.mimeType
          )
        : privateAssetImageResponse(
            userId,
            item.objectKey,
            item.contentHash,
            request,
            item.mimeType
          ));
      if (request.nextUrl.searchParams.get("download") === "1") {
        const extensions: Record<string, string> = {
          "video/mp4": "mp4",
          "video/webm": "webm",
          "application/zip": "zip",
          "image/png": "png",
          "image/jpeg": "jpg",
          "image/webp": "webp",
        };
        response.headers.set(
          "Content-Disposition",
          `attachment; filename="video-board-download.${extensions[item.mimeType] ?? "bin"}"`
        );
      }
      return response;
    },
    "storyboard"
  );
}
export const HEAD = GET;
