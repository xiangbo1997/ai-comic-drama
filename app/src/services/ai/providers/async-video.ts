import type { AIServiceConfig, VideoGenerationOptions } from "@/types";
import { asyncVideoApiBase } from "@/lib/async-video-settings";
import { safeFetch, isPrivateOrReservedIp } from "@/lib/url-guard";
import { isIP } from "node:net";
import { uploadFile } from "@/services/storage";
import { createLogger } from "@/lib/logger";
import { throwIfAborted, isAbortError } from "../abort";
import type { VideoProvider } from "../types";
import { pollUntilDone } from "./poll";

const log = createLogger("services:ai:async-video");
const MAX_VIDEO_BYTES = 128 * 1024 * 1024;
const SUCCEEDED = new Set(["completed", "done", "succeeded", "success"]);
const FAILED = new Set(["failed", "error", "canceled", "cancelled", "expired"]);
const PENDING = new Set([
  "submitting",
  "queued",
  "pending",
  "processing",
  "in_progress",
  "running",
]);

function requestSignal(
  parent: AbortSignal | undefined,
  timeout: number
): AbortSignal {
  const timer = AbortSignal.timeout(timeout);
  return parent ? AbortSignal.any([parent, timer]) : timer;
}

function publicReference(value: string): string {
  // 仅项目自己的相对资源补全公开站点地址；Base64、文件路径不能转成伪公网 URL。
  const site =
    process.env.APP_BASE_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "https://comic.cloudsentryai.com";
  const raw =
    value.startsWith("/") && !value.startsWith("//")
      ? `${site.replace(/\/+$/, "")}${value}`
      : value;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("视频参考图必须是公网 HTTPS URL");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    host === "localhost" ||
    (isIP(host) && isPrivateOrReservedIp(host))
  ) {
    throw new Error("视频参考图必须是公网 HTTPS URL");
  }
  return url.href;
}

function payloadFor(options: VideoGenerationOptions, config: AIServiceConfig) {
  if (!config.apiKey?.trim() || !config.model?.trim())
    throw new Error("视频配置缺少 API Key 或模型名");
  if (options.lastFrameImage)
    throw new Error("当前异步视频适配不支持首尾帧，请关闭尾帧衔接");
  // 分镜主图是唯一图槽；身份参考通过 identityPrompt 保留，不伪装成尾帧。
  const references = options.imageUrl
    ? [options.imageUrl]
    : options.referenceImages || [];
  if (references.length > 1)
    throw new Error("当前异步视频适配最多支持一张参考图");
  const duration = options.duration;
  if (duration !== undefined && (!Number.isInteger(duration) || duration < 1))
    throw new Error("视频时长必须是正整数秒");
  const isGv6 = config.model.trim() === "gv6-grok-imagine-video-1.5";
  if (isGv6 && duration !== undefined && duration > 15)
    throw new Error("gv6 视频时长范围为 1–15 秒");
  const resolution =
    options.resolution ||
    config.extraConfig?.resolution ||
    (isGv6 ? "480p" : undefined);
  if (resolution && !["480p", "720p", "1080p"].includes(resolution))
    throw new Error("视频档位必须为 480p、720p 或 1080p");
  return {
    model: config.model.trim(),
    prompt: [
      options.identityPrompt?.trim(),
      options.prompt?.trim() || "gentle camera movement",
    ]
      .filter(Boolean)
      .join(". "),
    ...(duration !== undefined || isGv6 ? { duration: duration ?? 6 } : {}),
    ...(resolution ? { resolution } : {}),
    ...(options.aspectRatio ? { aspect_ratio: options.aspectRatio } : {}),
    ...(references.length
      ? { reference_image_urls: references.map(publicReference) }
      : {}),
  };
}

