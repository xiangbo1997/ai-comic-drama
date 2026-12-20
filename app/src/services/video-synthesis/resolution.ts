import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);
type Size = { width: number; height: number };

/** 在原片被统一画幅前取证。探测失败时明确记为未知，不以输出像素反推素材质量。 */
export async function probeSourceSize(filename: string): Promise<Size | null> {
  try {
    const { stdout } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:stream_side_data=rotation",
        "-of",
        "json",
        filename,
      ],
      { timeout: 10000, maxBuffer: 65536 }
    );
    const video = JSON.parse(stdout).streams?.[0];
    const { width, height } = video;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1
    )
      return null;
    const rotated = video.side_data_list?.some(
      (side: { rotation?: number }) => Math.abs(side.rotation ?? 0) % 180 === 90
    );
    return rotated ? { width: height, height: width } : { width, height };
  } catch {
    return null;
  }
}

function pixels(size: Size) {
  return size.width + "x" + size.height;
}

export function resolutionMetadata(
  sources: (Size | null | undefined)[],
  clip: Size,
  output: Size
): string[] {
  const videos = sources.filter((source) => source !== undefined);
  if (videos.length === 0) return [];
  const sizes = Array.from(
    new Set(videos.map((source) => (source ? pixels(source) : "待核实")))
  );
  const enlarged =
    (clip.width < output.width && clip.height < output.height) ||
    videos.some(
      (source) =>
        source && source.width < clip.width && source.height < clip.height
    );
  const status = enlarged
    ? "含放大画面，非原生全高清"
    : "仅记录输出尺寸，源画质未认证";
  return [
    "-metadata",
    "comment=视频源 " +
      sizes.join("/") +
      "，中间帧 " +
      pixels(clip) +
      "，输出 " +
      pixels(output) +
      "，Lanczos 等比缩放，" +
      status,
  ];
}
