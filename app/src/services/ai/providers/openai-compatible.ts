/**
 * OpenAI 兼容协议 Provider
 * 同时支持 LLM 和图像生成
 */

import type { LLMProvider, ImageProvider } from "../types";
import {
  trimUrl,
  fetchWithError,
  pluckPath,
  ASPECT_RATIO_TO_SIZE,
} from "./base";
import { safeFetch, safeDownload } from "@/lib/url-guard";
import { withRetry, isConnectionPhaseError } from "@/lib/retry";
import { TruncatedOutputError } from "../errors";
import { isAbortError, throwIfAborted } from "../abort";
import { createLogger } from "@/lib/logger";
import { openAIUsage, type ModelCallMeta } from "@/services/ai/model-call";

const log = createLogger("ai:provider:openai-compatible");

// 支持的图像生成模型列表
const SUPPORTED_IMAGE_MODELS = [
  "dall-e-2",
  "dall-e-3",
  "gpt-image-1",
  "gpt-image-1-mini",
  "gpt-image-1.5",
  "gpt-image-2",
  "codex-gpt-image-2",
  "chatgpt-image-latest",
  "flux",
  "flux-schnell",
  "flux-dev",
  "flux-pro",
  "flux-1",
  "stable-diffusion",
  "sd-",
  "sdxl",
  "grok-2-image",
  "grok-3-imagegen",
  "grok-image",
  // grok2api 的 Imagine 系列：grok-imagine-image / -2.0 / -quality / -edit / -lite
  "grok-imagine-image",
  "midjourney",
  "imagen",
  "gemini-3-pro-image",
  "-flash-image",
  "kandinsky",
  "playground",
  "ideogram",
  "recraft",
  "kolors",
  "cogview",
  "wanx",
  "jimeng",
  "doubao",
];

// 常见的 LLM 文本模型（明确不支持图像生成）
const LLM_ONLY_MODELS = [
  "gpt-3.5",
  "gpt-4o",
  "gpt-4-turbo",
  "gpt-4.1",
  "claude",
  "gemini",
  "deepseek",
  "qwen",
  "llama",
  "mistral",
  "grok-2",
  "grok-3",
  "grok-4",
  "meta-llama",
  "moonshot",
  "glm",
  "mixtral",
  "phi",
];

function isImageModel(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return SUPPORTED_IMAGE_MODELS.some((pattern) => id.includes(pattern));
}

/**
 * 按模型名猜测是否为纯文本模型。
 *
 * ⚠️ 这是**启发式判断，不是权威判据**。模型名白名单必然滞后于上游新模型
 * （2026-09-10 线上故障：grok-imagine-image 不在表里被误判），因此调用方
 * 只应把它用于「提示 / 告警」，绝不可用它硬阻断用户显式配置的模型。
 *
 * 权威判据是配置所属的 AIProvider.category：用户在「图像生成」栏配的模型
 * 就是图像模型，无需从字符串猜。见 isLikelyWrongCategoryModel。
 */
export function isLLMModel(modelId: string): boolean {
  // 图像模型优先：避免「gemini-3-pro-image」「imagen-*」之类含 LLM 关键字但其实是图像模型的命名被误判
  if (isImageModel(modelId)) return false;
  const id = modelId.toLowerCase();
  return LLM_ONLY_MODELS.some((pattern) => id.includes(pattern));
}

/**
 * 判断「用户可能在图像生成栏配错了文本模型」——仅用于生成告警文案。
 *
 * 与 isLLMModel 的区别是语义定位：本函数明确表达「这只是个怀疑」，
 * 返回 true 时调用方应记 warn 日志并继续请求，让上游返回权威错误，
 * 而不是提前抛错阻断。
 */
export function isLikelyWrongCategoryModel(modelId: string): boolean {
  return isLLMModel(modelId);
}

/**
 * 有的通道在结束标记之后另发一帧用量。只看已经收到的部分，
 * 不为它继续等待，读不懂就当作没有。
 */
