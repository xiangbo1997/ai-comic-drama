"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Captions,
  CaptionsOff,
  Maximize,
  Pause,
  Play,
  Volume2,
  VolumeX,
} from "lucide-react";
import { bgmVolumeAt } from "@/components/preview-bgm-envelope";
import { DisclosureOverlay } from "@/components/preview-player/disclosure-overlay";
import {
  aspectRatioToCss,
  formatTime,
  resolveTransition,
  watermarkPositionClass,
} from "@/components/preview-player/helpers";
import { StickerLayer } from "@/components/preview-player/sticker-layer";
import { SubtitleOverlay } from "@/components/preview-player/subtitle-overlay";
import {
  useStageHeight,
  useStageWidth,
} from "@/components/preview-player/use-stage-height";
import {
  transitionCurrentLayerStyle,
  transitionOverlay,
} from "@/components/preview-transitions";
import { SceneFilterDefs, sceneFilterCss } from "@/components/scene-filters";
import { useSfxScheduler } from "@/components/preview-player/use-sfx-scheduler";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import {
  isDisclosureVisibleAt,
  resolveAiDisclosure,
} from "@/lib/ai-disclosure";
import { resolveLutPreset } from "@/lib/color-grade";
import {
  getSubtitleAnimationCss,
  SUBTITLE_KEYFRAMES_CSS,
} from "@/lib/subtitle-css";
import {
  allocateSubtitleWindows,
  cueSubtitleWindows,
  buildSubtitleSourceText,
  canEmphasize,
  splitSubtitleSegments,
  typewriterDelays,
} from "@/lib/subtitle-segments";
import {
  videoEditDuration,
  videoEditTransitions,
  type VideoEditClip,
} from "@/lib/video-edit";
import {
  DEFAULT_SUBTITLE_STYLE,
  EMPHASIS_STYLE,
  resolveSubtitleFontPx,
  resolveSubtitleXY,
} from "@/types/export-style";
import type { GenerationParams } from "@/types/project";

const none = () => undefined;
/** 竖屏的画面旁边放得下别的东西。 */
export const isTall = (aspectRatio: string) => {
  const [width, height] = aspectRatio.split(":").map(Number);
  return width / height < 0.7;
};

/** 这一刻该显示哪句字幕。和导出用同一套分句。 */
function subtitleAt(clip: VideoEditClip, seconds: number) {
  const text = buildSubtitleSourceText(clip);
  if (!text) return;
  const cues = cueSubtitleWindows(text, clip);
  if (cues) {
    const shown = cues.findIndex((w) => seconds >= w.start && seconds < w.end);
    return shown < 0 ? undefined : { index: shown, ...cues[shown] };
  }
  const delay = (clip.speechStartMs ?? 0) / 1_000;
  const windows = allocateSubtitleWindows(
    splitSubtitleSegments(text),
    videoEditDuration(clip) - delay
  );
  const at = Math.max(0, seconds - delay);
  const index = windows.findIndex(({ start, end }) => at >= start && at < end);
  if (seconds < delay) return;
  const shown = index < 0 ? windows.length - 1 : index;
  return { index: shown, ...windows[shown] };
}

