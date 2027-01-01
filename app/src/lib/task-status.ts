import { z } from "zod";

/**
 * 面向用户的任务状态。不同业务域保留自己的原始状态，只有在展示和
 * 项目聚合时投影到这里，避免把 WritingJob、GenerationTask 和视频板
 * 的生命周期强行改成同一个数据库枚举。
 */
export const TaskStatusZ = z.enum([
  "CONFIRM",
  "QUEUED",
  "SUBMITTING",
  "PROCESSING",
  "CALLBACK_PENDING",
  "SUCCEEDED",
  "FAILED",
  "UNKNOWN",
  "CANCELED",
]);
export type TaskStatus = z.infer<typeof TaskStatusZ>;

/**
 * 页面显示的文字。对外只有六种状态：等待（排队、待确认）、进行中（提交、处理、
 * 等回执）、完成、失败、结果不明、已停止。结果不明显示为“结果待核对”，
 * 不能当作失败重试。
 */
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  CONFIRM: "待确认",
  QUEUED: "排队中",
  SUBMITTING: "提交中",
  PROCESSING: "处理中",
  CALLBACK_PENDING: "等待回执",
  SUCCEEDED: "已完成",
  FAILED: "失败",
  UNKNOWN: "结果待核对",
  CANCELED: "已停止",
};

export const TaskSourceZ = z.enum([
  "generation",
  "writing",
  "video_board",
  "assistant",
  "export",
]);
export type TaskSource = z.infer<typeof TaskSourceZ>;

export const TaskErrorCodeZ = z.enum([
  "validation_error",
  "version_conflict",
  "capability_unsupported",
  "insufficient_credits",
  "provider_failed",
  "storage_failed",
  "export_failed",
  "unknown_result",
  "canceled",
  "internal_error",
]);
export type TaskErrorCode = z.infer<typeof TaskErrorCodeZ>;

export interface TaskStatusInput {
  source: TaskSource;
  id: string;
  rawStatus: string | null | undefined;
  operationId?: string | null;
  error?: string | null;
  errorCode?: string | null;
  retryable?: boolean | null;
  mayHaveCharged?: boolean | null;
  updatedAt?: Date | string | null;
  typeLabel?: string | null;
  model?: string | null;
  createdAt?: Date | string | null;
  startedAt?: Date | string | null;
  completedAt?: Date | string | null;
  /** 预计或实扣的积分；没有记录时为 null，不写成 0。 */
  cost?: number | null;
}

export interface TaskStatusProjection {
  source: TaskSource;
  id: string;
  operationId: string | null;
  rawStatus: string | null;
  status: TaskStatus;
  errorCode: TaskErrorCode | null;
  error: string | null;
  retryable: boolean;
  mayHaveCharged: boolean | null;
  nextAction: string;
  updatedAt: string | null;
  typeLabel: string | null;
  model: string | null;
  createdAt: string | null;
  completedAt: string | null;
  cost: number | null;
  /** 毫秒。没有结束时间时为 null。 */
  durationMs: number | null;
  /** 没有开始时间时从提交算起，耗时里含排队。 */
  durationIncludesQueue: boolean;
}

const NORMALIZED_STATUS: Record<string, TaskStatus> = {
  QUEUED: "QUEUED",
  PENDING: "QUEUED",
  WAITING: "QUEUED",
  CLAIMED: "QUEUED",
  SUBMITTING: "SUBMITTING",
  COMMITTING: "SUBMITTING",
  PROCESSING: "PROCESSING",
  RUNNING: "PROCESSING",
  CALLBACK_PENDING: "CALLBACK_PENDING",
  COMPLETED: "SUCCEEDED",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  MERGE_FAILED: "FAILED",
  UNKNOWN: "UNKNOWN",
  CANCELED: "CANCELED",
  CANCELLED: "CANCELED",
  STOPPED: "CANCELED",
};

const ERROR_RETRYABLE: Record<TaskErrorCode, boolean> = {
  validation_error: false,
  version_conflict: false,
  capability_unsupported: false,
  insufficient_credits: false,
  provider_failed: true,
  storage_failed: true,
  export_failed: true,
  unknown_result: false,
  canceled: false,
  internal_error: true,
};

