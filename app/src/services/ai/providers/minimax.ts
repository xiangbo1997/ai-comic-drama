/**
 * MiniMax 官方视频接口。
 *
 * Hailuo 系列走 v1：提交、查询、用文件编号换下载地址。
 * H3 系列走 v2：查询结果直接带地址。
 * v1 的业务错误放在 HTTP 200 的 base_resp 里，需要单独判断。
 */
import type { VideoProvider } from "../types";
import {
  MINIMAX_DEFAULT_MODEL,
  MINIMAX_VIDEO_MODELS,
  NATIVE_VIDEO_TIMEOUT_MS,
} from "@/lib/minimax-settings";
import { nearestVideoDuration } from "@/services/generation/video-segmenter";
import { fetchWithError, trimUrl } from "./base";
import { submitNativeVideo } from "./native-submit";
import { pollUntilDone, type PollStep } from "./poll";

const DEFAULT_BASE_URL = "https://api.minimax.io";
const V1_PROMPT_LIMIT = 2000;
const RATE_LIMITED = 1002;
const ERRORS: Record<number, string> = {
  [RATE_LIMITED]: "请求过快，请稍后重试（HTTP 429）",
  1004: "密钥无效，请在模型设置中核对（HTTP 401）",
  1008: "账户余额不足，请充值后重试（HTTP 402）",
  1026: "内容未通过平台审核，请修改提示词或图片（HTTP 422）",
  1027: "生成内容未通过平台审核，请修改提示词或图片（HTTP 422）",
  2013: "请求参数不被接受（HTTP 400）",
  2049: "密钥无效，请在模型设置中核对（HTTP 401）",
};

/** 允许填写带 /v1 或 /v2 的地址。 */
export const minimaxUrl = (baseUrl: string | undefined, path: string) =>
  `${trimUrl(baseUrl?.trim() || DEFAULT_BASE_URL).replace(/\/v[12]$/i, "")}${path}`;

type BaseResponse = {
  base_resp?: { status_code?: number; status_msg?: string };
};

export function minimaxError(data: BaseResponse): string | null {
  const code = data.base_resp?.status_code;
  if (!code) return null;
  const detail = ERRORS[code] ?? (data.base_resp?.status_msg || "未知错误");
  return `${detail.slice(0, 200)}，业务码 ${code}`;
}