function reportTrailingUsage(
  lines: string[],
  onMeta?: (meta: ModelCallMeta) => void
) {
  for (const line of lines) {
    if (!line.startsWith("data:") || !line.includes('"usage"')) continue;
    try {
      const { usage } = JSON.parse(line.slice(5)) as { usage?: unknown };
      if (usage) onMeta?.(openAIUsage(usage));
    } catch {
      return;
    }
  }
}

async function readChatCompletionStream(
  response: Response,
  maxTokens: number,
  onProgress?: (chars: number) => Promise<void>,
  onMeta?: (meta: ModelCallMeta) => void
) {
  let lastReport = Date.now();
  if (!response.body) throw new Error("文字模型流式响应为空");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let end = false;
  const data: string[] = [];
  try {
    while (!end) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const [index, raw] of lines.entries()) {
        const line = raw.replace(/\r$/, "");
        if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
        if (line || !data.length) continue;
        const payload = data.join("\n").trim();
        data.length = 0;
        if (payload === "[DONE]") {
          end = true;
          break;
        }
        const frame = JSON.parse(payload) as {
          error?: unknown;
          choices?: Array<{
            index?: number;
            delta?: { content?: string | null; refusal?: string | null };
            finish_reason?: string | null;
          }>;
          usage?: unknown;
        } | null;
        if (frame?.usage) onMeta?.(openAIUsage(frame.usage));
        if (frame?.error) throw new Error("文字模型流式响应返回错误");
        const choice = frame?.choices?.find(
          ({ index }) => index === 0 || index === undefined
        );
        if (typeof choice?.delta?.content === "string")
          content += choice.delta.content;
        if (content.length > 1_000_000) throw new Error("文字模型响应过长");
        if (onProgress && content.length && Date.now() - lastReport >= 15000) {
          lastReport = Date.now();
          await onProgress(content.length);
        }
        const finishReason = choice?.finish_reason;
        if (finishReason) onMeta?.({ finishReason });
        if (finishReason === "length")
          throw new TruncatedOutputError({
            finishReason,
            requestedMaxTokens: maxTokens,
            partialContent: content,
          });
        if (choice?.delta?.refusal || (finishReason && finishReason !== "stop"))
          throw new Error("文字模型未正常完成正文");
        if (finishReason === "stop") {
          reportTrailingUsage(lines.slice(index + 1), onMeta);
          end = true;
          break;
        }
      }
      if (
        buffer.length + data.reduce((total, part) => total + part.length, 0) >
        256_000
      )
        throw new Error("文字模型流式帧过长");
    }
  } finally {
    onMeta?.({ outputChars: content.length });
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!end) throw new Error("文字模型流式响应未收到完成标记");
  if (!content.trim()) throw new Error("文字模型未返回正文");
  return content;
}

