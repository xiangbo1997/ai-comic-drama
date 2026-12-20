import { prisma } from "@/lib/prisma";
import { compileVideoCompositionManifest } from "@/lib/video-composition-manifest";
import { normalizeGenerationParams } from "@/lib/generation-params-normalize";
import { readVideoBoardWorkspace } from "./video-board-store";
import { readVideoEditWorkspace } from "./video-edit";
import { WritingHttpError } from "./screenplay/errors";
import { stableHash } from "@/lib/stable-hash";

export async function readVideoCompositionWorkspace(
  userId: string,
  projectId: string
) {
  const [board, timeline, project] = await Promise.all([
    readVideoBoardWorkspace(userId, projectId, prisma, false),
    readVideoEditWorkspace(userId, projectId, false),
    prisma.project.findFirst({
      where: { id: projectId, userId },
      select: {
        generationParams: true,
        scenes: {
          orderBy: { order: "asc" },
          select: {
            id: true,
            order: true,
            duration: true,
            dialogue: true,
            narration: true,
            videoUrl: true,
            videoStatus: true,
            audioUrl: true,
          },
        },
      },
    }),
  ]);
  if (!project) throw new WritingHttpError("作品不存在", 404);
  const source = board.episodeSource;
  const settings = normalizeGenerationParams(project.generationParams) ?? {};
  const manifest = compileVideoCompositionManifest({
    projectId,
    episodeId: source?.episodeId,
    manifestRevision: Math.max(1, board.version + timeline.timeline.version),
    sources: {
      storyboardRevisionId: source?.revisionId,
      videoBoardVersion: board.version,
      timelineVersion: timeline.timeline.version,
    },
    canvas: { aspectRatio: timeline.project.aspectRatio },
    defaultModelId: board.document.defaults.videoConfigId,
    cards: board.document.cards,
    scenes: project.scenes,
    timeline: timeline.timeline,
    settings,
    xfade: process.env.ENABLE_VIDEO_XFADE !== "0",
  });
  return {
    board,
    timeline,
    manifest,
    settingsHash: stableHash(project.generationParams),
  };
}

export async function readVideoCompositionManifest(
  userId: string,
  projectId: string
) {
  return (await readVideoCompositionWorkspace(userId, projectId)).manifest;
}

// 绑定实际送入合成器的来源，拒绝在异步读取途中把另一版剪辑或后期设置记到本次导出上。
export async function compositionBinding(
  userId: string,
  projectId: string,
  version: number,
  params: unknown
) {
  const { manifest, settingsHash } = await readVideoCompositionWorkspace(
    userId,
    projectId
  );
  if (
    manifest.sources.timelineVersion !== version ||
    settingsHash !== stableHash(params)
  )
    throw new WritingHttpError("剪辑或后期设置已更新，请刷新后重新导出。", 409);
  return {
    manifestHash: manifest.manifestHash,
    manifestRevision: manifest.manifestRevision,
  };
}
