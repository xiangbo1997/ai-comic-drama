import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { runFFmpeg } from "@/services/video-synthesis/ffmpeg-run";
import { WritingHttpError } from "@/services/screenplay/errors";

const execute = promisify(execFile);

export async function inspectReshootVideo(file: string) {
  const { stdout } = await execute(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,duration,avg_frame_rate:format=duration",
      "-of",
      "json",
      file,
    ],
    { timeout: 15_000 }
  );
  const info = JSON.parse(stdout);
  const video = info.streams?.[0];
  const seconds = Number(video?.duration) || Number(info.format?.duration);
  const [frames, time] = String(video?.avg_frame_rate ?? "")
    .split("/")
    .map(Number);
  const fps = frames / time;
  if (!video || !Number.isFinite(seconds) || seconds <= 0 || seconds > 3600)
    throw new WritingHttpError("无法读取原片画面和时长，请检查视频", 422);
  return {
    durationMs: Math.round(seconds * 1000),
    width: Math.max(2, Math.floor(Number(video.width) / 2) * 2),
    height: Math.max(2, Math.floor(Number(video.height) / 2) * 2),
    fps: Number.isFinite(fps) && fps >= 1 && fps <= 120 ? fps : 30,
  };
}

export async function readReshootFrame(source: string, timeMs: number) {
  const directory = await mkdtemp(join(tmpdir(), "board-reshoot-frame-"));
  try {
    const file = join(directory, "frame.png");
    await runFFmpeg([
      "-v",
      "error",
      "-ss",
      String(timeMs / 1000),
      "-i",
      source,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-y",
      file,
    ]);
    return await readFile(file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function mergeVideoBoardReshoot(input: {
  source: string;
  replacement: string;
  output: string;
  startMs: number;
  endMs: number;
}) {
  const [source, replacement] = await Promise.all([
    inspectReshootVideo(input.source),
    inspectReshootVideo(input.replacement),
  ]);
  const { startMs, endMs } = input;
  if (startMs < 0 || endMs <= startMs || endMs > source.durationMs)
    throw new WritingHttpError("重拍区间超出原片时长", 422);
  const duration = (endMs - startMs) / 1000;
  const replacementDuration = Math.min(duration, replacement.durationMs / 1000);
  const filters: string[] = [];
  const labels: string[] = [];
  const fps = source.fps.toFixed(6);
  const format = `fps=${fps},setsar=1,format=yuv420p`;
  if (startMs > 0) {
    labels.push("[head]");
    filters.push(
      `[0:v]trim=end=${startMs / 1000},setpts=PTS-STARTPTS,${format}[head]`
    );
  }
  labels.push("[patch]");
  filters.push(
    `[1:v]trim=duration=${replacementDuration},setpts=PTS-STARTPTS,scale=${source.width}:${source.height}:force_original_aspect_ratio=increase,crop=${source.width}:${source.height},${format},tpad=stop_mode=clone:stop_duration=${duration},trim=duration=${duration}[patch]`
  );
  if (endMs < source.durationMs) {
    labels.push("[tail]");
    filters.push(
      `[0:v]trim=start=${endMs / 1000},setpts=PTS-STARTPTS,${format}[tail]`
    );
  }
  filters.push(
    `${labels.join("")}concat=n=${labels.length}:v=1:a=0,tpad=stop_mode=clone:stop_duration=1[v]`
  );
  await runFFmpeg([
    "-v",
    "error",
    "-xerror",
    "-i",
    input.source,
    "-i",
    input.replacement,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[v]",
    "-map",
    "0:a?",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-c:a",
    "copy",
    "-t",
    String(source.durationMs / 1000),
    "-movflags",
    "+faststart",
    "-y",
    input.output,
  ]);
  const merged = await inspectReshootVideo(input.output);
  if (
    Math.abs(merged.durationMs - source.durationMs) >
    Math.ceil(1000 / source.fps) + 2
  )
    throw new WritingHttpError("拼接成片时长与原片不一致，请重试合成", 422);
  return Math.max(1, Math.round(merged.durationMs / 1000));
}