export const minimaxVideo: VideoProvider = {
  async generateVideo(options, config, requestOptions) {
    const signal = requestOptions?.signal;
    if (!config.apiKey) throw new Error("请先填写 MiniMax API Key");
    const modelId = config.model || MINIMAX_DEFAULT_MODEL;
    const model = MINIMAX_VIDEO_MODELS[modelId];
    if (!model) throw new Error(`请选择 MiniMax 支持的视频模型：${modelId}`);
    const headers = {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
    };
    let taskId = options.resumeTaskId?.trim();
    if (!taskId) {
      if (!options.imageUrl) throw new Error("请先选择一张起画图。");
      const prompt = [
        options.identityPrompt?.trim(),
        options.prompt?.trim() || "gentle camera movement",
      ]
        .filter(Boolean)
        .join("\n");
      if (model.api === "v1" && prompt.length > V1_PROMPT_LIMIT)
        throw new Error(
          `当前 MiniMax 模型不支持超过 ${V1_PROMPT_LIMIT} 字的提示词，本次为 ${prompt.length} 字，请精简。`
        );
      const duration = nearestVideoDuration(options.duration, model.durations);
      const lastFrame = model.lastFrame ? options.lastFrameImage : undefined;
      // 1080P 在 v1 只支持 6 秒，其余时长用 768P。
      const resolution =
        options.resolution === "1080p" && (model.api === "v2" || duration === 6)
          ? "1080P"
          : "768P";
      const image = (url: string, role: string) => ({
        type: "image_url",
        image_url: { url },
        role,
      });
      const body =
        model.api === "v1"
          ? {
              model: modelId,
              prompt,
              first_frame_image: options.imageUrl,
              ...(lastFrame && { last_frame_image: lastFrame }),
              duration,
              resolution,
            }
          : {
              model: modelId,
              content: [
                { type: "text", text: prompt },
                image(options.imageUrl, "first_frame"),
                ...(lastFrame ? [image(lastFrame, "last_frame")] : []),
              ],
              duration,
              resolution,
            };
      const response = await submitNativeVideo(
        minimaxUrl(config.baseUrl, `/${model.api}/video_generation`),
        { method: "POST", headers, body: JSON.stringify(body), signal },
        "MiniMax"
      );
      const data = (await response.json()) as BaseResponse & {
        task_id?: string;
      };
      const issue = minimaxError(data);
      if (issue) throw new Error(`MiniMax 视频提交失败：${issue}`);
      if (!data.task_id)
        throw new Error("MiniMax 视频提交后未取得任务编号，结果需核对");
      taskId = String(data.task_id);
    }
    await options.onTaskSubmitted?.(taskId);
    const id = encodeURIComponent(taskId);
    const read = async <T>(path: string) =>
      (await (
        await fetchWithError(
          minimaxUrl(config.baseUrl, path),
          { headers, signal },
          "MiniMax 视频任务查询失败"
        )
      ).json()) as T & BaseResponse;

    const stepV1 = async (): Promise<PollStep<string>> => {
      const data = await read<{ status?: string; file_id?: string }>(
        `/v1/query/video_generation?task_id=${id}`
      );
      // 查询被限流不代表任务失败，等下一轮再查。
      if (data.base_resp?.status_code === RATE_LIMITED)
        return { pending: true };
      const status = String(data.status ?? "").toLowerCase();
      if (status === "fail")
        return {
          failed: true,
          reason: `MiniMax 视频任务已结束（failed）${minimaxError(data) ?? ""}`,
        };
      const issue = minimaxError(data);
      if (issue) throw new Error(`MiniMax 视频任务查询失败：${issue}`);
      if (status !== "success") return { pending: true };
      if (!data.file_id)
        throw new Error("MiniMax 视频已完成但缺少文件编号，结果需核对");
      const file = await read<{ file?: { download_url?: string } }>(
        `/v1/files/retrieve?file_id=${encodeURIComponent(data.file_id)}`
      );
      if (file.base_resp?.status_code === RATE_LIMITED)
        return { pending: true };
      const url = file.file?.download_url;
      if (!url)
        throw new Error("MiniMax 视频已完成但未取得下载地址，结果需核对");
      return { done: true, result: url };
    };
    const stepV2 = async (): Promise<PollStep<string>> => {
      const data = await read<{
        task?: {
          status?: string;
          content?: { url?: string };
          error?: { message?: string } | string;
        };
      }>(`/v2/query/video_generation/${id}`);
      if (data.base_resp?.status_code === RATE_LIMITED)
        return { pending: true };
      const issue = minimaxError(data);
      if (issue) throw new Error(`MiniMax 视频任务查询失败：${issue}`);
      const task = data.task;
      if (task?.status === "failed" || task?.status === "cancelled") {
        const detail =
          typeof task.error === "string" ? task.error : task.error?.message;
        return {
          failed: true,
          reason: `MiniMax 视频任务已结束（${task.status}）${(detail ?? "").slice(0, 200)}`,
        };
      }
      if (task?.status !== "succeeded") return { pending: true };
      if (!task.content?.url)
        throw new Error("MiniMax 视频已完成但未取得下载地址，结果需核对");
      return { done: true, result: task.content.url };
    };
    return pollUntilDone(model.api === "v1" ? stepV1 : stepV2, {
      intervalMs: 10_000,
      timeoutMs: NATIVE_VIDEO_TIMEOUT_MS,
      timeoutLabel: "MiniMax 视频生成",
      signal,
    });
  },
};
