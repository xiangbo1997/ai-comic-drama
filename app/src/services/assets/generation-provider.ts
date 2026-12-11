import { createHash } from "node:crypto";
import { safeFetch } from "@/lib/url-guard";
import { stableHash } from "@/lib/short-video/hash";
import { getImageProviderCapability } from "@/services/ai/provider-factory";
import { adaptModelOrientation } from "@/services/ai/providers/flow2api-image";
import { assertReferenceCoverage } from "@/lib/assets/contracts";
import type { AssetCapability, AssetReferenceEntry } from "@/lib/assets/types";
import {
  pixelRatio,
  flexibleImageSize,
  PREFERRED_IMAGE_RATIOS,
  type AssetImageOption,
  type AssetImageRatio,
} from "@/lib/assets/image-options";
import type { AIServiceConfig } from "@/types/ai";

export const ASSET_IMAGE_COMPILER_VERSION = "asset-image-v1";
export interface CompiledAssetImageRequest {
  prompt: string;
  model: string;
  protocol: string;
  aspectRatio: AssetImageRatio;
  size: string;
  endpoint: string;
  references: AssetReferenceEntry[];
  capability: AssetCapability;
  configHash: string;
  inputHash: string;
  compilerVersion: string;
}
export interface AssetReferenceBytes {
  entry: AssetReferenceEntry;
  bytes: Buffer;
  mimeType: string;
}
export interface AssetImageReceipt extends Record<string, unknown> {
  requestId: string | null;
  actualSent: AssetReferenceEntry[];
  accepted: null;
  model: string;
  protocol: string;
  inputHash: string;
  compilerVersion: string;
  providerUsage?: unknown;
}
export class AssetProviderError extends Error {
  get status() {
    return this.outcome === "failed_safe" ? 409 : 503;
  }
  constructor(
    message: string,
    public readonly outcome: "failed_safe" | "unknown" = "unknown",
    public readonly code = "PROVIDER_UNKNOWN"
  ) {
    super(message);
    this.name = "AssetProviderError";
  }
}
function configFingerprint(config: AIServiceConfig) {
  return stableHash({
    baseUrl: config.baseUrl.replace(/\/+$/, ""),
    protocol: config.protocol || "openai",
    model: config.model,
    authType: config.authType || "API_KEY",
    extraConfig: config.extraConfig ?? {},
  });
}
export function assetImageCapability(config: AIServiceConfig): AssetCapability {
  const protocol = config.protocol || "openai";
  if (!["openai", "flow2api", "grok"].includes(protocol))
    throw new AssetProviderError(
      "资产生成尚未验证该协议的完整输入合同，请选OpenAI兼容或Flow2API图像配置",
      "failed_safe",
      "UNSUPPORTED_PROTOCOL"
    );
  const existing = getImageProviderCapability(protocol, config.model);
  // grok实测编辑只接受公网URL；私有文件尚无供应商短签路由，不伪传不支持的data URL。
  const maximum =
    protocol === "grok"
      ? 0
      : Math.min(existing.maxReferenceImages, protocol === "openai" ? 4 : 3);
  return {
    maxReferences: maximum,
    supportsReference: maximum > 0,
    model: config.model,
    provider: protocol,
    version: ASSET_IMAGE_COMPILER_VERSION,
  };
}
function imageOrientation(ratio: AssetImageRatio) {
  if (ratio === "1:1") return "square";
  return ["9:16", "2:3", "4:7"].includes(ratio) ? "portrait" : "landscape";
}

function requestSize(model: string, ratio: AssetImageRatio) {
  const orientation = imageOrientation(ratio);
  if (orientation === "square") return "1024x1024";
  const longest = /dall-e-3/i.test(model) ? 1792 : 1536;
  return orientation === "portrait" ? `1024x${longest}` : `${longest}x1024`;
}

export function assetImageOptions(config: AIServiceConfig): AssetImageOption[] {
  const flexible = ([...PREFERRED_IMAGE_RATIOS, "4:3", "3:4"] as const).flatMap(
    (value) => {
      const size = flexibleImageSize(config, value);
      return size ? [{ value, label: value, size }] : [];
    }
  );
  if (flexible.length) return flexible;

  const defaults = [
    { value: "1:1", label: "方图" },
    { value: "9:16", label: "竖图" },
    { value: "16:9", label: "横图" },
  ] as const;
  if (config.protocol === "flow2api") {
    const options = defaults.flatMap(({ value, label }) => {
      const direction = imageOrientation(value);
      const model = adaptModelOrientation(config.model, direction);
      return new RegExp(`-${direction}(?:-|$)`).test(model)
        ? [{ value, label: `${label} · 尺寸以成图为准` }]
        : [];
    });
    return options.length
      ? options
      : [{ value: "1:1", label: "模型默认 · 尺寸以成图为准" }];
  }
  if (config.protocol && config.protocol !== "openai")
    return [{ value: "1:1", label: "模型默认 · 尺寸以成图为准" }];
  const supported = /dall-e-2/i.test(config.model)
    ? defaults.slice(0, 1)
    : defaults;
  return supported.map(({ value, label }) => {
    const size = requestSize(config.model, value);
    const [width, height] = size.split("x").map(Number);
    const ratio = pixelRatio(width, height) as AssetImageRatio;
    return { value: ratio, label: `${ratio} ${label}`, size };
  });
}

