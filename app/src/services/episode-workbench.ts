import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  timedDocumentSchema,
  validateStoryboardDocument,
} from "@/lib/timed-storyboard";
import { emptyVideoBoardDocument } from "@/lib/video-board";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { EPISODE_BOARD_PREFIX } from "@/lib/video-workspaces";
import { bindEpisodeAssets } from "./episode-assets";
import { WritingHttpError } from "./screenplay/errors";
import { verifyDirectorSource } from "./screenplay/storyboard";
import { timedSourceScopeZ } from "./timed-storyboard-sources";
import { saveVideoBoardWorkspace } from "./video-board-store";

function sourceHref(scope: string, episodeId: string, version: number) {
  const [kind, id, unitKey] = scope.split(":");
  const params = new URLSearchParams({
    [kind === "standalone" ? "board" : kind]: id,
  });
  if (unitKey) params.set("unitKey", unitKey);
  params.set("episodeId", episodeId);
  params.set("version", String(version));
  return `/storyboards?${params}`;
}

export async function openEpisodeWorkbench(
  userId: string,
  scope: string,
  { expectedVersion, episodeId }: { expectedVersion: number; episodeId: string }
) {
  timedSourceScopeZ.parse(scope);
  return prisma.$transaction(
    async (tx) => {
      const where = { userId, scope };
      const source = await tx.timedStoryboardRevision.findFirst({
        where,
        orderBy: { version: "desc" },
      });
      if (!source)
        throw new WritingHttpError(
          "找不到已保存的分镜，请先保存当前分镜。",
          404
        );
      const changed = "分镜已有新版本，请重新打开当前版再进入本集制作。";
      if (source.version !== expectedVersion)
        throw new WritingHttpError(changed, 409);
      const document = timedDocumentSchema.parse(source.document);

      // 与从正文创建分镜的事务保持相同锁顺序。先锁定绑定的剧本，再锁分镜并复核最新版本。
      await verifyDirectorSource(userId, document, tx);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${scope}`}, 0))`;
      const current = await tx.timedStoryboardRevision.findFirst({
        where,
        orderBy: { version: "desc" },
        select: { id: true },
      });
      if (current?.id !== source.id) throw new WritingHttpError(changed, 409);
      const episode = document.boards.find(
        (entry) => entry.episodeId === episodeId
      );
      if (!episode)
        throw new WritingHttpError(
          "本集尚无分镜，请先生成并保存本集时序草稿。",
          404
        );

      // 回执只定位已有画板。重入时绝不重算卡片、重新绑定素材或写入新版本。
      const operationId = stableHash({
        userId,
        revisionId: source.id,
        episodeId,
      });
      const [existing] = await tx.$queryRaw<Array<{ projectId: string }>>`
      SELECT p."id" AS "projectId" FROM "VideoBoardOperation" o
      JOIN "VideoBoard" b ON b."id" = o."boardId"
      JOIN "Project" p ON p."id" = b."projectId"
      WHERE o."userId"=${userId} AND b."userId"=${userId} AND p."userId"=${userId}
        AND o."action"='timed-import' AND o."operationId"=${operationId}
        AND p."id" LIKE ${EPISODE_BOARD_PREFIX + "%"}
      LIMIT 1`;
      if (existing)
        return {
          projectId: existing.projectId,
          href: `/video-generation/${existing.projectId}`,
          reused: true,
        };

      if (
        episode.scenes.reduce(
          (total, scene) => total + scene.segments.length,
          0
        ) > 100
      )
        throw new WritingHttpError(
          "本集超过画板的 100 个制作段上限，请先拆分为多集或合并制作段。",
          422
        );
      const defaults = {
        ...emptyVideoBoardDocument().defaults,
        aspectRatio: episode.options.aspect,
      };
      let rawCards;
      try {
        validateStoryboardDocument(document);
        rawCards = storyboardVideoCards(
          { ...document, boards: [episode] },
          defaults
        );
      } catch (error) {
        throw new WritingHttpError(
          error instanceof Error
            ? error.message
            : "请核对本集时序和原文后重试。",
          422
        );
      }
      const { cards, warnings } = await bindEpisodeAssets(
        userId,
        episode,
        rawCards,
        tx
      );
      const projectId = EPISODE_BOARD_PREFIX + randomUUID();
      const fileTitle = document.filename
        .trim()
        .replace(/\.(txt|md|csv|docx|json|zip)$/i, "");
      const episodeTitle = episode.title.trim() || `第${episodeId}集`;
      const name =
        document.screenplay && fileTitle
          ? fileTitle
          : [fileTitle, episodeTitle].filter(Boolean).join(" · ");
      const title = `${name.slice(0, 90)} · 分镜 v${source.version}`;
      await tx.project.create({
        data: {
          id: projectId,
          title,
          userId,
          aspectRatio: defaults.aspectRatio,
        },
      });
      await saveVideoBoardWorkspace(
        userId,
        projectId,
        {
          expectedVersion: 0,
          operationId,
          document: { name: title, cards, defaults },
        },
        tx
      );

      const receipt = {
        scope,
        version: source.version,
        episodeId,
        revisionId: source.id,
        warnings,
        href: sourceHref(scope, episodeId, source.version),
        scriptRevisionId: document.screenplay?.revisionId,
        dependenciesHash: document.screenplay?.production?.dependenciesHash,
        segments: episode.scenes
          .flatMap((scene) =>
            scene.segments.map((segment) => ({
              sceneId: scene.id,
              segmentId: segment.id,
              startMs: segment.startMs,
              endMs: segment.endMs,
            }))
          )
          .map((segment, index) => ({ ...segment, cardId: cards[index].id })),
      };
      await tx.$executeRaw`
      INSERT INTO "VideoBoardOperation" ("boardId","userId","action","operationId","requestHash","receipt")
      VALUES (${projectId},${userId},'timed-import',${operationId},${stableHash(episode)},${JSON.stringify(receipt)}::jsonb)`;
      return {
        projectId,
        href: `/video-generation/${projectId}`,
        reused: false,
      };
    },
    { timeout: 30_000 }
  );
}
