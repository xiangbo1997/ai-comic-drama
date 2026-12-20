import { z } from "zod";

export const AssistantExecutionOptionsZ = z
  .object({
    maxCredits: z.number().int().min(1).max(10000),
    maxRepairRounds: z
      .union([z.literal(0), z.literal(1), z.literal(2)])
      .default(1),
    generateVideos: z.boolean().default(true),
    // 仅新动态漫画计划持久化；旧任务缺省时保持原配置指纹。
    renderMode: z.literal("motion").optional(),
    imageConfigId: z.string().min(1).max(255).optional(),
    videoConfigId: z.string().min(1).max(255).optional(),
    llmConfigId: z.string().min(1).max(255).optional(),
  })
  .strict();
export type AssistantExecutionOptions = z.infer<
  typeof AssistantExecutionOptionsZ
> & {
  // 全剧规划时由服务端核定，不允许客户端自行指定或升级单集计划。
  seriesCastIds?: string[];
};
export const CreateAssistantExecutionZ = z
  .object({
    projectId: z.string().min(1).max(100),
    requestId: z.uuid(),
    options: AssistantExecutionOptionsZ,
  })
  .strict();
export const AssistantExecutionActionZ = z
  .object({
    action: z.enum(["confirm", "resume", "stop"]),
    requestId: z.uuid(),
  })
  .strict();
export type AssistantExecutionStatus =
  | "planned"
  | "running"
  | "stopping"
  | "paused"
  | "completed"
  | "stopped"
  | "failed";
export type AssistantExecutionKind =
  | "prepare"
  | "location"
  | "image"
  | "inspect"
  | "repair"
  | "links"
  | "video";
export type SeriesVideoSource = "still" | "references" | "previous";
export interface AssistantExecutionStep {
  videoSource?: SeriesVideoSource;
  referenceKey?: string;
  id: string;
  kind: AssistantExecutionKind;
  label: string;
  targetId?: string;
  maxCredits: number;
  status:
    | "pending"
    | "running"
    | "completed"
    | "skipped"
    | "failed"
    | "unknown";
  taskId?: string;
  actualCredits?: number;
  error?: string;
  note?: string;
  anchorSceneId?: string;
}
export interface AssistantExecutionPlan {
  fingerprint: string;
  configFingerprint: string;
  assetFingerprint?: string;
  steps: Array<
    Pick<
      AssistantExecutionStep,
      "id" | "kind" | "label" | "targetId" | "maxCredits" | "videoSource"
    >
  >;
  blockers: string[];
  estimatedCredits: number;
  models: { image: string; video: string; llm: string };
  warnings: string[];
  sceneIds: string[];
  imageMaxCost: number;
  baseCredits?: number;
  locationCost?: number;
  unlabeledLocationSlots?: number;
  locationKeys?: string[];
  locationLabelsVersion?: 2;
}
export interface AssistantExecutionSnapshot {
  id: string;
  projectId: string;
  status: AssistantExecutionStatus;
  version: number;
  plan: AssistantExecutionPlan;
  options: AssistantExecutionOptions;
  budget: { limit: number; spent: number; reserved: number };
  steps: AssistantExecutionStep[];
  repairRounds: number;
  currentStepId: string | null;
  error: string | null;
  requiresAttention: boolean;
  resumeBlocked?: boolean;
  /** 全剧子任务中原本未知的结果已确认为成功，等待全剧核验来源后继续。 */
  reconciledReceipt?: string;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface AssistantExecutionState extends Omit<
  AssistantExecutionSnapshot,
  "id" | "projectId" | "createdAt" | "updatedAt"
> {
  lease: { token: string; expiresAt: number } | null;
  reviewFingerprint?: string;
  controlRequests: Array<{
    requestId: string;
    action: "confirm" | "resume" | "stop";
  }>;
}
export class AssistantExecutionError extends Error {
  constructor(
    message: string,
    public readonly status = 409
  ) {
    super(message);
    this.name = "AssistantExecutionError";
  }
}
