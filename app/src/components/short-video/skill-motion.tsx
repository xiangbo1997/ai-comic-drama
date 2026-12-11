"use client";

import { useEffect, useRef, useState } from "react";
import {
  drawSkillMotion,
  MOTION_DURATION,
  MOTION_HEIGHT,
  MOTION_WIDTH,
  skillMotionScene,
  type SkillMotionRenderer,
} from "./skill-motion-scenes";

type Recording = {
  recorder: MediaRecorder;
  stream: MediaStream;
  parts: Blob[];
};

const supportedTypes = [
  "video/mp4;codecs=avc1.42001f",
  "video/mp4",
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
];

function recordingType(canvas: HTMLCanvasElement | null) {
  if (
    typeof MediaRecorder === "undefined" ||
    typeof MediaRecorder.isTypeSupported !== "function" ||
    typeof canvas?.captureStream !== "function"
  )
    return undefined;
  return supportedTypes.find((type) => MediaRecorder.isTypeSupported(type));
}

function releaseRecording(recording: Recording) {
  recording.recorder.ondataavailable = null;
  recording.recorder.onstop = null;
  recording.recorder.onerror = null;
  if (recording.recorder.state !== "inactive") recording.recorder.stop();
  for (const track of recording.stream.getTracks()) track.stop();
}

const control =
  "min-h-10 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2";

function MotionPreview({ renderer }: { renderer: SkillMotionRenderer }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const seconds = useRef(0);
  const recording = useRef<Recording | null>(null);
  const videoUrl = useRef<string | null>(null);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [recordingPreview, setRecordingPreview] = useState(false);
  const [download, setDownload] = useState<{
    url: string;
    extension: "mp4" | "webm";
  } | null>(null);
  const [feedback, setFeedback] = useState("");
  const [canRecord, setCanRecord] = useState<boolean | null>(null);
  const { title, description } = skillMotionScene(renderer);

  useEffect(() => {
    const target = canvas.current;
    if (target) drawSkillMotion(target, renderer, 0);
    return () => {
      if (recording.current) {
        releaseRecording(recording.current);
        recording.current = null;
      }
      if (videoUrl.current) {
        URL.revokeObjectURL(videoUrl.current);
        videoUrl.current = null;
      }
    };
  }, [renderer]);

  useEffect(() => {
    if (!playing || !canvas.current) return;
    const target = canvas.current;
    const start = performance.now() - seconds.current * 1000;
    let frame: number;
    let lastPosition = -1;

    function tick(now: number) {
      const progress = Math.min(
        MOTION_DURATION,
        Math.max(0, (now - start) / 1000)
      );
      seconds.current = progress;
      drawSkillMotion(target, renderer, progress);

      const tenth = Math.floor(progress * 10) / 10;
      if (tenth !== lastPosition) {
        lastPosition = tenth;
        setPosition(tenth);
      }

      if (progress < MOTION_DURATION) {
        frame = requestAnimationFrame(tick);
      } else {
        const session = recording.current;
        if (session && session.recorder.state !== "inactive")
          session.recorder.stop();
        setPlaying(false);
      }
    }

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, recordingPreview, renderer]);

  function seek(value: number) {
    seconds.current = value;
    setPosition(value);
    if (canvas.current) drawSkillMotion(canvas.current, renderer, value);
  }

  function togglePlayback() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (seconds.current >= MOTION_DURATION) seek(0);
    setPlaying(true);
  }

  function recordPreview() {
    const target = canvas.current;
    if (!target || recording.current) return;
    const mimeType = recordingType(target);
    setCanRecord(Boolean(mimeType));
    if (!mimeType) {
      setFeedback("当前浏览器不支持录制预览，仍可播放或拖动进度。");
      return;
    }

    let stream: MediaStream | undefined;
    try {
      seek(0);
      stream = target.captureStream(30);
      const recorder = new MediaRecorder(stream, { mimeType });
      const session: Recording = { recorder, stream, parts: [] };
      recording.current = session;

      recorder.ondataavailable = (event) => {
        if (event.data.size) session.parts.push(event.data);
      };
      recorder.onerror = () => {
        releaseRecording(session);
        recording.current = null;
        setRecordingPreview(false);
        setPlaying(false);
        setFeedback("预览录制失败。可以再次点击录制。");
      };
      recorder.onstop = () => {
        const format = recorder.mimeType || mimeType;
        const extension = format.startsWith("video/mp4") ? "mp4" : "webm";
        const blob = new Blob(session.parts, { type: format });
        releaseRecording(session);
        recording.current = null;
        setRecordingPreview(false);
        if (!blob.size) {
          setFeedback("预览录制没有生成文件。可以再次点击录制。");
          return;
        }
        if (videoUrl.current) URL.revokeObjectURL(videoUrl.current);
        const url = URL.createObjectURL(blob);
        videoUrl.current = url;
        setDownload({ url, extension });
        setFeedback("预览已录制，可以下载。");
      };

      recorder.start(250);
      setFeedback("正在录制 6 秒动画预览。");
      setRecordingPreview(true);
      setPlaying(true);
    } catch {
      if (recording.current) releaseRecording(recording.current);
      else stream?.getTracks().forEach((track) => track.stop());
      recording.current = null;
      setRecordingPreview(false);
      setPlaying(false);
      setFeedback("预览录制未能启动。可以再次点击录制。");
    }
  }

  return (
    <section className="space-y-2" aria-label="动画示例">
      <canvas
        ref={canvas}
        width={MOTION_WIDTH * 2}
        height={MOTION_HEIGHT * 2}
        role="img"
        aria-label={`${title}。 ${description}`}
        className="border-border block h-auto w-full rounded-lg border"
      >
        {description}
      </canvas>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={control}
          onClick={togglePlayback}
          disabled={recordingPreview}
        >
          {playing ? "暂停示例" : "播放示例"}
        </button>
        <input
          type="range"
          aria-label="动画预览进度"
          aria-valuetext={`${position.toFixed(1)} 秒，共 ${MOTION_DURATION} 秒`}
          min="0"
          max={MOTION_DURATION}
          step="0.1"
          value={position}
          onChange={(event) => {
            setPlaying(false);
            seek(event.currentTarget.valueAsNumber);
          }}
          disabled={recordingPreview}
          className="accent-primary h-10 min-w-24 flex-1"
        />
        <span
          aria-hidden="true"
          className="text-muted-foreground min-w-14 text-right text-xs tabular-nums"
        >
          {position.toFixed(1)} / {MOTION_DURATION}s
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={control}
          onClick={recordPreview}
          disabled={recordingPreview || canRecord === false}
        >
          {recordingPreview ? "录制预览中…" : "录制 6 秒预览"}
        </button>
        {download && !recordingPreview && (
          <a
            className={control}
            href={download.url}
            download={`${title}.${download.extension}`}
          >
            下载 {download.extension.toUpperCase()} 预览
          </a>
        )}
      </div>
      {feedback && (
        <p className="text-muted-foreground text-sm" role="status">
          {feedback}
        </p>
      )}
    </section>
  );
}

export function SkillMotion({ renderer }: { renderer: SkillMotionRenderer }) {
  return <MotionPreview key={renderer} renderer={renderer} />;
}