export function compileAssetImageRequest(input: {
  prompt: string;
  aspectRatio: AssetImageRatio;
  references: AssetReferenceEntry[];
  config: AIServiceConfig;
  requestedSize?: string | null;
}): CompiledAssetImageRequest {
  const { config, references, aspectRatio } = input;
  if (!config.apiKey || !config.model.trim())
    throw new AssetProviderError(
      "图像配置缺少凭据或模型",
      "failed_safe",
      "INVALID_CONFIG"
    );
  const protocol = config.protocol || "openai";
  if (protocol === "grok" && references.length)
    throw new AssetProviderError(
      "此Grok通道尚不支持私有资产参考交付，请改用支持内联参考的模型",
      "failed_safe",
      "PRIVATE_REFERENCE_UNSUPPORTED"
    );
  const capability = assetImageCapability(config);
  try {
    assertReferenceCoverage(references, references, capability);
  } catch {
    throw new AssetProviderError(
      "模型参考能力不足，无法完整接收本次必要参考，请改用更多参考槽的模型或缩小本镜资产范围",
      "failed_safe",
      "REFERENCE_CAPACITY"
    );
  }
  const base = config.baseUrl.replace(/\/+$/, "");
  const size = input.requestedSize
    ? (flexibleImageSize(config, aspectRatio) ??
      requestSize(config.model, aspectRatio))
    : requestSize(config.model, aspectRatio);
  if (input.requestedSize && input.requestedSize !== size)
    throw new AssetProviderError(
      "模型支持的画幅已变化，请重新查看计划",
      "failed_safe",
      "SIZE_CHANGED"
    );
  const model =
    protocol === "flow2api"
      ? adaptModelOrientation(config.model, imageOrientation(aspectRatio))
      : config.model;
  const endpoint =
    protocol === "flow2api"
      ? `${base.replace(/\/v1$/i, "")}/v1/chat/completions`
      : `${base}/images/${references.length ? "edits" : "generations"}`;
  const compiled = {
    prompt: input.prompt,
    model,
    protocol,
    aspectRatio,
    size,
    endpoint,
    references,
    capability,
    configHash: configFingerprint(config),
    compilerVersion: ASSET_IMAGE_COMPILER_VERSION,
  };
  return { ...compiled, inputHash: stableHash(compiled) };
}
async function boundedText(
  response: Response,
  maximum = 32 * 1024 * 1024
): Promise<string> {
  if (!response.body) throw new AssetProviderError("图像响应为空");
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let text = "",
    size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > maximum) {
        await reader.cancel();
        throw new AssetProviderError("图像响应超过限制");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
function flowResult(text: string): string {
  let content = "",
    stopped = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") continue;
    let obj: {
      error?: unknown;
      choices?: Array<{
        delta?: { content?: string; reasoning_content?: string };
        finish_reason?: string;
      }>;
    };
    try {
      obj = JSON.parse(payload);
    } catch {
      continue;
    }
    if (obj.error)
      throw new AssetProviderError("图像网关返回任务错误，结果待核对");
    const choice = obj.choices?.[0];
    if (/❌|^错误:/.test(choice?.delta?.reasoning_content ?? ""))
      throw new AssetProviderError("图像网关返回任务错误，结果待核对");
    if (choice?.delta?.content) content += choice.delta.content;
    if (choice?.finish_reason === "stop") stopped = true;
  }
  const image =
    content.match(/!\[[^\]]*\]\(((?:https?:|data:)[^\s)]+)\)/)?.[1] ||
    content.match(/https?:\/\/[^\s)"'<>]+/)?.[0];
  if (!stopped || !image)
    throw new AssetProviderError("图像流结束但缺少完整结果，已暂停自动重发");
  return image;
}
export async function submitAssetImageRequest(
  compiled: CompiledAssetImageRequest,
  config: AIServiceConfig,
  references: AssetReferenceBytes[],
  options: {
    onActualSent?: (manifest: AssetReferenceEntry[]) => Promise<void> | void;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {}
): Promise<{ output: string; receipt: AssetImageReceipt }> {
  if (compiled.configHash !== configFingerprint(config))
    throw new AssetProviderError(
      "图像配置已变化，请重新确认计划",
      "failed_safe",
      "CONFIG_CHANGED"
    );
  const current = compileAssetImageRequest({
    prompt: compiled.prompt,
    aspectRatio: compiled.aspectRatio,
    requestedSize:
      compiled.size === requestSize(config.model, compiled.aspectRatio)
        ? undefined
        : compiled.size,
    references: compiled.references,
    config,
  });
  if (current.inputHash !== compiled.inputHash)
    throw new AssetProviderError(
      "图像能力或编译参数已变化，请重新确认计划",
      "failed_safe",
      "CAPABILITY_CHANGED"
    );
  assertReferenceCoverage(
    compiled.references,
    references.map((r) => r.entry),
    current.capability
  );
  if (references.length !== compiled.references.length)
    throw new AssetProviderError(
      "参考输入数量不符",
      "failed_safe",
      "REFERENCE_MISMATCH"
    );
  for (let i = 0; i < references.length; i++) {
    const ref = references[i];
    if (stableHash(ref.entry) !== stableHash(compiled.references[i]))
      throw new AssetProviderError(
        "参考输入顺序或身份不符",
        "failed_safe",
        "REFERENCE_MISMATCH"
      );
    if (
      createHash("sha256").update(ref.bytes).digest("hex") !==
      ref.entry.contentHash
    )
      throw new AssetProviderError(
        "参考图片hash校验失败",
        "failed_safe",
        "REFERENCE_HASH_MISMATCH"
      );
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.apiKey}`,
  };
  let body: string | FormData;
  if (compiled.protocol === "flow2api") {
    headers["Content-Type"] = "application/json";
    headers.Accept = "text/event-stream";
    const content = references.length
      ? [
          ...references.map((r) => ({
            type: "image_url",
            image_url: {
              url: `data:${r.mimeType};base64,${r.bytes.toString("base64")}`,
            },
          })),
          { type: "text", text: compiled.prompt },
        ]
      : compiled.prompt;
    body = JSON.stringify({
      model: compiled.model,
      stream: true,
      messages: [{ role: "user", content }],
    });
  } else if (references.length) {
    body = new FormData();
    body.append("model", compiled.model);
    body.append("prompt", compiled.prompt);
    body.append("n", "1");
    body.append("size", compiled.size);
    for (let i = 0; i < references.length; i++) {
      const r = references[i];
      body.append(
        "image[]",
        new Blob([new Uint8Array(r.bytes)], { type: r.mimeType }),
        `${i}_${r.entry.contentHash}.${r.mimeType.split("/")[1]}`
      );
    }
  } else {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify({
      model: compiled.model,
      prompt: compiled.prompt,
      n: 1,
      size: compiled.size,
    });
  }
  // adapter本地确切提交清单；只代表本地请求，不宣称网关已逐项采用参考。
  await options.onActualSent?.(compiled.references);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 300_000);
  const signal = options.signal
    ? AbortSignal.any([timeout, options.signal])
    : timeout;
  let response: Response;
  try {
    response = await safeFetch(compiled.endpoint, {
      method: "POST",
      headers,
      body,
      signal,
    });
  } catch {
    throw new AssetProviderError(
      "图像调用结果未知，已停止自动重发",
      "unknown",
      "NETWORK_UNKNOWN"
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    const definitelyRejected = [400, 401, 403, 404, 413, 415, 422].includes(
      response.status
    );
    throw new AssetProviderError(
      `图像服务拒绝请求（HTTP ${response.status}）`,
      definitelyRejected ? "failed_safe" : "unknown",
      `HTTP_${response.status}`
    );
  }
  const text = await boundedText(response);
  const receipt: AssetImageReceipt = {
    requestId: response.headers.get("x-request-id"),
    actualSent: compiled.references,
    accepted: null,
    model: compiled.model,
    protocol: compiled.protocol,
    inputHash: compiled.inputHash,
    compilerVersion: compiled.compilerVersion,
  };
  if (compiled.protocol === "flow2api")
    return { output: flowResult(text), receipt };
  let data: {
    data?: Array<{ b64_json?: string; url?: string }>;
    usage?: unknown;
  };
  try {
    data = JSON.parse(text);
  } catch {
    throw new AssetProviderError("图像服务未返回有效JSON，结果待核对");
  }
  const first = data.data?.[0];
  const output = first?.b64_json
    ? `data:image/png;base64,${first.b64_json}`
    : first?.url;
  if (!output || !/^(https?:\/\/|data:image\/)/.test(output))
    throw new AssetProviderError("图像服务未返回可读图片，结果待核对");
  if (data.usage && typeof data.usage === "object")
    receipt.providerUsage = data.usage;
  return { output, receipt };
}
