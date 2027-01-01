import { stepMessage } from "@/lib/episode-steps";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import type { CreationReceipt } from "@/lib/creation-conversation";
import { prisma } from "@/lib/prisma";
import { currentStoryboard } from "@/services/assets/episode-source";
import { findEpisodeWorkbench } from "@/services/episode-workbench";
import { WritingHttpError } from "@/services/screenplay/errors";
import { imageMethod } from "@/lib/assets/episode-list";
import type { CreationRun } from "@/lib/creation-agent";
import { boardHref, boardOf, listOf } from "@/services/director/goal-store";
import { openEpisodeWorkbench } from "@/services/episode-workbench";
import {
  clipQuestionOf,
  savedStoryboard,
} from "@/services/storyboard/saved-parts";
import { readJimengCanvas, startJimengImport } from "./import";

/** 本集当前正文。 */
async function episodeScript(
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
  return script?.currentRevisionId ?? undefined;
}

/** 先找当前分镜对应的画板，没有再找本集最近建立的画板。 */
async function episodeBoard(
  userId: string,
  workspaceId: string,
  episode: number
) {
  const revisionId = await episodeScript(userId, workspaceId, episode);
  const storyboard = revisionId
    ? await currentStoryboard(
        prisma,
        userId,
        revisionId,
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

/**
 * 还没有画板时，缺什么就接着做什么。
 * 分镜和参考图都齐了就直接建好画板并返回，建画板不扣积分。
 */
async function prepareBoard(
  userId: string,
  workspaceId: string,
  episode: number,
  run?: CreationRun
): Promise<{ projectId: string } | { receipt: CreationReceipt }> {
  const name = `第 ${episode} 集`;
  const again = {
    label: "导入到即梦",
    message: `把第${episode}集导入即梦画布`,
  };
  const revisionId = await episodeScript(userId, workspaceId, episode);
  if (!revisionId)
    return {
      receipt: {
        text: `${name}还没有正文。写好剧本、拆好分镜后就能导入即梦。`,
        href: `/screenplays/${encodeURIComponent(workspaceId)}?stage=script`,
      },
    };
  const board = await boardOf(userId, revisionId);
  if (!board) {
    if (run?.writingWorkspaceId !== workspaceId)
      return {
        receipt: {
          text: `${name}还没有分镜。请先打开分镜页，拆好本集分镜后再导入即梦。`,
          href: boardHref({ episode, revisionId }),
        },
      };
    const kept = await savedStoryboard({
      userId,
      runId: run.id,
      episode,
      sourceId: revisionId,
    });
    const clipQuestion = clipQuestionOf(
      kept,
      { episode, sourceId: revisionId },
      run.clipSec ?? 15
    );
    const { storyboardReviewStep } =
      await import("../creation-conversation-production");
    const review = await storyboardReviewStep(
      userId,
      workspaceId,
      clipQuestion
    );
    return {
      receipt: review ?? {
        text: kept?.shots
          ? `导入即梦前先把${name}分镜拆完。上次已拆好 ${kept.shots} 镜，点下面的按钮从断开的地方接着拆。`
          : `导入即梦前要先拆${name}分镜。选好每段时长上限，点下面的按钮就开始拆。`,
        clipQuestion,
      },
    };
  }
  const href = boardHref({ episode, revisionId });
  const list = await listOf(userId, workspaceId, episode).catch(
    () => undefined
  );
  if (!list || list.status === "pending" || list.status === "processing")
    return {
      receipt: {
        text: `${name}分镜已拆好，正在整理要用哪些参考图。整理好后再点“导入到即梦”。`,
        suggestions: [again, { label: `打开${name}资产清单`, href }],
      },
    };
  if (list.status !== "ready")
    return {
      receipt: {
        text: `${name}分镜已拆好，但资产清单没有整理成功。${list.error ?? ""}请打开清单点更新，完成后再导入。`,
        suggestions: [{ label: `打开${name}资产清单`, href }, again],
      },
    };
  const missing = list.items.filter(
    (item) => item.selected && imageMethod(item.method) && !item.mediaId
  );
  if (missing.length)
    return {
      receipt: {
        text: `${name}分镜已拆好，还差 ${missing.length} 张参考图：${missing
          .slice(0, 8)
          .map((item) => item.name)
          .join(
            "、"
          )}${missing.length > 8 ? "等" : ""}。先核价，你确认后再出图，出好就能导入。`,
        suggestions: [
          {
            label: "为缺图的资产核价",
            message: stepMessage("images", episode),
          },
          again,
        ],
      },
    };
  const row = await prisma.timedStoryboardRevision.findFirstOrThrow({
    where: { userId, scope: `standalone:script-${revisionId}` },
    orderBy: { version: "desc" },
    select: { scope: true, version: true },
  });
  try {
    return await openEpisodeWorkbench(userId, row.scope, {
      expectedVersion: row.version,
      episodeId: String(episode),
    });
  } catch (error) {
    if (!(error instanceof WritingHttpError)) throw error;
    return {
      receipt: {
        text: `${name}的画板还建不了：${error.message}`,
        suggestions: [{ label: `打开${name}分镜`, href }, again],
      },
    };
  }
}

/** 对话里说“导入即梦”。只负责找到画板并开始，后续和画板页面走同一套流程。 */
export async function importFromConversation(
  userId: string,
  scope: { workspaceId?: string; total?: number; run?: CreationRun },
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
  let projectId = await episodeBoard(userId, scope.workspaceId, episode);
  if (!projectId && collect)
    return {
      text: `第 ${episode} 集还没有导入即梦，没有可以取回的视频。`,
      suggestions: [
        { label: "导入到即梦", message: `把第${episode}集导入即梦画布` },
      ],
    };
  if (!projectId) {
    const prepared = await prepareBoard(
      userId,
      scope.workspaceId,
      episode,
      scope.run
    );
    if ("receipt" in prepared) return prepared.receipt;
    projectId = prepared.projectId;
  }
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
