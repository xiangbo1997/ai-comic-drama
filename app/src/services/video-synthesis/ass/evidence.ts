import type { TimedEvidenceLayer } from "@/lib/timed-storyboard-direction";
import type { VideoEditClip } from "@/lib/video-edit";
import { buildAssEventText, formatAssTime, wrapSubtitleText } from "./builder";

// 道具文字是画面内容。只排版原稿明确标注的静止区域，坐标与时间均由分镜提供。
export function evidenceEvents(
  layers: TimedEvidenceLayer[],
  clip: Pick<VideoEditClip, "startMs" | "endMs" | "speed">,
  offset: number,
  duration: number,
  width: number,
  height: number
) {
  return layers.flatMap((layer) => {
    const start = Math.max(
      0,
      (layer.startMs - clip.startMs) / (1000 * clip.speed)
    );
    const end = Math.min(
      duration,
      (Math.min(layer.endMs, clip.endMs) - clip.startMs) / (1000 * clip.speed)
    );
    if (end <= start) return [];
    if (layer.x + layer.width > 1.000001 || layer.y + layer.height > 1.000001)
      throw Error("单据文字区域超出画面范围，请核对原分镜。");
    const x = Math.round((layer.x + layer.width / 2) * width);
    const y = Math.round((layer.y + layer.height / 2) * height);
    const boxWidth = layer.width * width * 0.9;
    const boxHeight = layer.height * height * 0.9;
    const source = layer.text.replace(/\r\n?/gu, "\n");
    const min = Math.max(10, Math.round(height * 0.012));
    for (
      let size = Math.min(Math.round(height * 0.04), Math.floor(boxHeight));
      size >= min;
      size--
    ) {
      const wrapped = wrapSubtitleText(
        source,
        Math.max(1, Math.floor(boxWidth / size))
      );
      if (wrapped.split("\n").length * size * 1.2 > boxHeight) continue;
      const text = buildAssEventText(
        wrapped,
        "none",
        x,
        y,
        height,
        end - start
      );
      const style =
        "{\\fs" + size + "\\1c&H181818&\\3c&HFFFFFF&\\bord1\\shad0}";
      return [
        "Dialogue: 0," +
          formatAssTime(offset + start) +
          "," +
          formatAssTime(offset + end) +
          ",Default,,0,0,0,," +
          style +
          text,
      ];
    }
    throw Error("单据原文放不下，请增大分镜里的文字区域后再导出。");
  });
}
