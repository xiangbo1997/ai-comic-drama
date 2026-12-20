import { plannedCuts } from "./video-cue-sheet";
import { applySubtitleOverrides } from "./subtitle-overrides";
import { buildSubtitleSourceText } from "./subtitle-segments";
import { buildSfxSchedule } from "@/services/video-synthesis/filters/audio";
import { SFX_LIBRARY } from "./sfx-library";
import type { GenerationParams } from "@/types/project";
import { z } from "zod";
import type { VideoBoardCard } from "@/lib/video-board";
import type { VideoEditClip, VideoEditTimelineData } from "@/lib/video-edit";
import { stableHash } from "@/lib/stable-hash";

const IdZ = z.string().trim().min(1).max(200);
const HashZ = z.string().regex(/^[a-f0-9]{64}$/);
const AspectRatioZ = z.string().trim().min(3).max(20);

export const videoCompositionModeSchema = z.enum([
  "episode-drama",
  "promo-deterministic",
]);
export type VideoCompositionMode = z.infer<typeof videoCompositionModeSchema>;

const manifestStatusSchema = z.enum(["ready", "blocked", "stale"]);
const shotStatusSchema = z.enum(["ready", "blocked", "stale"]);
const trackKindSchema = z.enum([
  "visual",
  "caption",
  "overlay",
  "dialogue",
  "narration",
  "bgm",
  "sfx",
  "ambient",
]);
const blockerCodeSchema = z.enum([
  "empty_manifest",
  "missing_prompt",
  "missing_model",
  "missing_reference",
  "missing_video",
  "missing_audio",
  "missing_timeline",
  "timeline_version_changed",
  "storyboard_version_changed",
  "script_version_changed",
  "external_task_unknown",
  "stale_dependency",
  "input_error",
]);

const manifestReferenceSchema = z
  .object({
    id: IdZ,
    type: z.enum(["image", "video", "audio", "voice"]),
    mediaId: IdZ.optional(),
    contentHash: z.string().max(160).optional(),
    alias: z.string().max(240).optional(),
  })
  .strict();

const manifestClipSchema = z
  .object({
    clipId: IdZ,
    sourceId: IdZ.optional(),
    sourceVersion: z.string().min(1).optional(),
    mediaUrl: z.string().max(2048).optional(),
    imageUrl: z.string().max(2048).nullable().optional(),
    audioUrl: z.string().max(2048).nullable().optional(),
    startMs: z.number().int().nonnegative(),
    durationMs: z.number().int().positive(),
    inMs: z.number().int().nonnegative().default(0),
    speed: z.number().positive().max(4).default(1),
    dialogue: z.string().nullable().optional(),
    narration: z.string().nullable().optional(),
    hasEmbeddedAudio: z.boolean().default(false),
    transition: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

const manifestTrackSchema = z
  .object({
    kind: trackKindSchema,
    clips: z.array(manifestClipSchema).max(2000),
  })
  .strict();

const manifestShotSchema = z
  .object({
    shotId: IdZ,
    sceneIds: z.array(IdZ).max(500),
    sourceRevisionId: IdZ.optional(),
    title: z.string().max(160),
    prompt: z.string().max(48_000),
    plannedDurationMs: z.number().int().positive(),
    actualDurationMs: z.number().int().positive().nullable(),
    references: z.array(manifestReferenceSchema).max(80),
    predecessorShotId: IdZ.optional(),
    startImageReferenceId: IdZ.optional(),
    status: shotStatusSchema,
    blockerCodes: z.array(blockerCodeSchema).max(30),
  })
  .strict();

const manifestSourceSchema = z
  .object({
    scriptRevisionId: IdZ.optional(),
    storyboardRevisionId: IdZ.optional(),
    videoBoardVersion: z.number().int().nonnegative().optional(),
    timelineVersion: z.number().int().nonnegative().optional(),
  })
  .strict();

const manifestCanvasSchema = z
  .object({
    aspectRatio: AspectRatioZ,
    fps: z.number().positive().max(240),
    width: z.number().int().positive().max(16_000),
    height: z.number().int().positive().max(16_000),
    targetDurationMs: z.number().int().positive().optional(),
  })
  .strict();

const manifestBlockerSchema = z
  .object({
    code: blockerCodeSchema,
    message: z.string().min(1).max(500),
    blocking: z.boolean(),
    shotId: IdZ.optional(),
  })
  .strict();

const manifestAudioCueSchema = z
  .object({
    cueId: IdZ,
    shotId: IdZ.optional(),
    kind: z.enum(["dialogue", "narration", "bgm", "sfx", "ambient"]),
    sourceMediaId: IdZ.optional(),
    fromMs: z.number().int().nonnegative(),
    durationMs: z.number().int().positive().optional(),
    volume: z.number().min(0).max(4).default(1),
    peakOffsetMs: z.number().int().nonnegative().default(0),
    contentHash: z.string().max(160).optional(),
  })
  .strict();

export const videoCompositionManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    projectId: IdZ,
    episodeId: IdZ.optional(),
    mode: videoCompositionModeSchema,
    manifestRevision: z.number().int().positive(),
    manifestHash: HashZ,
    sources: manifestSourceSchema,
    canvas: manifestCanvasSchema,
    shots: z.array(manifestShotSchema).max(500),
    tracks: z.array(manifestTrackSchema).max(20),
    audioCues: z.array(manifestAudioCueSchema).max(4_000),
    settingsHash: HashZ.optional(),
    blockers: z.array(manifestBlockerSchema).max(2_000),
    status: manifestStatusSchema,
  })
  .strict();

