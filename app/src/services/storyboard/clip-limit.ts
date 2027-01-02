import { getUserVideoConfig } from "@/lib/ai-config";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { videoLimitOf, type VideoClipLimit } from "@/lib/segment-planning";

/** 作者现在用的视频模型一次最多拍几秒。没配模型或读不到时不设限。 */
export async function readVideoClipLimit(
  userId: string
): Promise<VideoClipLimit | undefined> {
  try {
    const config = await getUserVideoConfig(userId);
    if (!config) return;
    return videoLimitOf(
      config.model,
      getVideoModelCapability(config.protocol ?? "", config.model)
        .nativeClipSeconds
    );
  } catch {
    return;
  }
}
