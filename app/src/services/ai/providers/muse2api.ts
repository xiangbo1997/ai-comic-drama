import {
  maxMuseBytes,
  maxMuseTotal,
  type MuseTransport,
} from "@/lib/video-board-muse";
import { writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { asyncVideoApiBase } from "@/lib/async-video-settings";
import {
  museInputIssue,
  museRequestDuration,
  MUSE_ASSISTANT_VIDEO_TIMEOUT_MS,
  MUSE_QUEUE_WAIT_MS,
  MuseTerminalFailure,
  MUSE_VIDEO_MODEL,
  museVideoModelForRequest,
  isMuseVideoModel,
  MUSE_ACCOUNT_UNAVAILABLE,
  MUSE_VIDEO_TIMEOUT_MS,
} from "@/lib/muse2api-settings";
import { isPrivateOrReservedIp, safeFetch } from "@/lib/url-guard";
import { uploadFile } from "@/services/storage";
import type { AIServiceConfig, VideoGenerationOptions } from "@/types";
import { throwIfAborted } from "../abort";
import { museAffinityKey } from "../muse-affinity";
import type { ProviderRequestOptions, VideoProvider } from "../types";
import {
  requestSignal,
  temporaryNetworkError,
  videoBytes,
} from "./async-video-transport";
import { pollUntilDone } from "./poll";

type MuseOptions = Omit<VideoGenerationOptions, "imageUrl"> &
  Partial<Pick<VideoGenerationOptions, "imageUrl">> & {
    muse?: MuseTransport;
    shootingUnit?: boolean;
    /** 同一部作品共用，网关据此固定账号。 */
    affinityKey?: string;
    onMusePrompt?: (submitted: string, gateway?: string) => void;
  };

const PENDING = new Set([
  "queued",
  "pending",
  "processing",
  "running",
  "in_progress",
]);
const COMPLETED = new Set(["completed", "succeeded", "success", "done"]);
const FAILED = new Set(["failed", "error", "canceled", "cancelled"]);
const TASK_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MEDIA_NAME = /^[a-zA-Z0-9_-]+\.mp4$/i;
const DATA_IMAGE = /^data:image\/(?:jpeg|png|gif|webp|heic|heif|avif);base64,/i;

function imageReference(value: string): string {
  if (DATA_IMAGE.test(value)) return value;
  let url: URL;
  try {
    const site = process.env.APP_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL;
    url =
      value.startsWith("/") && !value.startsWith("//") && site
        ? new URL(value, site)
        : new URL(value);
  } catch {
    throw new Error("Muse 视频参考图需要图片数据或公开 HTTPS 地址");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    host === "localhost" ||
    (isIP(host) && isPrivateOrReservedIp(host))
  ) {
    throw new Error("Muse 视频参考图需要图片数据或公开 HTTPS 地址");
  }
  return url.href;
}

function buildPayload(options: MuseOptions, configuredModel?: string) {
  if (options.lastFrameImage)
    throw new Error("Muse 视频支持起始参考图，请关闭指定结束画面");
  const first = options.imageUrl?.trim();
  const references = [first, ...(options.referenceImages ?? [])]
    .filter((url): url is string => Boolean(url?.trim()))
    .map((url) => imageReference(url.trim()));
  const issue = museInputIssue(options.duration ?? 5, references.length);
  if (issue) throw new Error(issue);

  const media = options.muse;
  const { audios = [], videos = [], files = [] } = media ?? {};
  if (media?.mode && (!videos.length || first || media.endHint))
    throw Error("编辑或续拍需要参考视频，不能指定起画或尾帧。");
  if (media?.endHint && (!first || references.length < 2))
    throw Error("首尾引导需要两张图片。");
  if (references.length + audios.length + videos.length + files.length > 10)
    throw Error("Muse 最多接收 10 个参考附件。");
  let bytes = 0;
  for (const [type, values] of [
    ["audio", audios],
    ["video", videos],
    ["application", files],
    ["image", references],
  ] as const) {
    for (const data of values) {
      if (type === "image" && !data.startsWith("data:")) continue;
      if (!data.startsWith("data:" + type + "/") || !data.includes(";base64,"))
        throw Error("Muse 参考附件格式不匹配。");
      const n = Buffer.byteLength(data.slice(data.indexOf(",") + 1), "base64");
      bytes += n;
      if (n > maxMuseBytes || bytes > maxMuseTotal)
        throw Error("Muse 参考素材单个最多 40 MiB，合计最多 100 MiB。");
    }
  }
  const asUrl = (url: string) => ({ url });
  // [图N] 让 Muse 按明确用途解释附件。只传资产图时，首张也属于资产参考。
  const referencePrompt = media?.endHint
    ? "@Image1 为起始画面，@Image2 引导结束构图，其余图片作为外观参考。"
    : first
      ? references.length > 1
        ? "[图1] 是运动起点。其余附图只用于人物、场景或道具参考。"
        : "[图1] 是运动起点。"
      : references.length
        ? "[图1] 及其余附图只用于人物、场景或道具参考。按镜头描述重新构图并开始动作。"
        : undefined;

  return {
    model: museVideoModelForRequest(configuredModel),
    ...(audios.length && { audios: audios.map(asUrl) }),
    ...(videos.length && { videos: videos.map(asUrl) }),
    ...(files.length && { files: files.map(asUrl) }),
    ...(media?.mode && { video_mode: media.mode }),
    reference_mode: media?.endHint
      ? "first_last_hint"
      : first
        ? "first_frame"
        : references.length
          ? "reference"
          : "auto",
    prompt: [
      options.shootingUnit ? undefined : referencePrompt,
      options.identityPrompt?.trim(),
      options.prompt?.trim() || "保持构图，镜头缓慢移动。",
    ]
      .filter(Boolean)
      .join("\n"),
    images: references.map((url) => ({ url })),
    // 默认不许换号，只有作者确认过的那一次才带 fallback。
    ...(options.affinityKey && {
      affinity_key: options.affinityKey,
      ...(options.allowAccountSwitch && { affinity_fallback: true }),
    }),
    ...(options.aspectRatio ? { aspect_ratio: options.aspectRatio } : {}),
    ...(options.duration && options.duration > 0
      ? { duration: museRequestDuration(options.duration) }
      : {}),
    ...(options.resolution ? { resolution: options.resolution } : {}),
  };
}

const ACCOUNT_UNAVAILABLE = "affinity_account_unavailable";
/** 网关的 retry_at 是 UTC 秒，没有确定时间时为 null。给作者看北京时间。 */
function retryTime(seconds: unknown) {
  if (typeof seconds !== "number" || !(seconds > 0) || seconds > 1e11)
    return "";
  const at = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(seconds * 1000));
  return `预计北京时间 ${at} 以后可以重试。`;
}
/** 只取网关写明的可重试时间，不透出其余原文。 */
function retryHint(text: string) {
  const at = text.match(
    /最早(约 ?\d+(?:\.\d+)? ?(?:分钟|小时|天)后(?:（\d{2}-\d{2} \d{2}:\d{2}）)?)/u
  )?.[1];
  return at ? `网关提示最早${at}可重试。` : "";
}

