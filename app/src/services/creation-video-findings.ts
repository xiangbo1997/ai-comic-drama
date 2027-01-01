type Interval = { startMs: number; endMs: number };

export type VideoAuditExpectations = {
  reviewFrames?: (file: string) => Promise<string[]>;
  /** 导出检查沿用同一次探测的流信息，避免再次读取编码文件。 */
  onProbe?: (metadata: VideoAuditMetadata) => void;
  dialogue: boolean;
  aspectRatio: string;
  targetSeconds?: number;
  /** 本段计划的镜头数，填了才核对切镜。 */
  plannedShots?: number;
  /** 仅传已确认的本片源时间窗，不使用估算的字幕长度代替台词时刻。 */
  dialogueWindows?: readonly Interval[];
};

export type VideoAuditFinding = Interval & {
  code: string;
  severity: "P0" | "P1" | "P2" | "P3";
  description: string;
  suggestion: string;
  needsRegeneration: boolean | null;
};

export type VideoAuditReport = {
  duration: number;
  hasAudio: boolean;
  issues: string[];
  warnings: string[];
  findings: VideoAuditFinding[];
  metrics: {
    width: number | null;
    height: number | null;
    frameRate: number | null;
    analysisFps: number;
    sampleRate: number | null;
    channels: number | null;
    subtitleTracks: number;
    peakDbfs: number | null;
    integratedLufs: number | null;
    truePeakDbtp: number | null;
    silenceIntervals: Interval[];
    /** 按画面变化估计的切镜时间。没有核对时不填，旧报告也没有。 */
    cutsMs?: number[];
    dialogueCheck: "unverified" | "missing_or_silent" | "not_requested";
    visualCheck: "not_run" | "sampled";
    decodeStatus: "passed" | "failed" | "unknown";
  };
};

type Track = {
  index: number;
  codec_type: string;
  duration?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
  display_aspect_ratio?: string;
  side_data_list?: { rotation?: number }[];
  disposition?: { attached_pic?: number };
};
export type VideoAuditMetadata = {
  streams?: Track[];
  format?: { duration?: string; tags?: Record<string, string> };
};

export const analysisFps = 12;
export const silenceDb = -45;
/** 相邻画面差异超过它算切镜。15 条 Muse 试拍中真切镜 ≥0.35，不切 ≤0.12。 */
export const cutScore = 0.2;

export function newVideoAudit(
  expect: VideoAuditExpectations
): VideoAuditReport {
  return {
    duration: 0,
    hasAudio: false,
    issues: [],
    warnings: [],
    findings: [],
    metrics: {
      width: null,
      height: null,
      frameRate: null,
      analysisFps,
      sampleRate: null,
      channels: null,
      subtitleTracks: 0,
      peakDbfs: null,
      integratedLufs: null,
      truePeakDbtp: null,
      silenceIntervals: [],
      dialogueCheck: expect.dialogue ? "unverified" : "not_requested",
      visualCheck: "not_run",
      decodeStatus: "unknown",
    },
  };
}

function interval(
  report: VideoAuditReport,
  start = 0,
  end = report.duration
): Interval {
  const clipMs = Math.round(report.duration * 1000);
  const clamp = (seconds: number) =>
    Math.min(clipMs, Math.max(0, Math.round(seconds * 1000)));
  const startMs = clamp(start);
  return { startMs, endMs: Math.max(startMs, clamp(end)) };
}

// 旧界面继续按 issues 阻断，warnings 供复看。所有时间都是相对源文件的半开区间。
export function addFinding(
  report: VideoAuditReport,
  code: string,
  severity: VideoAuditFinding["severity"],
  description: string,
  suggestion: string,
  range = interval(report),
  needsRegeneration: boolean | null = null
) {
  report.findings.push({
    code,
    severity,
    description,
    suggestion,
    needsRegeneration,
    ...range,
  });
  (severity === "P0" || severity === "P1"
    ? report.issues
    : report.warnings
  ).push(description);
}

function ratio(value?: string) {
  const [w, h] = (value ?? "").split(/[:/]/u).map(Number);
  return w > 0 && h > 0 && Number.isFinite(w / h) ? w / h : 0;
}

