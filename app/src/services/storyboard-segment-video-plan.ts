import { museRequestDuration } from "@/lib/muse2api-settings";
import type { Prisma } from "@prisma/client";
import { getUserVideoConfig } from "@/lib/ai-config";
import { assetHash } from "@/lib/assets/contracts";
import { isPrivateAsyncFrameModel } from "@/lib/async-video-settings";
import { prisma } from "@/lib/prisma";
import { buildScreenSidePhrases } from "@/lib/prompt-builder";
import {
  storyboardPreviewText,
  storyboardProductionSegmentShots,
  storyboardVideoSlots,
  type StoryboardPromptShot,
} from "@/lib/storyboard-prompt-preview";
import {
  formatStoryboardSegmentVideo,
  type StoryboardSegmentVideoPlan,
} from "@/lib/storyboard-segment-video";
import { projectStoryboardShots } from "@/lib/video-storyboard";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { savedProjectSource } from "@/services/assets/scene-generation";
import {
  readShotVideoReferences,
  resolveAssetVideoInput,
  resolveAssetVideoModel,
  type AssetVideoInput,
} from "@/services/assets/shot-video";
import { GenerationJobError } from "@/services/generation/jobs/types";
import type { AIServiceConfig } from "@/types";

type PreparedSegment = {
  plan: StoryboardSegmentVideoPlan;
  config?: AIServiceConfig;
  input?: AssetVideoInput;
};

