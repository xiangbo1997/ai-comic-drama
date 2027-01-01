import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import type { CreationReceipt } from "@/lib/creation-conversation";
import { prisma } from "@/lib/prisma";
import { currentStoryboard } from "@/services/assets/episode-source";
import { findEpisodeWorkbench } from "@/services/episode-workbench";
import { WritingHttpError } from "@/services/screenplay/errors";
import { readJimengCanvas, startJimengImport } from "./import";

/** 先找当前分镜对应的画板，没有再找本集最近建立的画板。 */
async function episodeBoard(
  userId: string,
  workspaceId: string,
  episode: number
) {
  const unit = await prisma.writingUnit.findFirst({
    where: {
      workspaceId,
      order: episode,
      workspace: { userId, deletedAt: null },
    },
    select: { key: true },
  });
  const script =
    unit &&
    (await prisma.writingArtifact.findFirst({
      where: { workspaceId, kind: "script", unitKey: unit.key },
      select: { currentRevisionId: true },
    }));
  const storyboard = script?.currentRevisionId
    ? await currentStoryboard(
        prisma,
        userId,
        script.currentRevisionId,
        workspaceId,
        episode
      ).catch(() => undefined)
    : undefined;
  const current = storyboard
    ? await findEpisodeWorkbench(userId, storyboard.row.id, String(episode))
    : undefined;
  if (current) return current.projectId;
  const [latest] = await prisma.$queryRaw<Array<{ projectId: string }>>`
    SELECT b."projectId" FROM "VideoBoardOperation" o
    JOIN "VideoBoard" b ON b."id" = o."boardId" AND b."userId" = o."userId"
    WHERE o."userId" = ${userId} AND o."action" = 'timed-import'
      AND o."receipt"->'evidence'->>'workspaceId' = ${workspaceId}
      AND o."receipt"->'evidence'->>'episode' = ${String(episode)}
    ORDER BY o."createdAt" DESC LIMIT 1`;
  return latest?.projectId;
}

/** 对话里说“导入即梦”。只负责找到画板并开始，后续和画板页面走同一套流程。 */
export async function importFromConversation(
  userId: string,
  scope: { workspaceId?: string; total?: number },
  requested?: number,
  collect = false
): Promise<CreationReceipt> {
  if (jimengCliAccessIssue(userId))
    return { text: "当前账号没有开通即梦导入，需要管理员先绑定即梦账号。" };
  if (!scope.workspaceId)
    return { text: "请先打开要导入的作品，写好剧本和分镜后再导入即梦。" };
  const episode = requested ?? (scope.total === 1 ? 1 : undefined);
  if (!episode)
    return {
      text: `这部作品有多集，请告诉我是第几集，例如“${
        collect ? "取回第2集的即梦视频" : "把第2集导入即梦"
      }”。`,
    };
  const projectId = await episodeBoard(userId, scope.workspaceId, episode);
  if (!projectId)
    return {
      text: `第 ${episode} 集还没有视频画板。请先完成本集分镜和参考图，进入本集制作后再导入即梦。`,
    };
  const receipt = {
    href: `/video-generation/${projectId}`,
    jimengImport: { projectId, episode },
  };
  if (collect) {
    const check = await readJimengCanvas(userId, projectId);
    const imported =
      check.available && check.clips.some((clip) => clip.video !== undefined);
    return {
      ...receipt,
      text: imported
        ? `在卡片上点“取回视频”。第 ${episode} 集已经生成好的会逐段取回，还在排队的下次再取，不会重新生成。`
        : `第 ${episode} 集还没有导入即梦画布。请先在卡片上导入，到即梦网页生成后再取回。`,
    };
  }
  try {
    await startJimengImport(userId, projectId);
    return {
      ...receipt,
      text: `开始把第 ${episode} 集导入即梦画布。只导入剧本、资产图和分镜，不生成视频。请保持本页打开，关掉会暂停，回来后接着导入。`,
    };
  } catch (error) {
    if (!(error instanceof WritingHttpError)) throw error;
    return {
      ...receipt,
      text: `第 ${episode} 集还不能导入：${error.message}处理完后点卡片上的“导入即梦画布”。`,
    };
  }
}