export function readVideoMetadata(
  report: VideoAuditReport,
  info: VideoAuditMetadata,
  expect: VideoAuditExpectations
) {
  const video = info.streams?.find(
    (s) => s.codec_type === "video" && !s.disposition?.attached_pic
  );
  const audio = info.streams?.find((s) => s.codec_type === "audio");
  report.hasAudio = !!audio;
  const seconds = Number(video?.duration) || Number(info.format?.duration);
  if (!video || !Number.isFinite(seconds) || seconds <= 0) {
    addFinding(
      report,
      "INVALID_VIDEO",
      "P0",
      "缺少有效视频流或时长。",
      "请核对源文件是否完整并重新导入。"
    );
    return;
  }
  report.duration = seconds;
  const { width, height } = video;
  if (!width || !height) {
    addFinding(
      report,
      "INVALID_DIMENSIONS",
      "P0",
      "无法识别视频尺寸。",
      "请核对原片编码后再审核。"
    );
    return;
  }
  const sampleRate = Number(audio?.sample_rate);
  const metrics = report.metrics;
  metrics.width = width;
  metrics.height = height;
  metrics.frameRate =
    ratio(video.avg_frame_rate) || ratio(video.r_frame_rate) || null;
  metrics.sampleRate =
    Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : null;
  metrics.channels = audio?.channels ?? null;
  metrics.subtitleTracks =
    info.streams?.filter((s) => s.codec_type === "subtitle").length ?? 0;
  const display = ratio(video.display_aspect_ratio) || width / height;
  const turns = Math.round(
    (video.side_data_list?.find((s) => s.rotation)?.rotation ?? 0) / 90
  );
  const measured = turns % 2 ? 1 / display : display;
  const requested = ratio(expect.aspectRatio);
  const difference = requested ? Math.abs(measured / requested - 1) : 0;
  if (difference > 0.04)
    addFinding(
      report,
      "ASPECT_RATIO",
      difference > 0.12 ? "P1" : "P2",
      "视频画幅与 " +
        expect.aspectRatio +
        " 不符，编码尺寸 " +
        width +
        "×" +
        height +
        "。",
      "请先检查旋转与裁切，保持人物和关键道具完整。"
    );

  const target = expect.targetSeconds;
  if (target && target > 0 && Number.isFinite(target)) {
    const delta = seconds - target;
    // 允许一秒的模型档位取整。标出超出计划的源片尾段，绝不直接裁掉台词。
    if (Math.abs(delta) > Math.max(1, target * 0.15)) {
      addFinding(
        report,
        delta > 0 ? "DURATION_LONG" : "DURATION_SHORT",
        "P2",
        "实测时长 " +
          seconds.toFixed(2) +
          " 秒，计划 " +
          target +
          " 秒，请核对节奏与片尾。",
        delta > 0
          ? "试听超出计划的尾段，保留完整对白和反应，再调整剪辑点。"
          : "核对末句和动作落点，必要时补拍或调整节奏。",
        interval(report, delta > 0 ? target : 0)
      );
    }
  }
  return { video, audio };
}

function readIntervals(report: VideoAuditReport, log: string, pattern: RegExp) {
  const ranges: Interval[] = [];
  let pending: number | undefined;
  for (const event of log.matchAll(pattern)) {
    if (event[1] === "start") pending = Number(event[2]);
    else if (pending !== undefined) {
      ranges.push(interval(report, pending, Number(event[2])));
      pending = undefined;
    }
  }
  if (pending !== undefined) ranges.push(interval(report, pending));
  return ranges.filter((range) => range.endMs > range.startMs);
}

function describe(range: Interval, label: string) {
  return (
    "第 " +
    (range.startMs / 1000).toFixed(2) +
    " 秒起连续" +
    label +
    " " +
    ((range.endMs - range.startMs) / 1000).toFixed(2) +
    " 秒。"
  );
}

export function checkFrames(report: VideoAuditReport, stderr: string) {
  for (const match of stderr.matchAll(
    /black_start:(-?[\d.]+)\s+black_end:(-?[\d.]+)\s+black_duration:([\d.]+)/gu
  )) {
    const range = interval(report, Number(match[1]), Number(match[2]));
    const severe = Number(match[3]) >= Math.min(5, report.duration * 0.85);
    addFinding(
      report,
      "BLACK",
      severe ? "P1" : "P2",
      describe(range, "黑屏"),
      "若非设计的转黑，请检查原片和转场边界。",
      range
    );
  }
  for (const range of readIntervals(
    report,
    stderr,
    /lavfi\.freezedetect\.freeze_(start|end):\s*(-?[\d.]+)/gu
  )) {
    addFinding(
      report,
      "FREEZE",
      range.endMs - range.startMs >= 2500 ? "P2" : "P3",
      describe(range, "静帧"),
      "请核对是否为有意定格，检查动作衔接和片尾填充。",
      range
    );
  }
}

/** 核对切镜次数。画面统计不等于看懂画面，所以只提醒，不阻断。 */
export function checkCuts(
  report: VideoAuditReport,
  stderr: string,
  planned?: number
) {
  if (!planned) return;
  const cuts: number[] = [];
  for (const match of stderr.matchAll(
    /pts_time:([\d.]+)[^\n]*\n[^\n]*lavfi\.scene_score=/gu
  )) {
    const at = Math.round(Number(match[1]) * 1000);
    // 开头的编码波动不算，连着几帧的变化算同一次。
    if (at >= 300 && at - (cuts.at(-1) ?? -Infinity) >= 300) cuts.push(at);
  }
  report.metrics.cutsMs = cuts;
  const shots = cuts.length + 1;
  if (shots === planned) return;
  const where = cuts.length
    ? "，切在第 " + cuts.map((at) => (at / 1000).toFixed(1)).join("、") + " 秒"
    : "，没有看到切镜";
  const less = shots < planned;
  addFinding(
    report,
    less ? "SHOT_MISSING" : "SHOT_EXTRA",
    less ? "P2" : "P3",
    `计划 ${planned} 镜，成片约 ${shots} 镜${where}。可能${less ? "漏了" : "多切了"}镜头。`,
    less
      ? "对照分镜看漏了哪一镜。用一个连续运镜拍完也算，不一定要重拍。"
      : "看看是不是闪光或快速摇镜。真的多切了，可在剪辑中去掉。"
  );
}

