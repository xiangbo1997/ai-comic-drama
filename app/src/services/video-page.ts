import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { VideoEpisode, VideoPage } from "@/lib/video-page";
import { EPISODE_BOARD_PREFIX } from "@/lib/video-workspaces";
import { videoWorkspaceModules } from "@/lib/video-workspaces";
import type { VideoBoardWorkspace } from "@/lib/video-board";
import { locationIdentity } from "@/lib/assets/subject-evidence";
import { assetNameKey, speakersIn } from "@/lib/video-board-import-assets";
import { episodeList } from "./assets/episode-list";
import {
  readEpisodeSource,
  scopeFor,
  SourceConflict,
} from "./assets/episode-source";
import { shotAssetRequests } from "./episode-assets";
import { workspaceDirectorContext } from "./episode-cast";
import { openEpisodeWorkbench } from "./episode-workbench";
import { WritingHttpError } from "./screenplay/errors";
import { storyboardWorks } from "./storyboard/works";

type Row = {
  projectId: string;
  title: string;
  clips: number;
  done: number;
  workspaceId: string | null;
  episode: number | null;
  cuts: number;
  exported: boolean;
  /** 做这份画板用的分镜还是不是最新的。 */
  current: boolean;
};

/** 剪辑里放了几段，导出过没有。 */
const CUTS = Prisma.sql`COALESCE(jsonb_array_length(t."clips"), 0)::int AS "cuts",
        EXISTS (SELECT 1 FROM "GenerationTask" e
          WHERE e."projectId" = p."id" AND e."type" = 'EXPORT' AND e."status" = 'COMPLETED'
        ) AS "exported"`;
const brief = ({ projectId, clips, done, cuts, exported }: Row) => ({
  projectId,
  clips,
  done,
  cuts,
  exported,
});

/** 视频页左边：每部作品各集拍到哪里，以及没有剧本的单独片段。 */
export async function videoPage(userId: string): Promise<VideoPage> {
  const [{ works }, rows, edits, scenes] = await Promise.all([
    storyboardWorks(userId),
    prisma.$queryRaw<Row[]>`
      SELECT p."id" AS "projectId", p."title",
        COALESCE(jsonb_array_length(b."document"->'cards'), 0)::int AS "clips",
        (SELECT COUNT(DISTINCT g."cardId")::int FROM "VideoBoardGeneration" g
          JOIN "VideoBoardCandidate" c ON c."groupId" = g."id"
          WHERE g."projectId" = p."id" AND c."status" = 'COMPLETED'
            AND EXISTS (SELECT 1 FROM jsonb_array_elements(b."document"->'cards') card
              WHERE card->>'id' = g."cardId")) AS "done",
        s."document" #>> '{screenplay,workspaceId}' AS "workspaceId",
        CASE WHEN o."receipt"->>'episodeId' ~ '^[0-9]{1,4}$'
          THEN (o."receipt"->>'episodeId')::int END AS "episode",
        COALESCE(NOT EXISTS (
          SELECT 1 FROM "TimedStoryboardRevision" n
          WHERE n."userId" = s."userId" AND n."scope" = s."scope" AND n."version" > s."version"
        ), false) AS "current",
        ${CUTS}
      FROM "Project" p
      LEFT JOIN "VideoBoard" b ON b."projectId" = p."id"
      LEFT JOIN "VideoEditTimeline" t ON t."projectId" = p."id"
      LEFT JOIN LATERAL (
        SELECT "receipt" FROM "VideoBoardOperation"
        WHERE "boardId" = b."id" AND "userId" = p."userId" AND "action" = 'timed-import'
        LIMIT 1
      ) o ON true
      LEFT JOIN "TimedStoryboardRevision" s
        ON s."id" = o."receipt"->>'revisionId' AND s."userId" = p."userId"
      WHERE p."userId" = ${userId}
        AND p."id" LIKE ${videoWorkspaceModules["video-generation"].prefix + "%"}
      ORDER BY p."createdAt" DESC
      LIMIT 300`,
    prisma.$queryRaw<VideoPage["edits"]>`
      SELECT p."id" AS "projectId", p."title", ${CUTS}
      FROM "Project" p
      LEFT JOIN "VideoEditTimeline" t ON t."projectId" = p."id"
      WHERE p."userId" = ${userId}
        AND p."id" LIKE ${videoWorkspaceModules["video-edit"].prefix + "%"}
      ORDER BY p."updatedAt" DESC
      LIMIT 100`,
    prisma.$queryRaw<VideoPage["others"]>`
      SELECT p."id" AS "projectId", p."title",
        COALESCE(NULLIF(b.cards, 0), s.total) AS "clips",
        CASE WHEN b.cards > 0 THEN b.done ELSE s.done END AS "done",
        COALESCE(b.cards, 0) = 0 AS "scenes",
        ${CUTS}
      FROM "Project" p
      LEFT JOIN "VideoEditTimeline" t ON t."projectId" = p."id"
      LEFT JOIN LATERAL (
        SELECT COALESCE(jsonb_array_length(v."document"->'cards'), 0)::int AS cards,
          (SELECT COUNT(DISTINCT g."cardId")::int FROM "VideoBoardGeneration" g
            JOIN "VideoBoardCandidate" c ON c."groupId" = g."id"
            WHERE g."projectId" = p."id" AND c."status" = 'COMPLETED') AS done
        FROM "VideoBoard" v WHERE v."projectId" = p."id"
      ) b ON true
      CROSS JOIN LATERAL (
        SELECT COUNT(*)::int AS total, COUNT(x."videoUrl")::int AS done
        FROM "Scene" x WHERE x."projectId" = p."id"
      ) s
      WHERE p."userId" = ${userId}
        AND p."id" NOT LIKE ${videoWorkspaceModules["video-generation"].prefix + "%"}
        AND p."id" NOT LIKE ${videoWorkspaceModules["video-edit"].prefix + "%"}
      ORDER BY p."updatedAt" DESC
      LIMIT 100`,
  ]);
  const shown = new Set<string>();
  return {
    works: works.map((work) => ({
      id: work.id,
      title: work.title,
      episodes: work.episodes.map((episode): VideoEpisode => {
        const boards = rows.filter(
          (row) =>
            row.workspaceId === work.id &&
            row.episode === episode.order &&
            row.projectId.startsWith(EPISODE_BOARD_PREFIX)
        );
        for (const { projectId } of boards) shown.add(projectId);
        const current =
          episode.state === "done"
            ? boards.find((row) => row.current)
            : undefined;
        // 一段都没拍过的旧画板没有回看的价值。
        const older = boards.filter((row) => row !== current && row.done);
        return {
          order: episode.order,
          title: episode.title,
          state: current
            ? "open"
            : episode.state === "no_script"
              ? "no_script"
              : episode.state === "changed"
                ? "storyboard_changed"
                : episode.state !== "done"
                  ? "no_storyboard"
                  : boards.length
                    ? "updated"
                    : "ready",
          ...(current && { board: brief(current) }),
          ...(older.length && { older: older.slice(0, 5).map(brief) }),
        };
      }),
    })),
    others: [
      ...rows
        .filter(({ projectId }) => !shown.has(projectId))
        .map((row) => ({ ...brief(row), title: row.title })),
      ...scenes,
    ],
    edits,
  };
}

