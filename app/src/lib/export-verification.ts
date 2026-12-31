import { isAigcMetadata } from "@/lib/ai-disclosure";
import type { VideoAuditReport } from "@/services/creation-video-findings";

export type TechnicalCheckStatus = "passed" | "failed" | "unknown";
export interface EncodedMediaProbe {
  format?: { duration?: string | number; tags?: Record<string, string> };
  streams: Array<{
    codec_type?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
  }>;
}
export interface EncodedMediaObservation {
  contentHash: string | null;
  size: number;
  probe: EncodedMediaProbe | null;
  decode: TechnicalCheckStatus;
  /** undefined 兼容历史技术回执，null 表示本次检查未能完成。 */
  audit?: VideoAuditReport | null;
}
export interface EncodedMediaExpectation {
  width: number;
  height: number;
  requireAudio: boolean;
  dialogue?: boolean;
  targetSeconds?: number;
  directorOpening?: boolean;
}
export interface ExportVerification {
  version: 1;
  scope: "encoded_file_technical";
  checkedAt: string;
  contentHash: string | null;
  technicalStatus: TechnicalCheckStatus;
  deliveryStatus: "needs_review";
  findings?: VideoAuditReport["findings"];
  metrics?: VideoAuditReport["metrics"] | null;
  observed: {
    size: number;
    durationSec: number | null;
    width: number | null;
    height: number | null;
    fps: number | null;
    hasAudio: boolean | null;
  };
  checks: Array<{ key: string; status: TechnicalCheckStatus; message: string }>;
  unverified: Array<
    "visual_content" | "full_listening" | "subtitle_content" | "cover"
  >;
}
function frameRate(raw: string | undefined): number | null {
  if (!raw) return null;
  const parts = raw.split("/");
  const value =
    parts.length === 2 ? Number(parts[0]) / Number(parts[1]) : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** 技术检查不签发内容交付资格；无论测量是否正常，独立视听始终待审。 */
export function assessEncodedMedia(
  observation: EncodedMediaObservation,
  expected: EncodedMediaExpectation
): ExportVerification {
  const { probe, size, contentHash } = observation;
  const streams = Array.isArray(probe?.streams) ? probe.streams : [];
  const video = streams.find((s) => s.codec_type === "video");
  const duration = Number(probe?.format?.duration);
  const durationSec =
    Number.isFinite(duration) && duration > 0 ? duration : null;
  const fps =
    frameRate(video?.avg_frame_rate) ?? frameRate(video?.r_frame_rate);
  const hasAudio = probe ? streams.some((s) => s.codec_type === "audio") : null;
  const measured = (ok: boolean): TechnicalCheckStatus =>
    !probe ? "unknown" : ok ? "passed" : "failed";
  const checks: ExportVerification["checks"] = [
    {
      key: "file",
      status: size > 0 && !!contentHash ? "passed" : "failed",
      message:
        size > 0 && contentHash
          ? "已读取实际文件并计算SHA256"
          : "编码文件缺失、为空或无法读取",
    },
    {
      key: "video_stream",
      status: measured(!!video),
      message: !probe
        ? "视频流探测未完成"
        : video
          ? "包含视频流"
          : "缺少视频流",
    },
    {
      key: "duration",
      status: measured(durationSec !== null),
      message:
        durationSec === null
          ? "无法确认有效编码时长"
          : `实际时长${durationSec.toFixed(3)}秒`,
    },
    {
      key: "dimensions",
      status: measured(
        video?.width === expected.width && video?.height === expected.height
      ),
      message: `目标${expected.width}×${expected.height}；实际${video?.width ?? "未知"}×${video?.height ?? "未知"}`,
    },
    {
      key: "frame_rate",
      status: measured(fps !== null),
      message:
        fps === null ? "编码帧率缺失或非法" : `实际帧率${fps.toFixed(3)}`,
    },
    {
      key: "audio_stream",
      status: expected.requireAudio ? measured(hasAudio === true) : "passed",
      message: expected.requireAudio
        ? hasAudio
          ? "包含所需音轨；未判断内容与听感"
          : "所需音轨缺失或未能核实"
        : "本次未要求必须包含音轨；未判断听感",
    },
    {
      key: "full_decode",
      status: observation.decode,
      message:
        observation.decode === "passed"
          ? "实际音视频全片解码未报错"
          : observation.decode === "failed"
            ? "实际文件解码失败"
            : "全片解码未完成",
    },
  ];
  if (expected.directorOpening) {
    const marked =
      isAigcMetadata(probe?.format?.tags?.AIGC) && (durationSec ?? 0) >= 2;
    checks.push({
      key: "director_opening",
      status: measured(marked),
      message: marked
        ? "已回读文件里的 AI 标识信息且时长满足片头要求。"
        : "未能验证文件里的 AI 标识信息或时长不足 2 秒。",
    });
  }
  const { audit } = observation;
  if (audit !== undefined) {
    const status = audit?.issues.length
      ? "failed"
      : !audit || audit.metrics.decodeStatus !== "passed"
        ? "unknown"
        : "passed";
    checks.push({
      key: "media_audit",
      status,
      message:
        status === "unknown"
          ? "未能完成成片音画检测，请稍后重新检查。"
          : status === "failed"
            ? "成片存在阻断问题，请按下方时间定位修正。"
            : audit?.warnings.length
              ? "已完成音画检测，请复看标记时段。"
              : "已完成黑场、静帧和音轨检测。",
    });
  }
  return {
    version: 1,
    scope: "encoded_file_technical",
    checkedAt: new Date().toISOString(),
    contentHash,
    technicalStatus: checks.some((c) => c.status === "failed")
      ? "failed"
      : checks.some((c) => c.status === "unknown")
        ? "unknown"
        : "passed",
    deliveryStatus: "needs_review",
    ...(audit !== undefined && {
      findings: audit?.findings ?? [],
      metrics: audit?.metrics ?? null,
    }),
    observed: {
      size,
      durationSec,
      width: video?.width ?? null,
      height: video?.height ?? null,
      fps,
      hasAudio,
    },
    checks,
    unverified: [
      "visual_content",
      "full_listening",
      "subtitle_content",
      "cover",
    ],
  };
}
