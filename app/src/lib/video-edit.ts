import { timedEvidenceLayersSchema } from "./timed-storyboard-direction";
import { z } from "zod";
import { MAX_SUBTITLE_TEXT_LENGTH } from "./subtitle-overrides";

const sceneId = z.string().min(1).max(128);
const videoUrl = z.string().min(1).max(2048);
const milliseconds = z.number().int().min(0).max(3_600_000);
const speed = z.number().min(0.25).max(4);
const expectedVersion = z.number().int().nonnegative();
const transitionSchema = z.object({
  type: z.enum([
    "none",
    "fade",
    "fadeblack",
    "fadewhite",
    "dissolve",
    "wipeleft",
    "wiperight",
    "wipeup",
    "wipedown",
    "slideleft",
    "slideright",
    "slideup",
    "slidedown",
    "circleopen",
    "circleclose",
    "radial",
    "smoothleft",
    "smoothright",
  ]),
  duration: z.number().min(0).max(2),
});
const filterSchema = z.enum([
  "bw",
  "vivid",
  "sepia",
  "cold",
  "warm",
  "vignette",
  "blur",
  "oldfilm",
  "sharpen",
  "vintage",
  "tealorange",
  "dreampurple",
]);

/** 一段最多放几个音效。再多就听不清台词。 */
export const MAX_SFX_PER_CLIP = 2;

export const videoEditClipSchema = z.object({
  clipId: z.string().min(1).max(200).optional(),
  cardId: z.string().min(1).max(160).optional(),
  importedMedia: z
    .object({
      name: z.string().min(1).max(160),
      objectKey: z.string(),
      contentHash: z.string(),
      mimeType: z.enum(["video/mp4", "video/webm"]),
    })
    .optional(),
  resultId: z.string().min(1).max(160).optional(),
  sourceSceneIds: z.array(sceneId).optional(),
  inputVersion: z.string().optional(),
  sceneId,
  sourceOrder: z.number().int().nonnegative(),
  sourceVersion: z.string().min(1),
  videoUrl,
  imageUrl: z.string().nullable(),
  audioUrl: z.string().nullable(),
  sourceDurationMs: milliseconds.min(1),
  startMs: milliseconds,
  endMs: milliseconds,
  speed,
  evidenceLayers: timedEvidenceLayersSchema.max(16).optional(),
  speechStartMs: milliseconds.optional(),
  dialogue: z.string().nullable(),
  narration: z.string().nullable(),
  hasEmbeddedAudio: z.boolean(),
  filter: filterSchema.nullish(),
  /** 本片段单独使用的字幕。空文本表示隐藏，没有该字段时用旁白和对白。 */
  subtitleText: z.string().max(MAX_SUBTITLE_TEXT_LENGTH).optional(),
  /** 几镜一条时每句台词在原片里的计划起止。字幕文字改过后不再使用。 */
  subtitleCues: z
    .array(
      z.object({
        text: z.string().min(1).max(MAX_SUBTITLE_TEXT_LENGTH),
        startMs: milliseconds,
        endMs: milliseconds,
      })
    )
    .max(200)
    .optional(),
  outgoingTransition: z
    .object({ nextSceneId: sceneId, transition: transitionSchema })
    .optional(),
});

export const videoEditClipsSchema = z.array(videoEditClipSchema).max(500);
export type VideoEditClip = z.infer<typeof videoEditClipSchema>;

export const videoEditActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("adopt"), sceneId, videoUrl }),
  z.object({ action: z.literal("adopt-segment"), taskId: sceneId }),
  z.object({
    action: z.literal("replace"),
    sceneId,
    videoUrl,
    /** 新视频短于原裁剪终点时，由用户确认后才能缩短。 */
    allowTrim: z.boolean().optional(),
    expectedVersion,
  }),
  z.object({
    action: z.literal("duplicate"),
    sceneId,
    /** 由浏览器生成，重试同一次点击不会多出副本。 */
    copyId: z.uuid(),
    expectedVersion,
  }),
  z.object({
    action: z.literal("edit"),
    sceneId,
    startMs: milliseconds,
    endMs: milliseconds,
    speed,
    speechStartMs: milliseconds.optional(),
    filter: filterSchema.nullable().optional(),
    /** null 恢复为旁白和对白。 */
    subtitleText: z
      .string()
      .max(MAX_SUBTITLE_TEXT_LENGTH)
      .nullable()
      .optional(),
    expectedVersion,
  }),
  z.object({
    action: z.literal("move"),
    sceneId,
    direction: z.enum(["earlier", "later"]),
    expectedVersion,
  }),
  z.object({
    action: z.literal("place"),
    sceneId,
    /** 放到第几个，从 1 数。 */
    position: z.number().int().min(1).max(500),
    expectedVersion,
  }),
  z.object({ action: z.literal("remove"), sceneId, expectedVersion }),
  /** 撤销刚才那一步。凭据由服务端签发，只在之后没有别的改动时有效。 */
  z.object({
    action: z.literal("undo"),
    token: z.string().min(1).max(60_000),
  }),
  z.object({
    action: z.literal("transitions"),
    transitions: z.array(transitionSchema).max(499),
    expectedVersion,
  }),
]);

export type VideoEditAction = z.infer<typeof videoEditActionSchema>;

export interface VideoEditTimelineData {
  version: number;
  clips: VideoEditClip[];
  /** 撤销这一步用的凭据。太大时没有。 */
  undo?: string;
}

export interface VideoEditCandidate {
  id: string;
  order: number;
  description: string;
  videoUrl: string | null;
  videoStatus: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
}

