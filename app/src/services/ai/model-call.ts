/**
 * 每次文字、看图和联网搜索请求的运行记录，写入 ModelCall 表。
 *
 * 只记元数据，不记提示词、正文和回复。记录失败只留一行日志，
 * 绝不影响模型调用本身。规则见创作 Agent 主文档 A8。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { createLogger } from "@/lib/logger";
import type { AIServiceConfig } from "@/types";
import { isTimeoutAbortError } from "./abort";
import { isTruncatedOutputError } from "./errors";

const log = createLogger("model-call");
export const MODEL_CALL_RETENTION_MS = 90 * 24 * 60 * 60_000;

/** 这次请求属于哪个任务和作品。由任务入口设置，内层调用自动继承。 */
export interface ModelCallContext {
  userId?: string;
  taskKind?: string;
  taskId?: string;
  workspaceId?: string;
  runId?: string;
  projectId?: string;
  unit?: string;
}

/** 服务商返回的元数据。字段缺失表示通道没有提供。 */
export interface ModelCallMeta {
  /** 已收到成功的响应头，之后的失败属于返回内容有问题。 */
  responded?: boolean;
  finishReason?: string | null;
  outputChars?: number;
  inputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  requestId?: string | null;
}

/** 返回完整但没通过业务核对时调用，只传原因代码，不传内容。 */
export type RejectModelCall = (code: string) => void;

// 用到时才加载，不连数据库的脚本也能调用模型。
let loading: Promise<typeof import("@/lib/prisma")> | undefined;
const database = () => (loading ??= import("@/lib/prisma"));

const storage = new AsyncLocalStorage<ModelCallContext>();

export function withModelCallContext<T>(
  context: ModelCallContext,
  fn: () => T
): T {
  return storage.run({ ...storage.getStore(), ...context }, fn);
}

