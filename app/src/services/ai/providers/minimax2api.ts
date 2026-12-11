import { writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import type { AIServiceConfig, VideoGenerationOptions } from "@/types";
import { asyncVideoApiBase } from "@/lib/async-video-settings";
import {
  MINIMAX2API_TIMEOUT_MS,
  minimax2apiInputIssue,
} from "@/lib/minimax2api-settings";
import {
  safeFetch,
  isPrivateOrReservedIp,
  assertSafeUrl,
} from "@/lib/url-guard";
import { uploadFile } from "@/services/storage";
import { throwIfAborted } from "../abort";
import type { ProviderRequestOptions, VideoProvider } from "../types";
import { requestSignal, videoBytes } from "./async-video-transport";

function reference(value: string): string {
  if (/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(value)) {
    if (value.length > 3_000_000)
      throw new Error("MiniMax参考图过大，请缩小图片后重试");
    return value;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("MiniMax参考图需要图片数据或公开HTTPS地址");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    host === "localhost" ||
    (isIP(host) && isPrivateOrReservedIp(host))
  )
    throw new Error("MiniMax参考图需要图片数据或公开HTTPS地址");
  return url.href;
}
function payload(options: VideoGenerationOptions, config: AIServiceConfig) {
  if (options.resumeTaskId)
    throw new Error(
      "MiniMax2API不支持任务续查，请在网关核对原请求，勿重复提交"
    );
  if (!config.apiKey?.trim()) throw new Error("MiniMax2API缺少API Key");
  const first = options.imageUrl?.trim();
  const refs = options.referenceImages ?? [];
  const issue = minimax2apiInputIssue({
    model: config.model,
    duration: options.duration,
    images: first ? 1 : 0,
    hasStart: !!first,
  });
  if (issue) throw new Error(issue);
  if (
    ["minimax-h3-max", "minimax-hailuo-2-3"].includes(config.model) &&
    refs.length
  )
    throw new Error("当前模型不支持普通参考图，请选择H3或仅提供首尾帧");
  if (config.model === "minimax-hailuo-2-3" && options.lastFrameImage)
    throw new Error("Hailuo 2.3不支持尾帧");
  if (options.lastFrameImage && !first)
    throw new Error("当前首尾帧模式请先选择起画图");
  const images = [first, ...refs, options.lastFrameImage].filter(
    (x): x is string => !!x
  );
  if (images.length > (config.model === "minimax-h3-max" ? 2 : 10))
    throw new Error("MiniMax参考图数量超限");
  const resolution = (
    options.resolution ||
    config.extraConfig?.resolution ||
    "768P"
  ).toUpperCase();
  const allowed =
    config.model === "minimax-h3-max"
      ? ["480P", "768P"]
      : config.model === "minimax-hailuo-2-3"
        ? ["768P", "1080P"]
        : ["768P", "2K"];
  if (!allowed.includes(resolution))
    throw new Error(`当前MiniMax模型分辨率请选择 ${allowed.join(" / ")}`);
  if (
    config.model === "minimax-hailuo-2-3" &&
    resolution === "1080P" &&
    (options.duration ?? 6) !== 6
  )
    throw new Error("Hailuo 2.3的1080P仅支持6秒");
  const ratio = options.aspectRatio || "16:9";
  const labels = images.length
    ? first
      ? "图1为起画图。"
      : "附图仅作人物、场景和道具参考，按镜头重新构图。"
    : "";
  return {
    model: config.model,
    prompt: [
      labels,
      options.lastFrameImage ? `图${images.length}为结束画面。` : "",
      options.identityPrompt,
      options.prompt || "镜头缓慢移动。",
    ]
      .filter(Boolean)
      .join("\n"),
    duration:
      options.duration ?? (config.model === "minimax-hailuo-2-3" ? 6 : 5),
    ratio,
    resolution,
    image_urls: images.map(reference),
  };
}
async function generate(
  options: VideoGenerationOptions,
  config: AIServiceConfig,
  requestOptions?: ProviderRequestOptions
): Promise<Buffer> {
  const body = payload(options, config);
  // 网关请求体上限4MiB；超出时在发送前拒绝，不能让网关截断附件。
  const serialized = JSON.stringify(body);
  if (Buffer.byteLength(serialized) > 3_900_000)
    throw new Error("MiniMax参考图合计过大，请减少或缩小图片后重试");
  for (const image of body.image_urls) {
    if (!image.startsWith("data:")) await assertSafeUrl(image);
  }
  const base = asyncVideoApiBase(config.baseUrl);
  const timeout = options.timeoutMs ?? MINIMAX2API_TIMEOUT_MS;
  const signal = requestSignal(requestOptions?.signal, timeout);
  throwIfAborted(signal);
  let response: Response;
  try {
    response = await safeFetch(`${base}/videos/generations`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: serialized,
      signal,
      // 同步生成可能超过五分钟，响应头等待须遵守本次请求时限。
      headersTimeout: timeout,
      redirect: "error",
    });
  } catch {
    throw new Error(
      "MiniMax视频创建结果需核对；请查看网关请求审计和生成画廊，勿重复提交。"
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    if ([400, 401, 402, 403, 404, 413, 422, 429].includes(response.status))
      throw new Error(
        `MiniMax视频提交失败（HTTP ${response.status}），请核对密钥、模型参数及账户状态。`
      );
    throw new Error(
      `MiniMax视频结果需核对（HTTP ${response.status}）；请查看网关审计，勿重复提交。`
    );
  }
  try {
    const result = await response.json();
    if (
      result.status !== "succeeded" ||
      !Array.isArray(result.data) ||
      (Array.isArray(result.adjusted) && result.adjusted.length)
    )
      throw new Error("incomplete");
    if (
      result.params?.duration !== body.duration ||
      result.params?.ratio !== body.ratio ||
      result.params?.resolution !== body.resolution
    )
      throw new Error("parameters changed");
    // 网关可能同时返回封面与视频；只下载明确MP4，下载时不传网关密钥。
    const raw = result.data.find(
      (item: { url?: string }) =>
        typeof item?.url === "string" && /\.mp4(?:\?|$)/i.test(item.url)
    )?.url;
    if (!raw) throw new Error("no video");
    const url = new URL(raw, base);
    if (url.protocol !== "https:" || url.username || url.password)
      throw new Error("unsafe media");
    const media = await safeFetch(url.href, { signal, redirect: "error" });
    if (!media.ok) {
      await media.body?.cancel();
      throw new Error("download failed");
    }
    return await videoBytes(media);
  } catch {
    throw new Error(
      "MiniMax视频结果需核对；未收到参数匹配的有效MP4，请查看网关请求审计和生成画廊，勿重复提交。"
    );
  }
}
export const minimax2apiVideo: VideoProvider = {
  async generateVideo(options, config, requestOptions) {
    if (!options.storageContext?.userId)
      throw new Error("MiniMax视频缺少当前用户存储归属");
    const bytes = await generate(options, config, requestOptions);
    try {
      return await uploadFile(bytes, {
        ...options.storageContext,
        fileName: "minimax_video.mp4",
        fileType: "video",
        contentType: "video/mp4",
      });
    } catch {
      throw new Error(
        "MiniMax视频转存结果需核对，请检查网关画廊与存储状态，勿重复提交。"
      );
    }
  },
};
export async function generateMinimaxVideoToFile(
  options: VideoGenerationOptions,
  config: AIServiceConfig,
  filename: string,
  requestOptions?: ProviderRequestOptions
) {
  const bytes = await generate(options, config, requestOptions);
  try {
    await writeFile(filename, bytes);
  } catch {
    throw new Error("MiniMax视频下载转存结果需核对，勿重复提交。");
  }
}
