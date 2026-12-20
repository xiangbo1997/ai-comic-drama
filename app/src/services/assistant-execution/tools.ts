import { seriesTailFrame } from "./series-tail";
import { seriesImageReferences, seriesVideoInputs } from "./series-continuity";
import {
  MUSE_VIDEO_MODEL,
  isMuseVideoModel,
  museInputIssue,
} from "@/lib/muse2api-settings";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import {
  getUserImageConfig,
  getUserVideoConfig,
  getUserLLMConfig,
} from "@/lib/ai-config";
import { getSystemConfigs, getVideoTierCosts } from "@/lib/system-config";
import { getImageProviderCapability } from "@/services/ai/provider-factory";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { supportsVisionReview } from "@/services/agents/vision-reviewer";
import { estimateVideoCost, clampSceneDuration } from "@/services/generation";
import { buildVideoScenePrompt } from "@/lib/prompts";
import { resolveStyleId } from "@/lib/prompts/style-packs";
import { submitImageJob } from "@/services/generation/jobs/image";
import { submitVideoJob } from "@/services/generation/jobs/video";
import {
  createGenerationJob,
  claimGenerationJob,
} from "@/services/generation/jobs/operation";
import { executeLocationTool } from "./tool-locations";
import { executeReviewTool } from "./tool-review";
import type {
  AssistantActionInput,
  AssistantActionResult,
  AssistantActionReconciliation,
  AssistantToolOptions,
} from "./tool-types";
export type {
  AssistantActionInput,
  AssistantActionResult,
  AssistantActionReconciliation,
} from "./tool-types";

async function assertSelectedConfigs(
  userId: string,
  options: AssistantToolOptions
) {
  for (const [configId, category] of [
    [options.imageConfigId, "IMAGE"],
    [
      options.renderMode === "motion" ? undefined : options.videoConfigId,
      "VIDEO",
    ],
    [options.llmConfigId, "LLM"],
  ] as const) {
    if (
      configId &&
      !(await prisma.userAIConfig.findFirst({
        where: {
          id: configId,
          userId,
          isEnabled: true,
          provider: { category, isActive: true },
        },
        select: { id: true },
      }))
    )
      throw new Error("所选模型配置不可用，请重新确认计划");
  }
}

export async function describeAssistantCapabilities(input: {
  userId: string;
  projectId: string;
  options: AssistantToolOptions;
}) {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { scenes: { select: { id: true, duration: true } } },
  });
  if (!project) throw new Error("当前作品不存在");
  await assertSelectedConfigs(input.userId, input.options);
  const [image, video, llm, prices, tiers] = await Promise.all([
    getUserImageConfig(input.userId, input.options.imageConfigId),
    input.options.renderMode === "motion"
      ? Promise.resolve(null)
      : getUserVideoConfig(input.userId, input.options.videoConfigId),
    getUserLLMConfig(input.userId, input.options.llmConfigId),
    getSystemConfigs(),
    input.options.renderMode === "motion"
      ? Promise.resolve({})
      : getVideoTierCosts(),
  ]);
  const imageCap = image
    ? getImageProviderCapability(image.protocol, image.model)
    : undefined;
  const videoCap = video
    ? getVideoModelCapability(video.protocol, video.model)
    : undefined;
  const models = {
    image: image?.model ?? "",
    video:
      video?.model || (video?.protocol === "muse2api" ? MUSE_VIDEO_MODEL : ""),
    llm: llm?.model ?? "",
  };
  const warnings: string[] = [];
  if (!image) warnings.push("尚未配置图像模型");
  if (!video && input.options.renderMode !== "motion")
    warnings.push("尚未配置视频模型");
  if (!llm || !supportsVisionReview(llm))
    warnings.push("当前文本模型不能执行视觉检查");
  return {
    models,
    warnings,
    imageReady: !!image,
    videoReady: !!video,
    ...(video?.protocol ? { videoProtocol: video.protocol } : {}),
    videoInputIssues: Object.fromEntries(
      project.scenes.map((scene) => [
        scene.id,
        video?.protocol === "muse2api"
          ? video.model?.trim() && !isMuseVideoModel(video.model)
            ? `Muse 视频模型请选择 ${MUSE_VIDEO_MODEL}（兼容 muse-video / muse-video-2）。`
            : museInputIssue(scene.duration, 1)
          : video?.protocol === "jimeng-cli"
            ? "即梦视频请在视频画板生成，此入口尚未接入原任务续查。"
            : null,
      ])
    ),
    supportsLastFrame: video?.protocol !== "muse2api",
    imageMaxCost: Math.max(
      prices.COST_IMAGE_NORMAL,
      prices.COST_IMAGE_WITH_REF
    ),
    locationCost: prices.COST_LOCATION_PLATE,
    videoCosts:
      input.options.renderMode === "motion"
        ? {}
        : Object.fromEntries(
            project.scenes.map((scene) => [
              scene.id,
              videoCap
                ? estimateVideoCost(
                    clampSceneDuration(scene.duration),
                    videoCap,
                    tiers
                  )
                : -1,
            ])
          ),
    canRepair: !!imageCap?.supportsReferenceImage,
    supportsCharacterReferences: !!imageCap?.supportsReferenceImage,
    canInspect: !!llm && supportsVisionReview(llm),
    canLink: !!videoCap?.supportsFirstLastFrame && !!llm,
    // 凭据只参与不可逆整体散列，不返回给浏览器或放入任务资料。
    configFingerprint: createHash("sha256")
      .update(
        JSON.stringify({
          image,
          video,
          llm,
          prices: {
            image: prices.COST_IMAGE_NORMAL,
            reference: prices.COST_IMAGE_WITH_REF,
            location: prices.COST_LOCATION_PLATE,
            tiers,
          },
        })
      )
      .digest("hex"),
  };
}