export async function prepareStoryboardSegmentVideo(
  userId: string,
  projectId: string,
  sceneId: string,
  configId?: string,
  db?: Prisma.TransactionClient
): Promise<PreparedSegment> {
  if (!db) {
    return prisma.$transaction(
      (tx) =>
        prepareStoryboardSegmentVideo(userId, projectId, sceneId, configId, tx),
      { isolationLevel: "RepeatableRead", timeout: 15_000 }
    );
  }
  const project = await db.project.findFirst({
    where: { id: projectId, userId },
    select: {
      generationParams: true,
      scenes: {
        select: {
          id: true,
          imageUrl: true,
          cameraMovement: true,
          duration: true,
        },
        orderBy: { order: "asc" },
      },
    },
  });
  if (!project) throw new GenerationJobError(404, { error: "作品不存在" });
  const linked = projectStoryboardShots(project.generationParams);
  const selected = linked.find((shot) => shot.sceneId === sceneId);
  if (!selected)
    throw new GenerationJobError(404, { error: "该镜头没有时间分镜来源" });

  const source = await savedProjectSource(userId, projectId, db);
  const byScene = new Map(project.scenes.map((scene) => [scene.id, scene]));
  const saved = new Map(
    source.project.scenes.map((scene) => [scene.id, scene])
  );
  const segment = storyboardProductionSegmentShots(selected, linked).sort(
    (a, b) => a.startMs - b.startMs
  );
  const first = segment[0];
  const last = segment.at(-1)!;
  let sceneDirection = first.sceneDirection;
  if (!sceneDirection && first.source && first.sourceSceneId) {
    const revision = await db.timedStoryboardRevision.findUnique({
      where: {
        userId_scope_version: {
          userId,
          scope: first.source.scope,
          version: first.source.version,
        },
      },
      select: { document: true },
    });
    const document = timedDocumentSchema.safeParse(revision?.document);
    if (document.success) {
      const scene = document.data.boards
        .find(({ episodeId }) => episodeId === first.source?.episodeId)
        ?.scenes.find(({ id }) => id === first.sourceSceneId);
      if (scene)
        sceneDirection = {
          anchor: scene.anchor,
          axis: scene.axis,
          opening:
            scene.segments[0]?.shots[0]?.id === first.shotId
              ? scene.opening
              : undefined,
        };
    }
  }
  const sceneIds = segment.map((shot) => shot.sceneId);
  const aspect =
    source.project.aspectRatio === "16:9" ||
    source.project.aspectRatio === "1:1"
      ? source.project.aspectRatio
      : "9:16";
  const shots = segment.map((entry) => {
    const scene = byScene.get(entry.sceneId);
    const detail = saved.get(entry.sceneId);
    if (!scene || !detail)
      throw new GenerationJobError(409, {
        error: "本段分镜有变更，请刷新后重试",
      });
    const shot: StoryboardPromptShot = {
      id: storyboardPreviewText(entry.shotId),
      startMs: entry.startMs,
      endMs: entry.endMs ?? entry.startMs + scene.duration * 1000,
      visual: storyboardPreviewText(
        [
          detail.description,
          detail.cameraAngle,
          detail.composition,
          buildScreenSidePhrases(
            detail.screenSide as Record<string, string> | null
          ),
        ]
          .filter(Boolean)
          .join("。")
      ),
      action: storyboardPreviewText(detail.actionBeat || entry.action),
      shotSize: storyboardPreviewText(detail.shotType ?? ""),
      camera: storyboardPreviewText(scene.cameraMovement ?? ""),
      lighting: storyboardPreviewText(detail.lighting ?? ""),
      dialogue: storyboardPreviewText(detail.dialogue ?? ""),
      speaker: storyboardPreviewText(entry.speaker ?? ""),
      sound: storyboardPreviewText(entry.sound ?? ""),
      continuity: storyboardPreviewText(entry.continuity ?? ""),
      sourceLine: entry.sourceLine,
    };
    return { sceneId: entry.sceneId, shot };
  });
  const timeline = shots.map(({ shot }) => shot);
  const duration = Math.ceil(
    (timeline.at(-1)!.endMs - timeline[0].startMs) / 1000
  );
  const warnings = [
    ...new Set(
      segment
        .flatMap((shot) => shot.matchIssues ?? [])
        .map(storyboardPreviewText)
    ),
  ];
  const config = await getUserVideoConfig(userId, configId, {
    db,
    exact: true,
  });
  const supportsSegment =
    config?.protocol === "muse2api" || isPrivateAsyncFrameModel(config);
  const capability =
    supportsSegment && config
      ? getVideoModelCapability(config.protocol, config.model)
      : undefined;
  const firstMode = first.videoInput ?? "image-to-video";
  let issue = segment.length < 2 ? "本段只有一镜，请使用逐镜生成。" : undefined;
  if (!issue && segment.some(({ location }) => location !== first.location))
    issue = "本段含不同场景，请在时间分镜按场景分段。";
  if (
    !issue &&
    timeline.some(
      (shot, index) =>
        shot.endMs <= shot.startMs ||
        (index > 0 && shot.startMs !== timeline[index - 1].endMs)
    )
  )
    issue = "本段镜头的时间有空档或重叠，请在时间分镜修正。";
  if (!issue && !config) issue = "请选择可用的视频模型，再生成本段。";
  if (!issue && !supportsSegment)
    issue =
      "此通道未接入按段生成。请切换 Muse、Seedance 2.0 Fast 或 Grok Imagine。";
  if (!issue && capability) {
    const minimum = capability.requestableDurations[0] ?? 1;
    if (duration < minimum || duration > capability.nativeClipSeconds)
      issue = `当前通道单次可生成 ${minimum}–${capability.nativeClipSeconds} 秒，本段需要 ${duration} 秒。请换模型或在时间分镜拆段。`;
  }

  if (!issue && config?.protocol === "muse2api") {
    const tier = museRequestDuration(duration);
    if (tier && tier !== duration)
      warnings.push(
        `本段目标 ${duration} 秒，Muse 将请求 ${tier} 秒档。请按成片实测时长剪辑。`
      );
  }
  let native: AIServiceConfig | undefined;
  let input: AssetVideoInput | undefined;
  const bindings: Awaited<ReturnType<typeof readShotVideoReferences>>[] = [];
  let references: StoryboardSegmentVideoPlan["references"] = [];
  try {
    for (const { sceneId: id, shot } of shots) {
      try {
        bindings.push(
          await readShotVideoReferences(
            userId,
            projectId,
            id,
            source.sourceRevisionId,
            db
          )
        );
      } catch (error) {
        if (!(error instanceof GenerationJobError) || error.status !== 409)
          throw error;
        if (!issue) issue = `${shot.id} · ${error.message}`;
        break;
      }
    }
    if (!issue && config) {
      const resolved = await resolveAssetVideoInput(
        userId,
        projectId,
        first.sceneId,
        byScene.get(first.sceneId)?.imageUrl ?? undefined,
        db,
        firstMode,
        source
      );
      const pool = new Map(
        bindings.flatMap((binding) =>
          binding.references.map(
            (reference) => [reference.id, reference] as const
          )
        )
      );
      const refs = [...pool.values()];
      input = { ...resolved, references: refs };
      native = resolveAssetVideoModel(config, aspect, input);
      const start = input.still
        ? {
            name: "本段第一镜首帧",
            version: input.still.outputHash,
            previewUrl: `/api/asset-renders/${encodeURIComponent(input.still.renderId)}/content`,
          }
        : input.lineage[0]
          ? { name: "上一镜实际尾帧", version: input.lineage[0].outputHash }
          : null;
      references = storyboardVideoSlots(
        native.protocol,
        start,
        refs.map((ref) => ({
          ...ref,
          version: ref.outputHash,
          previewUrl: `/api/asset-media/${encodeURIComponent(ref.id)}/content`,
        }))
      );
      if (config.protocol !== "muse2api")
        warnings.push(
          "此通道只接收起画图。其他镜头的角色、场景和道具参考图不会提交。"
        );
    }
  } catch (error) {
    if (!(error instanceof GenerationJobError) || error.status !== 409)
      throw error;
    issue = storyboardPreviewText(error.message);
  }
  const prompt = formatStoryboardSegmentVideo({
    shots: timeline,
    aspect,
    duration,
    location: first.location,
    sceneDirection,
    startState: first.stateBefore,
    endState: last.stateAfter,
    style: source.project.style,
    characters: segment.flatMap((shot) => shot.characters),
    props: segment.flatMap((shot) => shot.props),
    states: shots.map(({ shot }, index) => ({
      shotId: shot.id,
      changes: bindings[index]?.changes ?? [],
    })),
    references,
  });
  const sourceFingerprint = assetHash({
    sourceRevision: source.sourceRevisionId,
    sceneIds,
    prompt,
    configId,
    firstMode,
    model: config?.model,
    protocol: config?.protocol,
    baseUrl: config?.baseUrl,
    bindings: bindings.map(
      ({ bindingId, bindingHash, bindingEpoch, references }) => [
        bindingId,
        bindingHash,
        bindingEpoch,
        references.map(({ id, outputHash }) => [id, outputHash]),
      ]
    ),
    still: input?.still,
    lineage: input?.lineage,
    issue,
  });
  return {
    plan: {
      segmentId:
        first.segmentId &&
        storyboardPreviewText(
          first.segmentId === segment.at(-1)?.segmentId
            ? first.segmentId
            : `${first.segmentId} / ${segment.at(-1)?.segmentId}`
        ),
      sourceFingerprint,
      sceneIds,
      aspect,
      duration,
      shots,
      references,
      prompt,
      model: native?.model ?? config?.model,
      issue,
      warnings,
    },
    config: issue ? undefined : native,
    input: issue ? undefined : input,
  };
}
