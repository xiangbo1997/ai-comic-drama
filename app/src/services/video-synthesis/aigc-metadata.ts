import { randomUUID } from "node:crypto";
import { buildAigcMetadata } from "@/lib/ai-disclosure";

/**
 * 隐式标识（GB 45438-2025 附录 E）。产品产出的视频都是 AI 合成内容，
 * 每个文件都写。mp4 须同时带 `-movflags use_metadata_tags` 才会落盘。
 */
export function aigcMetadataArgs(contentId: string = randomUUID()) {
  const producer = process.env.AIGC_CONTENT_PRODUCER?.trim() || "AI漫剧工作台";
  return [
    "-metadata",
    "AIGC=" + JSON.stringify(buildAigcMetadata(producer, contentId)),
  ];
}
