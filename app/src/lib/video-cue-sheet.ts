import {
  videoEditDuration,
  videoEditTransitions,
  type VideoEditClip,
} from "./video-edit";
import {
  allocateSubtitleWindows,
  type SubtitleWindow,
  buildSubtitleSourceText,
  splitSubtitleSegments,
} from "./subtitle-segments";
import { SFX_LIBRARY } from "./sfx-library";
import type { SfxScheduleItem } from "@/services/video-synthesis/filters/audio";

// 与合成器共用时长上限，防止短片段的转场越界。
export function transitionOverlap(
  left: number,
  right: number,
  seconds: number
) {
  return Math.min(
    Math.max(seconds, 0.04),
    Math.max(0.1, Math.min(left, right) / 2)
  );
}

export function plannedCuts(clips: VideoEditClip[], xfade = true) {
  const transitions = videoEditTransitions(clips);
  let elapsed = 0;
  return clips.map((clip, index) => {
    const duration = videoEditDuration(clip);
    const transition = transitions[index];
    const overlap =
      xfade && transition
        ? transitionOverlap(
            duration,
            videoEditDuration(clips[index + 1]),
            transition.type === "none" ? 0.04 : transition.duration
          )
        : 0;
    const startMs = Math.round(elapsed * 1000);
    elapsed += Math.max(0.001, duration - overlap);
    const endMs = Math.round(elapsed * 1000);
    return {
      startMs,
      endMs,
      transition,
      durationMs: Math.max(1, Math.round(duration * 1000)),
    };
  });
}

type RenderScene = {
  id: string;
  narration?: string | null;
  dialogue?: string | null;
  subtitleText?: string;
  audioUrl?: string | null;
  subtitleWindows?: SubtitleWindow[];
  speechStartSec?: number;
  card?: { kind: string } | null;
  videoTrim?: { startMs: number; endMs: number; hasEmbeddedAudio: boolean };
};
type Timing = {
  durations: number[];
  voiceDurations: (number | undefined)[];
  secondOnsets: (number | undefined)[];
  music: {
    trackId?: string;
    startSec: number;
    endSec: number;
    volume?: number;
  }[];
  effects: SfxScheduleItem[];
  includeAudio: boolean;
  includeSubtitles: boolean;
  disclosure: boolean;
};
type Caption = { startMs: number; endMs: number; text: string };
const ms = (seconds: number) => Math.round(seconds * 1000);

// 只记录合成使用的顺序、实测窗口和已加载的声音，不把临时路径、签名链接或提示词带进资料包。
export function buildRenderPlan(scenes: RenderScene[], timing: Timing) {
  let elapsed = 0;
  const captions: Caption[] = [];
  const shots = scenes.map((scene, i) => {
    const span = timing.durations[i];
    const start = elapsed;
    elapsed += span;
    const voice = timing.voiceDurations[i];
    const offset = voice === undefined ? 0 : (scene.speechStartSec ?? 0);
    if (!scene.card) {
      const segments = splitSubtitleSegments(buildSubtitleSourceText(scene));
      for (const win of (voice === undefined && scene.subtitleWindows) ||
        allocateSubtitleWindows(
          segments,
          span - offset,
          voice,
          timing.secondOnsets[i]
        )) {
        const startMs = ms(start + offset + win.start),
          endMs = ms(start + offset + win.end);
        if (endMs > startMs) captions.push({ startMs, endMs, text: win.text });
      }
    }
    return {
      order: i + 1,
      sceneId: scene.id,
      kind: scene.card?.kind ?? "shot",
      startMs: ms(start),
      endMs: ms(elapsed),
      trim: scene.videoTrim,
      speechStartMs:
        timing.includeAudio && scene.audioUrl
          ? ms(start + (scene.speechStartSec ?? 0))
          : null,
      voiceDurationMs: voice === undefined ? null : ms(voice),
    };
  });
  const effects = timing.effects.map((item) => {
    const entry = SFX_LIBRARY.find((s) => s.file === item.url);
    return {
      startMs: ms(item.triggerSec),
      durationMs: ms(item.durationSec ?? entry?.durationSec ?? 0),
      id: entry?.id,
      label: entry?.label,
      volume: item.volume,
      origin: item.origin,
      mode: item.mode ?? "oneshot",
    };
  });
  const music = timing.music.map(({ trackId, startSec, endSec, volume }) => ({
    trackId,
    startMs: ms(startSec),
    endMs: ms(endSec),
    volume,
  }));
  return {
    version: 1,
    durationMs: ms(elapsed),
    includeAudio: timing.includeAudio,
    burnedSubtitles: timing.includeSubtitles,
    disclosure: timing.disclosure,
    shots,
    captions,
    music,
    effects,
  };
}
export type RenderPlan = ReturnType<typeof buildRenderPlan>;

function timecode(value: number) {
  const pad = (n: number, width = 2) =>
    String(Math.floor(n)).padStart(width, "0");
  return (
    pad(value / 3600000) +
    ":" +
    pad((value / 60000) % 60) +
    ":" +
    pad((value / 1000) % 60) +
    "," +
    pad(value % 1000, 3)
  );
}
export function formatSrt(captions: Caption[]) {
  return captions
    .map((c, i) =>
      [
        i + 1,
        timecode(c.startMs) + " --> " + timecode(c.endMs),
        c.text,
        "",
      ].join("\r\n")
    )
    .join("\r\n");
}
