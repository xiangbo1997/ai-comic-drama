import { z } from "zod";
export const stages = {
  brief: "故事方向",
  script: "剧本终稿",
  look: "主角和画风",
  board: "分镜与起画",
  sample: "样片与预算",
  video: "整集拍摄",
  film: "成片",
} as const;
export type Stage = keyof typeof stages;
export type StageStatus =
  | "missing"
  | "draft"
  | "ready"
  | "stale"
  | "reviewing"
  | "blocked";
export const statusLabel: Record<StageStatus, string> = {
  missing: "待开始",
  draft: "待确认",
  ready: "已就绪",
  stale: "需复核",
  reviewing: "处理中",
  blocked: "受阻",
};
export const textField = z.string().trim().min(1).max(600);
export const bibleSchema = z
  .object({
    premise: textField,
    characters: textField,
    relationships: textField,
    visual: textField,
  })
  .strict();
export const intentSchema = z
  .object({
    scene: z.string().regex(/^[1-9]\d{0,2}$/u),
    purpose: textField,
    emotion: textField,
    visible: z.array(textField).min(1).max(8),
    question: textField,
    test: textField,
    continuity: textField,
  })
  .strict();
export type SceneIntent = z.infer<typeof intentSchema>;
export type Bible = z.infer<typeof bibleSchema>;
export type Memory = {
  id: string;
  version: number;
  scope: "author" | "work" | "experience";
  content: string;
  source: string;
  model?: string;
  reference?: boolean;
};
export type PlanStep = {
  target: Stage;
  dependencies: Stage[];
  status: StageStatus;
  doneWhen: string;
  reason: string;
  current?: string;
  review?: string;
};
export type ProductionState = {
  projectId: string;
  stateVersion: string;
  goal: { scope: string; doneWhen: string[] };
  stages: Record<Stage, PlanStep>;
  inFlight: { id: string; label: string; unknown?: boolean }[];
  budget: {
    approved: number;
    charged: number;
    reserved: number;
    available: number;
  };
  allowedActions: {
    tool: string;
    effect: "read" | "draft" | "adopt" | "spend";
    target?: string;
  }[];
  blockedActions: { tool: string; reason: string; recover: string }[];
  experience?: Pick<Memory, "content" | "model" | "source">;
  memories: Memory[];
  intents: (SceneIntent & { episode: number })[];
  bible?: Bible;
  episodes: {
    episode: number;
    revisionId: string;
    ready: boolean;
    confirmed: boolean;
    scenes: number;
  }[];
  affected: string[];
  storage: boolean;
  mode: "ask" | "standard" | "delegate";
  current: string;
  activity: string;
  decision: string;
  working?: string;
  notice?: string;
  sequence: number;
  capabilities?: {
    model: string | null;
    quality: boolean;
    voice: boolean;
    calibrated: number;
    required: number;
    referenceLimit?: number;
    unverified?: string[];
  };
};
const episode = z.number().int().min(1).max(300);
export const operationSchema = z.discriminatedUnion("name", [
  // 写作动作只描述作者允许的动作。账号、工作区、版本和幂等号由网关从当前作品补齐。
  z.object({ name: z.literal("start_writing") }).strict(),
  z.object({ name: z.literal("continue_writing") }).strict(),
  z.object({ name: z.literal("import_script") }).strict(),
  z.object({ name: z.literal("revise_script") }).strict(),
  z
    .object({
      name: z.literal("remember"),
      scope: z.enum(["author", "work", "experience"]),
      content: textField,
      id: z.string().uuid().optional(),
    })
    .strict()
    .refine((op) => op.scope !== "experience" || !!op.id),
  z.object({ name: z.literal("save_experience") }).strict(),
  z.object({ name: z.literal("forget"), id: z.string().uuid() }).strict(),
  z
    .object({
      name: z.literal("mode"),
      mode: z.enum(["ask", "standard", "delegate"]),
    })
    .strict(),
  z.object({ name: z.literal("draft_bible"), content: bibleSchema }).strict(),
  z
    .object({
      name: z.literal("write_scene_intent"),
      episode,
      content: intentSchema,
    })
    .strict(),
  z.object({ name: z.literal("adopt_script"), episode }).strict(),
  z.object({ name: z.literal("direct"), episode }).strict(),
  z
    .object({
      name: z.literal("retention"),
      episode,
      points: z
        .array(
          z
            .object({
              second: z.number().int().nonnegative().max(3600),
              percent: z.number().min(0).max(100),
            })
            .strict()
        )
        .min(2)
        .max(120),
    })
    .strict(),
  z.object({ name: z.literal("stop") }).strict(),
]);
export type DirectorOperation = z.infer<typeof operationSchema>;
export const directorRequest = z
  .object({
    runId: z.string().regex(/^[\w-]{1,128}$/u),
    baseVersion: z.string().regex(/^[0-9a-f]{64}$/u),
    operation: operationSchema,
  })
  .strict();

// 先拆分镜，再出参考图。
const order: Stage[] = [
  "brief",
  "script",
  "board",
  "look",
  "sample",
  "video",
  "film",
];

/** 现在要做的阶段。已经有分镜时不再退回故事和剧本，和进度卡说同一件事。 */
export const currentStage = (steps: ProductionState["stages"]) => {
  const boarded = !!steps.board && steps.board.status !== "missing";
  return order
    .filter((k) => !boarded || (k !== "brief" && k !== "script"))
    .map((k) => steps[k])
    .find((s) => s && s.status !== "ready");
};
