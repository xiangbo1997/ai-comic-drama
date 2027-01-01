import type { AIServiceConfig, LLMMessage } from "@/types";
import { chatCompletion, LONG_FORM_LLM_TIMEOUT_MS } from "./ai";
import { isTruncatedOutputError } from "./ai/errors";

// 这里是任务预算。模型目录或网关报告的更低上限优先。
export const PLANNING_TIMEOUT_MS = 10 * 60_000;
export const budgets = {
  normal: { tokens: 8192, timeoutMs: LONG_FORM_LLM_TIMEOUT_MS },
  analysis: { tokens: 16384, timeoutMs: 8 * 60_000 },
  planning: { tokens: 32768, timeoutMs: PLANNING_TIMEOUT_MS },
};
type Depth = keyof typeof budgets;
export type CreationRetry = "truncated" | number;

export function discussionDepth(
  question: string,
  research: boolean,
  scriptLength: number
): Depth {
  if (
    /全剧|整部剧|整季|整剧|逐集|分集规划|深度分析|深入分析|全面分析|逐场拆解/u.test(
      question
    )
  )
    return "planning";
  if (
    research ||
    question.length >= 1000 ||
    scriptLength >= 1000 ||
    /分析|评估|大纲|拆解|复盘|诊断|创作建议/u.test(question)
  )
    return "analysis";
  return "normal";
}

export function creationMaxTokens(
  config: Pick<AIServiceConfig, "maxOutputTokens">,
  depth: Depth,
  retry?: CreationRetry
) {
  const target = budgets[depth].tokens * (retry === "truncated" ? 2 : 1);
  return Math.min(
    target,
    config.maxOutputTokens ?? target,
    typeof retry === "number" ? retry : target
  );
}

// 只接受明确的输出参数上限。上下文长度、鉴权、限流和网络错误均不可据此重发。
export function creationRetry(error: unknown): CreationRetry | undefined {
  if (isTruncatedOutputError(error)) return "truncated";
  if (
    !(error instanceof Error) ||
    !/^(?:LLM|Claude|Gemini) API error: (?:400|422) /u.test(error.message)
  )
    return;
  const match = error.message.match(
    /(?:supports at most\s+(\d+)\s+(?:completion|output) tokens|max(?:_completion|_output)?_tokens["']?\s*(?:must be (?:less than or equal to|at most)|<=|cannot exceed)\s*(\d+))/iu
  );
  const limit = Number(match?.[1] ?? match?.[2]);
  if (Number.isSafeInteger(limit) && limit > 0) return limit;
}

/** 单轮只重试文字模型，搜索、任务调度和保存都在外层。 */
export async function completeCreationText(
  messages: LLMMessage[],
  config: AIServiceConfig,
  depth: Depth,
  beforeAttempt?: () => Promise<void>,
  schema?: Record<string, unknown>,
  purpose = "creation_text"
) {
  const options = {
    config,
    model: config.model,
    maxTokens: creationMaxTokens(config, depth),
    timeoutMs: budgets[depth].timeoutMs,
    stream: config.protocol === "openai",
    redactObservability: true,
    purpose,
    ...(schema &&
      config.protocol === "openai" && {
        jsonResponse:
          /^gpt-|^o[1-9]/i.test(config.model) ||
          config.extraConfig?.structuredOutputs === "json_schema"
            ? { schema }
            : { objectOnly: true },
      }),
  };
  await beforeAttempt?.();
  try {
    return await chatCompletion(messages, options);
  } catch (error) {
    const retry = creationRetry(error);
    if (!retry || (typeof retry === "number" && retry >= options.maxTokens))
      throw error;
    await beforeAttempt?.();
    const [system, ...context] = messages;
    return chatCompletion(
      [
        {
          ...system,
          content:
            system.content +
            "请从头给出精简完整的回答。保留指定格式、必要字段和关键依据，省去原稿复述和重复举例。",
        },
        ...context,
      ],
      {
        ...options,
        maxTokens: creationMaxTokens(config, depth, retry),
        disableRetries: true,
      }
    );
  }
}
