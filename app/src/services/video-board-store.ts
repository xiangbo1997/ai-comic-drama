import {
  boardSummary,
  readEpisodeSource as sharedSource,
} from "./assets/episode-source";
import { episodeList } from "./assets/episode-list";
import { pendingSource } from "@/lib/assets/episode-list";
import { reviewVideoBoardContinuity } from "@/lib/video-board-continuity";
import { ownedMuseMedia } from "./video-board-muse";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { assertEpisodeAsset } from "./episode-assets";
import { EPISODE_BOARD_PREFIX } from "@/lib/video-workspaces";
import {
  assertBoardAssetScope,
  generationBoardAssets,
  isGenerationBoard,
  linkedBoardAssets,
} from "./video-board-assets";
import { assetSetVoice, type AssetSetMember } from "@/lib/assets/sets";
import { assetImageName } from "@/lib/assets/image-name";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import { assetVoiceDefinition, readAssetVoice } from "@/lib/assets/voice";
import { assetApprovedForScope, assetHash } from "@/lib/assets/contracts";
import { assetVariantScope } from "@/lib/assets/authoring";
import { parseVideoBoardMentions } from "@/lib/video-board-references";
import { lockLegacySceneWriter } from "@/services/assets/legacy-guard";
import {
  emptyVideoBoardDocument,
  videoBoardDocumentSchema,
  videoBoardSaveSchema,
  type VideoBoardCard,
  type VideoBoardDocument,
  type VideoBoardSave,
  type EpisodeBoardSource,
  type VideoBoardWorkspace,
} from "@/lib/video-board";
import { WritingHttpError } from "@/services/screenplay/errors";

type Db = Prisma.TransactionClient | PrismaClient;
type BoardRow = { id: string; version: number; document: unknown };
export type VideoBoardReferenceIssue = {
  cardId: string;
  referenceId?: string;
  message: string;
};
const hash = assetHash;
export const videoBoardCardInputHash = (card: VideoBoardCard) => {
  // 只挪了导演台、没改文字时，出片内容没有变。
  const { version: _version, stage: _stage, ...document } = card;
  return hash(document);
};

