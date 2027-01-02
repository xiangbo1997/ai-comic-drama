import { StoryProposalZ } from "./story-proposal";
import { SecondsRangeZ, episodeSeconds } from "./creation-duration";
import { z } from "zod";
import { WRITING_AGENT_CHOICES } from "./screenplay/writing-agents";

/** 主 Agent 写作与逐集成片共用的全剧集数上限。每集制作仍由成片队列独立推进。 */
export const MAX_CREATION_EPISODES = 20;

export const CreationBriefZ = z.object({
  story: StoryProposalZ.optional(),
  storySources: z
    .array(
      z.object({
        messageId: z.string().min(1).max(128),
        text: z.string().trim().min(1).max(20000),
        source: z.enum(["author", "choice", "discussion"]),
      })
    )
    .max(100)
    .optional(),
  title: z.string().trim().min(1).max(200),
  requirements: z.string().trim().min(10).max(30_000),
  /** 作者说的短剧类型，general 是通用编剧。没有时从文字里认。 */
  writingAgentId: z.enum(WRITING_AGENT_CHOICES).optional(),
  audience: z.string().trim().min(1).max(100).default("大众现实向"),
  style: z.string().trim().min(1).max(100).default("anime"),
  aspectRatio: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
  /** 默认保留生活化对白，只有作者明确要求默剧时才关闭。 */
  dialogueMode: z.enum(["normal", "sparse", "silent"]).default("normal"),
  episodeCount: z.number().int().min(1).max(MAX_CREATION_EPISODES).default(1),
  secondsRange: SecondsRangeZ.optional(),
  seconds: episodeSeconds.default(60),
});
export const SerialBriefZ = CreationBriefZ.extend({
  episodeCount: z.number().int().min(2).max(MAX_CREATION_EPISODES),
});
export const CreationBriefDraftZ = z.object({
  title: z.string().trim().max(200).default(""),
  requirements: z.string().trim().max(30_000).default(""),
  audience: z.string().trim().max(100).default("大众现实向"),
  style: z.string().trim().max(100).default("anime"),
  aspectRatio: z.enum(["9:16", "16:9", "1:1"]).default("9:16"),
  dialogueMode: z.enum(["normal", "sparse", "silent"]).default("normal"),
  episodeCount: z.number().int().min(1).max(MAX_CREATION_EPISODES).default(1),
  secondsRange: SecondsRangeZ.optional(),
  seconds: episodeSeconds.default(60),
});

/** 将对白模式转成写作服务可复用的单一约束，避免“演出来”被误解成默剧。 */
export function dialogueModeInstruction(
  mode: "normal" | "sparse" | "silent" = "normal"
) {
  if (mode === "silent")
    return "对白模式：默剧。只用可见动作、表情和道具推进，不添加台词。";
  if (mode === "sparse")
    return "对白模式：少量对白。关键冲突保留短对白，其余用可见动作和反应推进。";
  return "对白模式：正常生活化对白。‘演出来’不等于默剧，人物用短句争执、阻拦、袒护或试探推动局面。除非作者明确要求无对白，否则必须保留对白。";
}

// 对外输入兼容旧项目记录和测试夹具，缺省时由 CreationBriefZ.parse 补成 normal。
// 服务层读取时使用 `brief.dialogueMode ?? "normal"`，避免一次协议扩展阻断旧数据恢复。
export type CreationBrief = Omit<
  z.infer<typeof CreationBriefZ>,
  "dialogueMode"
> & {
  dialogueMode?: "normal" | "sparse" | "silent";
};
export type CreationMessage = { role: "user" | "assistant"; content: string };
export type CreationRun = {
  /** 作者自己写好的剧本，从剧本页打开到 Agent 创作。 */
  linked?: boolean;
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