function rejectedRetryAt(body: string): unknown {
  try {
    return JSON.parse(body)?.detail?.retry_at;
  } catch {
    return undefined;
  }
}

/** 网关错误原文可能带账号信息，只按已知类型换成可操作的说明。 */
export function museFailureReason(
  error: unknown,
  code?: unknown,
  retryAt?: unknown
): string {
  const text =
    typeof error === "string" ? error : error ? JSON.stringify(error) : "";
  if (code === ACCOUNT_UNAVAILABLE || text.includes(ACCOUNT_UNAVAILABLE))
    return (
      MUSE_ACCOUNT_UNAVAILABLE +
      (retryTime(retryAt) || retryHint(text)) +
      "可以等它恢复后重试，或换账号继续。"
    );
  if (typeof error !== "string") return "";
  if (error === "等待生成超时，未出现新的生成结果")
    return "Muse 视频生成超时，未返回成片。";
  if (/找不到上传控件|参考素材上传未确认|附加参考素材失败/u.test(error))
    return "参考图没有传进 Muse 网页，请检查 Muse 网关能否上传图片后重试。";
  if (/参考素材被 Muse 拒绝/u.test(error))
    return "Muse 拒收了参考图，请压缩或更换图片后重试。";
  if (/找不到聊天输入框|页面未恢复输入框|上传前连接中断/u.test(error))
    return "Muse 网页没有打开，请检查网关的账号、代理和网络配置后重试。";
  if (/额度/u.test(error))
    return (
      "Muse 账号的视频额度不足，请稍后重试或在网关配置中更换账号。" +
      retryHint(error)
    );
  return "";
}