// 作者可修订入镜、镜末状态。导演交接依据与原镜号仅能从新分镜导入，不能随草稿降级。
function directorSourceHash(card: VideoBoardCard) {
  const plans = card.direction?.shots.map((shot) => shot.continuityPlan);
  const hasPlan = plans?.some(Boolean);
  if (!hasPlan && !card.shotSources?.length) return;
  return hash({
    sources: card.shotSources,
    plans: hasPlan ? plans : undefined,
  });
}
export async function requireVideoBoardProject(
  userId: string,
  projectId: string,
  db: Db = prisma
) {
  const project = await db.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true, title: true, generationParams: true },
  });
  if (!project) throw new WritingHttpError("作品不存在", 404);
  return project;
}
export async function lockVideoBoard(
  db: Prisma.TransactionClient,
  projectId: string
) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`project-scenes:${projectId}`},0))`;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`video-board:${projectId}`},0))`;
}
export async function readVideoBoardRow(projectId: string, db: Db = prisma) {
  const rows = await db.$queryRaw<
    BoardRow[]
  >`SELECT "id", "version", "document" FROM "VideoBoard" WHERE "projectId"=${projectId}`;
  return rows[0];
}
async function assets(
  userId: string,
  projectId: string,
  setId: string | undefined,
  db: Db,
  linkedAssetIds: string[] = []
) {
  if (isGenerationBoard(projectId))
    return generationBoardAssets(userId, projectId, linkedAssetIds, db);
  if (setId) {
    const set = await db.libraryAssetSet.findFirst({
      where: { id: setId, userId },
    });
    if (!set) throw new WritingHttpError("素材套装不存在，请重新选择", 404);
    // 套装是候选目录，实际保存及生成仍逐一核对当前媒体权限与审核。
    return set.members as unknown as AssetSetMember[];
  }
  const rows = await db.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      OR: [
        { projectId },
        ...(linkedAssetIds.length ? [{ id: { in: linkedAssetIds } }] : []),
      ],
    },
    orderBy: { name: "asc" },
    include: {
      revisions: {
        include: {
          variants: {
            orderBy: { createdAt: "asc" },
            include: { media: { orderBy: { createdAt: "desc" } } },
          },
        },
      },
    },
  });
  return rows.flatMap((asset): AssetSetMember[] => {
    const revision = asset.revisions.find(
      (item) => item.id === asset.currentRevisionId
    );
    if (!revision || !["character", "location", "prop"].includes(asset.kind))
      return [];
    const named = {
      kind: asset.kind as AssetSetMember["kind"],
      name: asset.name,
    };
    const looks = revision.variants.map((variant) => ({
      ...variant,
      axes: variant.axes as Record<string, unknown>,
    }));
    return [
      {
        assetId: asset.id,
        revisionId: revision.id,
        kind: asset.kind as AssetSetMember["kind"],
        name: asset.name,
        definition: assetVoiceDefinition(
          revision.definition as Record<string, unknown>,
          readAssetVoice(asset.voice)
        ),
        images: looks.flatMap((variant) => {
          const { axes } = variant;
          const imageLayout =
            asset.kind === "character" && axes.intent === CHARACTER_SHEET_INTENT
              ? CHARACTER_SHEET_INTENT
              : undefined;
          return variant.media
            .filter((media) => media.technicalStatus === "valid")
            .map((media) => ({
              variantId: variant.id,
              variantName: variant.name,
              title: assetImageName(named, looks, variant, media),
              mediaId: media.id,
              contentHash: media.contentHash,
              ...(imageLayout && { imageLayout }),
            }));
        }),
      },
    ];
  });
}
// 来源只读事务内生成的交接回执，不信任客户端草稿或作品标题。
export async function readEpisodeSource(
  userId: string,
  projectId: string,
  db: Db
) {
  if (!projectId.startsWith(EPISODE_BOARD_PREFIX)) return undefined;
  const rows = await db.$queryRaw<
    Array<{ receipt: EpisodeBoardSource }>
  >`SELECT COALESCE(link.receipt,original.receipt) AS receipt
     FROM "VideoBoardOperation" original
     JOIN "VideoBoard" b ON b.id=original."boardId" AND b."userId"=original."userId"
     LEFT JOIN "VideoBoardOperation" link ON link."boardId"=b.id AND link."userId"=b."userId"
       AND link.action='episode-bind' AND link."operationId"=b.version::text
       AND link.receipt->>'revisionId'=original.receipt->>'revisionId'
     WHERE original."boardId"=${projectId} AND original."userId"=${userId} AND original.action='timed-import' LIMIT 1`;
  const receipt = rows[0]?.receipt;
  if (!receipt?.evidence) return receipt;
  try {
    const d = await sharedSource(
      userId,
      receipt.evidence.workspaceId,
      receipt.evidence.episode,
      db
    );
    if (d.source.boardId !== receipt.revisionId) {
      const old = receipt.evidence.shots;
      const current = d.shots;
      const changed = [
        ...old.filter(
          (a) => !current.some((b) => a.key === b.key && a.hash === b.hash)
        ),
        ...current.filter((a) => !old.some((b) => a.key === b.key)),
      ];
      return {
        ...receipt,
        changedShots: [...new Set(changed.map((s) => s.label ?? "原镜头"))],
        unchangedCardIds:
          d.source.revisionId === receipt.evidence.revisionId
            ? receipt.segments?.flatMap(({ segmentId, cardId }) => {
                const before = old.filter((s) => s.segmentId === segmentId);
                const after = current.filter((s) => s.segmentId === segmentId);
                return before.length > 0 &&
                  before.length === after.length &&
                  before.every(
                    (a, i) =>
                      a.ownHash &&
                      a.key === after[i].key &&
                      a.ownHash === after[i].ownHash
                  )
                  ? [cardId]
                  : [];
              })
            : [],
        sourceIssue: "分镜版本待核对，已有片段按原分镜拍摄。生成前请核对新版。",
      };
    }
    const list = await episodeList(userId, d, db);
    return {
      ...receipt,
      evidence: boardSummary(d),
      assetNotes: list.notes,
      sourceIssue:
        d.source.boardId !== receipt.revisionId
          ? "分镜版本待核对，请从新版分镜重新进入画板。原制作副本已保留。"
          : undefined,
    };
  } catch {
    return {
      ...receipt,

      sourceIssue: pendingSource,
    };
  }
}
export async function readVideoBoardWorkspace(
  userId: string,
  projectId: string,
  db: Db = prisma,
  includeAssets = true
): Promise<VideoBoardWorkspace> {
  const project = await requireVideoBoardProject(userId, projectId, db);
  const row = await readVideoBoardRow(projectId, db);
  const document = row
    ? videoBoardDocumentSchema.parse(row.document)
    : { ...emptyVideoBoardDocument(), name: project.title.slice(0, 160) };
  const params = (project.generationParams ?? {}) as {
    videoStoryboard?: { assetSet?: { id?: string } };
    storyboardAssetSet?: { id?: string };
  };
  const setId =
    document.assetSetId ??
    params.videoStoryboard?.assetSet?.id ??
    params.storyboardAssetSet?.id;
  const history = row
    ? await db.$queryRaw<
        Array<{ version: number; createdAt: Date }>
      >`SELECT "version", "createdAt" FROM "VideoBoardRevision" WHERE "boardId"=${row.id} ORDER BY "version" DESC LIMIT 100`
    : [];
  return {
    episodeSource: await readEpisodeSource(userId, projectId, db),
    id: row?.id ?? projectId,
    version: row?.version ?? 0,
    document,
    history: history.map((item) => ({
      version: item.version,
      createdAt: item.createdAt.toISOString(),
    })),
    assets: includeAssets
      ? await assets(userId, projectId, setId, db, linkedBoardAssets(params))
      : [],
  };
}

