import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PREVIS_FPS,
  PREVIS_MAX_SECONDS,
  STAGE_VIDEO_NAME,
} from "@/lib/stage-media";
import { uploadMuseReference } from "@/services/video-board-muse";
import { WritingHttpError } from "@/services/screenplay/errors";

/** 浏览器逐帧画好的 JPEG 连成一个文件传上来，这里合成 MP4。 */
export async function uploadStagePrevis(
  userId: string,
  projectId: string,
  file: File
) {
  const bytes = Buffer.from(await file.arrayBuffer());
  // 只认连着的 JPEG，别的格式不交给 FFmpeg。
  if (bytes.length < 200 || bytes.readUInt16BE(0) !== 0xffd8)
    throw new WritingHttpError("白模视频没有画好，请重新导出。", 422);
  const dir = await mkdtemp(join(tmpdir(), "stage-previs-"));
  try {
    const source = join(dir, "frames.mjpeg");
    const output = join(dir, "previs.mp4");
    await writeFile(source, bytes, { mode: 0o600 });
    await new Promise<void>((resolve, reject) => {
      const run = spawn(
        "ffmpeg",
        [
          ["-v", "error", "-y", "-protocol_whitelist", "file"],
          ["-f", "mjpeg", "-framerate", String(PREVIS_FPS), "-i", source],
          ["-frames:v", String(PREVIS_FPS * PREVIS_MAX_SECONDS)],
          ["-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p"],
          ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"],
          ["-threads", "2", "-movflags", "+faststart", output],
        ].flat(),
        { stdio: "ignore", timeout: 90_000 }
      );
      run.on("error", reject);
      run.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error("ffmpeg " + code))
      );
    }).catch(() => {
      throw new WritingHttpError("白模视频没有合成，请重新导出。", 422);
    });
    return await uploadMuseReference(
      userId,
      projectId,
      new File(
        [new Uint8Array(await readFile(output))],
        `${STAGE_VIDEO_NAME}.mp4`,
        {
          type: "video/mp4",
        }
      )
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
