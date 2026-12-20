import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { storageIdentityFromUrl, copyStorageToPath } from "@/services/storage";

const execute = promisify(execFile);
type Expectations = {
  reviewFrames?: (file: string) => Promise<string[]>;
  dialogue: boolean;
  aspectRatio: string;
  targetSeconds?: number;
};
type Audit = {
  duration: number;
  hasAudio: boolean;
  issues: string[];
  warnings: string[];
};
type Track = {
  index: number;
  codec_type: string;
  duration?: string;
  width?: number;
  height?: number;
  display_aspect_ratio?: string;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
};
type Metadata = { streams?: Track[]; format?: { duration?: string } };

// 只允许本地普通视频容器，避免探测器把播放列表当成新下载任务。
const input = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
  "-threads",
  "1",
];
function ratio(value?: string) {
  const [w, h] = (value ?? "").split(":").map(Number);
  return w > 0 && h > 0 ? w / h : 0;
}
function dimensions(report: Audit, video: Track, expect: Expectations) {
  const { width, height } = video;
  if (!width || !height) {
    report.issues.push("无法识别视频尺寸。");
    return;
  }
  const display = ratio(video.display_aspect_ratio) || width / height;
  const turns = Math.round(
    (video.side_data_list?.find((s) => s.rotation)?.rotation ?? 0) / 90
  );
  const measured = turns % 2 ? 1 / display : display;
  const requested = ratio(expect.aspectRatio);
  if (requested) {
    const difference = Math.abs(measured / requested - 1);
    if (difference > 0.04)
      (difference > 0.12 ? report.issues : report.warnings).push(
        "视频画幅与 " +
          expect.aspectRatio +
          " 不符，编码尺寸 " +
          width +
          "×" +
          height +
          "。"
      );
  }
  const target = expect.targetSeconds;
  if (target && target > 0) {
    const delta = report.duration - target;
    // 厂商通常按档位向上取整，少量尾帧差异不阻断整集。
    if (
      delta < -Math.max(1.5, target * 0.25) ||
      delta > Math.max(4, target * 0.2)
    )
      report.warnings.push(
        "实测时长 " +
          report.duration.toFixed(2) +
          " 秒，计划 " +
          target +
          " 秒，请核对节奏与片尾。"
      );
  }
}

function checkFrames(report: Audit, stderr: string) {
  const black = [
    ...stderr.matchAll(
      /black_start:([\d.]+)\s+black_end:[\d.]+\s+black_duration:([\d.]+)/g
    ),
  ].sort((a, b) => Number(b[2]) - Number(a[2]))[0];
  if (black) {
    const duration = Number(black[2]);
    const severe = duration >= Math.min(5, report.duration * 0.85);
    (severe ? report.issues : report.warnings).push(
      "第 " +
        Number(black[1]).toFixed(1) +
        " 秒起连续黑屏 " +
        duration.toFixed(1) +
        " 秒。"
    );
    if (severe) return;
  }
  let start: number | undefined;
  let longest = 0;
  for (const event of stderr.matchAll(
    /lavfi\.freezedetect\.freeze_(start|end):\s*([\d.]+)/g
  )) {
    if (event[1] === "start") start = Number(event[2]);
    else if (start !== undefined) {
      longest = Math.max(longest, Number(event[2]) - start);
      start = undefined;
    }
  }
  if (start !== undefined) longest = Math.max(longest, report.duration - start);
  if (longest >= 2.5)
    report.warnings.push(
      "检测到约 " + longest.toFixed(1) + " 秒静帧，请核对是否为有意停顿。"
    );
}

