import {
  buildVideoCompositionPreflight,
  type PreflightBlocker,
  type VideoCompositionPreflight,
  type PreflightGeneration,
} from "@/lib/video-composition-preflight";
import { EPISODE_BOARD_PREFIX } from "@/lib/video-workspaces";
import { prisma } from "@/lib/prisma";
import { readVideoCompositionWorkspace } from "@/services/video-composition-manifest";
import { createVideoBoardCardPreflight } from "./video-board-card-preflight";
import { listVideoBoardGenerations } from "@/services/video-board-generation";
import { WritingHttpError } from "@/services/screenplay/errors";
import { validateVideoBoardReferences } from "@/services/video-board-store";
import type { VideoBoardCard } from "@/lib/video-board";

function generationForCard(
  groups: Awaited<ReturnType<typeof listVideoBoardGenerations>>["groups"],
  card: VideoBoardCard
): PreflightGeneration | null {
  // 每组可能同时有排队、未知和已完成候选。历史任务回执不确定时不能重复下单。
  const history = groups.filter((group) => group.cardId === card.id);
  const unknown = history.find(
    (group) =>
      group.status === "UNKNOWN" ||
      group.results.some((result) => result.status === "UNKNOWN")
  );
  if (unknown) return { status: "UNKNOWN", cardVersion: unknown.cardVersion };
  const active = history.find((group) => group.status === "PROCESSING");
  if (active) return { status: "PROCESSING", cardVersion: active.cardVersion };
  const completed = history.filter(
    (group) =>
      group.status === "COMPLETED" ||
      group.results.some((result) => result.status === "COMPLETED")
  );
  const current = completed.find((group) => group.cardVersion === card.version);
  if (current) return { status: "COMPLETED", cardVersion: current.cardVersion };
  const failed = history.find(
    (group) => group.cardVersion === card.version && group.status === "FAILED"
  );
  if (failed) return { status: "FAILED", cardVersion: failed.cardVersion };
  if (completed[0])
    return { status: "COMPLETED", cardVersion: completed[0].cardVersion };
  return null;
}

export async function readVideoBoardPreflight(
  userId: string,
  projectId: string,
  options: { cardIds?: readonly string[] } = {}
): Promise<{ preflight: VideoCompositionPreflight }> {
  const [{ board, timeline, manifest }, generations] = await Promise.all([
    readVideoCompositionWorkspace(userId, projectId),
    listVideoBoardGenerations(userId, projectId),
  ]);
  const requested = options.cardIds ? new Set(options.cardIds) : undefined;
  const selectedCards = requested
    ? board.document.cards.filter((card) => requested.has(card.id))
    : board.document.cards;
  const validationIssues = new Map<string, string[]>();
  const globalIssues: PreflightBlocker[] = [];
  if (requested && selectedCards.length !== requested.size) {
    globalIssues.push({
      code: "SCOPE_INVALID",
      message: "视频试点范围中的镜头已变化，请重新读取当前画板。",
      action: "重新打开本集视频画板",
    });
  }
  try {
    const issues = await validateVideoBoardReferences(
      userId,
      projectId,
      { ...board.document, cards: selectedCards },
      prisma,
      false
    );
    for (const issue of issues) {
      const list = validationIssues.get(issue.cardId) ?? [];
      list.push(issue.message);
      validationIssues.set(issue.cardId, list);
    }
  } catch (error) {
    globalIssues.push({
      code: "SOURCE_INVALID",
      message:
        error instanceof WritingHttpError
          ? error.message
          : "无法核对参考素材，请稍后重试。",
      action: projectId.startsWith(EPISODE_BOARD_PREFIX)
        ? "重新打开当前集分镜"
        : "重新读取视频画板",
    });
  }

  const inspect = createVideoBoardCardPreflight(
    userId,
    board.document.cards,
    board.document.defaults.videoConfigId,
    projectId,
    selectedCards
  );
  const cards = await Promise.all(
    selectedCards.map(async (card) => {
      const { input } = await inspect(card, validationIssues.get(card.id));
      input.generation = generationForCard(generations.groups, card);
      return input;
    })
  );
  return {
    preflight: buildVideoCompositionPreflight({
      manifestRevision: manifest.manifestRevision,
      manifestHash: manifest.manifestHash,
      boardVersion: board.version,
      storyboardVersion: board.episodeSource?.version,
      timelineVersion: timeline.timeline.version,
      cards,
      globalIssues,
    }),
  };
}
