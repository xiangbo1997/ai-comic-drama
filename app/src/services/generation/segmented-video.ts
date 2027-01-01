/**
 * 分段视频生成编排器
 *
 * 把一个「时长超过模型单段能力」的分镜拆成 N 段依次生成，链式衔接（第 k 段末帧
 * = 第 k+1 段首帧图），最后 ffmpeg 拼接成单条视频。时长 ≤ 单段能力时严格退化为
 * 「一次生成、原样返回」——零回归。
 *
 * 衔接链：
 *   段1：imageUrl = 分镜图（若仅 1 段且传了尾帧 → FL 首尾帧，同现有行为）
 *   段k>1：imageUrl = 段k-1 末帧（下载视频 → extractLastFrame → 上传得 URL）
 *   末段：若开了 videoLinkNext 尾帧 且 模型支持 FL → 传 lastFrameImage，
 *         让整条链最终落在下一分镜的开场图上（跨镜无缝）。
 *
 * 存储/SSRF 合规：段视频与末帧一律走 storage 门面（uploadFile/uploadFileFromUrl）；
 * 下载 provider 返回的临时视频 URL 用 SSRF-safe 的 safeDownload（钉 IP）。
 */

import { generateVideo } from "@/services/ai";
import { uploadFile } from "@/services/storage";
import { safeDownload } from "@/lib/url-guard";
import {
  extractLastFrame,
  concatVideos,
  getMediaDuration,
  trimVideoToDuration,
} from "@/services/video-synthesis";
import type { VideoModelCapability } from "@/services/ai/video-capabilities";
import { planVideoSegments, clampSceneDuration } from "./video-segmenter";
import type { VideoSegmentPlanItem } from "./video-segmenter";
import type { AIServiceConfig } from "@/types";
import { createLogger } from "@/lib/logger";
import { writeFile, unlink, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import os from "os";
import { usesAsyncVideoApi } from "@/lib/async-video-settings";
import { absolutizeUrl } from "@/services/video-synthesis/ffmpeg-run";

const log = createLogger("services:generation:segmented-video");

/** 分段生成入参 */
export interface SegmentedVideoArgs {
  /** 新执行器逐段核对租约/停止/预算；旧调用不传时保持原行为。 */
  beforeSegment?: () => Promise<void>;
  timeoutMs?: number;
  /** 作者确认过这次可以换 Muse 账号。 */
  allowAccountSwitch?: boolean;
  onTaskSubmitted?: (taskId: string, segmentIndex: number) => Promise<void>;
  /** 分镜首帧图 URL（第 1 段的 image_url） */
  imageUrl: string;
  /** 用户设定的分镜时长（秒，1–60），据此规划分段 */
  requestedSeconds: number;
  /** 模型能力（决定分段策略） */
  capability: VideoModelCapability;
  /**
   * 每段 prompt：若只给 1 个，则所有段复用之，且第 k>1 段自动追加连贯性子句。
   * 逐段导演节拍留给后续 workstream，签名先设计为 string[]。
   */
  prompts: string[];
  /** 画幅（透传 provider 路由横/竖屏） */
  aspectRatio?: "1:1" | "9:16" | "16:9";
  /** 角色参考图（R2V 路由；仅第 1 段用） */
  referenceImages?: string[];
  /** 身份前缀（视频人物一致性锚，逐段透传） */
  identityPrompt?: string;
  /** identity seed（逐段透传，保持人物一致） */
  seed?: number;
  /**
   * 尾帧图（videoLinkNext 命中下一分镜开场图）：仅在「末段」且模型支持 FL 时下发，
   * 让整条链最终落在下一分镜开场图上。
   */
  lastFrameImage?: string;
  /** 视频生成配置 */
  config?: AIServiceConfig;
  /** 上传归属（storage 路径与审计用） */
  userId: string;
  projectId?: string;
  sceneId?: string;
  /**
   * 剪辑节奏回归（批2）：单段路径下，把 provider 返回的片段裁到 requestedSeconds
   * 的叙事目标时长（保头砍尾），恢复漫剧 1–4s 快切节奏。true 时豁免裁剪（高潮/
   * 动作镜的显式保留）。缺省 false，单段与多段均按叙事目标裁剪。
   * 首尾帧插值保留整链末帧锚点，不裁掉其终态；输出仍报告真实素材时长。
   */
  exemptFromTrim?: boolean;
}

/** 分段生成结果 */
export interface SegmentedVideoResult {
  /** 最终（拼接后 / 裁剪后）视频的自有存储 URL */
  videoUrl: string;
  /**
   * 最终视频（裁剪/拼接后）的实测时长（秒）；探测失败为 undefined。
   * 单段裁剪路径下即裁剪后时长（叙事目标），route 据此回写 Scene.duration
   * 恢复快节奏；未裁剪时为 provider 原始实测时长。
   */
  measuredDurationSeconds?: number;
  /**
   * 裁剪前 provider 返回的原始实测时长（秒）；多段为全部已生成原片的实测总长。
   * 保留原始值供排障（对比目标 vs provider 实出），不用于回写。
   */
  rawMeasuredDurationSeconds?: number;
  /**
   * videoUrl 是否已是自有存储 URL（多段拼接、或单段裁剪路径均为 true）。
   * route 据此跳过重复的 uploadFileFromUrl 转存（片段已落自有存储）。
   * false=provider 临时 URL（单段透传路径），route 需转存。
   */
  isSelfHosted: boolean;
  /** 各段元数据（排障 / GenerationTask.output 留痕） */
  segments: SegmentMeta[];
}

/** 单段元数据（排障 / 部分失败留痕） */
export interface SegmentMeta {
  url: string;
  /** 原片URL的实测长度（探测未知时仍保留旧规划估值）。 */
  seconds: number;
  /** 实际保留并参与拼接的长度；裁剪时记录，不能改写原片URL的长度。 */
  retainedSeconds?: number;
}

/**
 * 分段视频「部分失败」错误。
 *
 * 多段链式生成中第 N 段失败时，前 N-1 段已经真实消耗了 provider 配额并落了
 * 自有存储；若只抛裸 Error，这些片段在 GenerationTask 里毫无痕迹，运维无法
 * 对账已烧掉的额度、也无从手工续跑。故把已完成段的元数据挂在错误上，由
 * route 的 catch 落到 task.output.partialSegments。
 *
 * 不改变计费语义：失败仍然不扣费，本类仅承载排障信息。
 */
export class SegmentedVideoError extends Error {
  readonly completedSegments: SegmentMeta[];
  /** 失败发生在第几段（0 起） */
  readonly failedSegmentIndex: number;
  /** 计划总段数 */
  readonly totalSegments: number;

  constructor(
    message: string,
    params: {
      completedSegments: SegmentMeta[];
      failedSegmentIndex: number;
      totalSegments: number;
      cause?: unknown;
    }
  ) {
    super(message, { cause: params.cause });
    this.name = "SegmentedVideoError";
    this.completedSegments = params.completedSegments;
    this.failedSegmentIndex = params.failedSegmentIndex;
    this.totalSegments = params.totalSegments;
  }
}

/** 连贯性子句（k>1 段复用同一 prompt 时追加，提示模型从当前帧顺滑续接） */
const CONTINUATION_CLAUSE =
  "Continue the motion seamlessly from the current frame.";

/**
 * 取第 index 段的 prompt：优先取对应下标；只有 1 个 prompt 时复用并对 k>1 追加连贯性子句。
 */
function resolveSegmentPrompt(prompts: string[], index: number): string {
  if (prompts.length === 0) return "";
  if (index < prompts.length) return prompts[index];
  // 复用第一个 prompt，k>1 段追加连贯性子句
  const base = prompts[0];
  return index === 0 ? base : `${base}. ${CONTINUATION_CLAUSE}`;
}

/**
 * 下载一段视频到本地临时文件并 ffprobe 时长（供总时长兜底与末帧提取共用 buffer）。
 * 返回 buffer 与实测秒数（探测失败为 0）。
 */
async function downloadSegment(
  url: string
): Promise<{ buffer: Buffer; seconds: number }> {
  const { buffer } = await safeDownload(absolutizeUrl(url));
  // 落临时文件 ffprobe（getMediaDuration 接受本地路径）
  const tmpDir = path.join(os.tmpdir(), "ai-comic-seg-probe");
  if (!existsSync(tmpDir)) {
    await mkdir(tmpDir, { recursive: true });
  }
  const tmpFile = path.join(
    tmpDir,
    `seg_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`
  );
  await writeFile(tmpFile, buffer);
  let seconds = 0;
  try {
    seconds = await getMediaDuration(tmpFile);
  } catch {
    seconds = 0;
  } finally {
    try {
      await unlink(tmpFile);
    } catch {
      // 忽略清理错误
    }
  }
  return { buffer, seconds };
}

/**
 * 把视频 Buffer 落临时文件后 ffprobe 时长（供裁剪后实测）。探测失败抛错由调用方兜底。
 */
async function measureBufferDuration(buffer: Buffer): Promise<number> {
  const tmpDir = path.join(os.tmpdir(), "ai-comic-seg-probe");
  if (!existsSync(tmpDir)) {
    await mkdir(tmpDir, { recursive: true });
  }
  const tmpFile = path.join(
    tmpDir,
    `trim_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`
  );
  await writeFile(tmpFile, buffer);
  try {
    return await getMediaDuration(tmpFile);
  } finally {
    try {
      await unlink(tmpFile);
    } catch {
      // 忽略清理错误
    }
  }
}

/**
 * 生成分镜视频（自动分段 + 链式衔接 + 拼接）。
 *
 * 单段路径（plan.segments.length===1）零改动透传：直接 generateVideo 返回其 URL，
 * 不做任何下载/拼接（与现有单段行为完全一致）。
 */
export async function generateSceneVideoSegmented(
  args: SegmentedVideoArgs
): Promise<SegmentedVideoResult> {
  const plan = planVideoSegments(args.requestedSeconds, args.capability);
  const total = plan.segments.length;
  const providerStoresResult =
    args.config?.protocol === "muse2api" ||
    args.config?.protocol === "jimeng-cli" ||
    usesAsyncVideoApi(args.config);

  // 生成单段（内部辅助）：按段序决定首帧图、是否下发 duration / 尾帧。
  const generateOneSegment = async (
    seg: VideoSegmentPlanItem,
    firstFrameUrl: string,
    isLast: boolean
  ): Promise<string> => {
    // 尾帧：仅「末段 + 模型支持 FL + 传了尾帧」时下发，让链末落在下一分镜开场图
    const lastFrameForSeg =
      isLast && args.capability.supportsFirstLastFrame
        ? args.lastFrameImage
        : undefined;
    await args.beforeSegment?.();
    return generateVideo({
      ...(args.timeoutMs && total === 1 ? { timeoutMs: args.timeoutMs } : {}),
      imageUrl: firstFrameUrl,
      prompt: resolveSegmentPrompt(args.prompts, seg.index),
      // 接受 duration 的模型下发档位；Veo 类为 undefined（不传，由 provider 忽略）
      duration:
        args.config?.protocol === "muse2api"
          ? args.requestedSeconds
          : seg.requestDuration,
      aspectRatio: args.aspectRatio,
      // 参考图仅第 1 段注入（R2V 路由）；后续段首帧已是上一段末帧，不再混入参考图
      referenceImages: seg.index === 0 ? args.referenceImages : undefined,
      identityPrompt: args.identityPrompt,
      seed: args.seed,
      lastFrameImage: lastFrameForSeg,
      config: args.config,
      allowAccountSwitch: args.allowAccountSwitch,
      storageContext: { userId: args.userId, projectId: args.projectId },
      onTaskSubmitted: args.onTaskSubmitted
        ? (taskId) => args.onTaskSubmitted!(taskId, seg.index)
        : undefined,
    });
  };

  // ── 单段：默认透传；开启裁剪时下载→裁到叙事目标→上传自有存储 ──
  if (total === 1) {
    const seg = plan.segments[0];
    // 单段仍可能命中 FL（传了尾帧且模型支持）——沿用现有单段+尾帧行为
    const url = await generateOneSegment(seg, args.imageUrl, true);

    // 裁剪目标 = 用户设定的叙事时长（shot-timing 算出，1–4s 快切）。
    // 豁免（高潮/动作镜）或 FL 首尾帧模式（整段插值不宜砍尾）时不裁剪。
    const isFirstLastFrame =
      args.capability.supportsFirstLastFrame && !!args.lastFrameImage;
    const target = clampSceneDuration(args.requestedSeconds);
    const shouldTrim = !args.exemptFromTrim && !isFirstLastFrame;

    if (!shouldTrim) {
      // 零回归透传（不下载、不裁剪、不上传）——URL 是 provider 临时地址，route 转存
      return {
        videoUrl: url,
        isSelfHosted: providerStoresResult,
        segments: [{ url, seconds: seg.targetSeconds }],
      };
    }

    // 裁剪路径：下载 provider 片段 → 实测原始时长 → 裁到目标 → 上传自有存储。
    // 任一步失败一律降级为「原样透传 provider URL」，绝不阻断视频生成。
    try {
      const { buffer, seconds: rawSeconds } = await downloadSegment(url);
      // provider 实出已 ≤ 目标（罕见）→ 无需裁剪，仍需转存到自有存储保持契约一致
      const needTrim = rawSeconds <= 0 || rawSeconds > target + 0.1;
      const finalBuffer = needTrim
        ? await trimVideoToDuration(buffer, target)
        : buffer;
      // 目标不等于实测：探测失败保留未知，让调用方重探，不伪造目标已兑现。
      let measured: number | undefined;
      try {
        const probed = await measureBufferDuration(finalBuffer);
        if (Number.isFinite(probed) && probed > 0) measured = probed;
      } catch {
        measured = undefined;
      }
      const trimmedUrl = await uploadFile(finalBuffer, {
        fileName: `scene_${args.sceneId ?? "unknown"}_trimmed_${Date.now()}.mp4`,
        contentType: "video/mp4",
        fileType: "video",
        userId: args.userId,
        projectId: args.projectId,
      });
      return {
        videoUrl: trimmedUrl,
        measuredDurationSeconds: measured,
        rawMeasuredDurationSeconds: rawSeconds > 0 ? rawSeconds : undefined,
        isSelfHosted: true,
        segments: [
          { url: trimmedUrl, seconds: Math.round(measured ?? target) },
        ],
      };
    } catch (err) {
      log.warn("单段裁剪失败，降级透传 provider 原片段", {
        sceneId: args.sceneId,
        target,
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        videoUrl: url,
        isSelfHosted: providerStoresResult,
        segments: [{ url, seconds: seg.targetSeconds }],
      };
    }
  }

  // ── 多段：链式生成 + 拼接 ──
  log.info("视频分段生成", {
    sceneId: args.sceneId,
    total,
    requested: args.requestedSeconds,
  });

  const buffers: Buffer[] = [];
  const segmentMeta: SegmentMeta[] = [];
  let nextFirstFrame = args.imageUrl;
  const narrativeTarget = clampSceneDuration(args.requestedSeconds);
  const trimChain =
    !args.exemptFromTrim &&
    !(args.capability.supportsFirstLastFrame && !!args.lastFrameImage);
  let retainedSeconds = 0;
  let rawTotalSeconds = 0;
  let rawDurationKnown = true;

  for (let i = 0; i < total; i += 1) {
    // 预算已实际用尽时不再提交后续付费段；正常路径每段都被限制在本段预算内。
    if (trimChain && narrativeTarget - retainedSeconds <= 0.04) break;
    const seg = plan.segments[i];
    const isLast = i === total - 1;

    try {
      // 生成该段 → 得到 provider 的（临时）视频 URL
      const rawUrl = await generateOneSegment(seg, nextFirstFrame, isLast);

      // 下载该段字节 + 实测时长（供拼接与总时长）
      let { buffer, seconds } = await downloadSegment(rawUrl);
      if (Number.isFinite(seconds) && seconds > 0) rawTotalSeconds += seconds;
      else rawDurationKnown = false;
      const meta: SegmentMeta = {
        url: rawUrl,
        seconds: seconds > 0 ? seconds : seg.targetSeconds,
      };
      segmentMeta.push(meta);
      if (trimChain) {
        // targetSeconds 是生成档位；最后一段只占用剩余叙事预算，不能拿档位作镜长。
        const budget = Math.min(
          seg.targetSeconds,
          narrativeTarget - retainedSeconds
        );
        if (
          !Number.isFinite(seconds) ||
          seconds <= 0 ||
          seconds > budget + 0.1
        ) {
          buffer = await trimVideoToDuration(buffer, budget);
          seconds = await measureBufferDuration(buffer);
          if (
            !Number.isFinite(seconds) ||
            seconds <= 0 ||
            seconds > budget + 0.1
          )
            throw new Error("裁剪后实际时长无法确认或超出叙事预算");
          meta.retainedSeconds = seconds;
        }
      }
      buffers.push(buffer);
      retainedSeconds += meta.retainedSeconds ?? meta.seconds;

      // 下一段从实际保留片段末帧承接，不能取已被剪掉的未来状态。
      if (!isLast && (!trimChain || narrativeTarget - retainedSeconds > 0.04)) {
        const frameBuffer = await extractLastFrame(buffer);
        nextFirstFrame = await uploadFile(frameBuffer, {
          fileName: `scene_${args.sceneId ?? "unknown"}_seg${i}_lastframe_${Date.now()}.jpg`,
          contentType: "image/jpeg",
          fileType: "image",
          userId: args.userId,
          projectId: args.projectId,
        });
      }
    } catch (err) {
      // 部分失败：前 i 段已真实消耗 provider 配额，把它们的元数据挂到错误上
      // 抛出，route 落到 task.output.partialSegments 供运维对账/手工续跑。
      const message = err instanceof Error ? err.message : String(err);
      log.error("分段视频生成中断", {
        sceneId: args.sceneId,
        failedSegmentIndex: i,
        totalSegments: total,
        completedSegments: segmentMeta.length,
        error: message,
      });
      throw new SegmentedVideoError(
        `分段视频第 ${i + 1}/${total} 段生成失败：${message}`,
        {
          completedSegments: segmentMeta,
          failedSegmentIndex: i,
          totalSegments: total,
          cause: err,
        }
      );
    }
  }

  // 拼接所有段 → 单条 MP4 → 上传自有存储
  const merged = await concatVideos(buffers);
  const videoUrl = await uploadFile(merged, {
    fileName: `scene_${args.sceneId ?? "unknown"}_merged_${Date.now()}.mp4`,
    contentType: "video/mp4",
    fileType: "video",
    userId: args.userId,
    projectId: args.projectId,
  });

  // 实测拼接后总时长（真实值优先于估算）：直接用手头的 merged buffer 落临时
  // 文件 ffprobe——不走 URL 下载（本地盘降级时 videoUrl 是相对路径，safeDownload
  // 必然失败；且刚上传完再下载纯属浪费）。
  let measuredDurationSeconds: number | undefined;
  const probeTmp = path.join(
    os.tmpdir(),
    "ai-comic-seg-probe",
    `merged_${Date.now()}_${Math.random().toString(36).slice(2)}.mp4`
  );
  try {
    await mkdir(path.dirname(probeTmp), { recursive: true });
    await writeFile(probeTmp, merged);
    const seconds = await getMediaDuration(probeTmp);
    if (Number.isFinite(seconds) && seconds > 0)
      measuredDurationSeconds = seconds;
  } catch (err) {
    log.warn("拼接视频总时长探测失败", {
      error: err instanceof Error ? err.message : String(err),
    });
  } finally {
    try {
      await unlink(probeTmp);
    } catch {
      // 忽略清理错误
    }
  }

  return {
    videoUrl,
    measuredDurationSeconds,
    rawMeasuredDurationSeconds: rawDurationKnown ? rawTotalSeconds : undefined,
    isSelfHosted: true,
    segments: segmentMeta,
  };
}