export type VideoCompositionManifest = z.infer<
  typeof videoCompositionManifestSchema
>;
export type VideoCompositionManifestShot = z.infer<typeof manifestShotSchema>;
export type VideoCompositionManifestTrack = z.infer<typeof manifestTrackSchema>;
export type VideoCompositionManifestBlocker = z.infer<
  typeof manifestBlockerSchema
>;
export type VideoCompositionManifestAudioCue = z.infer<
  typeof manifestAudioCueSchema
>;

export type ManifestSceneInput = {
  id: string;
  order?: number;
  duration?: number;
  dialogue?: string | null;
  narration?: string | null;
  videoUrl?: string | null;
  videoStatus?: string | null;
  audioUrl?: string | null;
};

export type ManifestBlockerInput = {
  code: z.infer<typeof blockerCodeSchema>;
  message: string;
  blocking?: boolean;
  shotId?: string;
};

export type VideoCompositionManifestInput = {
  projectId: string;
  episodeId?: string;
  mode?: VideoCompositionMode;
  manifestRevision?: number;
  sources?: z.input<typeof manifestSourceSchema>;
  canvas: {
    aspectRatio: string;
    fps?: number;
    width?: number;
    height?: number;
    targetDurationMs?: number;
  };
  cards?: VideoBoardCard[];
  defaultModelId?: string;
  settings?: GenerationParams;
  xfade?: boolean;
  scenes?: ManifestSceneInput[];
  timeline?: VideoEditTimelineData | null;
  audioCues?: VideoCompositionManifestAudioCue[];
  blockers?: ManifestBlockerInput[];
  expected?: {
    scriptRevisionId?: string;
    storyboardRevisionId?: string;
    timelineVersion?: number;
  };
};

const defaultCanvasSize = (aspectRatio: string) => {
  switch (aspectRatio) {
    case "16:9":
      return { width: 1280, height: 720 };
    case "1:1":
      return { width: 1024, height: 1024 };
    case "4:3":
      return { width: 960, height: 720 };
    case "3:4":
      return { width: 720, height: 960 };
    case "21:9":
      return { width: 1680, height: 720 };
    default:
      return { width: 720, height: 1280 };
  }
};

const normalizedText = (value: string | null | undefined) =>
  typeof value === "string" ? value.trim() : "";

const unique = <T extends string>(values: T[]) =>
  [...new Set(values.filter(Boolean))] as T[];

function timelineClipForScene(
  clips: VideoEditClip[],
  sceneId: string
): VideoEditClip | undefined {
  return clips.find(
    (clip) => clip.sceneId === sceneId || clip.sourceSceneIds?.includes(sceneId)
  );
}

function addBlocker(
  blockers: VideoCompositionManifestBlocker[],
  input: ManifestBlockerInput
) {
  const key = `${input.code}:${input.shotId ?? "project"}:${input.message}`;
  if (
    blockers.some(
      (item) =>
        `${item.code}:${item.shotId ?? "project"}:${item.message}` === key
    )
  )
    return;
  blockers.push({
    code: input.code,
    message: input.message,
    blocking: input.blocking ?? true,
    ...(input.shotId ? { shotId: input.shotId } : {}),
  });
}