function normalize(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase();
}

export function classifyTaskError(
  errorCode: string | null | undefined,
  error: string | null | undefined
): TaskErrorCode {
  const explicit = (errorCode ?? "").trim().toLowerCase();
  if (TaskErrorCodeZ.safeParse(explicit).success) {
    return explicit as TaskErrorCode;
  }

  const message = (error ?? "").toLowerCase();
  if (/积分|余额|credit|balance|quota/.test(message)) {
    return "insufficient_credits";
  }
  if (/不支持|能力|capability|参考槽位|时长|画幅/.test(message)) {
    return "capability_unsupported";
  }
  if (/版本|过期|冲突|revision|stale|lock/.test(message)) {
    return "version_conflict";
  }
  if (/存储|上传|下载|object storage|r2|oss/.test(message)) {
    return "storage_failed";
  }
  if (/导出|ffmpeg|timeline|合成/.test(message)) {
    return "export_failed";
  }
  if (/校验|参数|输入|validation|invalid/.test(message)) {
    return "validation_error";
  }
  if (/取消|停止|cancel|stop/.test(message)) {
    return "canceled";
  }
  if (/供应商|provider|上游|timeout|超时|429|502|503/.test(message)) {
    return "provider_failed";
  }
  return "internal_error";
}

function normalizeDate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function statusFromInput(input: TaskStatusInput): TaskStatus {
  const raw = normalize(input.rawStatus);
  // planned / awaiting confirmation 是用户决策点，不能让项目总览误报为排队。
  if (["PLANNED", "PAUSED", "AWAITING_CONFIRMATION", "CONFIRM"].includes(raw)) {
    return "CONFIRM";
  }
  return NORMALIZED_STATUS[raw] ?? "UNKNOWN";
}

export function projectTaskStatus(
  input: TaskStatusInput
): TaskStatusProjection {
  const status = statusFromInput(input);
  const error = input.error?.trim() || null;
  const errorCode =
    status === "FAILED"
      ? classifyTaskError(input.errorCode, error)
      : status === "UNKNOWN"
        ? "unknown_result"
        : null;
  const retryable =
    input.retryable ?? (errorCode ? ERROR_RETRYABLE[errorCode] : false);
  const mayHaveCharged =
    input.mayHaveCharged ??
    (status === "UNKNOWN" ||
    status === "SUBMITTING" ||
    status === "CALLBACK_PENDING"
      ? null
      : false);

  let nextAction = "查看任务";
  if (status === "CONFIRM") nextAction = "核对制作计划";
  if (status === "QUEUED" || status === "PROCESSING") nextAction = "等待完成";
  if (status === "SUBMITTING" || status === "CALLBACK_PENDING") {
    nextAction = "等待上游回执";
  }
  if (status === "UNKNOWN") nextAction = "核对原任务";
  if (status === "FAILED") {
    nextAction = retryable ? "重试当前任务" : "处理失败原因";
  }
  if (status === "CANCELED") nextAction = "重新安排任务";
  if (status === "SUCCEEDED") nextAction = "查看结果";

  const createdAt = normalizeDate(input.createdAt);
  const startedAt = normalizeDate(input.startedAt);
  const completedAt = normalizeDate(input.completedAt);
  const from = startedAt ?? createdAt;
  const elapsed =
    from && completedAt ? Date.parse(completedAt) - Date.parse(from) : -1;

  return {
    source: input.source,
    id: input.id,
    operationId: input.operationId ?? null,
    rawStatus: input.rawStatus?.trim() || null,
    status,
    errorCode,
    error,
    retryable,
    mayHaveCharged,
    nextAction,
    updatedAt: normalizeDate(input.updatedAt),
    typeLabel: input.typeLabel ?? null,
    model: input.model || null,
    createdAt,
    completedAt,
    cost: input.cost ?? null,
    durationMs: elapsed >= 0 ? elapsed : null,
    durationIncludesQueue: elapsed >= 0 && !startedAt,
  };
}
