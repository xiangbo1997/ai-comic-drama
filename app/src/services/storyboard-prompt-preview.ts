import { z } from "zod";
import { getUserVideoConfig } from "@/lib/ai-config";
import { assetHash } from "@/lib/assets/contracts";
import { prisma } from "@/lib/prisma";
import {
  storyboardPreviewText,
  storyboardSegmentShots,
  storyboardVideoSlots,
  type ProductionPromptPreview,
} from "@/lib/storyboard-prompt-preview";
import { projectStoryboardShots } from "@/lib/video-storyboard";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { privateRenderId } from "@/services/assets/downstream";
import { savedProjectSource } from "@/services/assets/scene-generation";
import {
  resolveAssetVideoInput,
  resolveAssetVideoModel,
} from "@/services/assets/shot-video";
import { GenerationJobError } from "@/services/generation/jobs/types";
import { WritingHttpError } from "@/services/screenplay/errors";

export const promptPreviewQuery = z.object({
  sceneId: z.string().min(1).max(160),
  videoConfigId: z.string().min(1).max(160).optional(),
});

export async function readProductionPromptPreview(
  userId: string,
  projectId: string,
  { sceneId, videoConfigId }: z.infer<typeof promptPreviewQuery>
): Promise<ProductionPromptPreview> {
  return prisma.$transaction(
    async (db) => {
      const project = await db.project.findFirst({
        where: { id: projectId, userId },
        select: {
          generationParams: true,
          aspectRatio: true,
          scenes: {
            orderBy: { order: "asc" },
            select: {
              id: true,
              duration: true,
              imageUrl: true,
              cameraMovement: true,
              imageStatus: true,
            },
          },
        },
      });
      if (!project) throw new WritingHttpError("项目不存在", 404);
      const shotByScene = new Map(
        projectStoryboardShots(project.generationParams).map((shot) => [
          shot.sceneId,
          shot,
        ])
      );
      const selected = shotByScene.get(sceneId);
      if (!selected || !project.scenes.some(({ id }) => id === sceneId))
        throw new WritingHttpError("此镜头没有可核对的分镜来源", 404);

      const selection = new Set(
        storyboardSegmentShots(selected, [...shotByScene.values()]).map(
          (shot) => shot.sceneId
        )
      );
      const source = await savedProjectSource(userId, projectId, db);
      const sourceScenes = new Map(
        source.project.scenes.map((scene) => [scene.id, scene])
      );
      const aspect = z
        .enum(["1:1", "9:16", "16:9"])
        .catch("9:16")
        .parse(project.aspectRatio);
      const config = await getUserVideoConfig(userId, videoConfigId, {
        db,
        exact: true,
      });
      const shots: ProductionPromptPreview["shots"] = [];
      for (const scene of project.scenes.filter(({ id }) =>
        selection.has(id)
      )) {
        const linked = shotByScene.get(scene.id)!;
        const saved = sourceScenes.get(scene.id)!;
        const mode = linked.videoInput ?? "image-to-video";
        const entry: ProductionPromptPreview["shots"][number] = {
          sceneId: scene.id,
          mode,
          duration: scene.duration,
          shot: {
            id: storyboardPreviewText(linked.shotId),
            startMs: linked.startMs,
            endMs: linked.endMs ?? linked.startMs + scene.duration * 1000,
            shotSize: storyboardPreviewText(saved.shotType ?? ""),
            camera: storyboardPreviewText(scene.cameraMovement ?? ""),
            lighting: storyboardPreviewText(saved.lighting ?? ""),
            visual: storyboardPreviewText(saved.description),
            action: storyboardPreviewText(saved.actionBeat ?? ""),
            dialogue: storyboardPreviewText(saved.dialogue ?? ""),
            speaker: storyboardPreviewText(linked.speaker ?? ""),
            sound: storyboardPreviewText(linked.sound ?? ""),
            continuity: storyboardPreviewText(linked.continuity ?? ""),
            sourceLine: linked.sourceLine,
          },
          slots: [],
          warnings: linked.matchIssues?.map(storyboardPreviewText),
        };
        shots.push(entry);
        if (!config) {
          entry.issue = "请选择当前可用的视频模型，再核对素材顺序。";
          continue;
        }
        if (
          mode === "image-to-video" &&
          (!scene.imageUrl || scene.imageStatus === "PROCESSING")
        ) {
          entry.issue =
            scene.imageStatus === "PROCESSING"
              ? "首帧正在生成，请完成后重新核对。"
              : "请先生成本镜首帧。";
          continue;
        }
        if (
          mode === "image-to-video" &&
          !privateRenderId(scene.imageUrl ?? "")
        ) {
          entry.issue = "请用当前资产绑定生成本镜首帧，再核对素材。";
          continue;
        }
        try {
          const input = await resolveAssetVideoInput(
            userId,
            projectId,
            scene.id,
            scene.imageUrl ?? undefined,
            db,
            mode,
            source
          );
          const resolved = resolveAssetVideoModel(config, aspect, input);
          const limit = getVideoModelCapability(
            resolved.protocol ?? "",
            resolved.model
          ).nativeClipSeconds;
          const previous = input.lineage.at(0);
          const first = input.still
            ? { name: "本镜首帧图", version: input.still.outputHash }
            : previous
              ? { name: "上一镜实际尾帧", version: previous.outputHash }
              : null;
          entry.model = storyboardPreviewText(resolved.model);
          entry.slots = storyboardVideoSlots(
            resolved.protocol ?? "",
            first,
            input.references.map((asset) => ({
              name: asset.name,
              kind: asset.kind,
              version: asset.outputHash,
            }))
          );
          entry.state =
            input.statePrompt && storyboardPreviewText(input.statePrompt);
          if (scene.duration > limit)
            entry.issue = `所选模型单次最长 ${limit} 秒，请缩短本镜或拆镜。`;
        } catch (error) {
          if (!(error instanceof GenerationJobError) || error.status !== 409)
            throw error;
          entry.issue = storyboardPreviewText(error.message);
        }
      }
      return {
        aspect,
        segmentId:
          selected.segmentId && storyboardPreviewText(selected.segmentId),
        originMs: Math.min(...shots.map(({ shot }) => shot.startMs)),
        sourceVersion: selected.source?.version,
        sourceFingerprint: assetHash([source.sourceRevisionId, shots]),
        shots,
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 15_000 }
  );
}