function clipFromEdit(clip: VideoEditClip): z.infer<typeof manifestClipSchema> {
  return {
    clipId: clip.clipId ?? clip.sceneId,
    sourceId: clip.sceneId,
    sourceVersion: clip.sourceVersion,
    mediaUrl: clip.videoUrl,
    imageUrl: clip.imageUrl,
    audioUrl: clip.audioUrl,
    startMs: clip.startMs,
    durationMs: Math.max(
      1,
      Math.round((clip.endMs - clip.startMs) / clip.speed)
    ),
    inMs: clip.startMs,
    speed: clip.speed,
    dialogue: clip.dialogue,
    narration: clip.narration,
    hasEmbeddedAudio: clip.hasEmbeddedAudio,
    ...(clip.outgoingTransition
      ? { transition: clip.outgoingTransition.transition }
      : {}),
  };
}

function sourceVersionFromCard(card: VideoBoardCard) {
  const snapshot = card.sourceSnapshots?.find(Boolean);
  return snapshot?.sourceRevisionId;
}

export function compileVideoCompositionManifest(
  input: VideoCompositionManifestInput
): VideoCompositionManifest {
  const dimensions = defaultCanvasSize(input.canvas.aspectRatio);
  const scenes = input.scenes ?? [];
  const sceneById = new Map(scenes.map((scene) => [scene.id, scene]));
  const timelineClips = input.timeline?.clips ?? [];
  const cards = input.cards ?? [];
  const blockers: VideoCompositionManifestBlocker[] = [];
  for (const item of input.blockers ?? []) addBlocker(blockers, item);
  const source = {
    ...(input.sources?.scriptRevisionId
      ? { scriptRevisionId: input.sources.scriptRevisionId }
      : {}),
    ...(input.sources?.storyboardRevisionId
      ? { storyboardRevisionId: input.sources.storyboardRevisionId }
      : {}),
    ...(input.sources?.videoBoardVersion !== undefined
      ? { videoBoardVersion: input.sources.videoBoardVersion }
      : {}),
    ...(input.sources?.timelineVersion !== undefined
      ? { timelineVersion: input.sources.timelineVersion }
      : {}),
  };

  if (
    input.expected?.scriptRevisionId &&
    input.expected.scriptRevisionId !== source.scriptRevisionId
  )
    addBlocker(blockers, {
      code: "script_version_changed",
      message: "剧本版本已变化，请重新读取当前制作清单。",
    });
  if (
    input.expected?.storyboardRevisionId &&
    input.expected.storyboardRevisionId !== source.storyboardRevisionId
  )
    addBlocker(blockers, {
      code: "storyboard_version_changed",
      message: "分镜版本已变化，请重新读取当前制作清单。",
    });
  if (
    input.expected?.timelineVersion !== undefined &&
    input.expected.timelineVersion !== source.timelineVersion
  )
    addBlocker(blockers, {
      code: "timeline_version_changed",
      message: "剪辑时间线已更新，请重新读取当前制作清单。",
    });

  if (!cards.length && !timelineClips.length)
    addBlocker(blockers, {
      code: "empty_manifest",
      message: "当前制作清单没有镜头或剪辑片段。",
    });

  const shots = cards.map((card) => {
    const sceneIds = unique([
      ...card.sourceSceneIds,
      ...(card.shotSources?.map((sourceItem) => sourceItem.sceneId) ?? []),
    ]);
    const sourceScene = sceneIds.map((id) => sceneById.get(id)).find(Boolean);
    const sceneClip =
      timelineClips.find((clip) => clip.cardId === card.id) ??
      sceneIds
        .map((id) => timelineClipForScene(timelineClips, id))
        .find(Boolean);
    const shotBlockers = blockers.filter(
      (b) => b.shotId === card.id && b.blocking
    );
    const addShotBlocker = (
      code: z.infer<typeof blockerCodeSchema>,
      message: string
    ) => {
      const item = { code, message, blocking: true, shotId: card.id } as const;
      shotBlockers.push(item);
      addBlocker(blockers, item);
    };
    if (!normalizedText(card.prompt))
      addShotBlocker("missing_prompt", "本镜尚未填写生成提示词。");
    if (!card.videoConfigId && !input.defaultModelId)
      addShotBlocker("missing_model", "本镜尚未选择视频模型。");
    if (
      !card.references.some(
        (reference) => reference.type === "image" && reference.mediaId
      ) &&
      !card.predecessorCardId
    )
      addShotBlocker("missing_reference", "本镜没有可用参考素材或前驱镜头。");
    const hasVideo = Boolean(sceneClip?.videoUrl || sourceScene?.videoUrl);
    if (!hasVideo)
      addShotBlocker(
        "missing_video",
        "本镜没有可用的视频结果，请先生成或采用候选。"
      );
    const hasSpeech = sceneClip
      ? Boolean(
          normalizedText(sceneClip.dialogue) ||
          normalizedText(sceneClip.narration)
        )
      : Boolean(
          normalizedText(sourceScene?.dialogue) ||
          normalizedText(sourceScene?.narration)
        );
    const hasAudio = sceneClip
      ? Boolean(sceneClip.audioUrl || sceneClip.hasEmbeddedAudio)
      : Boolean(sourceScene?.audioUrl);
    if (hasSpeech && !hasAudio)
      addShotBlocker("missing_audio", "本镜有对白或旁白，但没有可用音频结果。");

    const plannedDurationMs = Math.max(
      1,
      Math.round((card.duration || sourceScene?.duration || 1) * 1_000)
    );
    const actualDurationMs = sceneClip
      ? Math.max(
          1,
          Math.round((sceneClip.endMs - sceneClip.startMs) / sceneClip.speed)
        )
      : null;
    const shotStatus: z.infer<typeof shotStatusSchema> = shotBlockers.some(
      (item) => item.code === "stale_dependency"
    )
      ? "stale"
      : shotBlockers.length
        ? "blocked"
        : "ready";
    return {
      shotId: card.id,
      sceneIds,
      ...(sourceVersionFromCard(card)
        ? { sourceRevisionId: sourceVersionFromCard(card) }
        : {}),
      title: card.title,
      prompt: card.prompt,
      plannedDurationMs,
      actualDurationMs,
      references: card.references.map((reference) => ({
        id: reference.id,
        type: reference.type,
        ...(reference.mediaId ? { mediaId: reference.mediaId } : {}),
        ...(reference.contentHash
          ? { contentHash: reference.contentHash }
          : {}),
        ...(reference.alias ? { alias: reference.alias } : {}),
      })),
      ...(card.predecessorCardId
        ? { predecessorShotId: card.predecessorCardId }
        : {}),
      ...(card.startImageReferenceId
        ? { startImageReferenceId: card.startImageReferenceId }
        : {}),
      status: shotStatus,
      blockerCodes: unique(shotBlockers.map(({ code }) => code)),
    } satisfies VideoCompositionManifestShot;
  });

  if (cards.length && !input.timeline)
    addBlocker(blockers, {
      code: "missing_timeline",
      message: "当前作品尚未保存剪辑时间线。",
    });

  const tracks: VideoCompositionManifestTrack[] = [];
  const settings = input.settings ?? {};
  const cuts = plannedCuts(timelineClips, input.xfade);
  const audioCues = [...(input.audioCues ?? [])];
  const captions: z.infer<typeof manifestClipSchema>[] = [];
  if (timelineClips.length) {
    const visual = timelineClips.map((clip, i) => {
      const item = clipFromEdit(clip);
      item.startMs = cuts[i].startMs;
      item.transition = cuts[i].transition;
      return item;
    });
    tracks.push({ kind: "visual", clips: visual });
    const withText = applySubtitleOverrides(
      timelineClips.map((c) => ({ ...c, id: c.sceneId })),
      settings.subtitleOverrides
    );
    for (const [i, clip] of withText.entries()) {
      const { startMs, endMs } = cuts[i];
      const fromMs = startMs + (clip.speechStartMs ?? 0);
      const durationMs = Math.max(1, endMs - fromMs);
      const text = buildSubtitleSourceText(clip);
      if (text)
        captions.push({
          clipId: visual[i].clipId,
          sourceId: clip.sceneId,
          dialogue: text,
          startMs: fromMs,
          durationMs,
          inMs: 0,
          speed: 1,
          hasEmbeddedAudio: false,
        });
      if (clip.audioUrl || clip.hasEmbeddedAudio) {
        const kind =
          clip.narration && !clip.dialogue
            ? "narration"
            : clip.dialogue || clip.audioUrl
              ? "dialogue"
              : "ambient";
        audioCues.push({
          cueId: "voice-" + i,
          shotId: clip.cardId,
          kind,
          fromMs,
          durationMs,
          volume: 1,
          peakOffsetMs: 0,
        });
      }
    }
    if (captions.length) tracks.push({ kind: "caption", clips: captions });
    const bgm = settings.backgroundMusic;
    if (bgm?.enabled && bgm.url)
      audioCues.push({
        cueId: "bgm",
        kind: "bgm",
        sourceMediaId: bgm.trackId || undefined,
        fromMs: 0,
        durationMs: cuts.at(-1)!.endMs,
        volume: bgm.volume,
        peakOffsetMs: 0,
      });
    const schedule = buildSfxSchedule(
      settings.sfx,
      cuts.map((c) => c.startMs / 1000),
      timelineClips.map((c) => c.sceneId),
      settings.sfx
        ? cuts.flatMap((c) =>
            c.transition && c.transition.type !== "none" ? [c.endMs / 1000] : []
          )
        : [],
      cuts.map((c) => (c.endMs - c.startMs) / 1000),
      cuts.map(() => null)
    );
    for (const [i, item] of schedule.entries()) {
      const entry = SFX_LIBRARY.find((s) => s.file === item.url);
      audioCues.push({
        cueId: "effect-" + i,
        kind: item.mode === "ambient" ? "ambient" : "sfx",
        sourceMediaId: entry?.id,
        fromMs: Math.round(item.triggerSec * 1000),
        durationMs: Math.max(
          1,
          Math.round((item.durationSec ?? entry?.durationSec ?? 0) * 1000)
        ),
        volume: item.volume,
        peakOffsetMs: 0,
      });
    }
    const overlays = (settings.stickers ?? []).flatMap((sticker) => {
      const cut =
        cuts[timelineClips.findIndex((c) => c.sceneId === sticker.sceneId)];
      if (!cut) return [];
      const startMs =
        cut.startMs + Math.round((sticker.startOffset ?? 0) * 1000);
      const durationMs = Math.min(
        cut.endMs - startMs,
        Math.round((sticker.duration ?? Infinity) * 1000)
      );
      return durationMs > 0
        ? [
            {
              clipId: sticker.id,
              sourceId: sticker.sceneId,
              startMs,
              durationMs,
              inMs: 0,
              speed: 1,
              hasEmbeddedAudio: false,
            },
          ]
        : [];
    });
    if (overlays.length) tracks.push({ kind: "overlay", clips: overlays });
  }
  for (const kind of [
    "dialogue",
    "narration",
    "bgm",
    "sfx",
    "ambient",
  ] as const) {
    const clips = audioCues
      .filter((cue) => cue.kind === kind)
      .map((cue) => ({
        clipId: cue.cueId,
        sourceId: cue.shotId,
        sourceVersion: cue.sourceMediaId,
        startMs: cue.fromMs,
        durationMs: cue.durationMs ?? 1,
        inMs: cue.peakOffsetMs,
        speed: 1,
        hasEmbeddedAudio: true,
      }));
    if (clips.length) tracks.push({ kind, clips });
  }

  const canvas = {
    aspectRatio: input.canvas.aspectRatio,
    fps: input.canvas.fps ?? 30,
    width: input.canvas.width ?? dimensions.width,
    height: input.canvas.height ?? dimensions.height,
    ...(input.canvas.targetDurationMs
      ? { targetDurationMs: input.canvas.targetDurationMs }
      : {}),
  };
  const base = {
    schemaVersion: 1 as const,
    projectId: input.projectId,
    ...(input.episodeId ? { episodeId: input.episodeId } : {}),
    mode: input.mode ?? "episode-drama",
    manifestRevision: input.manifestRevision ?? 1,
    sources: source,
    canvas,
    shots,
    tracks,
    audioCues,
    settingsHash: stableHash({
      subtitleOverrides: settings.subtitleOverrides,
      subtitleStyle: settings.subtitleStyle,
      subtitlePositions: settings.subtitlePositions,
      watermark: settings.watermark,
      stickers: settings.stickers,
      sceneEffects: settings.sceneEffects,
      backgroundMusic: settings.backgroundMusic,
      autoBgmSegments: settings.autoBgmSegments,
      sfx: settings.sfx,
      emphasis: settings.emphasis,
      colorGrade: settings.colorGrade,
      titleCards: settings.titleCards,
      aiDisclosure: settings.aiDisclosure,
      clips: timelineClips.map((c) => [
        c.filter,
        c.inputVersion,
        c.resultId,
        c.cardId,
      ]),
    }),
    blockers,
    status: "ready" as const,
  };
  const status = blockers.some(
    ({ code }) => code.endsWith("_changed") || code === "stale_dependency"
  )
    ? "stale"
    : blockers.some(({ blocking }) => blocking)
      ? "blocked"
      : "ready";
  const unsigned = { ...base, status };
  return videoCompositionManifestSchema.parse({
    ...unsigned,
    manifestHash: stableHash(unsigned),
  });
}