function mediaName(task: {
  result?: { filename?: string; url?: string };
  video?: { url?: string };
  url?: string;
}): string {
  const filename = task.result?.filename;
  if (typeof filename === "string" && MEDIA_NAME.test(filename))
    return filename;
  const rawUrl = task.result?.url || task.video?.url || task.url;
  if (typeof rawUrl === "string") {
    try {
      const path = new URL(rawUrl, "https://invalid.example").pathname;
      const name = path.match(/\/v1\/media\/([^/]+)$/)?.[1];
      if (name && MEDIA_NAME.test(name)) return name;
    } catch {
      // 返回结构异常时，报原任务的取片错误。
    }
  }
  throw new Error("Muse 已完成任务缺少 MP4 文件名");
}

async function requestMuseVideo(
  options: MuseOptions,
  config: AIServiceConfig,
  requestOptions?: ProviderRequestOptions
): Promise<Buffer> {
  const signal = requestSignal(
    requestOptions?.signal,
    options.timeoutMs ?? MUSE_VIDEO_TIMEOUT_MS
  );
  throwIfAborted(signal);
  const apiKey = config.apiKey.trim();
  if (!apiKey) throw new Error("Muse 视频配置缺少 API Key");
  if (config.model.trim() && !isMuseVideoModel(config.model))
    throw new Error(
      `Muse 视频模型请选择 ${MUSE_VIDEO_MODEL}（兼容 muse-video / muse-video-2）`
    );
  const base = asyncVideoApiBase(config.baseUrl);
  const headers = { Authorization: `Bearer ${apiKey}` };
  const videos = `${base}/videos`;
  let taskId = options.resumeTaskId?.trim();
  if (taskId && !TASK_ID.test(taskId))
    throw new Error("Muse 视频原任务 ID 格式异常");

  if (!taskId) {
    const payload = buildPayload(options, config.model);
    // Muse 创建接口没有幂等键。提交后连接中断时，保留未知结果供核对。
    try {
      const response = await safeFetch(videos, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: requestSignal(signal, 75_000),
      });
      if (!response.ok) {
        // 网关在创建时就拒绝时没有生成任务，可以明确记为失败。
        const body = (await response.text().catch(() => "")).slice(0, 4000);
        if (body.includes(ACCOUNT_UNAVAILABLE))
          throw new MuseTerminalFailure(
            `Muse 视频任务已结束（failed）。${museFailureReason(body, undefined, rejectedRetryAt(body))}`
          );
        throw new Error(`HTTP ${response.status}`);
      }
      const task = await response.json();
      taskId = task?.id || task?.task_id;
      // 仅记录通道明确回传的最终提示词，不能把请求回显冒充网关加工结果。
      options.onMusePrompt?.(
        payload.prompt,
        typeof task?.effective_prompt === "string"
          ? task.effective_prompt
          : undefined
      );
      if (typeof taskId !== "string" || !TASK_ID.test(taskId))
        throw new Error("响应缺少任务 ID");
    } catch (error) {
      if (error instanceof MuseTerminalFailure) throw error;
      // 输入校验失败时保留可执行的原因，只有上游 HTTP/网络异常才进入未知回执文案。
      if (
        error instanceof Error &&
        /^(Muse 单次支持|Muse 最多接收|Muse 视频参考图)/u.test(error.message)
      )
        throw error;
      const detail =
        error instanceof Error && /^HTTP \d{3}$/.test(error.message)
          ? `（${error.message}）`
          : "";
      throw new Error(
        `Muse 视频创建结果需核对${detail}，请先检查上游任务再重试。`
      );
    }
  }
  const taskUrl = `${videos}/${taskId}`;
  try {
    await options.onTaskSubmitted?.(taskId);
    const extended = options.timeoutMs === MUSE_ASSISTANT_VIDEO_TIMEOUT_MS;
    const queueDeadline = Date.now() + MUSE_QUEUE_WAIT_MS;
    let executionDeadline: number | undefined;
    return await pollUntilDone(
      async () => {
        // 轮询续查始终复用原任务地址。排队转为运行后不再重置生成时限。
        if (extended && Date.now() >= (executionDeadline ?? queueDeadline))
          throw new Error(
            executionDeadline ? "等待原任务生成超时。" : "等待原任务排队超时。"
          );
        try {
          const statusResponse = await safeFetch(taskUrl, {
            headers,
            redirect: "error",
            signal: requestSignal(signal, 25_000),
          });
          if (!statusResponse.ok) {
            await statusResponse.body?.cancel();
            if (statusResponse.status === 429 || statusResponse.status >= 500)
              return { pending: true };
            throw new Error(
              `Muse 视频查询失败（HTTP ${statusResponse.status}）`
            );
          }
          const task = await statusResponse.json();
          if (
            [task?.id, task?.task_id].some(
              (id) => id !== undefined && id !== taskId
            )
          )
            throw new Error("Muse 返回的任务编号与原任务不符");
          const status =
            typeof task?.status === "string" ? task.status.toLowerCase() : "";
          if (FAILED.has(status)) {
            const reason = museFailureReason(
              task.error,
              task.error_code ?? task.code,
              task.retry_at
            );
            throw new MuseTerminalFailure(
              `Muse 视频任务已结束（${status}）。${reason}`
            );
          }
          if (status !== "queued" && status !== "pending")
            executionDeadline ??= Date.now() + 2 * MUSE_VIDEO_TIMEOUT_MS;
          if (PENDING.has(status)) return { pending: true };
          if (!COMPLETED.has(status)) throw new Error("Muse 视频任务状态未知");
          // 本地部署 v1.6.14 在 /media 提供成片。只取返回文件名，鉴权始终使用配置源站。
          const media = await safeFetch(`${base}/media/${mediaName(task)}`, {
            headers,
            redirect: "error",
            signal: requestSignal(signal, 120_000),
          });
          if (!media.ok) {
            await media.body?.cancel();
            if (media.status === 429 || media.status >= 500)
              return { pending: true };
            throw new Error(`Muse 视频下载失败（HTTP ${media.status}）`);
          }
          return { done: true, result: await videoBytes(media) };
        } catch (error) {
          throwIfAborted(signal);
          if (temporaryNetworkError(error)) return { pending: true };
          throw error;
        }
      },
      {
        intervalMs: 5_000,
        timeoutMs: extended ? MUSE_ASSISTANT_VIDEO_TIMEOUT_MS : 840_000,
        timeoutLabel: "Muse 视频",
        signal,
      }
    );
  } catch (error) {
    if (error instanceof MuseTerminalFailure) throw error;
    const detail = error instanceof Error ? error.message : "未知错误";
    throw new Error(`Muse 原任务 ${taskId} 可继续核对。 ${detail}`);
  }
}

export async function generateMuseVideoToFile(
  options: MuseOptions,
  config: AIServiceConfig,
  outputPath: string,
  requestOptions?: ProviderRequestOptions
): Promise<void> {
  await writeFile(
    outputPath,
    await requestMuseVideo(options, config, requestOptions)
  );
}

export const muse2apiVideo: VideoProvider = {
  async generateVideo(options, config, requestOptions) {
    if (!options.storageContext?.userId)
      throw new Error("Muse 视频下载缺少当前用户存储归属");
    // 续查原任务不重新下单，不需要标记。
    const affinityKey = options.resumeTaskId
      ? undefined
      : await museAffinityKey(options.storageContext.projectId);
    return uploadFile(
      await requestMuseVideo(
        { ...options, affinityKey },
        config,
        requestOptions
      ),
      {
        ...options.storageContext,
        fileName: "muse_video.mp4",
        fileType: "video",
        contentType: "video/mp4",
      }
    );
  },
};
