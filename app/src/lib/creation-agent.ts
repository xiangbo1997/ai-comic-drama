import { SecondsRangeZ } from "./creation-duration";
import { z } from "zod";

/** 主 Agent 写作与逐集成片共用的全剧集数上限。每集制作仍由成片队列独立推进。 */
export const MAX_CREATION_EPISODES = 20;

export const CreationBriefZ = z.object({
  title: z.string().trim().min(1).max(200),
  requirements: z.string().trim().min(10).max(30_000),
  audience: z.string().trim().min(1).max(100).default("大众现实向"),
  style: z.string().trim().min(1).max(100).default("anime"),
  aspectRatio: z.enum(["9:16", "16:9"]).default("9:16"),
  episodeCount: z.number().int().min(1).max(MAX_CREATION_EPISODES).default(1),
  secondsRange: SecondsRangeZ.optional(),
  seconds: z.number().int().min(30).max(120).default(60),
});
export const SerialBriefZ = CreationBriefZ.extend({
  episodeCount: z.number().int().min(2).max(MAX_CREATION_EPISODES),
});
export const CreationBriefDraftZ = z.object({
  title: z.string().trim().max(200).default(""),
  requirements: z.string().trim().max(30_000).default(""),
  audience: z.string().trim().max(100).default("大众现实向"),
  style: z.string().trim().max(100).default("anime"),
  aspectRatio: z.enum(["9:16", "16:9"]).default("9:16"),
  episodeCount: z.number().int().min(1).max(MAX_CREATION_EPISODES).default(1),
  secondsRange: SecondsRangeZ.optional(),
  seconds: z.number().int().min(30).max(120).default(60),
});
export type CreationBrief = z.infer<typeof CreationBriefZ>;
export type CreationMessage = { role: "user" | "assistant"; content: string };
export type CreationRun = {
  clipSec?: number;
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
  timingNotes?: string[];
  serialProgress?: string;
  writingVersion?: number;
  requirementsState?: import("./screenplay/creation-requirements").CreationRequirementsState;
  serialReview?: {
    total: number;
    ratings: Array<{
      label: string;
      score: number;
      episode: number;
      quote: string;
      related?: { episode: number; line: number; quote: string };
      reason: string;
    }>;
    items: Array<{ episode: number; verdict: string; quote: string }>;
    sources: Array<{ title: string; url: string }>;
  };
  hookReviewedEpisode?: number;
  hookRetry?: { round: number; feedback: string; retryAt?: number };
  hookRecovery?: "review" | "revise" | "rewrite";
  retry?: { phase: "writing" | "saving"; token: string };
  writingWorkspaceId?: string;
  /** 剧本入口只调度正式剧本工作区，不启动旧的成片编排。 */
  workflow?: "production" | "screenplay";
  result?: {
    screenplayId: string;
    storyboardId: string;
    seriesId?: string;
    assetIds?: string[];
    episodes: Array<{
      /** 连续写作按单集交接时记录真实集号，旧的整剧结果仍按数组顺序兼容。 */
      episode?: number;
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

export function creationHookRecoveryLabel(run: CreationRun) {
  const episode = (run.completedEpisodes ?? 0) + 1;
  if (run.hookRecovery === "review") return `重新审核第 ${episode} 集原稿`;
  if (run.hookRecovery === "revise")
    return `按审核意见修订并复审第 ${episode} 集`;
  if (run.hookRecovery === "rewrite")
    return `根据审核意见重写并审核第 ${episode} 集`;
}

export function creationRunError(run: CreationRun) {
  return run.hookRecovery === "rewrite"
    ? run.error?.replace("稿件保留待修：", "本次未保存原稿。")
    : run.error;
}
