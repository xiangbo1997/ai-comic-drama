import { createLogger } from "@/lib/logger";
import type { AIServiceConfig, LLMMessage } from "@/types";
import { getUserLLMConfig } from "@/lib/ai-config";
import { prisma } from "@/lib/prisma";
import { chatCompletion } from "../ai";
import { isTruncatedOutputError } from "../ai/errors";
import { z } from "zod";

import {
  budgets,
  creationRetry,
  creationMaxTokens,
  type CreationRetry,
} from "../creation-model-budget";
const log = createLogger("director-text");
type Reason =
  | "timeout"
  | "rate_limit"
  | "config"
  | "bad_request"
  | "truncated"
  | "invalid_json"
  | "invalid_schema"
  | "provider";
export class DirectorTextError extends Error {
  constructor(
    readonly reason: Reason,
    readonly fields: string[] = [],
    readonly primaryReason?: Reason
  ) {
    super(reason);
  }
}
export function fieldNames(e: z.ZodError) {
  return [
    ...new Set(
      e.issues
        .flatMap((i) =>
          i.code === "unrecognized_keys" ? i.keys : [i.path.join(".") || "root"]
        )
        .filter((k) => /^[a-zA-Z0-9_.]{1,60}$/.test(k))
    ),
  ].slice(0, 8);
}
export function textFailure(error: unknown): DirectorTextError {
  if (error instanceof DirectorTextError) return error;
  if (error instanceof z.ZodError)
    return new DirectorTextError("invalid_schema", fieldNames(error));
  if (error instanceof SyntaxError)
    return new DirectorTextError("invalid_json");
  if (isTruncatedOutputError(error)) return new DirectorTextError("truncated");
  const msg = error instanceof Error ? error.name + " " + error.message : "";
  const status = Number((error as { status?: number } | null)?.status);
  return new DirectorTextError(
    status === 429 || /\b429\b|rate.?limit|限流|too many requests/i.test(msg)
      ? "rate_limit"
      : [408, 504].includes(status) ||
          /timeout|timed out|超时|abort|\b(408|504)\b/i.test(msg)
        ? "timeout"
        : [401, 403, 404].includes(status) ||
            /\b(401|403|404)\b|配置|authentication|unauthorized/i.test(msg)
          ? "config"
          : [400, 422].includes(status) || /\b(400|422)\b/.test(msg)
            ? "bad_request"
            : "provider"
  );
}
export function textFailureReceipt(error: unknown) {
  const { reason, primaryReason } = textFailure(error);
  const messages = {
    timeout: "文字模型响应超时",
    rate_limit: "文字模型请求被限流",
    config: "文字模型配置不可用，请检查模型设置",
    bad_request: "文字模型拒绝了请求，请核对模型配置",
    provider: "暂时无法连接文字模型",
    truncated: "文字模型未返回完整答复",
    invalid_schema: "文字模型没有返回可用答复",
    invalid_json: "文字模型没有返回可用答复",
  };
  const message =
    primaryReason && primaryReason !== reason
      ? "主" + messages[primaryReason] + "，备用" + messages[reason]
      : messages[reason];
  return {
    text: message + "。原消息已保留，请点“重试”。",
    retryDecision: true,
  };
}
async function alternate(
  userId: string | undefined,
  primary: AIServiceConfig | null
) {
  if (!userId || !primary?.configId) return null;
  const entry = await prisma.userAIConfig.findFirst({
    where: {
      userId,
      id: { not: primary.configId },
      isEnabled: true,
      testStatus: "SUCCESS",
      provider: { category: "LLM", isActive: true },
    },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  return entry && entry.id !== primary.configId
    ? getUserLLMConfig(userId, entry.id)
    : null;
}
// 只重试纯文字调用。回执落库、工具动作、联网查询不进入重试体。
type TextOptions = {
  userId?: string;
  requestId?: string;
  remaining?: number;
  depth?: keyof typeof budgets;
  beforeAttempt?: () => Promise<void>;
};
export async function directorText<T>(
  stage: "goal" | "intent" | "reply",
  primary: AIServiceConfig | null,
  messages: LLMMessage[],
  parse: (raw: string) => T,
  options: TextOptions = {}
) {
  if (!primary) {
    log.warn("文字模型未配置", {
      stage,
      requestId: options.requestId,
      reason: "config",
    });
    throw new DirectorTextError("config");
  }
  let primaryReason: Reason | undefined;
  let config = primary,
    failure = new DirectorTextError("provider"),
    correction = "";
  let limit: CreationRetry | undefined;
  const until =
    Date.now() + (options.remaining ?? (stage === "reply" ? Infinity : 95000));
  // 结构错误只纠正一次，第二次仍不合格就返回只读对话。连接错误才切换服务。
  let skipRetry = false;
  for (const attempt of [1, 2, 3]) {
    if (attempt === 2 && skipRetry) continue;
    if (attempt === 3) {
      const backup = await alternate(options.userId, primary).catch(() => null);
      if (!backup) break;
      primaryReason = failure.reason;
      config = backup;
      limit = undefined;
    }
    await options.beforeAttempt?.();
    const started = Date.now();
    if (until - started < 1200) break;
    const maxTokens = options.depth
      ? creationMaxTokens(config, options.depth, limit)
      : Math.min(
          config.maxOutputTokens ?? Infinity,
          typeof limit === "number" ? limit : Infinity,
          (stage === "reply" ? 8192 : 3072) * (limit === "truncated" ? 2 : 1)
        );
    const timeout = options.depth
      ? budgets[options.depth].timeoutMs
      : stage === "reply"
        ? 180000
        : stage === "goal"
          ? 30000
          : 29000;
    const trace = {
      stage,
      requestId: options.requestId,
      model: config.model,
      attempt,
      maxTokens,
    };
    try {
      const raw = await chatCompletion(
        correction
          ? [
              {
                role: "system",
                content: messages[0].content + "\n" + correction,
              },
              ...messages.slice(1),
            ]
          : messages,
        {
          config,
          model: config.model,
          maxTokens,
          timeoutMs: Math.min(timeout, until - started - 200),
          stream: config.protocol === "openai",
          disableRetries: true,
          redactObservability: true,
        }
      );
      if (!raw?.trim())
        throw new DirectorTextError(
          stage === "reply" ? "provider" : "invalid_json"
        );
      const result = parse(raw);
      log.info("文字判断与回答", {
        ...trace,
        ms: Date.now() - started,
        result: "ok",
      });
      return result;
    } catch (err) {
      failure = textFailure(err);
      log.warn("文字调用未完成", {
        ...trace,
        ms: Date.now() - started,
        reason: failure.reason,
        fields: failure.fields,
      });
      if (attempt === 3) break;
      const retry = creationRetry(err);
      if (failure.reason === "timeout" || failure.reason === "rate_limit") {
        if (attempt === 1) await new Promise((r) => setTimeout(r, 500));
      } else if (
        failure.reason === "truncated" ||
        (typeof retry === "number" && retry < maxTokens)
      ) {
        limit = retry;
        correction = "上次输出到达长度上限，请精简并完整返回，省略推理。";
      } else if (
        failure.reason === "invalid_schema" ||
        failure.reason === "invalid_json"
      ) {
        if (attempt === 2) break;
        correction =
          failure.reason === "invalid_json"
            ? "上次不是完整 JSON，只返回一个完整 JSON 对象。"
            : "上次字段类型、取值或权限不符合约束：" +
              failure.fields.join("、") +
              "。按上方字段约束纠正，不确定的可选字段请省略。";
      } else skipRetry = true;
    }
  }
  throw new DirectorTextError(failure.reason, failure.fields, primaryReason);
}