export const openaiCompatibleLLM: LLMProvider = {
  async chatCompletion(messages, config, options) {
    const baseUrl = trimUrl(config.baseUrl);
    const model = options.model || config.model;

    const response = await fetchWithError(
      `${baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
          ...(options.stream && {
            Accept: "text/event-stream, application/json",
          }),
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: options.temperature,
          max_tokens: options.maxTokens,
          ...(options.jsonResponse?.schema
            ? {
                response_format: {
                  type: "json_schema",
                  json_schema: {
                    name: "episode_storyboard",
                    strict: true,
                    schema: options.jsonResponse.schema,
                  },
                },
              }
            : options.jsonResponse?.objectOnly
              ? { response_format: { type: "json_object" } }
              : {}),
          ...(options.stream && { stream: true }),
        }),
        signal: options.signal,
        headersTimeout: options.headersTimeout,
      },
      "LLM API error",
      options.disableRetries ? "none" : "standard"
    );

    options.onMeta?.({ responded: true });
    const requestId = response.headers.get("x-request-id");
    if (requestId && /^[a-zA-Z0-9_.:-]{1,128}$/.test(requestId)) {
      options.jsonResponse?.onRequestId?.(requestId);
      options.onMeta?.({ requestId });
    }
    if (
      options.stream &&
      response.headers.get("content-type")?.includes("text/event-stream")
    )
      return readChatCompletionStream(
        response,
        options.maxTokens,
        options.jsonResponse?.onProgress,
        options.onMeta
      );
    const data = await response.json();
    // 有些模型耗尽预算时没有 message.content，先读明确的结束原因。
    const choice = (
      data as {
        choices?: Array<{
          finish_reason?: string;
          message?: { content?: unknown };
        }>;
      }
    )?.choices?.[0];
    options.onMeta?.({
      ...openAIUsage((data as { usage?: unknown } | null)?.usage),
      finishReason: choice?.finish_reason,
    });
    if (choice?.finish_reason === "length") {
      const content = choice.message?.content;
      throw new TruncatedOutputError({
        finishReason: choice.finish_reason,
        requestedMaxTokens: options.maxTokens,
        partialContent: typeof content === "string" ? content : "",
      });
    }
    return pluckPath<string>(
      data,
      ["choices", 0, "message", "content"],
      "LLM 对话响应"
    );
  },
};

/**
 * 把 url（http(s):// 或 data:base64）拉取为 { blob, filename }
 * 用于 /v1/images/edits 的 multipart 图片字段
 */
async function fetchImageBlob(
  url: string
): Promise<{ blob: Blob; filename: string }> {
  if (url.startsWith("data:")) {
    const match = url.match(/^data:([^;,]+)(;base64)?,(.+)$/);
    if (!match) throw new Error("无法解析 data URL 参考图");
    const [, mimeType, base64Marker, payload] = match;
    const buffer = base64Marker
      ? Buffer.from(payload, "base64")
      : Buffer.from(decodeURIComponent(payload), "utf-8");
    const ext = mimeType.split("/")[1] || "png";
    return {
      blob: new Blob([buffer], { type: mimeType }),
      filename: `ref.${ext}`,
    };
  }

  // 把相对 path（如 /uploads/...）补全成绝对 URL
  // 来源：本地存储模式下 DB 存的 referenceImages[] 是 path-only
  // Caddy 的 handle_path /uploads/* 已直接 file_server，loopback 开销可忽略
  let absoluteUrl = url;
  if (!/^https?:\/\//i.test(absoluteUrl)) {
    const base =
      process.env.APP_BASE_URL ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      "https://comic.cloudsentryai.com";
    const trimmedBase = base.replace(/\/+$/, "");
    const path = absoluteUrl.startsWith("/") ? absoluteUrl : `/${absoluteUrl}`;
    absoluteUrl = `${trimmedBase}${path}`;
  }

  // SSRF：参考图 URL 可能来自用户可控源，钉 IP 下载
  const { buffer, contentType } = await safeDownload(absoluteUrl);
  const mimeType = contentType || "image/png";
  const ext = mimeType.split("/")[1]?.split(";")[0] || "png";
  return {
    blob: new Blob([new Uint8Array(buffer)], { type: mimeType }),
    filename: `ref.${ext}`,
  };
}

function throwImageQuotaOrGatewayError(
  response: Response,
  errorText: string
): void {
  if (response.status === 429) {
    let message = "图像服务请求或额度受限，请稍后重试或切换图像配置";
    try {
      const payload = JSON.parse(errorText);
      const detail = payload?.error?.message;
      // 仅展示结构化的中文原因，不把账号、原始HTML或整个错误对象送到界面。
      if (
        typeof detail === "string" &&
        /[一-鿿]/.test(detail) &&
        !/<[^>]+>/.test(detail)
      ) {
        message = detail.slice(0, 300);
      }
    } catch {
      // 网关可能把限额响应改成HTML，仍按429提示限额，保留不重提语义。
    }
    throw new Error(message);
  }
  if (response.status >= 500) {
    throw new Error(
      `图像服务暂时异常（HTTP ${response.status}），请稍后重试；本次未自动重复提交。`
    );
  }
}

/**
 * 复用错误识别：HTML / 401 / 404 / non-JSON 的友好错误消息
 * 抛错；如果 response.ok 则不会调用
 */
async function throwOpenAIImageError(
  response: Response,
  baseUrl: string,
  effectiveModel: string,
  endpoint: string
): Promise<never> {
  const errorText = await response.text();
  const contentType = response.headers.get("content-type") || "";
  throwImageQuotaOrGatewayError(response, errorText);

  if (
    contentType.includes("text/html") ||
    errorText.trim().toLowerCase().startsWith("<!doctype") ||
    errorText.trim().toLowerCase().startsWith("<html")
  ) {
    const snippet = errorText.replace(/\s+/g, " ").trim().slice(0, 200);
    throw new Error(
      `图像生成失败：API 地址「${baseUrl}」返回了网页而不是 API 响应（HTTP ${response.status}）。\n` +
        `可能原因：\n` +
        `1. API 地址不正确，请检查「设置 > AI 模型配置」中的 Base URL\n` +
        `2. 该 API 服务不支持图像生成接口 ${endpoint}\n` +
        `3. API Key 无效或已过期\n` +
        `4. 上游网关临时不可用（502/525 等）\n\n` +
        `正确的 OpenAI 图像生成 API 地址格式：https://api.openai.com/v1\n` +
        `响应片段：${snippet}`
    );
  }

  if (
    response.status === 404 ||
    errorText.includes("invalid_value") ||
    errorText.includes("not found")
  ) {
    throw new Error(
      `图像生成失败：模型«${effectiveModel}»不可用或接口未实现 (${endpoint})。\n` +
        `请检查：\n` +
        `1. 您的 API 提供商是否支持该模型\n` +
        `2. 模型名称是否正确\n` +
        `3. 如使用中转站，请确认其支持该接口`
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new Error(
      `图像生成失败：API 认证失败（HTTP ${response.status}）。\n` +
        `请检查：\n` +
        `1. API Key 是否正确\n` +
        `2. API Key 是否有图像生成权限\n` +
        `3. 账户余额是否充足`
    );
  }

  throw new Error(
    `Image generation error: ${response.status} ${errorText.slice(0, 300)}`
  );
}

/** 解析图像响应：优先 url，其次 b64_json 包成 data URL */
function parseImageSuccess(data: unknown): string {
  const d = data as { data?: Array<{ url?: string; b64_json?: string }> };
  const item = d.data?.[0];
  if (item?.url) return item.url;
  if (item?.b64_json) return `data:image/png;base64,${item.b64_json}`;
  throw new Error(
    `图像生成失败：API 响应缺少图像数据（url / b64_json 均为空）。\n` +
      `响应片段：${JSON.stringify(data).slice(0, 200)}`
  );
}

/**
 * 走 OpenAI 兼容的 /v1/images/edits（multipart/form-data）
 * 支持多参考图：单图用 image，多图用 image[]，每张仅上传一次
 * 与 chatgpt2api 文档 §4.2 / OpenAI dall-e-2 edits 兼容
 */
/**
 * 步骤 C：当存在参考图时，给 prompt 末尾追加"人脸严格锚定"指令
 * 提升模型对参考图特征的遵从度（脸型/五官/肤色/发型不变；姿态/表情/光照/服饰可变）
 */
const FACE_ANCHOR_SUFFIX =
  ", maintain exact same facial features as the reference image(s), " +
  "identical face, same person, consistent character identity, " +
  "do not alter face shape, do not change eye color or hair style; " +
  "only the pose, expression, lighting and outfit may vary";

async function generateImageWithEdits(
  apiKey: string,
  baseUrl: string,
  effectiveModel: string,
  prompt: string,
  size: string,
  references: string[],
  seed?: number,
  signal?: AbortSignal,
  disableRetries?: boolean
): Promise<string> {
  const url = `${trimUrl(baseUrl)}/images/edits`;
  // 步骤 C：拼锚定语（仅在参考图存在时）
  const anchoredPrompt =
    references.length > 0 ? `${prompt}${FACE_ANCHOR_SUFFIX}` : prompt;

  // 步骤 B：构造请求 + 重试。FormData/Blob 不可重用，每次必须重新 fetch + 拼装
  const buildRequest = async (): Promise<Response> => {
    const form = new FormData();
    form.append("model", effectiveModel);
    form.append("prompt", anchoredPrompt);
    form.append("n", "1");
    form.append("size", size);
    if (typeof seed === "number") {
      form.append("seed", String(seed));
    }

    let idx = 0;
    for (const ref of references) {
      const { blob, filename } = await fetchImageBlob(ref);
      form.append(
        references.length > 1 ? "image[]" : "image",
        blob,
        `${idx}_${filename}`
      );
      idx += 1;
    }

    return safeFetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal,
    });
  };

  // 步骤 B 续：/images/edits 是非幂等的生成提交请求——中途断流(ECONNRESET/EPIPE)
  // 时后端可能已经开始改图，重试会触发整段重新生成 → 双倍上游配额消耗。
  // 故只对「连接建立阶段」失败(拒连/DNS/连接前超时)重试（请求肯定没到后端，重试安全），
  // 与 base.ts fetchWithError 的 submit 模式一致。HTTP 状态码错误在下方
  // throwOpenAIImageError 单独处理，不在此重试。收口到 lib/retry：指数退避 + 抖动。
  const response = await withRetry(buildRequest, {
    maxRetries: disableRetries ? 0 : 2,
    baseDelayMs: 1000,
    // 中止（门面超时/上层取消）不重试：上游已卡死，重试必然再次超时
    shouldRetry: (err) => !isAbortError(err) && isConnectionPhaseError(err),
  });

  if (!response.ok) {
    await throwOpenAIImageError(
      response,
      baseUrl,
      effectiveModel,
      "/images/edits"
    );
  }

  const ct = response.headers.get("content-type") || "";
  if (!ct.includes("application/json")) {
    const text = await response.text();
    throw new Error(
      `图像生成失败：edits 接口返回了非 JSON 数据（Content-Type: ${ct}）。\n` +
        `响应内容：${text.substring(0, 200)}${text.length > 200 ? "..." : ""}`
    );
  }

  const data = await response.json();
  return parseImageSuccess(data);
}