export async function validateVideoBoardReferences(
  userId: string,
  projectId: string,
  document: VideoBoardDocument,
  db: Db = prisma,
  strict = false,
  importing = false
): Promise<VideoBoardReferenceIssue[]> {
  const project = await requireVideoBoardProject(userId, projectId, db);
  const generation = isGenerationBoard(projectId);
  const linked = linkedBoardAssets(project.generationParams);
  const episode = projectId.startsWith(EPISODE_BOARD_PREFIX);
  if (
    episode &&
    !importing &&
    !(await readEpisodeSource(userId, projectId, db))
  )
    throw new WritingHttpError(
      "分镜来源不存在，请从时间分镜重新进入本集制作。",
      409
    );
  if (
    generation &&
    (document.assetSetId ||
      document.cards.some(
        (card) => card.sourceSceneIds.length || card.sourceSnapshots?.length
      ))
  )
    throw new WritingHttpError(
      "请通过文件导入分镜，不可指定外部来源或套装",
      422
    );
  const issues: VideoBoardReferenceIssue[] = [];
  for (const card of document.cards) {
    for (const ref of card.muse?.media ?? [])
      await ownedMuseMedia(db, userId, projectId, ref);
    const mentions = parseVideoBoardMentions(card.prompt, card.references);
    issues.push(
      ...mentions.unresolved.map((mention) => ({
        cardId: card.id,
        message: `${mention.alias} 尚未选择具体素材`,
      }))
    );
    if (card.sourceSceneIds.length) {
      const scenes = await db.scene.findMany({
        where: { id: { in: card.sourceSceneIds }, projectId },
        select: { id: true },
      });
      if (new Set(card.sourceSceneIds).size !== scenes.length)
        throw new WritingHttpError("来源分镜不存在或不属于当前作品", 404);
    }
    for (const ref of card.references) {
      const issue = (message: string) =>
        issues.push({ cardId: card.id, referenceId: ref.id, message });
      if (ref.type === "image") {
        if (
          ref.imageLayout === CHARACTER_SHEET_INTENT &&
          ref.id === card.startImageReferenceId
        )
          issue(
            "四栏视频角色参考图用于角色外观。请选择实际开场画面作为起画图。"
          );
        if (!ref.mediaId) {
          issue(`${ref.alias} 尚未选择具体图片`);
          continue;
        }
        if (ref.mediaId.startsWith("upload:")) {
          const uploads = await db.$queryRaw<
            Array<{ contentHash: string }>
          >`SELECT "contentHash" FROM "VideoBoardUpload" WHERE "mimeType" LIKE 'image/%' AND "id"=${ref.mediaId.slice(7)} AND "userId"=${userId} AND "projectId"=${projectId}`;
          if (!uploads[0])
            throw new WritingHttpError("上传图片不存在或没有读取权限", 404);
          if (uploads[0].contentHash !== ref.contentHash)
            throw new WritingHttpError("上传图片版本不一致，请重新上传", 409);
          if (ref.assetId || ref.revisionId || ref.variantId)
            throw new WritingHttpError("上传图片不能伪装成素材版本", 409);
          continue;
        }
        const media = await db.libraryAssetMedia.findFirst({
          where: { id: ref.mediaId, userId },
          include: {
            reviews: { orderBy: { createdAt: "desc" } },
            variant: { include: { revision: { include: { asset: true } } } },
          },
        });
        const asset = media?.variant.revision.asset;
        if (
          !media ||
          !asset ||
          asset.userId !== userId ||
          media.variant.userId !== userId ||
          asset.deletedAt
        )
          throw new WritingHttpError("参考图片不存在或没有读取权限", 404);
        if (
          ref.assetId !== asset.id ||
          ref.revisionId !== media.variant.revisionId ||
          ref.variantId !== media.variantId ||
          ref.contentHash !== media.contentHash ||
          (ref.kind && ref.kind !== asset.kind)
        )
          throw new WritingHttpError(
            "参考图片版本不一致，请重新选择具体素材",
            409
          );
        if (generation) {
          await assertBoardAssetScope(db, userId, projectId, asset, linked);
          assertEpisodeAsset({
            linkedProjectId: asset.projectId,
            ref,
            media,
            userId,
            start: card.startImageReferenceId === ref.id,
          });
        }
        if (media.technicalStatus !== "valid")
          issue(`${ref.alias} 图片技术检查未通过`);
        if (
          !assetApprovedForScope(
            {
              ...media,
              reviews: media.reviews.map((review) => ({
                ...review,
                scope: review.scope as { purpose: string },
              })),
            },
            assetVariantScope({
              name: media.variant.name,
              axes: media.variant.axes as Record<string, unknown>,
            })
          )
        )
          issue(`${ref.alias} 尚未通过当前用途审核`);
      } else {
        if (!ref.assetId || !ref.voiceId || !ref.provider) {
          issue(`${ref.alias} 尚未选择音色`);
          continue;
        }
        const asset = await db.libraryAsset.findFirst({
          where: { id: ref.assetId, userId, deletedAt: null },
          include: { revisions: true },
        });
        if (!asset || asset.kind !== "character")
          throw new WritingHttpError("音色所属角色不存在或没有读取权限", 404);
        if (generation) {
          await assertBoardAssetScope(db, userId, projectId, asset, linked);
          if (
            asset.currentRevisionId !== ref.revisionId ||
            ref.kind !== "character"
          )
            throw new WritingHttpError("音色角色版本已变化，请重新选择", 409);
        }
        if (
          ref.name.normalize("NFKC").trim() !==
          asset.name.normalize("NFKC").trim()
        )
          throw new WritingHttpError(
            "音色角色名称与素材不一致，请重新关联正确角色",
            409
          );
        const revision = asset.revisions.find(
          (item) => item.id === ref.revisionId
        );
        if (!revision) throw new WritingHttpError("音色角色版本不存在", 409);
        const voice = assetSetVoice({
          assetId: asset.id,
          revisionId: revision.id,
          name: asset.name,
          kind: "character",
          images: [],
          definition: assetVoiceDefinition(
            revision.definition as Record<string, unknown>,
            readAssetVoice(asset.voice)
          ),
        });
        if (
          !voice ||
          voice.id !== ref.voiceId ||
          voice.provider !== ref.provider
        )
          issue(`${ref.alias} 音色已变化，请重新选择`);
      }
    }
  }
  if (strict && issues.length)
    throw new WritingHttpError(
      issues.map((issue) => issue.message).join("；"),
      409
    );
  return issues;
}

