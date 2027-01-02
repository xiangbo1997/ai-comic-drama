import { withWorkStyle } from "./storyboard/work-settings";
import {
  readEpisodeSource as currentSource,
  boardSummary,
} from "./assets/episode-source";
import { episodeList } from "./assets/episode-list";
import { pendingSource } from "@/lib/assets/episode-list";
import { prepareDirectorCard } from "@/lib/director-preparation";
import { DIALOGUE_PAIR_READY, museTaskCards } from "@/lib/muse-task-planner";
import { getUserVideoConfig } from "@/lib/ai-config";
import { resolveStyleId } from "@/lib/prompts/style-packs";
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
import { episodeStyle, episodeVideoCards } from "./creation-episode-direction";
import { withEpisodeMentions } from "./episode-shot-mentions";
import { bindEpisodeAssets } from "./episode-assets";
import { WritingHttpError } from "./screenplay/errors";
import { verifyDirectorSource } from "./screenplay/storyboard";
import { timedSourceScopeZ } from "./timed-storyboard-sources";
import {
  episodeForReferences,
  bindMissingIdentities,
  withCharacterVoices,
  workspaceDirectorContext,
  type DirectorContext,
} from "./episode-cast";
import {
  lockVideoBoard,
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "./video-board-store";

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

export async function findEpisodeWorkbench(
  userId: string,
  revisionId: string,
  episodeId: string,
  tx: import("@prisma/client").Prisma.TransactionClient = prisma
) {
  const operationId = stableHash({ userId, revisionId, episodeId });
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
}

export async function openEpisodeWorkbench(
  userId: string,
  scope: string,
  {
    expectedVersion,
    episodeId,
  }: { expectedVersion: number; episodeId: string },
  agent?: {
    assetIds: Set<string>;
    planMuse?: boolean;
    directorContext?: DirectorContext;
    aliases?: ReadonlyMap<string, string>;
    recover?: { projectId: string; fingerprint: string };

    style: string;
    voiceAges: ReadonlyMap<string, string>;
    beforeBind?: (
      tx: import("@prisma/client").Prisma.TransactionClient
    ) => Promise<void>;
  }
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
      const document = timedDocumentSchema.safeParse(source.document).data;
      if (!document) throw new WritingHttpError(pendingSource, 409);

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

      // 普通重入只定位已有画板。仅允许 Agent 凭作者确认的原始导入快照补齐参考图。
      const operationId = stableHash({
        userId,
        revisionId: source.id,
        episodeId,
      });
      const existing = await findEpisodeWorkbench(
        userId,
        source.id,
        episodeId,
        tx
      );
      const recovery = agent?.recover;
      if (existing && !recovery) {
        if (agent?.beforeBind) throw new WritingHttpError(changed, 409);
        return existing;
      }
      if (recovery && existing?.projectId !== recovery.projectId)
        throw new WritingHttpError(changed, 409);
      if (existing) await lockVideoBoard(tx, existing.projectId);
      const old = existing
        ? await readVideoBoardWorkspace(userId, existing.projectId, tx, false)
        : undefined;
      if (existing && old) {
        const jobs = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=${existing.projectId} LIMIT 1`;
        if (
          jobs.length ||
          !agent?.beforeBind ||
          old.version !== 1 ||
          old.episodeSource?.revisionId !== source.id ||
          recovery?.fingerprint !==
            stableHash([old.version, old.document, old.episodeSource])
        )
          throw new WritingHttpError(
            "画板已编辑或已提交制作，保留原画板。请刷新后重新报价。",
            409
          );
      }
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
      const shared = document.screenplay
        ? await currentSource(
            userId,
            document.screenplay.workspaceId,
            Number(episodeId),
            tx
          )
        : undefined;
      if (shared && shared.source.boardId !== source.id)
        throw new WritingHttpError(pendingSource, 409);
      let list = shared ? await episodeList(userId, shared, tx) : undefined;
      const evidence = shared ? boardSummary(shared) : undefined;
      let rawCards;
      // 页面进入时按同一份立项资料补齐画风、声线和别名，做出来的卡片和 Agent 一致。
      const work =
        agent?.directorContext ??
        (document.screenplay &&
          (await workspaceDirectorContext(
            tx,
            userId,
            document.screenplay.workspaceId,
            list?.items.flatMap((item) => item.assetId ?? [])
          )));
      const savedStyle =
        (await withWorkStyle(tx, userId, document)).screenplay?.style ?? "";
      const making = agent
        ? {
            style: agent.style,
            ages: agent.voiceAges,
            aliases: agent.aliases,
            planMuse: agent.planMuse,
          }
        : document.screenplay && {
            style: episodeStyle(work?.style ?? savedStyle, savedStyle),
            ages: work?.ages ?? new Map<string, string>(),
            aliases: work?.aliases,
            planMuse: false,
          };
      if (making && !agent)
        making.planMuse =
          resolveStyleId(making.style) === "realistic" &&
          (await getUserVideoConfig(userId))?.protocol === "muse2api";
      try {
        validateStoryboardDocument(document);
        const needsCast = episode.scenes.some((scene) =>
          scene.segments.some((segment) =>
            segment.shots.some(
              (s) =>
                s.direction &&
                ((!s.castIdentities?.length &&
                  (s.direction.characters.length || s.speaker)) ||
                  [s.stateBefore, s.stateAfter].some(
                    (state) =>
                      state &&
                      (!state.locationId ||
                        state.props.some(
                          (p) => p.instanceId?.startsWith("tracked:") ?? true
                        ))
                  ))
            )
          )
        );
        const context = needsCast ? work : undefined;
        const sourceDocument = {
          ...document,
          boards: [context ? bindMissingIdentities(episode, context) : episode],
        };
        rawCards = making
          ? episodeVideoCards(
              sourceDocument,
              defaults,
              making.style,
              making.ages,
              { staged: !old }
            )
          : storyboardVideoCards(sourceDocument, defaults, { staged: !old });
      } catch (error) {
        throw new WritingHttpError(
          error instanceof Error
            ? error.message
            : "请核对本集时序和原文后重试。",
          422
        );
      }
      if (old) {
        if (old.document.cards.length !== rawCards.length)
          throw new WritingHttpError(changed, 409);
        rawCards = rawCards.map((card, i) => {
          const previous = old.document.cards[i];
          if (
            previous.id !== old.episodeSource?.segments?.[i]?.cardId ||
            stableHash(card.shotSources) !== stableHash(previous.shotSources)
          )
            throw new WritingHttpError(changed, 409);
          return { ...card, id: previous.id, title: previous.title };
        });
      }
      if (agent?.beforeBind) {
        await agent.beforeBind(tx);
        // 确认参考图会改主图和审核结果，绑定前重读清单。
        if (shared) list = await episodeList(userId, shared, tx);
      }
      const { cards: linked, warnings } = await bindEpisodeAssets(
        userId,
        making?.aliases
          ? episodeForReferences(episode, making.aliases)
          : episode,
        rawCards,
        tx,
        agent?.assetIds,
        list?.status === "ready" ? list.items : list ? [] : undefined,
        making?.aliases
      );
      const segments = episode.scenes.flatMap((scene) => scene.segments);
      const mentioned = making
        ? linked.map((card, i) => withEpisodeMentions(card, segments[i].shots))
        : linked;
      const originals = old
        ? mentioned
        : await withCharacterVoices(tx, userId, mentioned);
      // 在逐镜参考图绑定之后分组。已存在的回执保持原卡数量与标识，调整由作者在画板发起。
      const preparation: import("@/lib/director-preparation").DirectionChange[] =
        [];
      const cards =
        making?.planMuse && !old
          ? originals.flatMap((c) => {
              const prepared = prepareDirectorCard(c);
              preparation.push(...prepared.changes);
              // 两人同段先不启用，复拍达标后改 DIALOGUE_PAIR_READY，不交给作者配置。
              const units = process.env.DIRECTOR_SHOOTING_UNITS === "1";
              return museTaskCards(
                prepared.card,
                false,
                units,
                units && DIALOGUE_PAIR_READY
              );
            })
          : originals;
      if (cards.length > 100)
        throw new WritingHttpError(
          "Muse 编排超过 100 张卡，请按场次分批导入。",
          422
        );
      // Agent 不能用空白画板占用本集的唯一导入回执，也不能带入其他作品的同名图。
      if (
        agent &&
        cards.some(
          (card) =>
            !card.references.length ||
            card.references.some(
              (ref) => !ref.assetId || !agent.assetIds.has(ref.assetId)
            )
        )
      )
        throw new WritingHttpError(
          "本集有片段缺少当前作品已确认的参考图，请核对出镜人物和场景后继续。",
          409
        );
      if (old && existing && recovery) {
        if (
          old.document.cards.some((c, i) =>
            c.references.some(
              (r) =>
                !cards[i].references.some(
                  (n) => n.mediaId === r.mediaId && n.assetId === r.assetId
                )
            )
          )
        )
          throw new WritingHttpError(
            "原画板已有不同的参考图，未更改人工选择。请先核对画板。",
            409
          );
        // 关联回执与新画板在同一事务保存。原始导入的警告保留，避免把已匹配的角色继续显示为缺图。
        const linkedSource = {
          ...old.episodeSource,
          warnings,
          evidence,
          assetNotes: list?.notes,
        };
        await tx.$executeRaw`INSERT INTO "VideoBoardOperation" ("boardId","userId",action,"operationId","requestHash",receipt)
          VALUES (${existing.projectId},${userId},'episode-bind',${String(old.version + 1)},${recovery.fingerprint},${JSON.stringify(linkedSource)}::jsonb)`;
        await saveVideoBoardWorkspace(
          userId,
          existing.projectId,
          {
            expectedVersion: old.version,
            operationId: "link-" + recovery.fingerprint,
            document: { ...old.document, cards },
          },
          tx,
          "revision"
        );
        return existing;
      }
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
          ...(agent && { style: agent.style }),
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
        ...(preparation.length && { preparation }),
        href: sourceHref(scope, episodeId, source.version),
        evidence,
        assetNotes: list?.notes,
        scriptRevisionId: document.screenplay?.revisionId,
        dependenciesHash: document.screenplay?.production?.dependenciesHash,
        segments: cards.map((c) => {
          const first = c.shotSources![0];
          return {
            sceneId: first.sceneId,
            segmentId: first.segmentId,
            startMs: first.startMs,
            endMs: c.shotSources!.at(-1)!.endMs,
            cardId: c.id,
          };
        }),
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
