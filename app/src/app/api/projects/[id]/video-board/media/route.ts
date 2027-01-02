import { privateDerivedAssetResponse } from "@/services/assets/derived-media";
import { uploadStagePrevis } from "@/services/stage-previs";
import { uploadMuseReference } from "@/services/video-board-muse";
import { requireVideoBoardProject } from "@/services/video-board-store";
import type { NextRequest } from "next/server";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import { writingApi } from "@/services/screenplay/http";
import { WritingHttpError } from "@/services/screenplay/errors";
import { privateAssetImageResponse } from "@/services/assets/private-media";
import {
  readVideoBoardUpload,
  uploadVideoBoardImage,
} from "@/services/video-board-media";
type Context = { params: Promise<{ id: string }> };
export function GET(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const item = await readVideoBoardUpload(
        userId,
        (await params).id,
        request.nextUrl.searchParams.get("id") ?? ""
      );
      if (item.objectKey.endsWith(".ref"))
        return privateDerivedAssetResponse(
          userId,
          item.objectKey,
          item.contentHash,
          request,
          item.mimeType
        );
      return privateAssetImageResponse(
        userId,
        item.objectKey,
        item.contentHash,
        request,
        item.mimeType
      );
    },
    "storyboard"
  );
}
export function POST(request: NextRequest, { params }: Context) {
  return writingApi(
    request,
    async (userId) => {
      const projectId = (await params).id;
      await requireVideoBoardProject(userId, projectId);
      if (Number(request.headers.get("content-length")) > 41 * 1024 * 1024)
        throw new WritingHttpError("附件过大", 413);
      // 先有界读取，不能只依赖客户端声明的Content-Length。
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (!reader) throw new WritingHttpError("请选择文件");
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 41 * 1024 * 1024) {
          await reader.cancel();
          throw new WritingHttpError("附件过大", 413);
        }
        chunks.push(value);
      }
      const parsed = new Request(request.url, {
        method: "POST",
        headers: { "content-type": request.headers.get("content-type") ?? "" },
        body: Buffer.concat(chunks),
      });
      const form = await parsed.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new WritingHttpError("请选择文件");
      if (form.get("use") === "muse") {
        if (form.get("authorized") !== "true")
          throw new WritingHttpError("请先确认素材使用授权。", 400);
        return uploadMuseReference(userId, projectId, file);
      }
      if (form.get("use") === "previs")
        return uploadStagePrevis(userId, projectId, file);
      const layout = form.get("imageLayout");
      if (layout !== null && layout !== CHARACTER_SHEET_INTENT)
        throw new WritingHttpError("请选择有效的参考图用途", 400);
      return uploadVideoBoardImage(
        userId,
        (await params).id,
        file,
        layout ?? undefined,
        form.get("name")?.toString()
      );
    },
    "storyboard"
  );
}
