import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat } from "node:fs/promises";
import {
  inspectLocalVideo,
  type VideoAuditReport,
} from "./creation-video-audit";
import {
  assessEncodedMedia,
  type EncodedMediaExpectation,
  type EncodedMediaProbe,
  type ExportVerification,
} from "@/lib/export-verification";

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
  let audit: VideoAuditReport | null = null;
  const assessment = () =>
    assessEncodedMedia(
      {
        contentHash,
        size,
        probe,
        audit,
        decode: audit?.metrics.decodeStatus ?? "unknown",
      },
      expected
    );
  try {
    const info = await lstat(outputPath);
    if (!info.isFile() || !info.size) return assessment();
    size = info.size;
    const hash = createHash("sha256");
    for await (const bytes of createReadStream(outputPath)) hash.update(bytes);
    contentHash = hash.digest("hex");
  } catch {
    return assessment();
  }
  // 保留已完成的探测证据。工具超时等情况只标未确认，不能判为已通过或损坏。
  try {
    audit = await inspectLocalVideo(outputPath, {
      aspectRatio: expected.width + ":" + expected.height,
      dialogue: expected.dialogue ?? expected.requireAudio,
      targetSeconds: expected.targetSeconds,
      onProbe: (metadata) => {
        if (!Array.isArray(metadata.streams)) return;
        probe = {
          format: metadata.format,
          streams: metadata.streams.filter(
            (track) => !track.disposition?.attached_pic
          ),
        };
      },
    });
  } catch {
    audit = null;
  }
  return assessment();
}

export async function consumeVerifiedExport<T>(
  outputPath: string,
  expected: EncodedMediaExpectation,
  upload: (outputPath: string, verification: ExportVerification) => Promise<T>
): Promise<T & { verification: ExportVerification }> {
  const verification = await verifyEncodedExport(outputPath, expected);
  if (
    verification.technicalStatus === "failed" ||
    (expected.directorOpening && verification.technicalStatus !== "passed")
  )
    throw new ExportVerificationError(verification);
  return { ...(await upload(outputPath, verification)), verification };
}