function actionResult(
  taskId: string,
  cost: number,
  raw: unknown
): AssistantActionResult {
  const output =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (typeof output.actualCost === "number")
    return { ...output, taskId } as unknown as AssistantActionResult;
  return {
    taskId,
    actualCost: typeof output.cost === "number" ? output.cost : cost,
    artifact: output,
    ...(output.conflict === true ? { requiresReview: true } : {}),
  };
}

export async function reconcileAssistantAction(
  input: Omit<AssistantActionInput, "onTaskCreated">,
  taskId?: string
): Promise<AssistantActionReconciliation> {
  const task = taskId
    ? await prisma.generationTask.findUnique({ where: { id: taskId } })
    : await prisma.generationTask.findFirst({
        where: {
          input: { path: ["operationKey"], equals: input.operationKey },
        },
      });
  if (!task) return { status: "not_started" };
  const metadata = task.input as Record<string, unknown>;
  if (
    metadata.userId !== input.userId ||
    metadata.executionRunId !== input.runId ||
    metadata.operationKey !== input.operationKey ||
    task.projectId !== input.projectId
  )
    return { status: "unknown", error: "执行任务归属不匹配" };
  const output = task.output as Record<string, unknown> | null;
  if (output?.unknown === true)
    return {
      status: "unknown",
      taskId: task.id,
      error: "上游执行结果尚未确认，请人工检查后重新规划",
    };
  if (task.status === "COMPLETED")
    return {
      status: "completed",
      taskId: task.id,
      result: actionResult(task.id, task.cost, task.output),
    };
  if (task.status === "FAILED")
    return {
      status: "failed",
      taskId: task.id,
      error: "生成未完成，请检查任务后重试",
    };
  if (task.status === "PENDING")
    return { status: "not_started", taskId: task.id };
  return { status: "processing", taskId: task.id };
}

