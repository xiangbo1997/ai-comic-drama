import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

/** 探测已落盘片段；探测失败须中止导出，不能把未知音轨当作静音。 */
export async function hasEmbeddedAudio(filename: string): Promise<boolean> {
  const { stdout } = await execute(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "a:0",
      "-show_entries",
      "stream=index",
      "-of",
      "json",
      filename,
    ],
    { timeout: 30_000, maxBuffer: 1024 * 1024 }
  );
  const result = JSON.parse(stdout) as { streams?: unknown[] };
  if (!Array.isArray(result.streams))
    throw new Error("原片音轨探测结果无效，请核对素材后重试。");
  return result.streams.length > 0;
}
