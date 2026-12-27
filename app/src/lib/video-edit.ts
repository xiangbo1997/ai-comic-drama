import { timedEvidenceLayersSchema } from "./timed-storyboard-direction";
import { z } from "zod";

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
    expectedVersion,
  }),
  z.object({
    action: z.literal("move"),
    sceneId,
    direction: z.enum(["earlier", "later"]),
    expectedVersion,
  }),
  z.object({ action: z.literal("remove"), sceneId, expectedVersion }),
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
}

export interface VideoEditCandidate {
  id: string;
  order: number;
  description: string;
  videoUrl: string | null;
  videoStatus: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
}

export interface VideoEditWorkspaceData {
  timeline: VideoEditTimelineData;
  project: { id: string; title: string; aspectRatio: string };
  scenes: VideoEditCandidate[];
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
  return clips
    .slice(0, -1)
    .map((clip, index) =>
      clip.outgoingTransition?.nextSceneId === clips[index + 1].sceneId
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
    const scene = byId.get(clip.sceneId);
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
      videoEdit: clip,
    };
  });
}
