/**
 * Luma Dream Machine 视频接口。
 *
 * 图片只接受公网地址，不接受图片数据。本地存储的地址上游取不到，
 * 提交前就拒绝，避免任务扣费后才失败。
 */
import type { VideoProvider } from "../types";
import {
  LUMA_DURATIONS,
  NATIVE_VIDEO_TIMEOUT_MS,
} from "@/lib/minimax-settings";
import { assertSafeUrlLiteral } from "@/lib/url-guard";
import { nearestVideoDuration } from "@/services/generation/video-segmenter";
import { fetchWithError, trimUrl } from "./base";
import { submitNativeVideo } from "./native-submit";
import { pollUntilDone, type PollStep } from "./poll";

const DEFAULT_BASE_URL = "https://api.lumalabs.ai";
const ROOT = "/dream-machine/v1";

/** 允许填写带 /dream-machine/v1 的完整地址。 */
export const lumaUrl = (baseUrl: string | undefined, path: string) => {
  const base = trimUrl(baseUrl?.trim() || DEFAULT_BASE_URL);
  return `${base.endsWith(ROOT) ? base : base + ROOT}${path}`;
};

function keyframe(url: string) {
  try {
    if (!/^https?:\/\//i.test(url)) throw new Error();
    assertSafeUrlLiteral(url);
  } catch {
    throw new Error(
      "Luma 不支持本地图片，图片需要公网能访问的地址。请先配置对象存储，再重新生成图片。"
    );
  }
  return { type: "image", url };
}

export const lumaVideo: VideoProvider = {
  async generateVideo(options, config, requestOptions) {
    const signal = requestOptions?.signal;
    if (!config.apiKey) throw new Error("请先填写 Luma API Key");
    const headers = {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    };
    let taskId = options.resumeTaskId?.trim();
    if (!taskId) {
      if (!options.imageUrl) throw new Error("请先选择一张起画图。");
      const resolution = options.resolution ?? "720p";
      const response = await submitNativeVideo(
        lumaUrl(config.baseUrl, "/generations"),
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: config.model || "ray-2",
            prompt: [
              options.identityPrompt?.trim(),
              options.prompt?.trim() || "gentle camera movement",
            ]
              .filter(Boolean)
              .join("\n"),
            keyframes: {
              frame0: keyframe(options.imageUrl),
              ...(options.lastFrameImage && {
                frame1: keyframe(options.lastFrameImage),
              }),
            },
            duration: `${nearestVideoDuration(options.duration, LUMA_DURATIONS)}s`,
            // 最低档是 540p。
            resolution: resolution === "480p" ? "540p" : resolution,
            ...(options.aspectRatio && { aspect_ratio: options.aspectRatio }),
          }),
          signal,
        },
        "Luma"
      );
      const data = (await response.json()) as { id?: string };
      if (!data.id)
        throw new Error("Luma 视频提交后未取得任务编号，结果需核对");
      taskId = data.id;
    }
    await options.onTaskSubmitted?.(taskId);

    const step = async (): Promise<PollStep<string>> => {
      const response = await fetchWithError(
        lumaUrl(config.baseUrl, `/generations/${encodeURIComponent(taskId!)}`),
        { headers, signal },
        "Luma 视频任务查询失败"
      );
      const data = (await response.json()) as {
        state?: string;
        failure_reason?: string | null;
        assets?: { video?: string | null } | null;
      };
      if (data.state === "failed")
        return {
          failed: true,
          reason: `Luma 视频任务已结束（failed）${(data.failure_reason ?? "").slice(0, 200)}`,
        };
      if (data.state !== "completed") return { pending: true };
      if (!data.assets?.video)
        throw new Error("Luma 视频已完成但未取得下载地址，结果需核对");
      return { done: true, result: data.assets.video };
    };
    return pollUntilDone(step, {
      intervalMs: 5_000,
      timeoutMs: NATIVE_VIDEO_TIMEOUT_MS,
      timeoutLabel: "Luma 视频生成",
      signal,
    });
  },
};