export const openaiCompatibleImage: ImageProvider = {
  async generateImage(options, config, requestOptions) {
    const signal = requestOptions?.signal;
    const {
      prompt,
      aspectRatio = "9:16",
      referenceImage,
      referenceImages,
      seed,
    } = options;
    const { apiKey, baseUrl, model } = config;

    // 软告警而非硬阻断：模型名启发式必然滞后于上游新模型，猜错就会拦下合法配置
    // （2026-09-10 线上故障）。这里只记日志，请求照发，让上游返回权威错误。
    if (model && isLikelyWrongCategoryModel(model)) {
      log.warn(
        `模型「${model}」看起来像文本对话模型，但仍按图像生成请求发出；` +
          `若上游报错，请在「设置 > AI 模型配置 > 图像生成」确认模型选择`
      );
    }

    const size =
      options.size ?? ASPECT_RATIO_TO_SIZE[aspectRatio] ?? "1024x1024";
    // 用户显式配置的模型一律直接使用，不再因「不在 SUPPORTED_IMAGE_MODELS 白名单」
    // 就静默替换成 dall-e-3。
    //
    // 原因（2026-09-10 线上故障）：白名单是写死的静态列表，必然滞后于上游新模型。
    // 用户配了 grok2api 的 grok-imagine-image（上游实际可用），因不在白名单被悄悄
    // 换成 dall-e-3，而 grok2api 不认识该模型 → 报「模型 dall-e-3 不可用」，错误
    // 信息指向一个用户从未配置过的模型，把排查引向错误方向。
    //
    // 白名单仍用于 isLLMModel 的正向豁免（识别含 LLM 关键字的图像模型）；
    // 明确是文本模型的情况已在上方 isLLMModel 分支拦截。未配置 model 时才兜底。
    const effectiveModel = model || "dall-e-3";

    // 合并参考图：referenceImages 数组优先；否则用单张 referenceImage
    const refs =
      referenceImages && referenceImages.length > 0
        ? referenceImages
        : referenceImage
          ? [referenceImage]
          : [];

    // 有参考图 → 走 /v1/images/edits（multipart）；chatgpt2api §4.2 / OpenAI dall-e-2 edits 兼容
    if (refs.length > 0) {
      try {
        return await generateImageWithEdits(
          apiKey,
          baseUrl,
          effectiveModel,
          prompt,
          size,
          refs.slice(0, 4), // 与 chatgpt2api §4.2 一致：n/image 上限 4
          seed,
          signal,
          options.disableRetries
        );
      } catch (err) {
        // 若 edits 端点不可用（部分中转不实现），退回普通文生图避免硬失败
        const msg = err instanceof Error ? err.message : String(err);
        if (
          !options.disableRetries &&
          msg.includes("/images/edits") &&
          (msg.includes("HTTP 404") || msg.includes("404"))
        ) {
          // 落回 generations；但若已被中止则不再兜底重发（时间预算已耗尽）
          throwIfAborted(signal);
        } else {
          throw err;
        }
      }
    }

    const url = `${trimUrl(baseUrl)}/images/generations`;

    // SSRF：baseUrl 用户可控，走 safeFetch（钉 IP + 禁跟随重定向）
    const response = await safeFetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: effectiveModel,
        prompt,
        size,
        n: 1,
        ...(typeof seed === "number" ? { seed } : {}),
      }),
      signal,
    });

    if (!response.ok) {
      const errorText = await response.text();
      const contentType = response.headers.get("content-type") || "";
      throwImageQuotaOrGatewayError(response, errorText);

      if (
        contentType.includes("text/html") ||
        errorText.trim().toLowerCase().startsWith("<!doctype") ||
        errorText.trim().toLowerCase().startsWith("<html")
      ) {
        const snippet = errorText.replace(/\s+/g, " ").trim().slice(0, 200);
        throw new Error(
          `图像生成失败：API 地址「${baseUrl}」返回了网页而不是 API 响应（HTTP ${response.status}）。\n` +
            `可能原因：\n` +
            `1. API 地址不正确，请检查「设置 > AI 模型配置」中的 Base URL\n` +
            `2. 该 API 服务不支持图像生成接口 /images/generations\n` +
            `3. API Key 无效或已过期\n` +
            `4. 上游网关临时不可用（502/525 等）\n\n` +
            `正确的 OpenAI 图像生成 API 地址格式：https://api.openai.com/v1\n` +
            `响应片段：${snippet}`
        );
      }

      if (
        response.status === 404 ||
        errorText.includes("invalid_value") ||
        errorText.includes("not found")
      ) {
        throw new Error(
          `图像生成失败：模型«${effectiveModel}»不可用。\n` +
            `请检查：\n` +
            `1. 您的 API 提供商是否支持该模型\n` +
            `2. 模型名称是否正确（如 dall-e-3, gpt-image-1）\n` +
            `3. 如使用中转站，请确认其支持图像生成接口`
        );
      }

      if (response.status === 401 || response.status === 403) {
        throw new Error(
          `图像生成失败：API 认证失败（HTTP ${response.status}）。\n` +
            `请检查：\n` +
            `1. API Key 是否正确\n` +
            `2. API Key 是否有图像生成权限\n` +
            `3. 账户余额是否充足`
        );
      }

      throw new Error(
        `Image generation error: ${response.status} ${errorText}`
      );
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      const text = await response.text();
      throw new Error(
        `图像生成失败：API 返回了非 JSON 数据（Content-Type: ${contentType}）。\n` +
          `响应内容：${text.substring(0, 200)}${text.length > 200 ? "..." : ""}\n\n` +
          `请确认 API 地址「${baseUrl}」是有效的 OpenAI 兼容图像生成接口。`
      );
    }

    const data = await response.json();
    const item = data.data?.[0];
    if (item?.url) return item.url;
    if (item?.b64_json) return `data:image/png;base64,${item.b64_json}`;
    throw new Error(
      `图像生成失败：API 响应缺少图像数据（url / b64_json 均为空）。\n` +
        `响应片段：${JSON.stringify(data).slice(0, 200)}`
    );
  },
};
