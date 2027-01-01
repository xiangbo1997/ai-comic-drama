import { prisma } from "@/lib/prisma";
import { creationAgentEnabled } from "@/lib/creation-agent-toggle";
import { episodeEventPrefix, type EpisodeEvent } from "./episode-events";
import { readEpisodeSource } from "./episode-source";
import { judgeEpisode } from "./episode-list";
export async function runOneEpisodeList(user?: string) {
  const task = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      id: { startsWith: episodeEventPrefix },
      ...(user ? { input: { path: ["userId"], equals: user } } : {}),
      OR: [
        { status: "PENDING" },
        {
          status: "PROCESSING",
          startedAt: { lt: new Date(Date.now() - 360000) },
        },
      ],
    },
    orderBy: { createdAt: "asc" },
  });
  if (!task) return false;
  const claim = await prisma.generationTask.updateMany({
    where: { id: task.id, status: task.status, updatedAt: task.updatedAt },
    data: { status: "PROCESSING", startedAt: new Date() },
  });
  if (!claim.count) return false;
  const event = task.input as EpisodeEvent;
  const { userId, workspaceId, episode, revisionId, boardId } = event;
  try {
    const d = await readEpisodeSource(
      userId,
      workspaceId,
      episode,
      prisma,
      !boardId
    );
    if (d.source.revisionId === revisionId && d.source.boardId === boardId) {
      const delegated =
        creationAgentEnabled() &&
        (await prisma.directorRun.findFirst({
          where: {
            userId,
            context: { path: ["kind"], equals: "creation-v2" },
            checkpoint: { path: ["assetWorkspace"], equals: workspaceId },
          },
          select: { id: true },
        }));
      if (delegated || event.manual)
        await judgeEpisode(userId, d, undefined, !!event.retry);
    }
    await prisma.generationTask.update({
      where: { id: task.id },
      data: { status: "COMPLETED", completedAt: new Date() },
    });
  } catch {
    await prisma.generationTask.update({
      where: { id: task.id },
      data: {
        status: "FAILED",
        completedAt: new Date(),
        error: "本集清单待核对，请检查分镜版本和文字模型设置。",
      },
    });
  }
  return true;
}
