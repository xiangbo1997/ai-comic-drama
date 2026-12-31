import type { NextRequest } from "next/server";
import { privateDerivedAssetResponse } from "@/services/assets/derived-media";
import { WritingHttpError, writingApi } from "@/services/screenplay/http";
import { readVideoEditWorkspace } from "@/services/video-edit";

export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; operationId: string }> }
) {
  return writingApi(
    request,
    async (userId) => {
      const { id, operationId } = await params;
      const { timeline } = await readVideoEditWorkspace(userId, id, false);
      // 按地址查找：原片段移出后，它的副本仍引用同一个文件。
      const videoUrl = `/api/projects/${encodeURIComponent(id)}/video-edit/media/${encodeURIComponent(operationId)}`;
      const media = timeline.clips.find(
        (clip) => clip.videoUrl === videoUrl
      )?.importedMedia;
      if (!media) throw new WritingHttpError("视频文件不存在", 404);
      return privateDerivedAssetResponse(
        userId,
        media.objectKey,
        media.contentHash,
        request,
        media.mimeType
      );
    },
    "storyboard"
  );
}

export const HEAD = GET;