/** 任务中途才查到作品时补上。不在任务范围内时什么也不做。 */
export function noteModelCallContext(context: ModelCallContext) {
  const current = storage.getStore();
  if (current) Object.assign(current, context);
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;

const clip = (value: string | null | undefined, max: number) =>
  // PostgreSQL 文本不接受空字符，其余控制字符也没有排查价值。
  value?.replace(/[\u0000-\u001f\u007f]+/gu, " ").slice(0, max);

/** OpenAI 兼容接口和联网搜索的用量字段。 */
export function openAIUsage(usage: unknown): ModelCallMeta {
  const u = (usage ?? {}) as Record<string, unknown>;
  const details = (u.completion_tokens_details ??
    u.output_tokens_details ??
    {}) as Record<string, unknown>;
  return {
    inputTokens: count(u.prompt_tokens ?? u.input_tokens),
    outputTokens: count(u.completion_tokens ?? u.output_tokens),
    reasoningTokens: count(details.reasoning_tokens),
  };
}

export function redactErrorDetail(text: string, apiKey?: string) {
  let safe = text;
  if (apiKey) safe = safe.replaceAll(apiKey, "[密钥]");
  return clip(
    safe
      .replace(/Bearer\s+[^\s"',}]+/giu, "Bearer [密钥]")
      .replace(/\b(?:sk|key|pk|xai|gsk)-[\w*.-]{6,}/giu, "[密钥]")
      .replace(/\bAIza[\w-]{10,}/gu, "[密钥]")
      .replace(/([?&]key=)[^\s&"']+/giu, "$1[密钥]"),
    300
  );
}

function failure(error: unknown, meta: ModelCallMeta, apiKey?: string) {
  if (isTruncatedOutputError(error))
    return {
      status: "TRUNCATED",
      finishReason: clip(error.finishReason, 60),
      outputChars: error.partialContent.length,
    };
  const name = error instanceof Error ? error.name : "";
  if (isTimeoutAbortError(error) || name === "TimeoutError")
    return { status: "TIMEOUT", errorCode: "TIMEOUT" };
  const message = error instanceof Error ? error.message : "";
  const http = /(?:\berror: |\bHTTP )(\d{3})\b\s*([\s\S]*)/u.exec(message);
  if (http)
    return {
      status: "FAILED",
      errorCode: `HTTP_${http[1]}`,
      httpStatus: Number(http[1]),
      errorDetail: redactErrorDetail(http[2], apiKey) || undefined,
    };
  const code = [error, (error as { cause?: unknown } | null)?.cause]
    .map((item) => (item as { code?: unknown } | null)?.code)
    .find(
      (item): item is string =>
        typeof item === "string" && /^[A-Z][A-Z0-9_]{2,40}$/u.test(item)
    );
  return {
    status: "FAILED",
    errorCode:
      code ??
      (name === "AbortError"
        ? "ABORTED"
        : meta.responded
          ? "INVALID_RESPONSE"
          : "REQUEST_FAILED"),
  };
}

/**
 * 包住一次模型请求并记录。先写一行 RUNNING 再补结果，进程中途退出也能看到发过请求。
 * 两次写入都在后台进行，不占用作者的等待时间。
 */
export async function recordModelCall<T>(
  input: {
    purpose?: string;
    unit?: string;
    config?: Pick<
      AIServiceConfig,
      "apiKey" | "configId" | "configOwnerId" | "protocol"
    >;
    model?: string;
    maxTokens?: number;
    timeoutMs?: number;
    inputChars: number;
    onRecord?: (reject: RejectModelCall) => void;
  },
  run: (report: (meta: ModelCallMeta) => void) => Promise<T>,
  outputOf: (result: T) => string
): Promise<T> {
  const started = Date.now();
  const context = storage.getStore();
  const id = randomUUID();
  const row = {
    id,
    purpose: input.purpose ?? "unlabeled",
    unit: clip(input.unit ?? context?.unit, 200),
    userId: context?.userId ?? input.config?.configOwnerId,
    taskKind: context?.taskKind,
    taskId: context?.taskId,
    workspaceId: context?.workspaceId,
    runId: context?.runId,
    projectId: context?.projectId,
    configId: input.config?.configId,
    protocol: input.config ? input.config.protocol || "openai" : "env",
    model: clip(input.model, 200) || "default",
    maxTokens: count(input.maxTokens),
    timeoutMs: count(input.timeoutMs),
    inputChars: input.inputChars,
  } satisfies Prisma.ModelCallCreateInput;

  let writes = (async () => {
    const { prisma } = await database();
    await prisma.modelCall.create({ data: row });
  })();
  writes.catch(() => {});
  const save = (data: Prisma.ModelCallUpdateInput) => {
    writes = writes.then(async () => {
      const { prisma } = await database();
      await prisma.modelCall.update({ where: { id }, data });
    });
    writes.catch((error) =>
      log.warn("模型调用记录没有写入数据库", {
        reason: (error as { code?: unknown })?.code ?? "DATABASE_ERROR",
        ...row,
        ...data,
      })
    );
  };

  const meta: ModelCallMeta = {};
  const finish = (data: Prisma.ModelCallUpdateInput) =>
    save({
      finishReason: clip(meta.finishReason, 60),
      outputChars: count(meta.outputChars),
      inputTokens: count(meta.inputTokens),
      outputTokens: count(meta.outputTokens),
      reasoningTokens: count(meta.reasoningTokens),
      requestId: clip(meta.requestId, 128),
      ...data,
      durationMs: Date.now() - started,
    });
  try {
    const result = await run((next) => {
      for (const [key, value] of Object.entries(next))
        if (value !== undefined && value !== null)
          Object.assign(meta, { [key]: value });
    });
    // 看图核对不会因截断报错，这里按结束原因区分，避免把半截回复记成完整。
    const cut = /^(?:length|max_tokens)$/iu.test(meta.finishReason ?? "");
    finish({
      status: cut ? "TRUNCATED" : "OK",
      outputChars: outputOf(result)?.length,
    });
    input.onRecord?.((code) => save({ rejected: clip(code, 200) }));
    return result;
  } catch (error) {
    finish(failure(error, meta, input.config?.apiKey));
    throw error;
  }
}
