import { execFile } from "node:child_process";
import { lstat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { storageIdentityFromUrl, copyStorageToPath } from "@/services/storage";
import {
  addFinding,
  analysisFps,
  checkCuts,
  checkFrames,
  checkSound,
  cutScore,
  newVideoAudit,
  readVideoMetadata,
  silenceDb,
  type VideoAuditExpectations,
  type VideoAuditMetadata,
  type VideoAuditReport,
} from "./creation-video-findings";

export type {
  VideoAuditExpectations,
  VideoAuditFinding,
  VideoAuditReport,
} from "./creation-video-findings";

const execute = promisify(execFile);

// 只允许本地普通视频容器，避免探测器把播放列表当成新下载任务。
const input = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
  "-threads",
  "1",
];

async function inspect(
  file: string,
  expect: VideoAuditExpectations
): Promise<VideoAuditReport> {
  if (!isAbsolute(file) || !(await lstat(file).catch(() => null))?.isFile())
    throw new Error("请选择可读取的本地视频文件。");
  const report = newVideoAudit(expect);
  try {
    const probe = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        ...input,
        "-show_entries",
        "stream=index,codec_type,width,height,duration,display_aspect_ratio,avg_frame_rate,r_frame_rate,sample_rate,channels:stream_side_data=rotation:stream_disposition=attached_pic:format=duration:format_tags=AIGC",
        "-of",
        "json",
        file,
      ],
      { timeout: 15000, maxBuffer: 128 * 1024 }
    );
    const metadata = JSON.parse(probe.stdout) as VideoAuditMetadata;
    expect.onProbe?.(metadata);
    const tracks = readVideoMetadata(report, metadata, expect);
    if (!tracks) return report;
    const { video, audio } = tracks;
    // 全片解码，画面统计降采样并限制长边。音频先测原始响度和真峰值，最后做整数采样统计。
    const decoded = await execute(
      "ffmpeg",
      [
        "-nostdin",
        "-nostats",
        "-hide_banner",
        "-xerror",
        "-filter_threads",
        "1",
        "-filter_complex_threads",
        "1",
        ...input,
        "-i",
        file,
        "-map",
        "0:" + video.index,
        "-vf",
        "fps=" +
          analysisFps +
          ",scale=320:320:force_original_aspect_ratio=decrease:force_divisible_by=2,blackdetect=d=0.25:pix_th=0.025:pic_th=0.995,freezedetect=n=0.00005:d=0.75" +
          (expect.plannedShots
            ? ",select='gte(scene,0)',metadata=mode=print:key=lavfi.scene_score:value=" +
              cutScore +
              ":function=greater"
            : ""),
        ...(audio
          ? [
              "-map",
              // 保持编码检查的全音轨解码，响度、低声等以第一条音轨为准。
              "0:a",
              "-filter:a:0",
              "silencedetect=n=" +
                silenceDb +
                "dB:d=0.35,ebur128=peak=true:framelog=verbose,volumedetect",
            ]
          : []),
        "-progress",
        "pipe:1",
        "-threads",
        "1",
        "-f",
        "null",
        "-",
      ],
      {
        // 必须是整数，否则时长带小数的 12 秒以上视频会直接报错。
        timeout: Math.round(
          Math.max(30000, Math.min(180000, report.duration * 2500))
        ),
        maxBuffer: 1024 * 1024,
      }
    );
    const frames = Number(
      [...decoded.stdout.matchAll(/^frame=\s*(\d+)/gm)].at(-1)?.[1]
    );
    if (
      !frames ||
      frames / analysisFps <
        report.duration - Math.max(1, report.duration * 0.1)
    ) {
      report.metrics.decodeStatus = "failed";
      addFinding(
        report,
        "TRUNCATED_VIDEO",
        "P1",
        "解码画面明显短于视频标称时长，请检查截断或缺帧。",
        "重新下载完整文件，核实末尾动作和台词后复查。",
        {
          startMs: Math.round(((frames || 0) * 1000) / analysisFps),
          endMs: Math.round(report.duration * 1000),
        }
      );
    } else report.metrics.decodeStatus = "passed";
    checkFrames(report, decoded.stderr);
    checkCuts(report, decoded.stderr, expect.plannedShots);
    checkSound(report, decoded.stderr, expect);
  } catch (error) {
    const failure = error as {
      code?: unknown;
      killed?: boolean;
      stderr?: string;
    };
    if (
      typeof failure.code !== "number" ||
      failure.killed ||
      /No such filter|Unrecognized option|Cannot allocate memory|Resource temporarily unavailable/i.test(
        failure.stderr ?? ""
      )
    )
      throw new Error("视频审核工具暂不可用或超时，请稍后重试。");
    report.metrics.decodeStatus = "failed";
    addFinding(
      report,
      "DECODE_ERROR",
      "P0",
      "视频损坏或无法完整解码，请核对源文件。",
      "请检查下载是否完整及编码是否可用，重新导入后再审核。"
    );
  }
  if (!report.issues.length && expect.reviewFrames) {
    const issues = await expect.reviewFrames(file);
    report.metrics.visualCheck = "sampled";
    for (const issue of issues)
      addFinding(
        report,
        "VISUAL_REVIEW",
        "P1",
        issue,
        "核对对应画面和参考素材，确认后选择修正或补拍。"
      );
  }
  report.findings.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return report;
}

// 两个入口共用一条本机审核队列，限制内存和临时盘峰值。失败不阻塞后续审核。
let tail = Promise.resolve();
function enqueue(run: () => Promise<VideoAuditReport>) {
  const job = tail.then(run);
  tail = job.then(
    () => {},
    () => {}
  );
  return job;
}

/** 仅供服务端已校验归属的私有媒体路径使用，不接受客户端传入的路径。 */
export async function inspectLocalVideo(
  file: string,
  expect: VideoAuditExpectations
) {
  return enqueue(() => inspect(file, expect));
}

export async function auditSeriesVideo(
  url: string,
  expect: VideoAuditExpectations
): Promise<VideoAuditReport> {
  const identity = storageIdentityFromUrl(url);
  return enqueue(async () => {
    const dir = await mkdtemp(join(tmpdir(), "series-video-audit-"));
    try {
      const file = join(dir, "video");
      await copyStorageToPath(identity, file);
      return await inspect(file, expect);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