export async function saveVideoBoardWorkspace(
  userId: string,
  projectId: string,
  input: VideoBoardSave,
  transaction?: Prisma.TransactionClient,
  mode: "initial" | "revision" = "initial"
): Promise<VideoBoardWorkspace> {
  const initialImport = transaction && mode === "initial";
  const request = videoBoardSaveSchema.parse(input);
  const requestHash = hash(request);
  const write = async (db: Prisma.TransactionClient) => {
    await lockVideoBoard(db, projectId);
    const project = await requireVideoBoardProject(userId, projectId, db);
    if (
      initialImport &&
      (request.expectedVersion !== 0 ||
        !projectId.startsWith(EPISODE_BOARD_PREFIX))
    )
      throw new WritingHttpError("首次导入仅能用于空的整集制作工作台。", 409);
    const action = request.action ?? "save";
    const prior = await db.$queryRaw<
      Array<{ requestHash: string; receipt: VideoBoardWorkspace }>
    >`SELECT "requestHash", "receipt" FROM "VideoBoardOperation" WHERE "boardId"=${projectId} AND "userId"=${userId} AND "action"=${action} AND "operationId"=${request.operationId}`;
    if (prior[0]) {
      if (prior[0].requestHash !== requestHash)
        throw new WritingHttpError(
          "同一保存操作已用于不同内容，请保留输入并重新保存",
          409
        );
      const receipt = prior[0].receipt;
      return {
        ...receipt,
        assets: await assets(
          userId,
          projectId,
          receipt.document.assetSetId,
          db,
          linkedBoardAssets(project.generationParams)
        ),
      };
    }
    const row = await readVideoBoardRow(projectId, db);
    if ((row?.version ?? 0) !== request.expectedVersion)
      throw new WritingHttpError(
        "服务器已有新版本，本地修改已保留，请读取最新画板后比较保存",
        409
      );
    let document: VideoBoardDocument;
    if (request.action === "restore") {
      const history = await db.$queryRaw<
        Array<{ document: unknown }>
      >`SELECT "document" FROM "VideoBoardRevision" WHERE "boardId"=${projectId} AND "version"=${request.version}`;
      if (!history[0]) throw new WritingHttpError("历史版本不存在", 404);
      document = videoBoardDocumentSchema.parse(history[0].document);
    } else document = request.document;
    const previousDocument = row
      ? videoBoardDocumentSchema.parse(row.document)
      : undefined;
    for (const sceneId of [
      ...new Set(document.cards.flatMap((card) => card.sourceSceneIds)),
    ].sort())
      await lockLegacySceneWriter(db, sceneId);
    // 作者仅编辑正文时保留已采用来源；显式变更来源清单才重新读取快照。
    document = {
      ...document,
      cards: await Promise.all(
        document.cards.map(async (card) => {
          if (request.action === "restore") return card;
          const previous = previousDocument?.cards.find(
            (item) => item.id === card.id
          );
          if (
            previous &&
            JSON.stringify(previous.sourceSceneIds) ===
              JSON.stringify(card.sourceSceneIds)
          )
            return {
              ...card,
              sourceSnapshots: previous.sourceSnapshots ?? [],
            };
          const sourceSnapshots = await Promise.all(
            card.sourceSceneIds.map(async (sceneId) => {
              const scene = await db.scene.findFirst({
                where: { id: sceneId, projectId },
                select: {
                  id: true,
                  description: true,
                  dialogue: true,
                  narration: true,
                  duration: true,
                  cameraMovement: true,
                  actionBeat: true,
                  locationKey: true,
                },
              });
              if (!scene)
                throw new WritingHttpError(
                  "来源分镜不存在或不属于当前作品",
                  404
                );
              const pointer = await db.libraryShotPointer.findFirst({
                where: { sceneId, userId, projectId },
              });
              const binding = pointer?.currentBindingId
                ? await db.libraryAssetBinding.findFirst({
                    where: {
                      id: pointer.currentBindingId,
                      userId,
                      projectId,
                    },
                  })
                : null;
              return {
                sceneId,
                sourceHash: hash(scene),
                snapshot: {
                  ...scene,
                  ...(binding ? { bindingItems: binding.items } : {}),
                },
                ...(binding
                  ? {
                      sourceRevisionId: binding.scriptRevisionId,
                      bindingId: binding.id,
                      bindingHash: binding.contentHash,
                      bindingEpoch: pointer?.epoch ?? 0,
                    }
                  : {}),
              };
            })
          );
          return { ...card, sourceSnapshots };
        })
      ),
    };
    const assetIds = [
      ...new Set(
        document.cards.flatMap((card) =>
          card.references.flatMap((ref) => (ref.assetId ? [ref.assetId] : []))
        )
      ),
    ].sort();
    for (const assetId of assetIds)
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`library-asset:${assetId}`},0))`;
    const issues = await validateVideoBoardReferences(
      userId,
      projectId,
      document,
      db,
      false,
      !!initialImport
    );
    const oldCards = await db.$queryRaw<
      Array<{
        cardId: string;
        version: number;
        inputHash: string;
        archivedCard: VideoBoardCard | null;
      }>
    >`SELECT c."id" AS "cardId", c."currentVersion" AS "version", r."inputHash",
        CASE WHEN c.archived AND c.id = ANY(${document.cards.map((c) => c.id)}::text[]) THEN r.document END AS "archivedCard"
      FROM "VideoCard" c JOIN "VideoCardRevision" r ON r."boardId"=c."boardId" AND r."cardId"=c."id" AND r."version"=c."currentVersion" WHERE c."boardId"=${projectId}`;
    const versions = new Map(oldCards.map((card) => [card.cardId, card]));
    if (!transaction && request.action !== "restore") {
      const current = new Map(
        previousDocument?.cards.map((card) => [card.id, card])
      );
      for (const card of document.cards) {
        // 删除后再放回同一张卡，也要核对其最后一个版本。
        const previous =
          current.get(card.id) ?? versions.get(card.id)?.archivedCard;
        const original = previous && directorSourceHash(previous);
        if (original && original !== directorSourceHash(card))
          throw new WritingHttpError(
            `${card.title}：导演交接依据或原镜号已变更，请重新读取画板。如需更换来源，请从分镜重新导入。`,
            409
          );
      }
    }
    // 改回以前的样子时接着用那一版的编号，按那一版拍的片子就还算数。
    const hashes = new Map(
      document.cards.map((card) => [card.id, videoBoardCardInputHash(card)])
    );
    const past = await db.$queryRaw<
      Array<{ cardId: string; version: number; inputHash: string }>
    >`SELECT "cardId","version","inputHash" FROM "VideoCardRevision"
      WHERE "boardId"=${projectId} AND "inputHash" = ANY(${[...hashes.values()]}::text[]) ORDER BY "version"`;
    const reused = new Map(
      past
        .filter(
          // 核过价的重拍按新编号下单，不接着用旧编号。
          ({ cardId, inputHash }) =>
            mode !== "revision" && hashes.get(cardId) === inputHash
        )
        .map((item) => [item.cardId, item.version])
    );
    const latest = new Map(
      (
        await db.$queryRaw<
          Array<{ cardId: string; version: number }>
        >`SELECT "cardId",MAX("version")::int AS "version" FROM "VideoCardRevision" WHERE "boardId"=${projectId} GROUP BY "cardId"`
      ).map((item) => [item.cardId, item.version])
    );
    const nextDocument: VideoBoardDocument = {
      ...document,
      cards: document.cards.map((card) => {
        const old = versions.get(card.id);
        return {
          ...card,
          version:
            old && old.inputHash === hashes.get(card.id)
              ? old.version
              : (reused.get(card.id) ?? (latest.get(card.id) ?? 0) + 1),
        };
      }),
    };
    const nextVersion = (row?.version ?? 0) + 1;
    if (!row)
      await db.$executeRaw`INSERT INTO "VideoBoard" ("id","projectId","userId","version","document") VALUES (${projectId},${projectId},${userId},${nextVersion},${JSON.stringify(nextDocument)}::jsonb)`;
    else
      await db.$executeRaw`UPDATE "VideoBoard" SET "version"=${nextVersion},"document"=${JSON.stringify(nextDocument)}::jsonb,"updatedAt"=now() WHERE "id"=${projectId}`;
    await db.$executeRaw`INSERT INTO "VideoBoardRevision" ("boardId","version","document") VALUES (${projectId},${nextVersion},${JSON.stringify(nextDocument)}::jsonb)`;
    await db.$executeRaw`UPDATE "VideoCard" SET "archived"=true WHERE "boardId"=${projectId}`;
    for (const card of nextDocument.cards) {
      const version = card.version!;
      const inputHash = videoBoardCardInputHash(card);
      await db.$executeRaw`INSERT INTO "VideoCard" ("id","boardId","currentVersion","archived") VALUES (${card.id},${projectId},${version},false) ON CONFLICT ("boardId","id") DO UPDATE SET "currentVersion"=EXCLUDED."currentVersion","archived"=false`;
      if (
        versions.get(card.id)?.version === version ||
        reused.get(card.id) === version
      )
        continue;
      await db.$executeRaw`INSERT INTO "VideoCardRevision" ("boardId","cardId","version","document","inputHash") VALUES (${projectId},${card.id},${version},${JSON.stringify(card)}::jsonb,${inputHash})`;
      await db.$executeRaw`INSERT INTO "VideoCardInputRevision" ("boardId","cardId","cardVersion","snapshot","issues","inputHash") VALUES (${projectId},${card.id},${version},${JSON.stringify({ references: card.references, muse: card.muse, sourceSceneIds: card.sourceSceneIds, sourceSnapshots: card.sourceSnapshots, occurrences: parseVideoBoardMentions(card.prompt, card.references).occurrences })}::jsonb,${JSON.stringify(issues.filter((issue) => issue.cardId === card.id))}::jsonb,${inputHash})`;
    }
    const receipt = await readVideoBoardWorkspace(userId, projectId, db);
    // 前镜修改会改变后镜的判定。随每版画板回执留证，不把旧判定当作本次生成的授权。
    const scoped = new Set(
      nextDocument.cards
        .filter(
          (c) =>
            c.shotSources?.length ||
            c.direction?.shots.some((s) => s.continuityPlan)
        )
        .map((c) => c.id)
    );
    const continuityReview = scoped.size
      ? {
          version: 1,
          previousVersion: row?.version ?? null,
          boardVersion: nextVersion,
          shots: reviewVideoBoardContinuity(nextDocument.cards).filter((r) =>
            scoped.has(r.cardId)
          ),
        }
      : undefined;
    // 回执固化作品版本，候选目录始终按当前权限读取，避免每次保存复制整座个人素材库。
    await db.$executeRaw`INSERT INTO "VideoBoardOperation" ("boardId","userId","action","operationId","requestHash","receipt") VALUES (${projectId},${userId},${action},${request.operationId},${requestHash},${JSON.stringify({ ...receipt, assets: [], continuityReview })}::jsonb)`;
    return receipt;
  };
  return transaction
    ? write(transaction)
    : prisma.$transaction(write, { timeout: 30000 });
}