async function awaitOwnTask(
  input: AssistantActionInput,
  taskId: string
): Promise<AssistantActionResult> {
  // 仅等待当前进程刚提交的持久任务；重启恢复交由runner按receipt核对，不再次发单。
  for (let poll = 0; poll < 2400; poll++) {
    const state = await reconcileAssistantAction(input, taskId);
    if (state.status === "completed" && state.result) return state.result;
    if (state.status === "failed" || state.status === "unknown")
      throw new Error(state.error);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("生成任务仍在执行，请稍后核对结果；系统不会自动重复提交");
}

export async function executeAssistantAction(
  input: AssistantActionInput
): Promise<AssistantActionResult> {
  if (
    input.options.renderMode === "motion" &&
    (input.kind === "video" || input.kind === "links")
  ) {
    throw new Error("动态漫画计划不生成视频或视频衔接，请重新查看计划");
  }
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId: input.userId },
    select: { id: true, style: true, aspectRatio: true },
  });
  if (!project) throw new Error("当前作品不存在");
  await assertSelectedConfigs(input.userId, input.options);
  const prior = await reconcileAssistantAction(input);
  if (prior.status === "completed" && prior.result) return prior.result;
  if (prior.status !== "not_started")
    throw new Error(prior.error ?? "已有任务正在执行，不能重复提交");
  const internal = {
    operationKey: input.operationKey,
    executionRunId: input.runId,
    maxCost: input.maxCost,
    disableRetries: true,
    llmConfigId: input.options.llmConfigId,
    onTaskCreated: input.onTaskCreated,
  };
  const aspectRatio =
    project.aspectRatio === "1:1" || project.aspectRatio === "16:9"
      ? project.aspectRatio
      : "9:16";
  if (
    input.kind === "image" ||
    input.kind === "repair" ||
    input.kind === "video"
  ) {
    const scene = await prisma.scene.findFirst({
      where: { id: input.targetId, projectId: input.projectId },
      include: {
        sceneCharacters: {
          where: { character: { userId: input.userId } },
          select: {
            dialogue: true,
            character: {
              select: {
                name: true,
                canonicalImageUrl: true,
                referenceImages: true,
              },
            },
          },
        },
      },
    });
    if (!scene) throw new Error("当前分镜不存在");
    if (input.kind === "video") {
      if (scene.videoUrl)
        return {
          actualCost: 0,
          artifact: { skipped: true, reason: "已有视频" },
        };
      if (!scene.imageUrl && !input.videoSource)
        throw new Error("该分镜尚无图片，无法生成视频");
      const model = await getUserVideoConfig(
        input.userId,
        input.options.videoConfigId
      );
      if (!model) throw new Error("请先配置视频模型");
      const muse = model.protocol === "muse2api";
      const source = input.videoSource;
      if (source && !muse)
        throw Error("分镜参考模式需要使用核对过的 Muse 模型。");
      const tail =
        source === "previous"
          ? await seriesTailFrame(input.userId, input.projectId, scene.id)
          : undefined;
      const video = source
        ? await seriesVideoInputs(input, scene.id, source, tail?.image)
        : undefined;
      if (video && video.key !== input.referenceKey)
        throw Error("分镜参考已更新，请重新检查。");
      // 原声和后期独立配音只选择一种，不能叠出两条相同对白。
      const lines = [scene.dialogue, scene.narration]
        .map((value) => value?.trim())
        .filter((value): value is string => !!value);
      const useNativeVoice = muse && !scene.audioUrl && lines.length > 0;
      const speaker = scene.sceneCharacters.find(
        ({ dialogue }) =>
          dialogue?.trim() && dialogue.trim() === scene.dialogue?.trim()
      )?.character.name;
      const next =
        scene.videoLinkNext && !muse
          ? await prisma.scene.findFirst({
              where: { projectId: input.projectId, order: { gt: scene.order } },
              orderBy: { order: "asc" },
              select: { imageUrl: true },
            })
          : null;
      const submission = await submitVideoJob(
        input.userId,
        {
          projectId: input.projectId,
          sceneId: scene.id,
          imageUrl: video ? video.first : scene.imageUrl!,
          ...(video && {
            referenceImages: video.images,
            identityPrompt: video.labels,
          }),
          prompt: buildVideoScenePrompt({
            ...(source === "references" && { referenceOnly: true }),
            dialogue: scene.dialogue,
            ...(useNativeVoice && {
              nativeVoice: { speaker, narration: scene.narration },
            }),
            ...(muse &&
              resolveStyleId(project.style) === "realistic" && {
                limitedAnimation: false,
              }),
            shotType: scene.shotType,
            cameraAngle: scene.cameraAngle,
            lighting: scene.lighting,
            emotion: scene.emotion,
            beatType: scene.beatType,
            description: scene.description.replace(/^【同镜续拍】/u, ""),
            style: project.style,
            duration: scene.duration,
            actionBeat: scene.actionBeat,
            cameraMovement: video?.cameraMovement ?? scene.cameraMovement,
            hasLastFrame: !!next?.imageUrl,
          }),
          duration: scene.duration,
          aspectRatio,
          videoConfigId: input.options.videoConfigId,
          lastFrameImage: next?.imageUrl ?? undefined,
        },
        {
          ...internal,
          // Muse 单槽排队可能超过普通后台任务等待上限。原任务结束再核算，避免误判未知。
          ...(muse && { awaitCompletion: true }),
          expectedVideoUrl: null,
          ...(video &&
            source && {
              seriesVideo: {
                source,
                manifest: video.manifest,
                referenceKey: video.key,
                ...(tail && {
                  previousId: tail.previousId,
                  videoHash: tail.videoHash,
                }),
              },
              beforeUpstream: async () => {
                await tail?.verify();
                const current = await seriesVideoInputs(
                  input,
                  scene.id,
                  source,
                  tail?.image
                );
                if (current.key !== video.key)
                  throw Error("参考素材在提交前发生变化，请重新审核。");
              },
            }),
          ...(useNativeVoice && { nativeVoiceLines: lines }),
        }
      );
      return awaitOwnTask(input, submission.taskId);
    }
    if (input.kind === "image" && scene.imageUrl)
      return { actualCost: 0, artifact: { skipped: true, reason: "已有图片" } };
    if (input.kind === "repair" && !scene.imageUrl)
      throw new Error("待修复分镜尚无图片");
    const imageConfig = await getUserImageConfig(
      input.userId,
      input.options.imageConfigId
    );
    if (!imageConfig) throw new Error("请先配置图像模型");
    const capability = getImageProviderCapability(
      imageConfig.protocol,
      imageConfig.model
    );
    if (input.kind === "repair" && !capability.supportsReferenceImage)
      throw new Error("当前图像模型不支持参考图修复");
    const anchor = input.anchorSceneId
      ? await prisma.scene.findFirst({
          where: { id: input.anchorSceneId, projectId: input.projectId },
          select: { imageUrl: true },
        })
      : null;
    const refs =
      input.kind === "repair"
        ? [scene.imageUrl!]
        : scene.sceneCharacters.flatMap(({ character }) =>
            character.canonicalImageUrl
              ? [character.canonicalImageUrl]
              : character.referenceImages.slice(0, 1)
          );
    const maxImages = capability.supportsMultipleReferences
      ? capability.maxReferenceImages
      : Number(capability.supportsReferenceImage);
    const repair =
      input.kind === "repair"
        ? {
            original: scene.imageUrl!,
            anchor: anchor?.imageUrl ?? undefined,
            maxImages,
          }
        : undefined;
    const anchorSlot = Number(
      !!repair?.anchor && repair.anchor !== repair.original
    );
    const continuity =
      !repair || maxImages > 1 + anchorSlot
        ? await seriesImageReferences(input, scene.id, repair)
        : undefined;
    const references = continuity?.references.length
      ? [...new Set([...refs, ...continuity.references])].slice(
          0,
          maxImages - anchorSlot
        )
      : refs;
    const submission = await submitImageJob(
      input.userId,
      {
        projectId: input.projectId,
        sceneId: scene.id,
        prompt: [
          continuity?.prompt || scene.description,
          input.kind === "repair" && input.note
            ? "连续性修复硬约束：以当前画面为底稿，只修正下列指定问题。不得改变未提及的构图、站位、服装、道具形状、颜色、文字、金额、页码或背景。先逐项对照前镜锚图，再输出同一镜头的自然画面。修复目标：" +
              input.note +
              (/(?:售|标识|贴纸|贴)/u.test(input.note)
                ? " 门框标识必须是边线水平垂直的红色矩形纸，四角直角，正面平贴，严禁菱形、六边形、圆形或斜贴。"
                : "")
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        style: project.style,
        aspectRatio,
        imageConfigId: input.options.imageConfigId,
        count: 1,
        referenceImages: references,
        iterate: input.kind === "repair",
        note: input.note,
        iterationAnchorUrl: anchor?.imageUrl ?? undefined,
      },
      {
        ...internal,
        expectedSceneImageUrl: input.kind === "repair" ? scene.imageUrl : null,
        ...(repair &&
          continuity?.trusted &&
          continuity.references.length > 0 && {
            beforeUpstream: async () => {
              const latest = await seriesImageReferences(
                input,
                scene.id,
                repair
              );
              if (
                !latest.trusted ||
                latest.prompt !== continuity.prompt ||
                JSON.stringify(latest.attachments) !==
                  JSON.stringify(continuity.attachments)
              )
                throw Error("修复参考素材在提交前发生变化，请重新审核。");
            },
          }),
      }
    );
    return awaitOwnTask(input, submission.taskId);
  }

  const task = await createGenerationJob(
    {
      data: {
        type: "IMAGE_GENERATE",
        status: "PENDING",
        projectId: input.projectId,
        cost: input.maxCost,
        input: {
          kind: `assistant_${input.kind}`,
          userId: input.userId,
          targetId: input.targetId ?? null,
        },
      },
    },
    input.userId,
    internal
  );
  if (!(await claimGenerationJob(task.id, true, input.runId)))
    throw new Error("已有任务正在执行或计划已停止，不能重复提交");
  try {
    const result =
      input.kind === "prepare" || input.kind === "location"
        ? await executeLocationTool(input, task.id)
        : await executeReviewTool(input, task.id);
    await prisma.generationTask.update({
      where: { id: task.id },
      data: {
        status: "COMPLETED",
        cost: result.actualCost,
        output: result as never,
        completedAt: new Date(),
      },
    });
    return { ...result, taskId: task.id };
  } catch (error) {
    // 付费工具开始后无法证明上游未处理的失败，一律保留未知receipt禁止自动重发。
    await prisma.generationTask.update({
      where: { id: task.id },
      data: {
        status: "FAILED",
        error: "执行工具未完成",
        ...(input.kind === "location" ? { output: { unknown: true } } : {}),
        completedAt: new Date(),
      },
    });
    throw error;
  }
}
