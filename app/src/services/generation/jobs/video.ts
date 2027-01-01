import {
  museInputIssue,
  MUSE_ASSISTANT_VIDEO_TIMEOUT_MS,
  MuseTerminalFailure,
} from "@/lib/muse2api-settings";
import { getVideoTierCosts } from "@/lib/system-config";
import { getUserVideoConfig, getUserLLMConfig } from "@/lib/ai-config";
import { contentSafetyMiddleware } from "@/lib/content-safety";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { probeMediaDurationFromUrl } from "@/services/video-synthesis";
import { uploadFileFromUrl, isStorageConfigured } from "@/services/storage";
import { chargeCredits } from "@/lib/credits";
import { buildVideoScenePrompt } from "@/lib/prompts";
import {
  directVideoScene,
  generateSceneVideoSegmented,
  estimateVideoCost,
  resolveFinalVideoCost,
  planVideoSegments,
  clampSceneDuration,
} from "@/services/generation";
import type { VideoDirection } from "@/services/generation";
import { SegmentedVideoError } from "@/services/generation/segmented-video";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { buildPreviousEpisodeRecap } from "@/lib/series";
import { loadSeriesMemoryDigest } from "@/lib/series-memory";
import { isTrimExemptShot } from "@/lib/shot-timing";

import { createLogger } from "@/lib/logger";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
import {
  legacySceneHasFrozenAssets,
  lockLegacySceneWriter,
} from "@/services/assets/legacy-guard";
import {
  assetVideoInputIsCurrent,
  generatePrivateShotVideo,
  lockAssetVideoInput,
  recordPrivateShotVideo,
  resolveAssetVideoInput,
  resolveAssetVideoModel,
} from "@/services/assets/shot-video";
import {
  storyboardVideoInputs,
  type StoryboardVideoInput,
} from "@/lib/video-storyboard";
const log = createLogger("api:generate:video");

/**
 * 分段生成兜底超时上限（秒）。分段最多 6 段，每段生成可达数分钟；自托管 Node
 * 进程该值仅作声明式兜底（fire-and-forget 后台任务不受平台超时约束），从原
 * 300s 提到 1800s，覆盖最坏情况（6 段 × ~5min）。
 */
export const maxDuration = 1800;

/**
 * 视频导演增强结果：导演产出 + 项目风格 + prompt 重建闭包。
 *
 * buildPrompt(hasLastFrame) 依据用户实际选择的尾帧构建指令。
 * 可选导演仅补缺失动作；自动辅助尾帧须有独立终态审核后才能恢复。
 */
interface DirectedVideoResult {
  /** 导演产出（含 variationType / endFrameDesc，供尾帧裁决） */
  direction: VideoDirection;
  /** 项目风格（镜内尾帧生成用来保持画风一致） */
  style?: string | null;
  /**
   * 用最终裁决的 hasLastFrame 重建并过内容安全的 finalPrompt。
   * 不安全时返回 null（调用方沿用客户端 prompt）。
   */
  buildPrompt: (hasLastFrame: boolean) => Promise<string | null>;
}

/**
 * 生成时视频导演增强：LLM 导演一次「运动 + 镜内变化幅度」（Deliverable 2 + 包 B）。
 *
 * 有 sceneId + projectId 时：查分镜（全镜头字段 + actionBeat）、项目（风格 +
 * 系列前情提要）、相邻镜（order±1，仅 description+actionBeat）、出场角色
 * （name + description 作身份锚），调 directVideoScene 导演一次「运动」，返回
 * direction + prompt 重建闭包（buildPrompt 由主流程在尾帧裁决后回调）。
 *
 * 重建后的 prompt 含 LLM 输出（actionBeat）必须过内容安全；不安全或链路任一步
 * 失败（无 LLM 配置 / 导演 null / 查库异常）→ 返回 null，调用方沿用客户端已
 * 安全校验过的 prompt（不改 202/task/billing 流程）。
 *
 * @returns DirectedVideoResult；返回 null 表示应沿用客户端 prompt 且不生成镜内尾帧。
 */