function measure(log: string, pattern: RegExp) {
  const value = Number([...log.matchAll(pattern)].at(-1)?.[1]);
  return Number.isFinite(value) ? value : null;
}

export function checkSound(
  report: VideoAuditReport,
  stderr: string,
  expect: VideoAuditExpectations
) {
  const metrics = report.metrics;
  if (!report.hasAudio) {
    if (expect.dialogue) {
      metrics.dialogueCheck = "missing_or_silent";
      addFinding(
        report,
        "MISSING_AUDIO",
        "P1",
        "有台词但缺少音轨，请补齐人声。",
        "核对原声或重新挂接对白音轨。",
        undefined,
        false
      );
    }
    return;
  }
  // volumedetect 初始化也可能报告 n_samples=0，取真实解码中的最大值。
  const samples = Math.max(
    ...[...stderr.matchAll(/n_samples:\s*(\d+)/gu)].map((m) => Number(m[1]))
  );
  const peak = measure(stderr, /max_volume:\s*(-?[\d.]+)\s+dB/gu);
  metrics.peakDbfs = peak;
  metrics.truePeakDbtp = measure(
    stderr,
    /True peak:\s*Peak:\s*(-?[\d.]+)\s+dBFS/gu
  );
  const integrated = measure(
    stderr,
    /Integrated loudness:\s*I:\s*(-?[\d.]+)\s+LUFS/gu
  );
  // -70 LUFS 是门限以下的占位结果，静音和极短片段没有可用的综合响度。
  metrics.integratedLufs =
    integrated !== null && integrated > -70 ? integrated : null;
  metrics.silenceIntervals = readIntervals(
    report,
    stderr,
    /silence_(start|end):\s*(-?[\d.]+)/gu
  );
  if (metrics.truePeakDbtp !== null && metrics.truePeakDbtp >= 0)
    addFinding(
      report,
      "TRUE_PEAK",
      "P2",
      "真峰值达到 " + metrics.truePeakDbtp + " dBTP，存在削波风险。",
      "降低混音增益并在编码后复测真峰值。",
      undefined,
      false
    );
  if (!expect.dialogue) return;
  if (samples === 0 || (peak !== null && peak <= -65)) {
    metrics.dialogueCheck = "missing_or_silent";
    addFinding(
      report,
      "SILENT_AUDIO",
      "P1",
      "有台词但音轨全程静音或无声，请检查原声。",
      "请检查静音设置，重新挂接可听的对白音轨。",
      undefined,
      false
    );
    return;
  }
  if (
    peak === null ||
    peak < -40 ||
    (metrics.integratedLufs !== null && metrics.integratedLufs < -30)
  ) {
    addFinding(
      report,
      "LOW_LOUDNESS",
      "P2",
      "音量过低或未能测量，需试听确认人声。",
      "分离人声与环境音试听，检查对白可懂度后调整增益。",
      undefined,
      false
    );
  }
  // 低声仅提供声学线索，不能据此断定演员没有说话，更不能把环境声当作对白。
  for (const range of metrics.silenceIntervals) {
    if (range.endMs - range.startMs < 1000) continue;
    addFinding(
      report,
      "SILENCE",
      range.endMs - range.startMs >= Math.max(2000, report.duration * 800)
        ? "P2"
        : "P3",
      describe(range, "低于 " + silenceDb + " dB"),
      "请对照台词和表演停顿试听，保留有意留白。",
      range,
      false
    );
  }
  for (const window of expect.dialogueWindows ?? []) {
    const { startMs, endMs } = window;
    if (
      !Number.isInteger(startMs) ||
      !Number.isInteger(endMs) ||
      startMs < 0 ||
      endMs <= startMs ||
      endMs > Math.round(report.duration * 1000)
    )
      continue;
    if (
      metrics.silenceIntervals.some(
        (s) => s.startMs <= startMs && s.endMs >= endMs
      )
    )
      addFinding(
        report,
        "DIALOGUE_WINDOW_SILENT",
        "P2",
        "计划台词时段全程低于 " + silenceDb + " dB。",
        "试听此时段，复核说话人、音轨起点与台词完整性。",
        { startMs, endMs },
        false
      );
  }
}