export interface VideoEditSegmentCandidate {
  taskId: string;
  videoUrl: string;
  sceneIds: string[];
  orders: number[];
}

/** 新视频较短、需要用户确认时，接口错误里的 code。 */
export const VIDEO_EDIT_TRIM_REQUIRED = "TRIM_REQUIRED";

export interface VideoEditWorkspaceData {
  timeline: VideoEditTimelineData;
  project: { id: string; title: string; aspectRatio: string };
  scenes: VideoEditCandidate[];
  segments?: VideoEditSegmentCandidate[];
}

export type VideoEditExportScope = "full" | "preview" | "timeline";

export function videoEditExportCoverage(
  scenes: { id: string; order: number }[],
  clips: Pick<VideoEditClip, "sceneId" | "sourceSceneIds">[]
) {
  const adopted = new Set(
    clips.flatMap((clip) => clip.sourceSceneIds ?? [clip.sceneId])
  );
  return {
    planned: scenes.length,
    adopted: scenes.filter(({ id }) => adopted.has(id)).length,
    missing: scenes
      .filter(({ id }) => !adopted.has(id))
      .map(({ order }) => order),
  };
}

export const isVideoEditCopy = (clip: Pick<VideoEditClip, "sceneId">) =>
  clip.sceneId.startsWith("copy:");

/** 一段视频里包含多个来源镜头，不能再和其中的单镜同时出现。副本沿用同样规则。 */
export function isVideoEditSegment(
  clip: Pick<VideoEditClip, "sceneId" | "sourceSceneIds" | "resultId">
) {
  return (
    clip.sceneId.startsWith("segment:") ||
    (isVideoEditCopy(clip) &&
      !clip.resultId &&
      (clip.sourceSceneIds?.length ?? 0) > 1)
  );
}

export type VideoEditSourceState =
  | { state: "unavailable"; reason: string }
  | { state: "available" }
  | { state: "added"; clipId: string }
  /** 同一镜头已由多镜片段、画板结果或副本包含。 */
  | { state: "covered"; clipId: string }
  | { state: "outdated"; clipId: string };

export function videoEditSceneState(
  scene: VideoEditCandidate,
  clips: VideoEditClip[]
): VideoEditSourceState {
  const own = clips.find((clip) => clip.sceneId === scene.id);
  const ready = scene.videoStatus === "COMPLETED" && Boolean(scene.videoUrl);
  if (own)
    return ready && own.videoUrl !== scene.videoUrl
      ? { state: "outdated", clipId: own.sceneId }
      : { state: "added", clipId: own.sceneId };
  const covering = clips.find((clip) =>
    clip.sourceSceneIds?.includes(scene.id)
  );
  if (covering) return { state: "covered", clipId: covering.sceneId };
  if (ready) return { state: "available" };
  return {
    state: "unavailable",
    reason:
      scene.videoStatus === "PROCESSING"
        ? "视频生成中"
        : scene.videoStatus === "FAILED"
          ? "视频生成失败"
          : "还没有生成视频",
  };
}

export function videoEditSegmentState(
  segment: VideoEditSegmentCandidate,
  clips: VideoEditClip[]
): VideoEditSourceState {
  const own = clips.find((clip) => clip.videoUrl === segment.videoUrl);
  if (own) return { state: "added", clipId: own.sceneId };
  const chosen = new Set(segment.sceneIds);
  const covering = clips.find((clip) =>
    (clip.sourceSceneIds ?? [clip.sceneId]).some((id) => chosen.has(id))
  );
  return covering
    ? { state: "covered", clipId: covering.sceneId }
    : { state: "available" };
}

export function videoEditDuration(clip: VideoEditClip) {
  return (clip.endMs - clip.startMs) / (1_000 * clip.speed);
}

export function videoEditSpeechFits(clip: VideoEditClip, sourceAudioMs = 0) {
  const offset = clip.speechStartMs ?? 0;
  return (
    offset === 0 ||
    (Boolean(clip.audioUrl) &&
      offset < videoEditDuration(clip) * 1_000 &&
      offset + sourceAudioMs / clip.speed <= videoEditDuration(clip) * 1_000)
  );
}

export function videoEditTransitions(clips: VideoEditClip[]) {
  return clips.slice(0, -1).map((clip, index) =>
    // 0 秒的转场看不出来，就是直接切。
    clip.outgoingTransition?.nextSceneId === clips[index + 1].sceneId &&
    clip.outgoingTransition.transition.duration > 0
      ? clip.outgoingTransition.transition
      : { type: "none" as const, duration: 0 }
  );
}

export function applyVideoEditTimeline<T extends { id: string }>(
  scenes: T[],
  clips: VideoEditClip[]
) {
  const byId = new Map(scenes.map((scene) => [scene.id, scene]));
  return clips.map((clip, index) => {
    // 单镜副本沿用来源镜头的情绪、运镜和地点，配乐与环境声才不会在副本处断开。
    const source =
      isVideoEditCopy(clip) &&
      !clip.resultId &&
      clip.sourceSceneIds?.length === 1
        ? clip.sourceSceneIds[0]
        : clip.sceneId;
    const scene = byId.get(source);
    return {
      ...scene,
      id: clip.sceneId,
      order: index + 1,
      duration: (clip.endMs - clip.startMs) / 1_000,
      imageUrl: clip.imageUrl,
      videoUrl: clip.videoUrl,
      audioUrl: clip.audioUrl,
      dialogue: clip.dialogue,
      narration: clip.narration,
      ...(clip.subtitleText !== undefined && {
        subtitleText: clip.subtitleText,
      }),
      videoEdit: clip,
    };
  });
}