/**
 * 各片段现在还缺哪些图。导入时记下的名单会过时：
 * 素材清单可能是后来才整理的，也可能改过，所以每次打开都按当前清单重算。
 */
export async function withClipNeeds(
  userId: string,
  board: VideoBoardWorkspace
): Promise<VideoBoardWorkspace> {
  const origin = board.episodeSource;
  const evidence = origin?.evidence;
  if (!evidence) return board;
  const current = await readEpisodeSource(
    userId,
    evidence.workspaceId,
    evidence.episode
  ).catch((error) => {
    if (error instanceof SourceConflict) return undefined;
    throw error;
  });
  // 分镜换过以后，旧名单对不上新镜头，保留导入时的记录。
  const episode = current?.document?.boards.find(
    ({ episodeId }) => episodeId === origin.episodeId
  );
  if (!current || !episode || current.source.boardId !== origin.revisionId)
    return board;
  const list = await episodeList(userId, current);
  const listed = list.status === "ready";
  const work = await workspaceDirectorContext(
    prisma,
    userId,
    evidence.workspaceId,
    list.items.flatMap(({ assetId }) => assetId ?? [])
  );
  const requests = shotAssetRequests(
    episode,
    listed ? list.items : undefined,
    work?.aliases
  );
  // 清单漏掉的说话人也要提醒，不然长相由模型随便定。作者说过不用单独出图的不再提。
  const known = new Set(list.items.map(assetNameKey));
  const warnings = board.document.cards.flatMap((card) => {
    const wanted = new Map(
      (card.shotSources ?? [])
        .flatMap(
          ({ sceneId, segmentId, shotId }) =>
            requests.get(`${sceneId}/${segmentId}/${shotId}`) ?? []
        )
        // 没整理过的清单里，道具大多不用单独出图，先只提醒人和地点。
        .filter(({ kind }) => listed || kind !== "prop")
        .map((item) => [assetNameKey(item), item])
    );
    for (const { sceneId, segmentId } of listed ? (card.shotSources ?? []) : [])
      for (const item of speakersIn(episode, sceneId, segmentId))
        if (!known.has(assetNameKey(item)))
          wanted.set(assetNameKey(item), item);
    if (
      !wanted.size &&
      !card.references.some(({ type, mediaId }) => type === "image" && mediaId)
    )
      // 只出现一次的地方不在清单里，可一张图都没有就拍不了，至少要有地点。
      for (const { sceneId } of card.shotSources ?? []) {
        const scene = episode.scenes.find(({ id }) => id === sceneId);
        const name = scene && locationIdentity(scene.location).name;
        if (name)
          wanted.set(assetNameKey({ kind: "location", name }), {
            kind: "location",
            name,
          });
      }
    return [...wanted.values()].map((item) => ({
      ...item,
      cardId: card.id,
      message: "还没有选好的图。",
    }));
  });
  return {
    ...board,
    episodeSource: {
      ...origin,
      warnings,
      ...(!listed && { assetsUnlisted: true }),
    },
  };
}

/** 把一集分镜变成要拍的片段。已经准备过的直接打开，不重复建。 */
export async function prepareVideoEpisode(
  userId: string,
  { workspaceId, episode }: { workspaceId: string; episode: number }
) {
  const { source } = await readEpisodeSource(userId, workspaceId, episode);
  if (!source.boardId || !source.version)
    throw new WritingHttpError("这一集还没拆分镜，拆好才能拍。", 409);
  const { projectId } = await openEpisodeWorkbench(
    userId,
    scopeFor(source.revisionId),
    { expectedVersion: source.version, episodeId: String(episode) }
  );
  return { projectId };
}