function taskIdFrom(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as Record<string, unknown>;
  for (const name of ["request_id", "id", "task_id"]) {
    const value = record[name];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
}

async function discard(response: Response): Promise<void> {
  await response.body?.cancel();
}

function httpError(stage: string, status: number): Error {
  const hint =
    status === 401
      ? "检查原 API Key"
      : status === 403
        ? "检查视频分组及模型权限"
        : status === 404
          ? "检查任务 ID、原 Key 和 Base URL"
          : status === 400
            ? "检查模型参数和参考素材"
            : "稍后核对原任务";
  // 上游错误正文可能含凭据或 HTML；仅输出状态及可操作的本地提示。
  return new Error(`${stage}失败（HTTP ${status}），${hint}`);
}

async function videoBytes(response: Response): Promise<Buffer> {
  const length = Number(response.headers.get("content-length"));
  const type = response.headers.get("content-type")?.split(";")[0].trim();
  if (
    length > MAX_VIDEO_BYTES ||
    (type && !["video/mp4", "application/octet-stream"].includes(type))
  ) {
    await discard(response);
    throw new Error("视频下载超出 128 MiB 上限或返回了非 MP4 内容");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("视频下载响应为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_VIDEO_BYTES) throw new Error("视频下载超出 128 MiB 上限");
      chunks.push(item.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = Buffer.concat(chunks, size);
  // 200 HTML/JSON 及空响应不能作为成功成片落库；MP4 必须含文件类型头。
  if (bytes.length < 12 || bytes.toString("ascii", 4, 8) !== "ftyp")
    throw new Error("视频响应缺少有效 MP4 文件头");
  return bytes;
}

function temporaryNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error.cause as { code?: string } | undefined)?.code;
  return (
    error instanceof TypeError ||
    isAbortError(error) ||
    error.name === "TimeoutError" ||
    /ECONN|ETIMEDOUT|EAI_AGAIN|UND_ERR_/.test(code || "")
  );
}

export const asyncVideo: VideoProvider = {
  async generateVideo(options, config, requestOptions) {
    const signal = requestOptions?.signal;
    throwIfAborted(signal);
    if (!options.storageContext?.userId)
      throw new Error("异步视频下载缺少当前用户存储归属");
    const base = asyncVideoApiBase(config.baseUrl);
    let taskId = options.resumeTaskId?.trim();
    if (!taskId) {
      const payload = payloadFor(options, config);
      // 创建请求只发一次；网络超时/5xx 都可能已被接受，不能盲目重提。
      try {
        const response = await safeFetch(`${base}/videos/generations`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: requestSignal(signal, 60_000),
          redirect: "error",
        });
        if (!response.ok) {
          await discard(response);
          throw httpError("视频提交", response.status);
        }
        taskId = taskIdFrom(await response.json());
        if (!taskId) throw new Error("响应缺少任务 ID");
      } catch (error) {
        throw new Error(
          `视频创建结果需核对；未取得任务 ID，请先核对站内任务与账单，勿重复提交。${error instanceof Error && error.message.startsWith("视频提交失败") ? error.message : ""}`
        );
      }
    }
    const originalTaskId = taskId;
    log.info("异步视频任务已接受/续查", { taskId, model: config.model });
    try {
      await options.onTaskSubmitted?.(originalTaskId);
      return await pollUntilDone(
        async () => {
          throwIfAborted(signal);
          const encodedId = encodeURIComponent(originalTaskId);
          let response: Response;
          try {
            response = await safeFetch(
              `${base}/videos/generations/${encodedId}`,
              {
                headers: { Authorization: `Bearer ${config.apiKey}` },
                signal: requestSignal(signal, 30_000),
                redirect: "error",
              }
            );
          } catch (error) {
            throwIfAborted(signal);
            if (temporaryNetworkError(error)) return { pending: true };
            throw new Error("视频查询连接失败，请核对原任务");
          }
          if (response.status === 429 || response.status >= 500) {
            await discard(response);
            return { pending: true };
          }
          if (!response.ok) {
            await discard(response);
            throw httpError("视频查询", response.status);
          }
          const result = await response.json();
          const status = String(result?.status || "")
            .trim()
            .toLowerCase();
          if (status === "unresolved")
            throw new Error("视频任务结果待核对（unresolved），请联系管理员");
          if (FAILED.has(status))
            throw new Error(`视频任务已结束（${status}）`);
          if (PENDING.has(status)) return { pending: true };
          if (!SUCCEEDED.has(status))
            throw new Error("视频任务状态未知，请核对原任务");

          let bytes: Buffer;
          try {
            const video = await safeFetch(
              `${base}/videos/${encodedId}/content?index=0`,
              {
                headers: { Authorization: `Bearer ${config.apiKey}` },
                signal: requestSignal(signal, 120_000),
                redirect: "error",
              }
            );
            if (
              video.status === 409 ||
              video.status === 429 ||
              video.status >= 500
            ) {
              await discard(video);
              return { pending: true };
            }
            if (video.status !== 200) {
              await discard(video);
              throw httpError("视频下载", video.status);
            }
            bytes = await videoBytes(video);
          } catch (error) {
            throwIfAborted(signal);
            if (temporaryNetworkError(error)) return { pending: true };
            throw error;
          }
          throwIfAborted(signal);
          const url = await uploadFile(bytes, {
            ...options.storageContext!,
            fileName: "async_video.mp4",
            fileType: "video",
            contentType: "video/mp4",
          });
          return { done: true, result: url };
        },
        {
          intervalMs: 10_000,
          timeoutMs: 720_000,
          timeoutLabel: "异步视频",
          signal,
        }
      );
    } catch (error) {
      // 超时、取消、落库失败等所有提交后异常都保留原 ID，支持只续查/下载。
      const detail = error instanceof Error ? error.message : "任务处理失败";
      throw new Error(
        `${detail}；原任务 ID：${originalTaskId}。请核对原任务，勿重新生成。`
      );
    }
  },
};