function checkSound(report: Audit, stderr: string, dialogue: boolean) {
  if (!report.hasAudio) {
    if (dialogue) report.issues.push("有台词但缺少音轨，请补齐人声。");
    return;
  }
  // FFmpeg 初始化过滤器时也可能报告 n_samples=0，以实际解码后的采样和峰值为准。
  const peaks = [...stderr.matchAll(/max_volume:\s*(-?[\d.]+)\s+dB/g)].map(
    (m) => Number(m[1])
  );
  const peak = peaks.length ? Math.max(...peaks) : NaN;
  const samples = Math.max(
    ...[...stderr.matchAll(/n_samples:\s*(\d+)/g)].map((m) => Number(m[1]))
  );
  if (dialogue && (samples === 0 || peak <= -65)) {
    report.issues.push("有台词但音轨全程静音或无声，请检查原声。");
  } else if (dialogue && (!Number.isFinite(peak) || peak < -40)) {
    report.warnings.push("音量过低或未能测量，需试听确认人声。");
  } else if (dialogue) {
    const silence = Math.max(
      0,
      ...[...stderr.matchAll(/silence_duration:\s*([\d.]+)/g)].map((m) =>
        Number(m[1])
      )
    );
    if (silence >= Math.max(2, report.duration * 0.8))
      report.warnings.push(
        "连续静音约 " + silence.toFixed(1) + " 秒，请核对台词是否完整。"
      );
  }
}

async function inspect(file: string, expect: Expectations): Promise<Audit> {
  const report: Audit = {
    duration: 0,
    hasAudio: false,
    issues: [],
    warnings: [],
  };
  try {
    const probe = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        ...input,
        "-show_entries",
        "stream=index,codec_type,width,height,duration,display_aspect_ratio:stream_side_data=rotation:stream_disposition=attached_pic:format=duration",
        "-of",
        "json",
        file,
      ],
      { timeout: 15000, maxBuffer: 128 * 1024 }
    );
    const info = JSON.parse(probe.stdout) as Metadata;
    const video = info.streams?.find(
      (s) => s.codec_type === "video" && !s.disposition?.attached_pic
    );
    const audio = info.streams?.find((s) => s.codec_type === "audio");
    report.hasAudio = !!audio;
    const seconds = Number(video?.duration) || Number(info.format?.duration);
    if (!video || !Number.isFinite(seconds) || seconds <= 0) {
      report.issues.push("缺少有效视频流或时长。");
      return report;
    }
    report.duration = seconds;
    dimensions(report, video, expect);
    if (!video.width || !video.height) return report;
    // 全片解码，降采样仅用于画面统计。音频按原采样率检测，环境声不能证明台词正确。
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
        "fps=8,scale=180:-2,blackdetect=d=1.5:pix_th=0.025:pic_th=0.995,freezedetect=n=0.00005:d=2.5",
        ...(audio
          ? [
              "-map",
              "0:" + audio.index,
              "-af",
              "silencedetect=n=-50dB:d=2,volumedetect",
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
        timeout: Math.max(30000, Math.min(180000, seconds * 2500)),
        maxBuffer: 1024 * 1024,
      }
    );
    const frames = Number(
      [...decoded.stdout.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1]
    );
    if (!frames || frames / 8 < seconds - Math.max(1, seconds * 0.1))
      report.issues.push("解码画面明显短于视频标称时长，请检查截断或缺帧。");
    checkFrames(report, decoded.stderr);
    checkSound(report, decoded.stderr, expect.dialogue);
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
    report.issues.push("视频损坏或无法完整解码，请核对源文件。");
  }
  return report;
}

// 上游在项目权限范围内取 URL。这里严格绑定本应用的本地目录或对象桶，
// 共用一条审核队列，限制内存和临时盘峰值，失败也不能阻塞下一条。
let tail = Promise.resolve();
export async function auditSeriesVideo(
  url: string,
  expect: Expectations
): Promise<Audit> {
  const identity = storageIdentityFromUrl(url);
  const job = tail.then(async () => {
    const dir = await mkdtemp(join(tmpdir(), "series-video-audit-"));
    try {
      const file = join(dir, "video");
      await copyStorageToPath(identity, file);
      const report = await inspect(file, expect);
      if (!report.issues.length && expect.reviewFrames)
        report.issues.push(...(await expect.reviewFrames(file)));
      return report;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  tail = job.then(
    () => {},
    () => {}
  );
  return job;
}