/** 从头连着看整集。掐头去尾、快慢、字幕、转场、配乐都按现在的设置放。 */
export function EditPlayer({
  clips,
  current,
  onCurrent,
  aspectRatio,
  params,
  positionRef,
}: {
  clips: VideoEditClip[];
  current: VideoEditClip;
  onCurrent: (sceneId: string) => void;
  aspectRatio: string;
  params?: GenerationParams;
  /** 正停在原片的第几毫秒，给“从这里开始”用。 */
  positionRef: RefObject<number>;
}) {
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [subtitles, setSubtitles] = useState(true);
  const [broken, setBroken] = useState("");
  /** 放不出来的那首配乐 */
  const [silent, setSilent] = useState("");
  /** 在这一段原片里的毫秒。 */
  const [at, setAt] = useState(current.startMs);
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const music = useRef<HTMLAudioElement>(null);
  const voice = useRef<HTMLAudioElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLParagraphElement>(null);
  /** 拖进度条跳到别的段时，等那一段换上来再定位。 */
  const wanted = useRef<number | undefined>(undefined);
  /** 播到头自动接下一段，不把它拉回开头。 */
  const handover = useRef(false);
  const height = useStageHeight(stage);
  const width = useStageWidth(stage);

  const index = clips.findIndex(({ sceneId }) => sceneId === current.sceneId);
  const next = clips[index + 1];
  const transition = resolveTransition(index, videoEditTransitions(clips));
  const starts = useMemo(() => {
    const at = [0];
    for (const clip of clips.slice(0, -1))
      at.push(at.at(-1)! + videoEditDuration(clip));
    return at;
  }, [clips]);
  const total = (starts.at(-1) ?? 0) + videoEditDuration(clips.at(-1)!);
  const seconds = Math.max(0, at - current.startMs) / 1_000 / current.speed;
  const elapsed = (starts[index] ?? 0) + seconds;
  const remaining = videoEditDuration(current) - seconds;
  const blend =
    next && transition.duration > 0 && remaining < transition.duration
      ? Math.min(1, 1 - remaining / transition.duration)
      : 0;

  const sounds = useMemo(
    () => ({
      scenes: clips.map(({ sceneId: id }) => ({ id })),
      effDurs: clips.map(videoEditDuration),
      transitions: videoEditTransitions(clips),
    }),
    [clips]
  );
  useSfxScheduler({
    ...sounds,
    sfx: params?.sfx?.length ? params.sfx : undefined,
    prefixDurations: starts,
    currentIndex: index,
    progress: seconds / videoEditDuration(current),
    isPlaying: playing,
    isMuted: muted,
  });

  const place = useCallback(
    (ms: number) => {
      positionRef.current = ms;
      setAt(ms);
      const video = videos.current.get(current.sceneId);
      if (video?.readyState) video.currentTime = ms / 1_000;
    },
    [current.sceneId, positionRef]
  );
  // 换了一段，或者掐了头尾，就回到该放的地方。
  const { startMs, endMs, sceneId } = current;
  useEffect(() => {
    const video = videos.current.get(sceneId);
    const here = (video?.currentTime ?? 0) * 1_000;
    const carry = handover.current && here >= startMs && here < endMs;
    handover.current = false;
    place(wanted.current ?? (carry ? here : startMs));
    wanted.current = undefined;
  }, [sceneId, startMs, endMs, place]);
  useEffect(() => {
    const video = videos.current.get(sceneId);
    if (!video) return;
    video.muted = muted;
    video.playbackRate = current.speed;
    if (!playing) {
      video.pause();
      return;
    }
    void video.play().catch(() => setPlaying(false));
    let frame = 0;
    const tick = () => {
      const now = video.currentTime * 1_000;
      positionRef.current = now;
      setAt(now);
      if (now >= endMs - 20 || video.ended) {
        video.pause();
        if (next) {
          handover.current = true;
          onCurrent(next.sceneId);
        } else setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [
    sceneId,
    endMs,
    current.speed,
    playing,
    muted,
    next,
    onCurrent,
    positionRef,
  ]);
  // 转场时下一段先在底下放起来，不出声。
  const blending = blend > 0 && playing;
  const nextId = next?.sceneId ?? "";
  const nextSpeed = next?.speed ?? 1;
  const nextStart = (next?.startMs ?? 0) / 1_000;
  useEffect(() => {
    const video = videos.current.get(nextId);
    if (!video) return;
    video.muted = true;
    video.playbackRate = nextSpeed;
    if (blending) void video.play().catch(none);
    else {
      video.pause();
      if (video.readyState) video.currentTime = nextStart;
    }
  }, [blending, nextId, nextSpeed, nextStart]);

  const bgm = params?.backgroundMusic;
  const song = bgm?.enabled && bgm.url ? bgm.url : undefined;
  useEffect(() => {
    const audio = music.current;
    if (!audio || !song) return;
    audio.muted = muted;
    if (playing) void audio.play().catch(none);
    else audio.pause();
  }, [playing, muted, song]);
  const speaking = !!buildSubtitleSourceText(current);
  useEffect(() => {
    if (!music.current || !bgm) return;
    music.current.volume = bgmVolumeAt(
      {
        volume: bgm.volume ?? 0.25,
        fadeIn: bgm.fadeIn ?? 0,
        fadeOut: bgm.fadeOut ?? 0,
        ducking: bgm.ducking !== false,
      },
      elapsed,
      total,
      speaking
    );
  }, [bgm, elapsed, total, speaking]);
  const speak = playing && seconds * 1_000 >= (current.speechStartMs ?? 0);
  useEffect(() => {
    const audio = voice.current;
    if (!audio) return;
    audio.muted = muted;
    if (speak) void audio.play().catch(none);
    else audio.pause();
  }, [speak, muted, sceneId]);

  const jump = (time: number) => {
    const target = starts.findLastIndex((start) => start <= time);
    const clip = clips[Math.max(0, target)];
    const ms = Math.min(
      clip.startMs + (time - starts[Math.max(0, target)]) * 1_000 * clip.speed,
      clip.endMs - 30
    );
    if (music.current?.duration)
      music.current.currentTime = time % music.current.duration;
    if (voice.current)
      voice.current.currentTime = Math.max(
        0,
        (ms - clip.startMs - (clip.speechStartMs ?? 0)) / 1_000
      );
    if (clip.sceneId === sceneId) place(ms);
    else {
      wanted.current = ms;
      onCurrent(clip.sceneId);
    }
  };
  const toggle = () => {
    // 放完整集再点，从头来。
    if (!playing && !next && remaining < 0.05) jump(0);
    setPlaying(!playing);
  };

  const style = { ...DEFAULT_SUBTITLE_STYLE, ...params?.subtitleStyle };
  const fontPx = resolveSubtitleFontPx(style.fontSize, height);
  const line = subtitles ? subtitleAt(current, seconds) : undefined;
  const big = !!params?.emphasis?.includes(sceneId) && canEmphasize(current);
  const animation = big
    ? EMPHASIS_STYLE.animation
    : (style.animation ?? "fade");
  const typed = animation === "typewriter" && line;
  const disclosure = resolveAiDisclosure(params?.aiDisclosure);
  const grade = params?.colorGrade;
  const lut = grade?.enabled ? resolveLutPreset(grade.lutId)?.cssFilter : "";
  const cover = transitionOverlay(transition.type, blend);
  const mark = params?.watermark;
  const tall = isTall(aspectRatio);
  const fullscreen = () => {
    const video = videos.current.get(sceneId) as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
      | undefined;
    // 苹果手机只让视频本身全屏，看不到字幕和转场，总比没有好。
    if (stage.current?.requestFullscreen)
      void stage.current.requestFullscreen().catch(none);
    else video?.webkitEnterFullscreen?.();
  };
  return (
    <div className="space-y-2">
      <div className="grid place-items-center overflow-hidden rounded-lg bg-black">
        <div
          ref={stage}
          className={`relative h-[28dvh] max-w-full overflow-hidden bg-black [&:fullscreen]:h-full ${tall ? "lg:h-[min(56dvh,32rem)]" : "lg:h-[40dvh]"}`}
          style={{ aspectRatio: aspectRatioToCss(aspectRatio) }}
        >
          <SceneFilterDefs />
          <style>{SUBTITLE_KEYFRAMES_CSS}</style>
          {[current, ...(next ? [next] : [])].map((clip) => {
            const front = clip === current;
            return (
              <div
                key={clip.sceneId}
                className="absolute inset-0"
                style={
                  front
                    ? {
                        zIndex: 2,
                        ...transitionCurrentLayerStyle(transition.type, blend),
                      }
                    : { zIndex: 1, opacity: blend > 0 ? 1 : 0 }
                }
              >
                <video
                  ref={(node) => {
                    if (node) videos.current.set(clip.sceneId, node);
                    else videos.current.delete(clip.sceneId);
                  }}
                  src={clip.videoUrl}
                  aria-label={front ? "正在看的片段" : undefined}
                  aria-hidden={!front}
                  playsInline
                  preload={front || remaining < 4 ? "auto" : "metadata"}
                  className="size-full object-contain"
                  style={{
                    filter: [sceneFilterCss(clip.filter ?? null), lut]
                      .filter(Boolean)
                      .join(" "),
                  }}
                  onLoadedMetadata={(event) => {
                    event.currentTarget.currentTime =
                      (front ? positionRef.current : clip.startMs) / 1_000;
                  }}
                  onPlaying={() => front && setBroken("")}
                  onError={() => {
                    if (!front) return;
                    setPlaying(false);
                    setBroken(clip.sceneId);
                  }}
                />
              </div>
            );
          })}
          {cover && (
            <div
              className="pointer-events-none absolute inset-0 z-10"
              style={{ backgroundColor: cover.color, opacity: cover.opacity }}
            />
          )}
          {line && (
            <SubtitleOverlay
              sceneId={sceneId}
              subtitleStyle={style}
              currentSubtitleXY={resolveSubtitleXY(
                sceneId,
                style,
                params?.subtitlePositions
              )}
              activeSubtitleIndex={line.index}
              activeSubtitleText={line.text}
              emphasisFontPx={
                big ? Math.round(fontPx * EMPHASIS_STYLE.fontScale) : fontPx
              }
              isEmphasisScene={big}
              stageHeight={height}
              stageWidth={width}
              subtitleAnimationCss={getSubtitleAnimationCss(animation)}
              typewriterChars={typed ? Array.from(typed.text) : null}
              typewriterCharDelays={
                typed
                  ? typewriterDelays(typed.text, typed.end - typed.start)
                  : null
              }
              isPlaying={playing}
              subtitleEditable={false}
              subtitleResizable={false}
              dragXY={null}
              subtitleBoxRef={box}
              handleSubtitleDragStart={none}
              handleSubtitleWheel={none}
              handleSubtitleResizeStart={none}
              handleSubtitleResizeMove={none}
              handleSubtitleResizeEnd={none}
            />
          )}
          {mark?.enabled && mark.imageUrl && (
            <img
              src={mark.imageUrl}
              alt=""
              className={`pointer-events-none absolute z-10 ${watermarkPositionClass(mark.position)}`}
              style={{
                width: `${(mark.scale ?? 0.12) * 100}%`,
                opacity: mark.opacity ?? 0.8,
              }}
            />
          )}
          <StickerLayer
            stickers={params?.stickers}
            sceneId={sceneId}
            tInScene={seconds}
            effDur={videoEditDuration(current)}
            dragSticker={null}
            stickerEditable={false}
            handleStickerDragStart={none}
          />
          {isDisclosureVisibleAt(disclosure, elapsed, total) && (
            <DisclosureOverlay
              disclosure={disclosure}
              subtitleFontPx={fontPx}
              stageHeight={height}
              stageWidth={width}
            />
          )}
          {song && (
            <audio
              ref={music}
              src={song}
              loop
              preload="metadata"
              onLoadedMetadata={() => setSilent("")}
              onError={() => setSilent(song)}
            />
          )}
          {current.audioUrl && (
            <audio key={sceneId} ref={voice} src={current.audioUrl} />
          )}
        </div>
      </div>
      {broken === sceneId && (
        <p role="alert" className="text-destructive text-sm">
          这一段没放出来。{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setBroken("");
              videos.current.get(sceneId)?.load();
            }}
          >
            再加载一次
          </button>
        </p>
      )}
      {song && silent === song && (
        <p role="alert" className="text-destructive text-sm">
          这首配乐放不出来，导出后也不会有。在“配乐”里换一首。
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          className="bg-primary text-primary-foreground grid size-11 shrink-0 place-items-center rounded-full"
          aria-label={playing ? "暂停" : "播放"}
          onClick={toggle}
        >
          {playing ? <Pause size={20} /> : <Play size={20} />}
        </button>
        <input
          type="range"
          aria-label="看到哪里"
          aria-valuetext={`${formatTime(elapsed)}，共 ${formatTime(total)}`}
          className="accent-primary order-first h-6 w-full basis-full"
          min={0}
          max={total}
          step={0.05}
          value={Math.min(elapsed, total)}
          onChange={(event) => jump(Number(event.target.value))}
        />
        <span className="text-muted-foreground flex-1 text-xs tabular-nums">
          {formatTime(elapsed)} / {formatTime(total)}
        </span>
        <span className="flex gap-1">
          <button
            type="button"
            className={`${button} grid min-h-10 min-w-10 place-items-center px-2`}
            aria-label={subtitles ? "藏起字幕" : "显示字幕"}
            title={subtitles ? "藏起字幕" : "显示字幕"}
            onClick={() => setSubtitles(!subtitles)}
          >
            {subtitles ? <Captions size={18} /> : <CaptionsOff size={18} />}
          </button>
          <button
            type="button"
            className={`${button} grid min-h-10 min-w-10 place-items-center px-2`}
            aria-label={muted ? "打开声音" : "静音"}
            onClick={() => setMuted(!muted)}
          >
            {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
          </button>
          <button
            type="button"
            className={`${button} grid min-h-10 min-w-10 place-items-center px-2`}
            aria-label="全屏看"
            onClick={fullscreen}
          >
            <Maximize size={18} />
          </button>
        </span>
      </div>
    </div>
  );
}
