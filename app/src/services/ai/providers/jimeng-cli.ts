import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  jimengCliAccessIssue,
  jimengVideoInputIssue,
  JIMENG_VIDEO_MODELS,
  JIMENG_VIDEO_TIMEOUT_MS,
} from "@/lib/jimeng-cli-settings";
import { safeFetch } from "@/lib/url-guard";
import { createLogger } from "@/lib/logger";
import { uploadFile } from "@/services/storage";
import type { AIServiceConfig, VideoGenerationOptions } from "@/types";
import { throwIfAborted } from "../abort";
import type { ProviderRequestOptions, VideoProvider } from "../types";
import { requestSignal } from "./async-video-transport";
import { runJimengCommand } from "./jimeng-cli-command";
import { pollUntilDone } from "./poll";

type Task = { threadId: string; runId: string; teamId: string };
const MAX_VIDEO_BYTES = 128 * 1024 * 1024;
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const log = createLogger("services:ai:jimeng-cli");

function identifier(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function encodeTask(task: Task): string {
  return `jm1.${Buffer.from(JSON.stringify(task)).toString("base64url")}`;
}

function decodeTask(value: string): Task {
  try {
    if (!value.startsWith("jm1.") || value.length > 1024) throw new Error();
    const task: Task = JSON.parse(
      Buffer.from(value.slice(4), "base64url").toString()
    );
    if (
      !identifier(task.threadId) ||
      !identifier(task.runId) ||
      !/^\d{1,30}$/.test(task.teamId)
    )
      throw new Error();
    return task;
  } catch {
    throw new Error("即梦原任务编号无效，请先人工核对，勿重新提交。");
  }
}

async function imageFile(
  value: string,
  filename: string,
  signal?: AbortSignal
) {
  let bytes: Buffer;
  let extension: string;
  if (value.startsWith("data:")) {
    const match =
      /^data:image\/(png|jpeg|webp);base64,([a-zA-Z0-9+/=\r\n]+)$/.exec(value);
    if (!match || match[2].length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4)
      throw new Error("即梦参考图须为20 MiB以内的PNG、JPEG或WebP图片。");
    bytes = Buffer.from(match[2], "base64");
    extension = match[1] === "jpeg" ? "jpg" : match[1];
  } else {
    // 不把用户URL直接交给CLI拉取，沿用项目DNS与重定向校验，阻断内网访问。
    if (!value.startsWith("https://"))
      throw new Error("即梦参考图必须为HTTPS图片或已授权的私有图片。");
    const response = await safeFetch(value, {
      signal: requestSignal(signal, 30_000),
    });
    if (
      !response.ok ||
      !/^image\/(png|jpeg|webp)(?:;|$)/i.test(
        response.headers.get("content-type") || ""
      )
    ) {
      await response.body?.cancel();
      throw new Error("即梦参考图下载失败，请核对图片权限。");
    }
    const type = response.headers
      .get("content-type")!
      .split(";")[0]
      .toLowerCase();
    extension = type === "image/jpeg" ? "jpg" : type.slice("image/".length);
    if (Number(response.headers.get("content-length")) > MAX_IMAGE_BYTES) {
      await response.body?.cancel();
      throw new Error("即梦参考图超过20 MiB。");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error("即梦参考图内容为空。");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const item = await reader.read();
        if (item.done) break;
        size += item.value.byteLength;
        if (size > MAX_IMAGE_BYTES) throw new Error("即梦参考图超过20 MiB。");
        chunks.push(item.value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    bytes = Buffer.concat(chunks, size);
  }
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES)
    throw new Error("即梦参考图内容为空或超过20 MiB。");
  const path = `${filename}.${extension}`;
  await writeFile(path, bytes, { mode: 0o600 });
  return path;
}

async function validateOutput(filename: string) {
  const info = await stat(filename);
  if (!info.isFile() || info.size < 12 || info.size > MAX_VIDEO_BYTES)
    throw new Error("即梦视频大小无效或超过128 MiB。");
  const bytes = await readFile(filename);
  if (bytes.toString("ascii", 4, 8) !== "ftyp")
    throw new Error("即梦结果缺少有效MP4文件头。");
  return bytes;
}

export async function generateJimengVideoToFile(
  options: VideoGenerationOptions,
  config: AIServiceConfig,
  filename: string,
  requestOptions?: ProviderRequestOptions
): Promise<void> {
  const access = jimengCliAccessIssue(config.configOwnerId);
  if (access) throw new Error(access);
  const signal = requestOptions?.signal;
  throwIfAborted(signal);
  // 直出CLI只有普通参考图槽，不承诺首帧或尾帧。已有任务续查无需重取素材。
  if (!options.resumeTaskId) {
    if (options.imageUrl || options.lastFrameImage)
      throw new Error("即梦直出通道不支持固定首尾帧，请改用资产参考图模式。");
    const issue = jimengVideoInputIssue({
      model: config.model,
      duration: options.duration ?? 5,
      images: options.referenceImages?.length ?? 0,
      resolution: options.resolution,
    });
    if (issue) throw new Error(issue);
    const limit =
      JIMENG_VIDEO_MODELS[config.model as keyof typeof JIMENG_VIDEO_MODELS]
        .maxPrompt;
    if (!options.prompt?.trim() || options.prompt.length > limit)
      throw new Error(`即梦提示词不能为空且不能超过${limit}字。`);
  }
  let task: Task | undefined = options.resumeTaskId
    ? decodeTask(options.resumeTaskId)
    : undefined;
  const temp = await mkdtemp(join(tmpdir(), "jimeng-video-"));
  try {
    const status = await runJimengCommand(["status", "-j"], { signal });
    if (status.data.logged_in !== true)
      throw new Error("请先由管理员完成即梦CLI登录授权。");
    if (!task) {
      const refs = options.referenceImages ?? [];
      const images: string[] = [];
      for (const [index, value] of refs.entries()) {
        const path = await imageFile(
          value,
          join(temp, `reference-${index}`),
          signal
        );
        images.push(path);
      }
      const args = [
        "generate-video",
        "--no-canvas",
        "--team-id",
        "0",
        "--model",
        config.model,
        "--prompt",
        options.prompt!,
        "--duration",
        String(options.duration ?? 5),
        "--resolution",
        options.resolution || "720p",
        "--ratio",
        options.aspectRatio || "16:9",
        "--generate-audio=false",
        "--wait",
        "1",
        "-j",
      ];
      for (const image of images) args.push("--image", image);
      if (options.seed !== undefined) args.push("--seed", String(options.seed));
      let result;
      try {
        result = await runJimengCommand(args, { signal, timeoutMs: 120_000 });
      } catch {
        throw new Error(
          "即梦提交结果需核对；未取得任务ID，请先核对即梦任务与账单，勿重复提交。"
        );
      }
      if (!identifier(result.data.thread_id) || !identifier(result.data.run_id))
        throw new Error("即梦提交结果需核对；未取得完整任务ID，勿重复提交。");
      task = {
        threadId: result.data.thread_id,
        runId: result.data.run_id,
        teamId: "0",
      };
    }
    const taskId = encodeTask(task);
    log.info("即梦原任务已接受/续查", { taskId, model: config.model });
    try {
      try {
        await options.onTaskSubmitted?.(taskId);
      } catch {
        throw new Error("即梦原任务编号保存失败，请核对服务日志中的任务回执。");
      }
      const submitted = task;
      await pollUntilDone(
        async () => {
          const result = await runJimengCommand(
            [
              "query-result",
              "--no-canvas",
              "--thread-id",
              submitted.threadId,
              "--run-id",
              submitted.runId,
              "--team-id",
              submitted.teamId,
              "--wait",
              "30",
              "--out",
              filename,
              "-j",
            ],
            { signal, timeoutMs: 60_000 }
          );
          const state = String(result.data.status || "").toLowerCase();
          if (
            ["failed", "error", "canceled", "cancelled", "expired"].includes(
              state
            )
          )
            throw new Error(`视频任务已结束（${state}）`);
          if (
            result.data.completed === true ||
            ["completed", "succeeded", "success", "done"].includes(state)
          ) {
            await validateOutput(filename);
            return { done: true, result: undefined };
          }
          if (
            [
              "pending",
              "queued",
              "running",
              "processing",
              "in_progress",
            ].includes(state)
          )
            return { pending: true };
          throw new Error("即梦视频任务状态未知。");
        },
        {
          signal,
          timeoutMs: options.timeoutMs || JIMENG_VIDEO_TIMEOUT_MS,
          timeoutLabel: "即梦视频",
          intervalMs: 3000,
        }
      );
    } catch (error) {
      // 已核实的业务终态允许画板结束任务；传输/下载/持久化错误仍保留未知。
      if (
        error instanceof Error &&
        "code" in error &&
        error.code === "GENERATION_FAILED"
      )
        throw new Error("即梦视频任务已结束（failed）");
      throw new Error(
        "即梦原任务结果待核对，请继续查询原任务，勿重复提交；任务回执保留于服务日志。"
      );
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export const jimengCliVideo: VideoProvider = {
  async generateVideo(options, config, requestOptions) {
    if (!options.storageContext?.userId)
      throw new Error("即梦视频缺少当前用户的存储归属。");
    const dir = await mkdtemp(join(tmpdir(), "jimeng-output-"));
    try {
      const path = join(dir, "video.mp4");
      await generateJimengVideoToFile(options, config, path, requestOptions);
      return await uploadFile(await validateOutput(path), {
        ...options.storageContext,
        fileName: "jimeng_video.mp4",
        fileType: "video",
        contentType: "video/mp4",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};
