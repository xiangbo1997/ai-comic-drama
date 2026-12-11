import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  assessEncodedMedia,
  type EncodedMediaExpectation,
  type EncodedMediaProbe,
  type ExportVerification,
  type TechnicalCheckStatus,
} from "@/lib/export-verification";

const execute = promisify(execFile);
function processFailure(error: unknown): TechnicalCheckStatus {
  if ((error as { killed?: boolean })?.killed) return "unknown";
  const code = (error as { code?: unknown })?.code;
  return typeof code === "number" && code !== 0 ? "failed" : "unknown";
}
export class ExportVerificationError extends Error {
  constructor(readonly verification: ExportVerification) {
    super("实际编码文件技术检查失败，请查看本次检查记录并修正后重新导出");
    this.name = "ExportVerificationError";
  }
}

/** 只接收合成器的本地输出路径；不下载URL，不把路径或工具stderr泄露到报告。 */
export async function verifyEncodedExport(
  outputPath: string,
  expected: EncodedMediaExpectation
): Promise<ExportVerification> {
  let contentHash: string | null = null,
    size = 0;
  let probe: EncodedMediaProbe | null = null;
  let decode: TechnicalCheckStatus = "unknown";
  try {
    const info = await stat(outputPath);
    if (!info.isFile() || !info.size)
      return assessEncodedMedia({ contentHash, size, probe, decode }, expected);
    size = info.size;
    const hash = createHash("sha256");
    for await (const bytes of createReadStream(outputPath)) hash.update(bytes);
    contentHash = hash.digest("hex");
  } catch {
    return assessEncodedMedia({ contentHash, size, probe, decode }, expected);
  }
  try {
    const { stdout } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,width,height,avg_frame_rate,r_frame_rate",
        "-of",
        "json",
        outputPath,
      ],
      { timeout: 30_000, maxBuffer: 1024 * 1024, encoding: "utf8" }
    );
    const parsed = JSON.parse(stdout);
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.streams))
      probe = parsed;
  } catch (error) {
    if (processFailure(error) === "failed") probe = { streams: [] };
  }
  try {
    await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-xerror",
        "-nostdin",
        "-threads",
        "1",
        "-i",
        outputPath,
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-threads",
        "1",
        "-f",
        "null",
        "-",
      ],
      { timeout: 120_000, maxBuffer: 1024 * 1024, encoding: "utf8" }
    );
    decode = "passed";
  } catch (error) {
    decode = processFailure(error);
  }
  return assessEncodedMedia({ contentHash, size, probe, decode }, expected);
}

export async function consumeVerifiedExport<T>(
  outputPath: string,
  expected: EncodedMediaExpectation,
  upload: (outputPath: string) => Promise<T>
): Promise<T & { verification: ExportVerification }> {
  const verification = await verifyEncodedExport(outputPath, expected);
  if (verification.technicalStatus === "failed")
    throw new ExportVerificationError(verification);
  return { ...(await upload(outputPath)), verification };
}
