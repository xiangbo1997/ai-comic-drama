import { z } from "zod";

export const CreationBriefZ = z.object({
  title: z.string().trim().min(1).max(200),
  requirements: z.string().trim().min(10).max(30_000),
  audience: z.string().trim().min(1).max(100).default("大众现实向"),
  style: z.string().trim().min(1).max(100).default("anime"),
  aspectRatio: z.enum(["9:16", "16:9"]).default("9:16"),
  episodeCount: z.number().int().min(1).max(10).default(1),
  seconds: z.number().int().min(30).max(120).default(60),
});
export const CreationBriefDraftZ = z.object({
  title: z.string().trim().max(200).default(""),
  requirements: z.string().trim().max(30_000).default(""),
  audience: z.string().trim().max(100).default("大众现实向"),
  style: z.string().trim().max(100).default("anime"),
  aspectRatio: z.enum(["9:16", "16:9"]).default("9:16"),
  episodeCount: z.number().int().min(1).max(10).default(1),
  seconds: z.number().int().min(30).max(120).default(60),
});
export type CreationBrief = z.infer<typeof CreationBriefZ>;
export type CreationMessage = { role: "user" | "assistant"; content: string };
export type CreationRun = {
  id: string;
  status:
    | "queued"
    | "writing"
    | "saving"
    | "ready"
    | "failed"
    | "unknown"
    | "stopped";
  brief: CreationBrief;
  modelId: string;
  configId: string;
  error: string | null;
  completedEpisodes?: number;
  retry?: { phase: "writing" | "saving"; token: string };
  result?: {
    screenplayId: string;
    storyboardId: string;
    seriesId?: string;
    assetIds?: string[];
    episodes: Array<{
      projectId: string;
      title: string;
      sceneCount: number;
      assetCount: number;
    }>;
  };
};
export type CreationOutput = {
  episodes: Array<{
    title: string;
    shots: Array<{
      heading: string;
      location: string;
      description: string;
      speaker: string;
      dialogue: string;
      cameraMovement: string;
      duration: number;
      characters: string[];
      props?: string[];
    }>;
  }>;
  assets: Array<{
    kind: "character" | "location" | "prop";
    name: string;
    description: string;
  }>;
};
export type CreationAction = "chat" | "start" | "stop";
