import type { RejectModelCall } from "@/services/ai/model-call";
import { createLogger } from "@/lib/logger";
import type { AIServiceConfig, LLMMessage } from "@/types";
import { getUserLLMConfig } from "@/lib/ai-config";
import { capTokens } from "@/lib/cap-tokens";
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
  | "empty"
  | "content"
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
    config:
      "没有能用的文字模型，导演暂时回答不了。请去模型配置里选一个，测试通过再来",
    bad_request: "文字模型拒绝了请求，请核对模型配置",
    empty: "文字模型返回了空答复",
    content: "文字模型的答复未通过内容检查",
    provider: "暂时无法连接文字模型",
    truncated: "文字模型未返回完整答复",
    invalid_schema: "文字模型的答复格式不符，所需信息不完整",
    invalid_json: "文字模型的答复格式无法读取",
  };
  const message =
    primaryReason && primaryReason !== reason
      ? "主" + messages[primaryReason] + "，备用" + messages[reason]
      : messages[reason];
  return {
    text: message + "。原消息已保留，可点“编辑并重试”。",
    retryDecision: true,
    ...((primaryReason ?? reason) === "config" && {
      suggestions: [{ label: "去模型配置", href: "/settings/ai-models" }],
    }),
  };
}
async function alternate(
  userId: string | undefined,
  primary: AIServiceConfig | null,
  until: number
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
  if (!entry || entry.id === primary.configId || until - Date.now() < 2000)
    return null;
  const backup = await getUserLLMConfig(userId, entry.id);
  if (!backup || backup.configId === primary.configId) return null;
  try {
    const probe = await chatCompletion(
      [{ role: "user", content: "仅回复 OK" }],
      {
        config: backup,
        model: backup.model,
        stream: backup.protocol === "openai",
        purpose: "backup_probe",
        maxTokens: capTokens(backup, 1024),
        timeoutMs: Math.min(10000, until - Date.now() - 500),
        disableRetries: true,
        redactObservability: true,
      }
    );
    if (!probe?.trim()) throw Error("empty");
    return backup;
  } catch (error) {
    log.warn("跳过不可用的备用文字模型", {
      configId: entry.id,
      model: backup.model,
      reason: textFailure(error).reason,
      status:
        (error as { status?: number })?.status ??
        (error instanceof Error
          ? error.message.match(/\b[45]\d\d\b/u)?.[0]
          : undefined),
    });
    return null;
  }
}
/** 有的模型会把答复包成一层 {"reply":"…"}，只取里面的话。 */
export function plainReply(raw: string) {
  const text = raw.trim();
  const body = text.replace(/^```(?:json)?\s*|\s*```$/gu, "");
  // 模型本该回答，却只吐了一段操作代码时，不把代码给作者看。
  if (/^\{\s*"intent"\s*:/u.test(body))
    return "我没弄明白这句话要做什么，换个说法再告诉我一次。";
  if (!/^\{\s*"reply"\s*:/u.test(body)) return text;
  try {
    const { reply } = JSON.parse(body) as { reply: unknown };
    return typeof reply === "string" && reply.trim() ? reply.trim() : text;
  } catch {
    return text;
  }
}
// 只重试纯文字调用。回执落库、工具动作、联网查询不进入重试体。
export type TextOptions = {
  /** 任务内问答只使用一次原模型，结果不明不重发。 */
  singleAttempt?: boolean;
  deadline?: number;
  report?: (activity: string) => Promise<void>;
  userId?: string;
  requestId?: string;
  remaining?: number;
  depth?: keyof typeof budgets;
  beforeAttempt?: () => Promise<void>;
};
export async function directorText<T>(
  stage: "goal" | "intent" | "reply" | "assets" | "shots",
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
    correction = "",
    unreadable = "";
  let limit: CreationRetry | undefined;
  const until = Math.min(
    options.deadline ?? Infinity,
    Date.now() + (options.remaining ?? (stage === "reply" ? 300000 : 95000))
  );
  // 回答的空内容及格式错误先纠正一次，再探测备用。意图判断不能靠多次抽取扩大执行权限。
  let skipRetry = false;
  for (const attempt of [1, 2, 3]) {
    if (attempt === 2 && skipRetry) continue;
    if (attempt === 3) {
      // 判断已经有了，只是格式读不出来。只整理一次格式，不重新判断（文档 A20 第 1 条）。
      if (!unreadable) {
        const backup = await alternate(options.userId, primary, until).catch(
          () => null
        );
        if (!backup) break;
        primaryReason = failure.reason;
        config = backup;
        limit = undefined;
      }
    }
    await options.beforeAttempt?.();
    const started = Date.now();
    if (until - started < 1200) {
      failure = new DirectorTextError("timeout");
      break;
    }
    await options.report?.(
      "正在等待文字模型 · 第 " +
        attempt +
        " 次尝试 · " +
        (attempt < 3
          ? "主模型，未换备用"
          : unreadable
            ? "正在整理格式"
            : "已换备用模型")
    );
    const maxTokens = options.depth
      ? creationMaxTokens(config, options.depth, limit)
      : Math.min(
          config.maxOutputTokens ?? Infinity,
          typeof limit === "number" ? limit : Infinity,
          (stage === "assets" || stage === "shots"
            ? 16000
            : stage === "reply"
              ? 8192
              : 3072) * (limit === "truncated" ? 2 : 1)
        );
    const timeout = options.depth
      ? budgets[options.depth].timeoutMs
      : stage === "assets" || stage === "shots"
        ? 150000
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
    let reject: RejectModelCall | undefined;
    let received = "";
    try {
      const raw = await chatCompletion(
        unreadable
          ? [
              ...messages,
              { role: "assistant", content: unreadable },
              {
                role: "user",
                content:
                  "上面是你的判断，但格式读不出来。不改变结论，不补充新判断，只把它整理成一个完整 JSON 对象输出，不要任何其他文字。",
              },
            ]
          : correction
            ? messages[0]?.role === "system"
              ? [
                  {
                    role: "system",
                    content: messages[0].content + "\n" + correction,
                  },
                  ...messages.slice(1),
                ]
              : [{ role: "system", content: correction }, ...messages]
            : messages,
        {
          config,
          model: config.model,
          purpose: "director_" + stage,
          onRecord: (record) => {
            reject = record;
          },
          maxTokens,
          ...(stage === "assets" && { temperature: 0.1 }),
          timeoutMs: Math.max(1, Math.min(timeout, until - Date.now() - 200)),
          stream: config.protocol === "openai",
          disableRetries: true,
          redactObservability: true,
        }
      );
      if (!raw?.trim())
        throw new DirectorTextError(
          stage === "reply" ? "empty" : "invalid_json"
        );
      received = raw;
      const result = parse(raw);
      log.info("文字判断与回答", {
        ...trace,
        ms: Date.now() - started,
        result: "ok",
      });
      return result;
    } catch (err) {
      failure = textFailure(err);
      // 模型没有返回时拿不到 reject，只有答复没通过核对才会补记。
      reject?.([failure.reason, ...failure.fields].join(":"));
      log.warn("文字调用未完成", {
        ...trace,
        ms: Date.now() - started,
        reason: failure.reason,
        fields: failure.fields,
      });
      if (options.singleAttempt || attempt === 3) break;
      const retry = creationRetry(err);
      if (failure.reason === "timeout" || failure.reason === "rate_limit") {
        if (attempt === 1) await new Promise((r) => setTimeout(r, 500));
      } else if (
        failure.reason === "truncated" ||
        (typeof retry === "number" && retry < maxTokens)
      ) {
        limit = retry;
        correction = "上次输出到达长度上限，请精简并完整返回，省略推理。";
      } else if (failure.reason === "empty" || failure.reason === "content") {
        if (
          attempt === 2 &&
          (stage !== "reply" || failure.reason === "content")
        )
          break;
        correction =
          failure.reason === "empty"
            ? "上次没有返回正文，请直接给出简洁完整的回答。"
            : "上次答复未通过内容检查，请用合适的表达重新回答，不复述敏感细节。";
      } else if (
        failure.reason === "invalid_schema" ||
        failure.reason === "invalid_json"
      ) {
        if (attempt === 2 && stage !== "reply") {
          if (
            failure.reason === "invalid_json" &&
            (stage === "goal" || stage === "intent")
          )
            unreadable = received.trim().slice(0, 4000);
          if (!unreadable) break;
        }
        correction =
          failure.reason === "invalid_json"
            ? "上次不是完整 JSON，只返回一个完整 JSON 对象。"
            : "上次字段类型、取值或权限不符合约束：" +
              failure.fields.join("、") +
              (stage === "assets"
                ? "。仅引用已提供镜头对应的逐字原句和正确 key，校对主体名称。"
                : "") +
              "。按上方字段约束纠正，不确定的可选字段请省略。";
      } else skipRetry = true;
    }
  }
  throw new DirectorTextError(failure.reason, failure.fields, primaryReason);
}