async function buildDirectedVideoPrompt(params: {
  userId: string;
  projectId?: string;
  sceneId?: string;
  duration: number;
  llmConfigId?: string;
  authoredPrompt: string;
}): Promise<DirectedVideoResult | null> {
  const { userId, projectId, sceneId, duration } = params;
  if (!projectId || !sceneId) return null;

  try {
    const scene = await prisma.scene.findUnique({
      where: { id: sceneId },
      select: {
        order: true,
        description: true,
        actionBeat: true,
        shotType: true,
        cameraAngle: true,
        cameraMovement: true,
        lighting: true,
        emotion: true,
        beatType: true,
        duration: true,
        dialogue: true,
        selectedCharacterId: true,
        selectedCharacterIds: true,
      },
    });
    if (!scene || !scene.description?.trim()) return null;

    // 项目风格 + 系列信息（跨集前情提要的来源）
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        style: true,
        seriesId: true,
        episodeNumber: true,
        title: true,
      },
    });

    // 相邻镜（order±1，仅取 description + actionBeat 供承接/铺垫）
    const [prevScene, nextScene] = await Promise.all([
      prisma.scene.findFirst({
        where: { projectId, order: scene.order - 1 },
        select: { description: true, actionBeat: true },
      }),
      prisma.scene.findFirst({
        where: { projectId, order: scene.order + 1 },
        select: { description: true, actionBeat: true },
      }),
    ]);

    // 出场角色（name + description 作身份锚，≤200 字，仅供理解不复述）
    const characterIds =
      scene.selectedCharacterIds && scene.selectedCharacterIds.length > 0
        ? scene.selectedCharacterIds
        : scene.selectedCharacterId
          ? [scene.selectedCharacterId]
          : [];
    const dbCharacters =
      characterIds.length > 0
        ? await prisma.character.findMany({
            where: { id: { in: characterIds } },
            select: { name: true, description: true },
          })
        : [];
    const characters = dbCharacters.map((c) => ({
      name: c.name,
      identity: (c.description ?? "").slice(0, 200),
    }));

    // 跨集记忆（仅续集）：优先故事圣经 digest（stage 'scene'：角色状态 + 上一集
    // 结尾钩 + 既定场景/道具），圣经为空的老系列回落旧「上一集前情提要」。
    const seriesRecap =
      (await loadSeriesMemoryDigest(projectId, "scene")) ??
      (await deriveVideoSeriesRecap(project));

    const llmConfig = await getUserLLMConfig(userId, params.llmConfigId);
    const direction = await directVideoScene(
      {
        scene: {
          description: scene.description,
          actionBeat: scene.actionBeat,
          shotType: scene.shotType,
          cameraAngle: scene.cameraAngle,
          cameraMovement: scene.cameraMovement,
          lighting: scene.lighting,
          emotion: scene.emotion,
          duration: scene.duration,
          dialogue: scene.dialogue,
        },
        authoredPrompt: params.authoredPrompt,
        characters,
        prevScene: prevScene ?? null,
        nextScene: nextScene ?? null,
        style: project?.style,
        seriesRecap,
      },
      llmConfig
    );
    if (!direction) return null;

    // description 收窄为非空字符串（上方已校验），供闭包引用不丢类型
    const sceneDescription = scene.description;

    // prompt 重建闭包：延迟到尾帧裁决后由主流程回调，用最终 hasLastFrame 重建。
    const buildPrompt = async (
      hasLastFrame: boolean
    ): Promise<string | null> => {
      // 已确认提示词是制作意图真源，不能被可选导演重写成另一个动作。
      // 无调用方提示词才从已有动作优先构建；首尾帧补充只约束实际已传入的帧。
      const finalPrompt = params.authoredPrompt.trim()
        ? params.authoredPrompt +
          (hasLastFrame
            ? ". End on the supplied final frame while completing the described action; do not restart the action."
            : "")
        : buildVideoScenePrompt({
            description: sceneDescription,
            actionBeat: scene.actionBeat?.trim() || direction.actionBeat,
            style: project?.style,
            shotType: scene.shotType,
            cameraAngle: scene.cameraAngle,
            cameraMovement:
              scene.cameraMovement?.trim() || direction.cameraMovement,
            lighting: scene.lighting,
            emotion: scene.emotion,
            beatType: scene.beatType,
            atmosphereOverride: direction.atmosphere,
            duration,
            hasLastFrame,
            // 有对白 + 景别看得清嘴 → lip flap 口型指令（批3）
            dialogue: scene.dialogue,
          });

      // 重建后的 prompt 含 LLM 输出（actionBeat），必须重新过内容安全
      const safety = await contentSafetyMiddleware(finalPrompt, "video");
      if (!safety.safe) return null;
      return safety.sanitizedText || finalPrompt;
    };

    return { direction, style: project?.style, buildPrompt };
  } catch (err) {
    log.warn("视频导演增强链路失败，沿用客户端 prompt", {
      sceneId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * 视频导演的跨集前情提要（对齐 drama-script 路由的 derivePreviousEpisodeRecap）：
 * 从上一集的 ShortDramaScript 或 Scene 结尾组装钩子。第 1 集/独立项目返回 null。
 */
async function deriveVideoSeriesRecap(
  project: {
    seriesId: string | null;
    episodeNumber: number | null;
    title: string | null;
  } | null
): Promise<string | null> {
  if (
    !project?.seriesId ||
    project.episodeNumber == null ||
    project.episodeNumber <= 1
  ) {
    return null;
  }

  const prev = await prisma.project.findFirst({
    where: {
      seriesId: project.seriesId,
      episodeNumber: { lt: project.episodeNumber },
    },
    orderBy: { episodeNumber: "desc" },
    select: { id: true, title: true, episodeNumber: true },
  });
  if (!prev) return null;

  const script = await prisma.shortDramaScript.findFirst({
    where: { projectId: prev.id },
    orderBy: { updatedAt: "desc" },
    select: { filmTitle: true, scriptDoc: true },
  });
  const doc = script?.scriptDoc as {
    logline?: unknown;
    scenes?: Array<{
      description: string;
      dialogue: string | null;
      narration: string | null;
    }>;
  } | null;
  if (doc?.scenes && doc.scenes.length > 0) {
    return buildPreviousEpisodeRecap({
      episodeNumber: prev.episodeNumber,
      title: script?.filmTitle ?? prev.title,
      logline: typeof doc.logline === "string" ? doc.logline : null,
      endingScenes: doc.scenes.slice(-2),
    });
  }

  const lastScenes = await prisma.scene.findMany({
    where: { projectId: prev.id },
    orderBy: { order: "desc" },
    take: 2,
    select: { description: true, dialogue: true, narration: true },
  });
  if (lastScenes.length === 0) return null;
  return buildPreviousEpisodeRecap({
    episodeNumber: prev.episodeNumber,
    title: prev.title,
    logline: null,
    endingScenes: [...lastScenes].reverse(),
  });
}

import {
  createGenerationJob,
  claimGenerationJob,
  assertGenerationOwnership,
  recordGenerationModel,
} from "./operation";
import {
  GenerationJobError,
  type InternalGenerationOptions,
  type GenerationSubmission,
} from "./types";

export interface VideoJobBody {
  imageUrl?: string;
  prompt?: string;
  duration?: number;
  aspectRatio?: "1:1" | "9:16" | "16:9";
  referenceImages?: string[];
  identityPrompt?: string;
  lastFrameImage?: string;
  projectId?: string;
  sceneId?: string;
  videoConfigId?: string;
  singleScene?: boolean;
  /** 作者确认换 Muse 账号继续，只对本次有效。 */
  allowAccountSwitch?: boolean;
  assetVideoInput?: StoryboardVideoInput;
}

export async function submitVideoJob(
  userId: string,
  rawBody: VideoJobBody,
  options: InternalGenerationOptions = {}
): Promise<GenerationSubmission> {
  const {
    imageUrl,
    prompt,
    duration: rawDuration = 5,
    aspectRatio,
    referenceImages,
    identityPrompt,
    lastFrameImage,
    projectId,
    sceneId,
    videoConfigId,
  } = rawBody;

  await assertGenerationOwnership(userId, projectId, sceneId);

  const mode = rawBody.assetVideoInput ?? "image-to-video";
  if (!storyboardVideoInputs.includes(mode))
    throw new GenerationJobError(400, { error: "视频画面来源无效" });
  const withoutStill = mode !== "image-to-video";
  const series = options.seriesVideo;
  const referenceOnly = series?.source === "references";
  if (
    series &&
    (!options.executionRunId ||
      !options.operationKey ||
      !sceneId ||
      !projectId ||
      !options.beforeUpstream ||
      withoutStill ||
      !!imageUrl === referenceOnly ||
      series.manifest.length !== referenceImages?.length ||
      (referenceOnly && series.manifest.length < 2))
  )
    throw new GenerationJobError(409, {
      error: "本镜资产与审核清单不一致，请重新检查。",
    });
  if (
    !withoutStill &&
    !referenceOnly &&
    (typeof imageUrl !== "string" || !imageUrl)
  ) {
    throw new GenerationJobError(400, { error: "Image URL is required" });
  }
  if (referenceImages !== undefined && !Array.isArray(referenceImages))
    throw new GenerationJobError(400, { error: "参考图必须是数组" });
  const isPrivateAssetUrl = (url: unknown) =>
    typeof url === "string" && /\/api\/asset-(renders|media)\//.test(url);
  const privateFrame = /^\/api\/asset-renders\/[A-Za-z0-9_-]+\/content$/.test(
    imageUrl ?? ""
  );
  const anyPrivateInput = [
    imageUrl,
    lastFrameImage,
    ...(referenceImages ?? []),
  ].some(isPrivateAssetUrl);
  if (
    (anyPrivateInput || withoutStill) &&
    ((!privateFrame && !withoutStill) ||
      (withoutStill && imageUrl !== undefined) ||
      !projectId ||
      !sceneId ||
      lastFrameImage ||
      referenceImages?.length)
  )
    throw new GenerationJobError(409, {
      error: "请在视频创作中选择本镜画面来源，并使用作品中已匹配的资产。",
    });
  const assetInput =
    (privateFrame || withoutStill) && sceneId && projectId
      ? await resolveAssetVideoInput(
          userId,
          projectId,
          sceneId,
          imageUrl,
          prisma,
          mode
        )
      : null;
  if (
    !assetInput &&
    sceneId &&
    (await legacySceneHasFrozenAssets(userId, sceneId))
  )
    throw new GenerationJobError(409, {
      error: "此镜头已绑定资产，请按当前绑定生成分镜图，再用它生成视频。",
    });

  // duration 现接受整数 1–60 秒：系统按模型能力自动分段（超过单段时长拆成 N 段
  // 无缝拼接）。越界/非数值一律钳到 [1,60]，杜绝非法值直达规划器/计费/DB。
  const duration = clampSceneDuration(assetInput?.duration ?? rawDuration);

  // 内容安全检查（如果有提示词）
  const requestedPrompt = [prompt, assetInput?.statePrompt]
    .filter(Boolean)
    .join("\n");
  let safePrompt = requestedPrompt;
  if (requestedPrompt) {
    const safetyCheck = await contentSafetyMiddleware(requestedPrompt, "video");
    if (!safetyCheck.safe) {
      throw new GenerationJobError(400, {
        error: "内容不符合安全规范",
        reason: safetyCheck.reason,
        blockedKeywords: safetyCheck.blockedKeywords,
      });
    }
    safePrompt = safetyCheck.sanitizedText || requestedPrompt;
  }

  // 身份前缀（角色 DNA，视频人物一致性锚）同样过内容安全：
  // 可净化则用净化文本；不可净化时降级丢弃（视频仍可生成，仅损失一致性），
  // 不用 400 阻断——否则存量角色描述含边缘词会让原本能跑的生成突然失败。
  let safeIdentityPrompt: string | undefined;
  if (typeof identityPrompt === "string" && identityPrompt.trim()) {
    const identityCheck = await contentSafetyMiddleware(
      identityPrompt,
      "video"
    );
    if (identityCheck.safe) {
      safeIdentityPrompt = identityCheck.sanitizedText || identityPrompt;
    } else {
      log.warn("identityPrompt 未通过内容安全，已丢弃", {
        reason: identityCheck.reason,
      });
    }
  }

  // 尾帧图（首尾帧衔接，通常=下一分镜图片）：仅接受非空字符串
  const safeLastFrame =
    typeof lastFrameImage === "string" && lastFrameImage
      ? lastFrameImage
      : undefined;

  // 提前取视频配置：分段数与计费都取决于模型能力（Veo 无视时长固定 ~8s、
  // runway/fal 接受档位），必须先知道 protocol 才能规划分段与估算成本。
  // 生成主体仍在后台 run() 里执行，此处仅用于「计费 + 分段规划」的前置决策。
  const videoConfig = await getUserVideoConfig(userId, videoConfigId);
  if (videoConfig?.protocol === "jimeng-cli")
    throw new GenerationJobError(409, {
      error: "即梦视频请在视频画板生成；此入口尚未接入原任务续查。",
    });
  if (
    series &&
    (videoConfig?.protocol !== "muse2api" ||
      !safeIdentityPrompt ||
      safeIdentityPrompt !== identityPrompt ||
      series.manifest.some(
        (ref, index) =>
          ref.slot !== index + (referenceOnly ? 1 : 2) ||
          !safeIdentityPrompt?.includes("[图" + ref.slot + "]")
      ))
  )
    throw new GenerationJobError(409, {
      error: "本镜模型或图号用途已变化，请核对参考素材。",
    });
  if (videoConfig?.protocol === "muse2api") {
    const images = assetInput
      ? assetInput.references.length +
        (assetInput.mode === "asset-references" ? 0 : 1)
      : Number(!!imageUrl) + (referenceImages?.length ?? 0);
    const issue = museInputIssue(
      assetInput?.duration ?? Number(rawDuration),
      images
    );
    if (issue) throw new GenerationJobError(409, { error: issue });
    if (options.nativeVoiceLines?.some((text) => !safePrompt.includes(text)))
      throw new GenerationJobError(409, {
        error: "原声台词未通过逐字核对，请检查分镜台词后再提交。",
      });
    if (safeLastFrame)
      throw new GenerationJobError(409, {
        error: "Muse 仅支持起画图，请取消指定结束画面。",
      });
  }
  const assetVideoConfig = assetInput
    ? resolveAssetVideoModel(videoConfig, aspectRatio, assetInput)
    : null;
  const capability = getVideoModelCapability(
    videoConfig?.protocol ?? "",
    assetVideoConfig?.model ?? videoConfig?.model
  );
  // 分段计划（决定段数与计费）；成本 = 各段档位成本之和（与客户端预览同源估算器）。
  // 这是「下单估算」：余额预检、task.cost、202 响应都用它，是告知用户的金额上限。
  // 实扣金额在生成成功后按真实交付时长重算（见 run() 内 chargedCost）。
  const plan = planVideoSegments(duration, capability);
  if (assetInput && duration > capability.nativeClipSeconds)
    throw new GenerationJobError(409, {
      error: `当前资产首帧模型单次最长 ${capability.nativeClipSeconds} 秒，请缩短本镜或拆成多个镜头。`,
    });
  // 档位单价走系统配置（后台可调）；估算与实扣共用同一份，避免中途改价对不上
  const videoTierCosts = await getVideoTierCosts();
  const estimatedCost = estimateVideoCost(duration, capability, videoTierCosts);

  // 检查积分
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { credits: true },
  });

  if (!user || user.credits < estimatedCost) {
    throw new GenerationJobError(400, {
      error: "Insufficient credits",
      required: estimatedCost,
      current: user?.credits ?? 0,
    });
  }

  // IDOR 防护：校验 sceneId 归属当前用户（security-cost P0-1）
  if (sceneId) {
    const ownsScene = await prisma.scene.findFirst({
      where: { id: sceneId, project: { userId } },
      select: { id: true },
    });
    if (!ownsScene) {
      throw new GenerationJobError(404, { error: "Scene not found" });
    }
  }

  // 创建生成任务记录（input.userId 供轮询端点做归属校验，同 script/parse 模式）
  // 尾帧只取用户显式选择；没有独立终态审核时不生成导演辅助尾帧。
  const job = {
    data: {
      type: "VIDEO_GENERATE",
      status: "PROCESSING",
      input: {
        userId,
        imageUrl:
          series && imageUrl?.startsWith("data:") ? undefined : imageUrl,
        prompt,
        duration,
        aspectRatio,
        // 只保存来源与版本，私有道具和上镜尾帧的字节仅在本次调用的内存中流转。
        ...(series ? { seriesVideo: series } : { referenceImages }),
        videoConfigId,
        ...(assetInput && assetVideoConfig
          ? {
              assetVideo: {
                sourceRevisionId: assetInput.sourceRevisionId,
                bindingId: assetInput.bindingId,
                bindingHash: assetInput.bindingHash,
                mode: assetInput.mode,
                firstFrameId: assetInput.still?.renderId ?? null,
                firstFrameHash: assetInput.still?.outputHash ?? null,
                previousVideoId: assetInput.lineage[0]?.renderId ?? null,
                previousVideoHash: assetInput.lineage[0]?.outputHash ?? null,
                model: assetVideoConfig.model,
              },
            }
          : {}),
        // 排障留痕：尾帧衔接与身份前缀是否生效（identityPrompt ≤200 字）
        lastFrameImage: safeLastFrame ?? null,
        identityPrompt: safeIdentityPrompt ?? null,
        // 尾帧来源：client=用户显式选择 / null=无
        tailFrameSource: safeLastFrame ? "client" : null,
        ...(options.nativeVoiceLines?.length && { nativeVoice: true }),
      },
      projectId,
      sceneId,
      cost: estimatedCost,
    },
  } satisfies { data: Prisma.GenerationTaskUncheckedCreateInput };
  const singleScene =
    projectId &&
    sceneId &&
    !options.operationKey &&
    !options.onTaskCreated &&
    !options.executionRunId &&
    (!!assetInput || rawBody.singleScene === true)
      ? { projectId, sceneId }
      : null;
  const task = singleScene
    ? await prisma.$transaction(async (tx) => {
        if (assetInput)
          await lockAssetVideoInput(
            tx,
            singleScene.projectId,
            singleScene.sceneId,
            assetInput
          );
        else await lockLegacySceneWriter(tx, singleScene.sceneId);
        if (
          assetInput &&
          !(await assetVideoInputIsCurrent(
            userId,
            singleScene.projectId,
            singleScene.sceneId,
            assetInput,
            tx
          ))
        )
          throw new GenerationJobError(409, {
            error: "分镜或资产绑定已更新，请重新确认分镜首帧。",
          });
        const changed = await tx.scene.updateMany({
          where: {
            id: singleScene.sceneId,
            projectId: singleScene.projectId,
            videoStatus: { not: "PROCESSING" },
            ...(assetInput
              ? {
                  imageUrl: assetInput.imageUrl,
                  videoUrl: assetInput.previousVideoUrl,
                }
              : {}),
          },
          data: { videoStatus: "PROCESSING" },
        });
        if (!changed.count)
          throw new GenerationJobError(409, {
            error: "本镜已有视频生成任务，请等待完成后再试。",
          });
        return createGenerationJob(job, userId, options, tx);
      })
    : await createGenerationJob(job, userId, options);

  // 异步化（2026-07-04）：生成主体 fire-and-forget 后台执行，POST 立即
  // 返回 taskId，客户端轮询 GET /api/generate/tasks/[taskId] 取结果。
  // 视频是最长的同步等待（可达数分钟），异步化后不再受平台超时约束、
  // 页面刷新也不丢任务。扣费语义不变：成功后事务内扣费。
  const run = async () => {
    if (
      !(await claimGenerationJob(
        task.id,
        !!options.operationKey,
        options.executionRunId
      ))
    )
      return;
    let upstreamStarted = false;
    let assetShotStarted = !!singleScene && !!assetInput;
    let producedVideoUrl: string | undefined;
    try {
      await recordGenerationModel(task.id, assetVideoConfig ?? videoConfig);
      if (projectId && sceneId && assetInput && !singleScene) {
        await prisma.$transaction(async (tx) => {
          await lockAssetVideoInput(tx, projectId, sceneId, assetInput);
          if (
            !(await assetVideoInputIsCurrent(
              userId,
              projectId,
              sceneId,
              assetInput,
              tx
            ))
          )
            throw new Error("分镜或资产绑定已更新，请重新确认分镜首帧。");
          const changed = await tx.scene.updateMany({
            where: {
              id: sceneId,
              projectId,
              videoStatus: { not: "PROCESSING" },
              videoUrl: assetInput.previousVideoUrl,
            },
            data: { videoStatus: "PROCESSING" },
          });
          if (!changed.count)
            throw new Error("本镜已有视频生成任务，请等待完成后再试。");
        });
        assetShotStarted = true;
      } else if (projectId && sceneId && !singleScene) {
        const changed = await prisma.scene.updateMany({
          where: {
            id: sceneId,
            projectId,
            ...(options.expectedVideoUrl !== undefined
              ? { videoUrl: options.expectedVideoUrl }
              : {}),
          },
          data: { videoStatus: "PROCESSING" },
        });
        if (!changed.count)
          throw new Error("分镜视频已改变，请重新确认执行计划");
      }
      if (
        singleScene &&
        assetInput &&
        !(await assetVideoInputIsCurrent(
          userId,
          singleScene.projectId,
          singleScene.sceneId,
          assetInput
        ))
      )
        throw new Error("分镜或资产绑定已更新，请重新确认分镜首帧。");
      // LLM 导演增强（Deliverable 2 + 镜内首尾帧分解 · 包 B）：服务端导演一次
      // 「运动 + 镜内变化幅度」，拿到 direction（含 variationType/endFrameDesc）与
      // prompt 重建闭包。任一步失败/无导演返回 null，沿用客户端 safePrompt。
      const directed =
        assetInput || series
          ? null
          : await buildDirectedVideoPrompt({
              userId,
              projectId,
              sceneId,
              duration,
              llmConfigId: options.llmConfigId,
              authoredPrompt: safePrompt,
            });

      // 导演终态尚无独立语义核对，不自动生成/提交辅助尾帧。
      // 用户显式选择的尾帧仍按原先优先级使用，作者动作原文保持不变。
      const effectiveLastFrame = safeLastFrame;
      const tailFrameSource = safeLastFrame ? "client" : null;
      const hasLastFrame = !!effectiveLastFrame;

      // 用最终裁决的 hasLastFrame 重建 prompt（闭包内做内容安全）；重建失败/不安全
      // 或无导演 → 沿用客户端已安全校验过的 safePrompt。
      const enhancedPrompt = directed
        ? await directed.buildPrompt(hasLastFrame)
        : null;
      const finalPrompt = enhancedPrompt ?? safePrompt;

      // 剪辑裁剪豁免决策（批2）：拉本镜 emotion/actionBeat/cameraMovement 做启发式，
      // 高潮/动作/长镜豁免裁剪（保完整动作弧线），常规镜裁到叙事目标恢复快节奏。
      // 同时记录 cameraMovement 来源遥测（director/db/derived），供后续验证解析层
      // 13 值枚举实际到达频率（video-prompt.ts 断言「几乎恒为 null」，此处仅测不修）。
      let exemptFromTrim = false;
      if (sceneId) {
        try {
          const sceneMeta = await prisma.scene.findUnique({
            where: { id: sceneId },
            select: {
              emotion: true,
              actionBeat: true,
              cameraMovement: true,
              // 强信号：解析层落库的高潮/节拍标记，优先于情绪启发式判豁免
              isClimax: true,
              beatType: true,
            },
          });
          const effectiveActionBeat =
            sceneMeta?.actionBeat?.trim() ||
            directed?.direction.actionBeat ||
            null;
          exemptFromTrim = isTrimExemptShot({
            emotion: sceneMeta?.emotion ?? null,
            actionBeat: effectiveActionBeat,
            targetDuration: duration,
            isClimax: sceneMeta?.isClimax ?? null,
            beatType: sceneMeta?.beatType ?? null,
          });
          // 既有作者运镜优先于导演补缺，与实际构建顺序一致。
          const cameraMovementSource = sceneMeta?.cameraMovement
            ? "db"
            : directed?.direction.cameraMovement
              ? "director"
              : "derived";
          log.info("视频剪辑遥测", {
            sceneId,
            exemptFromTrim,
            cameraMovementSource,
            cameraMovement:
              sceneMeta?.cameraMovement ??
              directed?.direction.cameraMovement ??
              null,
          });
        } catch (metaErr) {
          log.warn("裁剪豁免元数据拉取失败，默认不豁免（裁剪）", {
            sceneId,
            error: metaErr instanceof Error ? metaErr.message : metaErr,
          });
        }
      }

      log.info("视频 prompt 路径", {
        sceneId,
        path: enhancedPrompt ? "enhanced" : "client_fallback",
        tailFrameSource,
        segments: plan.segments.length,
      });

      // 分段生成编排：时长 ≤ 单段能力时退化为一次生成（零回归/或按需裁剪到叙事
      // 目标）；超过时按 plan 拆成 N 段链式衔接（末帧→下段首帧）+ ffmpeg 拼接成单
      // 条视频。多段路径与单段裁剪路径内部已走 storage 门面落自有存储
      // （isSelfHosted=true）；单段透传路径返回 provider 临时 URL（下方转存）。
      await options.beforeUpstream?.();
      upstreamStarted = true;
      const upstreamVideoTasks: Array<{
        taskId: string;
        segmentIndex: number;
      }> = [];
      const onTaskSubmitted = async (taskId: string, segmentIndex: number) => {
        upstreamVideoTasks.push({ taskId, segmentIndex });
        const current = await prisma.generationTask.findUniqueOrThrow({
          where: { id: task.id },
          select: { input: true },
        });
        await prisma.generationTask.update({
          where: { id: task.id },
          data: {
            input: {
              ...(current.input as Prisma.JsonObject),
              upstreamVideoTasks,
            },
          },
        });
      };
      const privateVideo =
        assetInput && assetVideoConfig
          ? await generatePrivateShotVideo({
              userId,
              projectId,
              allowAccountSwitch: rawBody.allowAccountSwitch === true,
              image: assetInput.still ?? undefined,
              previousVideo: assetInput.lineage[0],
              references: assetInput.references,
              config: assetVideoConfig,
              prompt: finalPrompt,
              duration,
              aspectRatio,
              trim: true,
              onTaskSubmitted: (taskId) => onTaskSubmitted(taskId, 0),
            })
          : null;
      const segResult = privateVideo
        ? {
            videoUrl: "",
            isSelfHosted: true,
            measuredDurationSeconds: privateVideo.duration,
            segments: [],
          }
        : await generateSceneVideoSegmented({
            ...(options.executionRunId && videoConfig?.protocol === "muse2api"
              ? { timeoutMs: MUSE_ASSISTANT_VIDEO_TIMEOUT_MS }
              : {}),
            beforeSegment: options.beforeUpstream,
            onTaskSubmitted,
            imageUrl: imageUrl ?? "",
            requestedSeconds: duration,
            capability,
            prompts: [finalPrompt],
            aspectRatio,
            referenceImages,
            identityPrompt: safeIdentityPrompt,
            lastFrameImage: effectiveLastFrame,
            config: videoConfig ?? undefined,
            allowAccountSwitch: rawBody.allowAccountSwitch === true,
            userId,
            projectId,
            sceneId,
            // Muse 按整档合成对白。硬裁到更短的分镜估时会截断尾句，保留实测原片。
            exemptFromTrim:
              exemptFromTrim ||
              (videoConfig?.protocol === "muse2api" &&
                !!options.nativeVoiceLines?.length),
          });
      const rawVideoUrl = segResult.videoUrl;
      producedVideoUrl = rawVideoUrl;

      // 转存到自有存储（R2 或本地盘），落库自有 URL —— 与图片生成路径一致。
      // 关键修复：provider（flow2api）返回的是内部受限域名的临时签名 URL
      // （如 https://flow-content.google/...?Expires=...）：服务器出口能下载，
      // 但用户浏览器无法解析该域名 → 预览 <video> 加载超时「视频看不了」，且
      // URL 带过期时间，过期后彻底失效。转存后浏览器用自有 URL 加载，稳定可播。
      // 转存失败降级沿用原始 URL（至少服务端导出仍可用），不阻塞生成。
      // 多段路径与单段裁剪路径的 videoUrl 已是自有存储 URL（isSelfHosted），无需再转存。
      let videoUrl = rawVideoUrl;
      if (!segResult.isSelfHosted && isStorageConfigured()) {
        try {
          videoUrl = await uploadFileFromUrl(rawVideoUrl, {
            fileName: `scene_${sceneId || "unknown"}_${Date.now()}.mp4`,
            contentType: "video/mp4",
            fileType: "video",
            userId,
            projectId,
          });
          log.info("Video saved to storage:", videoUrl);
        } catch (uploadError) {
          log.error("视频转存存储失败，降级沿用外部 URL:", uploadError);
        }
      }

      // 回写 Scene.duration（批2 剪辑节奏回归）：优先用 orchestrator 返回的
      // measuredDurationSeconds——单段裁剪路径下这是「裁到叙事目标后的实测时长」
      // （1–4s 快切，非 provider 原始 5–8s），多段路径是拼接后总时长。二者都是
      // 「成片真实长度」，预览计时/导出时轴据此对齐。豁免/透传路径无 measured 时
      // 回落自有 URL 探测（高潮/动作镜保完整时长）。
      let resolvedDuration = duration;
      if (
        segResult.measuredDurationSeconds &&
        segResult.measuredDurationSeconds > 0
      ) {
        resolvedDuration = Math.max(
          1,
          Math.round(segResult.measuredDurationSeconds)
        );
      } else {
        try {
          const probed = await probeMediaDurationFromUrl(videoUrl);
          if (probed > 0) {
            resolvedDuration = Math.max(1, Math.round(probed));
          }
        } catch (probeErr) {
          log.warn("视频真实时长探测失败，回退请求时长", {
            duration,
            error: probeErr instanceof Error ? probeErr.message : probeErr,
          });
        }
      }

      // 按真实交付时长重算实扣金额（计费与交付对齐）：裁剪路径会把成片裁到叙事
      // 目标（resolvedDuration < duration），此前仍按下单估算扣费＝多收。改为按
      // 实际时长重算，并用 resolveFinalVideoCost 封顶到下单估算——实测时长若反向
      // 偏大（provider 超时长/拼接略长），也绝不超过事前告知用户的金额。
      const actualCost = estimateVideoCost(
        resolvedDuration,
        capability,
        videoTierCosts
      );
      const chargedCost = resolveFinalVideoCost(estimatedCost, actualCost);
      if (chargedCost !== estimatedCost) {
        log.info("视频计费按实际交付时长下调", {
          sceneId,
          taskId: task.id,
          requestedDuration: duration,
          resolvedDuration,
          estimatedCost,
          chargedCost,
        });
      }

      // R1：将「任务完成 + 场景更新 + 扣费」包进同一事务，保证原子性。
      // chargeCredits 内部会在事务里再次校验余额并记录积分流水，
      // 余额不足会抛错并自动回滚 task/scene 的本次写入。
      // R2：扣费时机为「生成成功后」，失败路径（catch）下用户从未被扣，无需退款。
      await prisma.$transaction(async (tx) => {
        let conflict = false;
        if (
          privateVideo &&
          assetInput &&
          assetVideoConfig &&
          projectId &&
          sceneId
        ) {
          await lockAssetVideoInput(tx, projectId, sceneId, assetInput);
          if (
            !(await assetVideoInputIsCurrent(
              userId,
              projectId,
              sceneId,
              assetInput,
              tx
            ))
          )
            throw new Error(
              "生成期间分镜或资产绑定有变更，请按当前版本重新生成。"
            );
          videoUrl = await recordPrivateShotVideo(tx, {
            taskId: task.id,
            userId,
            sceneId,
            source: assetInput,
            protocol: assetVideoConfig.protocol,
            model: assetVideoConfig.model,
            prompt: finalPrompt,
            duration,
            aspectRatio,
            media: privateVideo.media,
            firstFrameHash: privateVideo.firstFrameHash,
          });
          const changed = await tx.scene.updateMany({
            where: {
              id: sceneId,
              projectId,
              imageUrl: assetInput.imageUrl,
              videoStatus: "PROCESSING",
              videoUrl: assetInput.previousVideoUrl,
            },
            data: {
              videoUrl,
              videoStatus: "COMPLETED",
            },
          });
          if (!changed.count) throw new Error("分镜视频状态已变化，请重试。");
        } else if (projectId && sceneId) {
          await lockLegacySceneWriter(tx, sceneId);
          const frozen = await legacySceneHasFrozenAssets(userId, sceneId, tx);
          const changed = frozen
            ? { count: 0 }
            : await tx.scene.updateMany({
                where: {
                  id: sceneId,
                  projectId,
                  ...(options.expectedVideoUrl !== undefined
                    ? { videoUrl: options.expectedVideoUrl }
                    : {}),
                },
                data: {
                  videoUrl,
                  videoStatus: "COMPLETED",
                  duration: resolvedDuration,
                },
              });
          conflict = changed.count === 0;
        }
        // 更新任务状态
        await tx.generationTask.update({
          where: { id: task.id },
          data: {
            status: "COMPLETED",
            cost: chargedCost,
            // output 即轮询端点透传给客户端的 result，保持与原同步响应同形；
            // 附带 duration（真实回写值）与 segments 元数据（分段排障留痕）
            output: {
              videoUrl,
              // cost 保持原义（客户端读它显示本次消耗）＝实扣金额；
              // estimatedCost/chargedCost 显式留痕，供对账区分「告知值 vs 实扣值」。
              cost: chargedCost,
              estimatedCost,
              chargedCost,
              ...(options.expectedVideoUrl !== undefined
                ? { conflict, applied: !conflict }
                : {}),
              duration: resolvedDuration,
              // 展开成纯字面量：Prisma 的 InputJsonValue 不接受带命名接口的
              // 数组（缺少 index signature），映射一次即可满足。
              segments: privateVideo
                ? [{ url: videoUrl, seconds: resolvedDuration }]
                : segResult.segments.map((s) => ({
                    url: s.url,
                    seconds: s.seconds,
                  })),
            },
            completedAt: new Date(),
          },
        });

        // 扣减积分（事务内扣费+记流水+余额校验）
        await chargeCredits(tx, {
          userId,
          amount: chargedCost,
          type: "GENERATE_VIDEO",
          source: "generate:video",
          sourceId: task.id,
          note: sceneId
            ? `场景 ${sceneId} 视频生成（成片 ${resolvedDuration}s）`
            : `视频生成（成片 ${resolvedDuration}s）`,
        });
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";

      // 部分失败留痕：多段链式生成中途失败时，已完成段真实烧掉了 provider
      // 配额但成片不存在。把这些段落到 task.output 供运维对账 / 手工续跑，
      // 否则任务只剩一个 FAILED 状态、已消耗的额度无从追溯。
      // 计费语义不变：失败路径依旧不扣费。
      const segmentedError =
        error instanceof SegmentedVideoError ? error : null;
      const partialOutput: Prisma.InputJsonValue | undefined = segmentedError
        ? {
            partialSegments: segmentedError.completedSegments.map((s) => ({
              url: s.url,
              seconds: s.seconds,
            })),
            error: errorMessage,
            failedSegmentIndex: segmentedError.failedSegmentIndex,
            totalSegments: segmentedError.totalSegments,
          }
        : undefined;
      if (segmentedError) {
        log.warn("视频分段部分失败，已完成段落留痕", {
          sceneId,
          taskId: task.id,
          completedSegments: segmentedError.completedSegments.length,
          failedSegmentIndex: segmentedError.failedSegmentIndex,
          totalSegments: segmentedError.totalSegments,
        });
      }

      // 更新任务状态为失败（后台任务不再向 HTTP 层抛错，落库供轮询读取）
      await prisma.generationTask.update({
        where: { id: task.id },
        data: {
          status: "FAILED",
          error: errorMessage,
          ...(partialOutput ? { output: partialOutput } : {}),
          ...(options.executionRunId &&
          upstreamStarted &&
          !(error instanceof MuseTerminalFailure)
            ? {
                output: {
                  unknown: true,
                  ...(partialOutput && typeof partialOutput === "object"
                    ? partialOutput
                    : {}),
                  ...(producedVideoUrl ? { videoUrl: producedVideoUrl } : {}),
                },
              }
            : {}),
          completedAt: new Date(),
        },
      });

      // 如果有场景ID，更新场景状态
      if (projectId && sceneId && (!assetInput || assetShotStarted)) {
        await prisma.$transaction(async (tx) => {
          await lockLegacySceneWriter(tx, sceneId);
          if (
            !assetInput &&
            (await legacySceneHasFrozenAssets(userId, sceneId, tx))
          )
            return;
          await tx.scene.updateMany({
            where: {
              id: sceneId,
              projectId,
              ...(assetInput
                ? {
                    videoStatus: "PROCESSING",
                    videoUrl: assetInput.previousVideoUrl,
                  }
                : options.expectedVideoUrl !== undefined
                  ? { videoUrl: options.expectedVideoUrl }
                  : {}),
            },
            data: { videoStatus: "FAILED" },
          });
        });
      }

      log.error("Video generation task failed:", error);
    }
  };

  // 进并发闸执行：超出全局上限时排队，避免 N 用户齐发批量把单进程连接池
  // 打爆（稳定性 P0）。POST 仍立即 202 返回，run 在后台排队/执行。
  if (options.awaitCompletion)
    await runWithGenerationSlot(`video:${task.id}`, run);
  else
    void runWithGenerationSlot(`video:${task.id}`, run).catch((err) =>
      log.error("Video task runner crashed:", err)
    );

  return { taskId: task.id, cost: estimatedCost };
}
