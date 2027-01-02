import { readAssetVoice, ReviseAssetVoiceZ } from "@/lib/assets/voice";
import { voiceDisplayName } from "@/lib/voice-casting";
import { voiceFamilyOf } from "@/lib/tts-voice";
import { assetQuickVariant, assetVariantScope } from "@/lib/assets/authoring";
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  privateAssetObjectBelongsToUser,
  readPrivateAssetImage,
} from "./private-media";
import {
  AdoptAssetZ,
  AssetStateZ,
  BindSceneAssetsZ,
  ConfirmAssetPlanZ,
  CreateAssetVariantZ,
  CreateAssetZ,
  ReviewAssetMediaZ,
  ReviseAssetZ,
  SelectAssetMediaZ,
  assetApprovedForScope,
  scopeCovers,
  assetHash,
} from "@/lib/assets/contracts";
import type {
  AssetBindingItem,
  AssetBindingSnapshot,
  AssetInstanceSnapshot,
  AssetJson,
  AssetKind,
  AssetPlanRequest,
  AssetPlanSnapshot,
  AssetSnapshot,
  AssetScope,
} from "@/lib/assets/types";
export class AssetStoreError extends Error {
  constructor(
    message: string,
    public status = 409,
    public code = "ASSET_CONFLICT"
  ) {
    super(message);
    this.name = "AssetStoreError";
  }
}
export type AssetTransaction = Prisma.TransactionClient;
type AssetDb = AssetTransaction | PrismaClient;
export const assetJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export const assetTransaction = <T>(fn: (tx: AssetTransaction) => Promise<T>) =>
  prisma.$transaction(fn, { timeout: 20_000 });
async function lock(tx: AssetTransaction, key: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
}
function expected(actual: number, version: number) {
  if (actual !== version)
    throw new AssetStoreError("服务器已有新版本，请保留本地修改并重新加载");
}
const notFound = () =>
  new AssetStoreError("素材或引用不存在", 404, "ASSET_NOT_FOUND");
export async function lockAsset(
  tx: AssetTransaction,
  userId: string,
  id: string
) {
  await lock(tx, `library-asset:${id}`);
  const a = await tx.libraryAsset.findFirst({
    where: { id, userId, deletedAt: null },
  });
  if (!a) throw notFound();
  return a;
}
export async function lockAssetPlan(
  tx: AssetTransaction,
  userId: string,
  id: string
) {
  await lock(tx, `library-plan:${id}`);
  const p = await tx.libraryAssetPlan.findFirst({ where: { id, userId } });
  if (!p) throw notFound();
  return p;
}
export async function ownProject(db: AssetDb, userId: string, id: string) {
  const p = await db.project.findFirst({
    where: { id, userId },
    select: { id: true },
  });
  if (!p) throw notFound();
  return p;
}
async function ownMedia(
  db: AssetDb,
  userId: string,
  id: string,
  assetId?: string
) {
  const m = await db.libraryAssetMedia.findFirst({
    where: { id, userId },
    include: {
      variant: { include: { revision: { include: { asset: true } } } },
      reviews: { orderBy: { createdAt: "desc" } },
    },
  });
  if (
    !m ||
    m.variant.userId !== userId ||
    m.variant.revision.asset.userId !== userId ||
    m.variant.revision.asset.deletedAt ||
    (assetId && m.variant.assetId !== assetId)
  )
    throw notFound();
  if (m.variant.assetId !== m.variant.revision.assetId)
    throw new AssetStoreError("媒体版本链不一致");
  return m;
}
function reviewScope(scope: Prisma.JsonValue) {
  return scope as unknown as AssetScope;
}
export async function requireAssetMedia(
  userId: string,
  id: string,
  scope?: AssetScope,
  db: AssetDb = prisma
) {
  const m = await ownMedia(db, userId, id);
  if (
    scope &&
    !assetApprovedForScope(
      {
        ...m,
        reviews: m.reviews.map((r) => ({ ...r, scope: reviewScope(r.scope) })),
      },
      scope
    )
  )
    throw new AssetStoreError(
      "参考图尚未通过当前用途审核",
      409,
      "ASSET_NOT_APPROVED"
    );
  await readPrivateAssetImage(userId, m.objectKey, m.contentHash);
  return m;
}
export const snapshotInclude = {
  revisions: {
    orderBy: { number: "desc" as const },
    include: {
      variants: {
        orderBy: { createdAt: "asc" as const },
        include: {
          media: {
            orderBy: { createdAt: "desc" as const },
            include: { reviews: { orderBy: { createdAt: "desc" as const } } },
          },
        },
      },
    },
  },
  instances: {
    include: { states: { orderBy: { createdAt: "asc" as const } } },
  },
  plans: {
    orderBy: { createdAt: "desc" as const },
    take: 30,
    include: {
      jobs: {
        orderBy: { ordinal: "asc" as const },
        include: { attempts: { orderBy: { number: "asc" as const } } },
      },
    },
  },
};
type AssetRow = Prisma.LibraryAssetGetPayload<{
  include: typeof snapshotInclude;
}>;
function planSnapshot(
  p: Prisma.LibraryAssetPlanGetPayload<{
    include: { jobs: { include: { attempts: true } } };
  }>
): AssetPlanSnapshot {
  return {
    id: p.id,
    assetId: p.assetId,
    variantId: p.variantId,
    status: p.status,
    version: p.version,
    planHash: p.planHash,
    request: p.request as unknown as AssetPlanRequest,
    maxCalls: p.maxCalls,
    usedCalls: p.usedCalls,
    runEpoch: p.runEpoch,
    error: p.error,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    jobs: p.jobs.map((j) => ({
      id: j.id,
      ordinal: j.ordinal,
      status: j.status,
      error: j.error,
      attempts: j.attempts.map((a) => ({
        id: a.id,
        status: a.status,
        errorCode: a.errorCode,
        outputMediaId: a.outputMediaId,
      })),
    })),
  };
}
function instanceSnapshot(
  i: Prisma.LibraryAssetInstanceGetPayload<{ include: { states: true } }>
): AssetInstanceSnapshot {
  return {
    id: i.id,
    projectId: i.projectId,
    assetId: i.assetId,
    revisionId: i.revisionId,
    name: i.name,
    version: i.version,
    states: i.states.map((s) => ({ ...s, data: s.data as AssetJson })),
  };
}
export function assetSnapshot(a: AssetRow): AssetSnapshot {
  const revisions = a.revisions.map((r) => ({
    id: r.id,
    number: r.number,
    definition: r.definition as AssetJson,
    source: r.source as AssetJson,
    contentHash: r.contentHash,
    createdAt: r.createdAt.toISOString(),
    variants: r.variants.map((v) => ({
      id: v.id,
      revisionId: v.revisionId,
      name: v.name,
      role: v.role as "base" | "derived",
      axes: v.axes as AssetJson,
      parentMediaIds: v.parentMediaIds as string[],
      selectedMediaId: v.selectedMediaId,
      selectionVersion: v.selectionVersion,
      media: v.media.map((m) => ({
        id: m.id,
        ...(m.name && { name: m.name }),
        variantId: m.variantId,
        contentHash: m.contentHash,
        width: m.width,
        height: m.height,
        byteSize: m.byteSize,
        mimeType: m.mimeType,
        technicalStatus: m.technicalStatus,
        lateCandidate: (m.receipt as AssetJson | null)?.lateCandidate === true,
        ...(typeof (m.receipt as AssetJson | null)?.requestedSize === "string"
          ? {
              requestedSize: (m.receipt as { requestedSize: string })
                .requestedSize,
            }
          : {}),
        source: m.source,
        contentUrl: `/api/asset-media/${m.id}/content`,
        createdAt: m.createdAt.toISOString(),
        reviews: m.reviews.map((q) => ({
          id: q.id,
          mediaId: q.mediaId,
          contentHash: q.contentHash,
          scope: reviewScope(q.scope),
          status: q.status,
          aiStatus: q.aiStatus,
          note: q.note,
          revokedAt: q.revokedAt?.toISOString() ?? null,
          createdAt: q.createdAt.toISOString(),
        })),
      })),
    })),
  }));
  const revision = revisions.find((r) => r.id === a.currentRevisionId);
  if (!revision) throw new AssetStoreError("素材当前设定缺失");
  return {
    id: a.id,
    kind: a.kind as AssetKind,
    ...(a.projectId ? { projectId: a.projectId } : {}),
    ...(a.kind === "character"
      ? {
          voice: readAssetVoice(a.voice) ?? readAssetVoice(revision.definition),
        }
      : {}),
    name: a.name,
    version: a.version,
    currentRevisionId: a.currentRevisionId,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    revision,
    revisions,
    instances: a.instances.map(instanceSnapshot),
    plans: a.plans.map(planSnapshot),
  };
}
export async function readAsset(
  userId: string,
  id: string,
  db: AssetDb = prisma
) {
  const a = await db.libraryAsset.findFirst({
    where: { id, userId, deletedAt: null },
    include: snapshotInclude,
  });
  if (!a) throw notFound();
  return assetSnapshot(a);
}
export async function listAssets(
  userId: string,
  filter: {
    kind?: AssetKind;
    projectId?: string;
    projectWorkspace?: boolean;
    /** 只看为这部作品准备的。 */
    workspaceId?: string;
    query?: string;
    q?: string;
    page?: number;
    pageSize?: number;
  } = {}
) {
  const page = Math.max(1, filter.page ?? 1),
    pageSize = Math.min(50, Math.max(1, filter.pageSize ?? 20));
  if (filter.projectId) await ownProject(prisma, userId, filter.projectId);
  const where: Prisma.LibraryAssetWhereInput = {
    userId,
    deletedAt: null,
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.workspaceId
      ? {
          revisions: {
            some: {
              source: { path: ["workspaceId"], equals: filter.workspaceId },
            },
          },
        }
      : {}),
    ...(filter.query || filter.q
      ? { name: { contains: filter.query || filter.q, mode: "insensitive" } }
      : {}),
    ...(filter.projectId && filter.projectWorkspace
      ? { projectId: filter.projectId }
      : {
          projectId: null,
          ...(filter.projectId
            ? { instances: { some: { projectId: filter.projectId, userId } } }
            : {}),
        }),
  };
  const [rows, total] = await Promise.all([
    prisma.libraryAsset.findMany({
      where,
      include: snapshotInclude,
      orderBy: { updatedAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.libraryAsset.count({ where }),
  ]);
  return { items: rows.map(assetSnapshot), total, page, pageSize };
}

export async function readAssetsByIds(
  userId: string,
  projectId: string | undefined,
  ids: string[]
) {
  if (projectId) await ownProject(prisma, userId, projectId);
  const rows = await prisma.libraryAsset.findMany({
    where: {
      userId,
      projectId: projectId ?? null,
      deletedAt: null,
      id: { in: ids },
    },
    include: snapshotInclude,
  });
  return { items: rows.map(assetSnapshot) };
}

export async function createAsset(
  userId: string,
  raw: z.input<typeof CreateAssetZ>
) {
  const id = await assetTransaction((tx) => createAssetRecord(tx, userId, raw));
  return readAsset(userId, id);
}

export async function createAssetRecord(
  tx: AssetTransaction,
  userId: string,
  raw: z.input<typeof CreateAssetZ>
) {
  const input = CreateAssetZ.parse(raw);
  if (input.projectId) await ownProject(tx, userId, input.projectId);
  await lock(tx, `library-op:${userId}:${input.operationId}`);
  const prior = await tx.libraryAsset.findUnique({
    where: { userId_operationId: { userId, operationId: input.operationId } },
    include: { revisions: true },
  });
  if (prior) {
    const first = prior.revisions.find((r) => r.number === 1);
    if (
      prior.kind !== input.kind ||
      prior.projectId !== (input.projectId ?? null) ||
      prior.name !== input.name ||
      first?.contentHash !==
        assetHash({ definition: input.definition, source: input.source })
    )
      throw new AssetStoreError("同一操作标识已用于其他输入");
    return prior.id;
  }
  const revisionId = randomUUID();
  const a = await tx.libraryAsset.create({
    data: {
      userId,
      kind: input.kind,
      projectId: input.projectId,
      name: input.name,
      operationId: input.operationId,
      currentRevisionId: revisionId,
    },
  });
  await tx.libraryAssetRevision.create({
    data: {
      id: revisionId,
      assetId: a.id,
      number: 1,
      definition: assetJson(input.definition),
      source: assetJson(input.source),
      contentHash: assetHash({
        definition: input.definition,
        source: input.source,
      }),
      variants: {
        create: {
          userId,
          assetId: a.id,
          name: "主参考",
          role: "base",
          axes: {},
        },
      },
    },
  });
  return a.id;
}
export async function reviseAsset(
  userId: string,
  id: string,
  raw: z.input<typeof ReviseAssetZ>
) {
  const input = ReviseAssetZ.parse(raw);
  await assetTransaction(async (tx) => {
    const a = await lockAsset(tx, userId, id);
    expected(a.version, input.expectedVersion);
    const previous = await tx.libraryAssetRevision.findUniqueOrThrow({
      where: { id: a.currentRevisionId },
    });
    const hash = assetHash({
      definition: input.definition,
      source: input.source,
    });
    if (previous.contentHash === hash) {
      await tx.libraryAsset.update({
        where: { id },
        data: { name: input.name, version: { increment: 1 } },
      });
      return;
    }
    const r = await tx.libraryAssetRevision.create({
      data: {
        assetId: id,
        number: a.version + 1,
        definition: assetJson(input.definition),
        source: assetJson(input.source),
        contentHash: hash,
        variants: {
          create: {
            userId,
            assetId: id,
            name: "主参考",
            role: "base",
            axes: {},
          },
        },
      },
    });
    await tx.libraryAsset.update({
      where: { id },
      data: {
        name: input.name,
        version: { increment: 1 },
        currentRevisionId: r.id,
      },
    });
  });
  return readAsset(userId, id);
}
/** 用回以前的样子，连同那时的图和换装。 */
export async function restoreAssetRevision(
  userId: string,
  id: string,
  input: { revisionId: string; expectedVersion: number }
) {
  await assetTransaction(async (tx) => {
    const asset = await lockAsset(tx, userId, id);
    expected(asset.version, input.expectedVersion);
    const revision = await tx.libraryAssetRevision.findFirst({
      where: { id: input.revisionId, assetId: id },
      select: { id: true },
    });
    if (!revision) throw notFound();
    await tx.libraryAsset.update({
      where: { id },
      data: { currentRevisionId: revision.id, version: { increment: 1 } },
    });
  });
  return readAsset(userId, id);
}
export async function reviseAssetVoice(
  userId: string,
  id: string,
  raw: z.input<typeof ReviseAssetVoiceZ>
) {
  const input = ReviseAssetVoiceZ.parse(raw);
  await assetTransaction(async (tx) => {
    const asset = await lockAsset(tx, userId, id);
    if (asset.kind !== "character")
      throw new AssetStoreError("此入口仅用于角色音色", 400);
    if (asset.projectId) await ownProject(tx, userId, asset.projectId);
    const voice = {
      voiceId: input.voiceId,
      voiceProvider: input.voiceId ? voiceFamilyOf(input.voiceId) : "",
      voiceName: voiceDisplayName(input.voiceId) ?? "",
      voiceDirection: input.voiceDirection,
    };
    // 网络重试可能重复发送同一次修改，已生效的内容可直接返回。
    if (assetHash(asset.voice) === assetHash(voice)) return;
    expected(asset.version, input.expectedVersion);
    await tx.libraryAsset.update({
      where: { id },
      data: { voice: assetJson(voice), version: { increment: 1 } },
    });
  });
  return readAsset(userId, id);
}
export async function createAssetVariant(
  userId: string,
  id: string,
  raw: z.input<typeof CreateAssetVariantZ>
) {
  const input = CreateAssetVariantZ.parse(raw);
  const createdVariantId = await assetTransaction(async (tx) => {
    const a = await lockAsset(tx, userId, id);
    const variantId = input.operationId
      ? assetHash({ assetId: id, operationId: input.operationId })
      : randomUUID();
    const prior = await tx.libraryAssetVariant.findFirst({
      where: { id: variantId, assetId: id, userId },
    });
    if (prior) {
      if (
        prior.revisionId !== input.revisionId ||
        prior.name !== input.name ||
        assetHash(prior.axes) !== assetHash(input.axes) ||
        assetHash(prior.parentMediaIds) !== assetHash(input.parentMediaIds)
      )
        throw new AssetStoreError("此操作已保存其他造型，请重新打开素材");
      return prior.id;
    }
    expected(a.version, input.expectedVersion);
    if (input.revisionId !== a.currentRevisionId)
      throw new AssetStoreError("请在当前设定版本创建变体");
    if (input.axes.intent !== undefined) {
      const quick = assetQuickVariant(
        typeof input.axes.intent === "string" ? input.axes.intent : undefined
      );
      if (
        !quick ||
        quick.kind !== a.kind ||
        quick.axis !== input.axes.axis ||
        quick.fields.some(
          ([key]) =>
            typeof input.axes[key] !== "string" ||
            !(input.axes[key] as string).trim() ||
            (input.axes[key] as string).length > 300
        ) ||
        (input.axes.intent === "prop-hold" &&
          !["左手", "右手"].includes(String(input.axes.hand)))
      ) {
        throw new AssetStoreError("请核对变体用途和必填设定", 400);
      }
    }
    let hasOwnBaseAnchor = false;
    for (const mediaId of input.parentMediaIds) {
      const media = await ownMedia(tx, userId, mediaId);
      if (
        media.variant.assetId === id &&
        media.variant.revisionId === input.revisionId &&
        media.variant.role === "base"
      ) {
        if (media.variant.selectedMediaId !== media.id)
          throw new AssetStoreError("本素材基础主锚尚未选定");
        await requireAssetMedia(
          userId,
          mediaId,
          { purpose: media.variant.name },
          tx
        );
        hasOwnBaseAnchor = true;
      }
    }
    if (!hasOwnBaseAnchor)
      throw new AssetStoreError(
        "派生变体必须包含本素材同设定版本已选且已审的基础主锚"
      );
    await tx.libraryAssetVariant.create({
      data: {
        id: variantId,
        userId,
        assetId: id,
        revisionId: input.revisionId,
        name: input.name,
        role: "derived",
        axes: assetJson(input.axes),
        parentMediaIds: input.parentMediaIds,
      },
    });
    return variantId;
  });
  return { ...(await readAsset(userId, id)), createdVariantId };
}
export type RegisterAssetMediaInput = {
  variantId: string;
  objectKey: string;
  contentHash: string;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  source: string;
  receipt?: unknown;
  attemptId?: string;
  technicalStatus?: string;
};
async function registerAssetMediaRecord(
  userId: string,
  input: RegisterAssetMediaInput,
  db: AssetDb = prisma
) {
  const v = await db.libraryAssetVariant.findFirst({
    where: { id: input.variantId, userId },
    include: { revision: { include: { asset: true } } },
  });
  if (
    !v ||
    v.assetId !== v.revision.assetId ||
    v.revision.asset.userId !== userId ||
    v.revision.asset.deletedAt
  )
    throw notFound();
  if (
    !/^[a-f0-9]{64}$/.test(input.contentHash) ||
    input.byteSize <= 0 ||
    input.width <= 0 ||
    input.height <= 0 ||
    !privateAssetObjectBelongsToUser(userId, input.objectKey)
  )
    throw new AssetStoreError("媒体文件信息不合法", 400);
  if (input.attemptId) {
    const prior = await db.libraryAssetMedia.findUnique({
      where: { attemptId: input.attemptId },
    });
    if (prior) {
      if (
        prior.userId !== userId ||
        prior.variantId !== v.id ||
        prior.contentHash !== input.contentHash
      )
        throw new AssetStoreError("生成回执与媒体不一致");
      return prior;
    }
  }
  return db.libraryAssetMedia.create({
    data: {
      userId,
      variantId: v.id,
      objectKey: input.objectKey,
      contentHash: input.contentHash,
      mimeType: input.mimeType,
      width: input.width,
      height: input.height,
      byteSize: input.byteSize,
      source: input.source,
      receipt: assetJson(input.receipt ?? {}),
      attemptId: input.attemptId,
      technicalStatus: input.technicalStatus ?? "valid",
    },
  });
}
export async function registerAssetMedia(
  userId: string,
  input: RegisterAssetMediaInput,
  db?: AssetDb
): Promise<Prisma.LibraryAssetMediaGetPayload<object>>;
export async function registerAssetMedia(
  userId: string,
  assetId: string,
  input: RegisterAssetMediaInput & {
    expectedVersion: number;
    operationId: string;
  }
): Promise<Prisma.LibraryAssetMediaGetPayload<object>>;
export async function registerAssetMedia(
  userId: string,
  assetOrInput: string | RegisterAssetMediaInput,
  inputOrDb?:
    | (RegisterAssetMediaInput & {
        expectedVersion: number;
        operationId: string;
      })
    | AssetDb
) {
  if (typeof assetOrInput !== "string")
    return registerAssetMediaRecord(
      userId,
      assetOrInput,
      (inputOrDb as AssetDb) ?? prisma
    );
  const input = inputOrDb as RegisterAssetMediaInput & {
    expectedVersion: number;
    operationId: string;
  };
  return assetTransaction(async (tx) => {
    const a = await lockAsset(tx, userId, assetOrInput);
    expected(a.version, input.expectedVersion);
    const v = await tx.libraryAssetVariant.findFirst({
      where: {
        id: input.variantId,
        assetId: a.id,
        userId,
        revisionId: a.currentRevisionId,
      },
    });
    if (!v) throw notFound();
    await lock(tx, `library-upload:${userId}:${input.operationId}`);
    const prior = await tx.libraryAssetMedia.findFirst({
      where: {
        userId,
        receipt: { path: ["operationId"], equals: input.operationId },
      },
    });
    if (prior) {
      if (prior.variantId !== v.id || prior.contentHash !== input.contentHash)
        throw new AssetStoreError("上传操作标识已用于不同内容");
      return prior;
    }
    return registerAssetMediaRecord(
      userId,
      {
        ...input,
        receipt: {
          ...((input.receipt as AssetJson) ?? {}),
          operationId: input.operationId,
        },
      },
      tx
    );
  });
}
async function requireCurrentVariantAnchor(
  tx: AssetTransaction,
  userId: string,
  media: Awaited<ReturnType<typeof ownMedia>>
) {
  const axes = media.variant.axes as AssetJson | null;
  const kind = media.variant.revision.asset.kind;
  const quick = assetQuickVariant(
    typeof axes?.intent === "string" ? axes.intent : undefined
  );
  const wardrobe = kind === "character" && axes?.axis === "造型";
  if (!wardrobe && quick?.kind !== kind) return;
  const parents = media.variant.parentMediaIds as string[];
  const base = await tx.libraryAssetVariant.findFirst({
    where: {
      userId,
      assetId: media.variant.assetId,
      revisionId: media.variant.revisionId,
      role: "base",
    },
  });
  if (
    !base?.selectedMediaId ||
    !parents.includes(base.selectedMediaId) ||
    (media.receipt as AssetJson | null)?.lateCandidate === true
  )
    throw new AssetStoreError(
      wardrobe
        ? "基础定妆已变更，请按当前基础定妆重新准备此造型"
        : "基础主参考已变化，请按当前主图重新准备此版本"
    );
  await requireAssetMedia(
    userId,
    base.selectedMediaId,
    { purpose: base.name },
    tx
  );
}

export async function selectAssetMedia(
  userId: string,
  id: string,
  raw: z.input<typeof SelectAssetMediaZ>
) {
  await assetTransaction((tx) =>
    selectAssetMediaInTransaction(tx, userId, id, raw)
  );
  return readAsset(userId, id);
}
export async function selectAssetMediaInTransaction(
  tx: AssetTransaction,
  userId: string,
  id: string,
  raw: z.input<typeof SelectAssetMediaZ>
) {
  const input = SelectAssetMediaZ.parse(raw);
  const a = await lockAsset(tx, userId, id);
  const m = await ownMedia(tx, userId, input.mediaId, id);
  await readPrivateAssetImage(userId, m.objectKey, m.contentHash);
  if (
    m.variantId !== input.variantId ||
    m.variant.revisionId !== a.currentRevisionId
  )
    throw new AssetStoreError("候选不属于当前素材版本");
  expected(m.variant.selectionVersion, input.expectedSelectionVersion);
  if (m.technicalStatus !== "valid")
    throw new AssetStoreError("媒体文件尚未通过技术检查");
  await requireCurrentVariantAnchor(tx, userId, m);
  const changed = await tx.libraryAssetVariant.updateMany({
    where: {
      id: m.variantId,
      selectionVersion: input.expectedSelectionVersion,
    },
    data: { selectedMediaId: m.id, selectionVersion: { increment: 1 } },
  });
  if (changed.count !== 1) throw new AssetStoreError("主图已变更");
  await tx.libraryAssetSelection.create({
    data: {
      variantId: m.variantId,
      mediaId: m.id,
      contentHash: m.contentHash,
      number: input.expectedSelectionVersion + 1,
    },
  });
}
export async function reviewAssetMedia(
  userId: string,
  id: string,
  raw: z.input<typeof ReviewAssetMediaZ>
) {
  await assetTransaction((tx) =>
    reviewAssetMediaInTransaction(tx, userId, id, raw)
  );
  return readAsset(userId, id);
}
export async function reviewAssetMediaInTransaction(
  tx: AssetTransaction,
  userId: string,
  id: string,
  raw: z.input<typeof ReviewAssetMediaZ>
) {
  const input = ReviewAssetMediaZ.parse(raw);
  await lockAsset(tx, userId, id);
  const m = await ownMedia(tx, userId, input.mediaId, id);
  await readPrivateAssetImage(userId, m.objectKey, m.contentHash);
  if (m.technicalStatus !== "valid")
    throw new AssetStoreError("损坏文件不能通过人工审核");
  if (input.status === "rejected") {
    const prior = m.reviews.filter(
      (r) =>
        r.status === "approved" &&
        !r.revokedAt &&
        assetHash(r.scope) === assetHash(input.scope)
    );
    await tx.libraryAssetReview.updateMany({
      where: { id: { in: prior.map((r) => r.id) } },
      data: { revokedAt: new Date() },
    });
  }
  await tx.libraryAssetReview.create({
    data: {
      userId,
      mediaId: m.id,
      contentHash: m.contentHash,
      scope: assetJson(input.scope),
      status: input.status,
      aiStatus: "unknown",
      note: input.note,
    },
  });
}
export async function revokeAssetReview(
  userId: string,
  id: string,
  reviewId: string
) {
  await assetTransaction(async (tx) => {
    await lockAsset(tx, userId, id);
    const r = await tx.libraryAssetReview.findFirst({
      where: { id: reviewId, userId },
      include: { media: { include: { variant: true } } },
    });
    if (!r || r.media.variant.assetId !== id) throw notFound();
    await tx.libraryAssetReview.update({
      where: { id: reviewId },
      data: { revokedAt: new Date() },
    });
  });
  return readAsset(userId, id);
}
export async function deleteAsset(
  userId: string,
  id: string,
  expectedVersion: number
) {
  await assetTransaction(async (tx) => {
    const a = await lockAsset(tx, userId, id);
    expected(a.version, expectedVersion);
    if (await tx.libraryAssetInstance.count({ where: { assetId: id } }))
      throw new AssetStoreError("素材已被作品采用，请保留历史版本");
    await tx.libraryAsset.update({
      where: { id },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
  });
}
export async function adoptAsset(
  userId: string,
  id: string,
  raw: z.input<typeof AdoptAssetZ>,
  transaction?: AssetTransaction,
  assetSetId?: string
) {
  const input = AdoptAssetZ.parse(raw);
  const adopt = async (tx: AssetTransaction) => {
    const asset = await lockAsset(tx, userId, id);
    if (asset.projectId && asset.projectId !== input.projectId) {
      const set =
        assetSetId &&
        (await tx.libraryAssetSet.findFirst({
          where: { id: assetSetId, userId },
          select: { members: true },
        }));
      const members = set && Array.isArray(set.members) ? set.members : [];
      if (
        !members.some(
          (member) =>
            member &&
            typeof member === "object" &&
            !Array.isArray(member) &&
            member.assetId === id &&
            member.revisionId === input.revisionId
        )
      )
        throw new AssetStoreError(
          "剧内素材只能在所属剧内直接采用，请先将素材套装入库。"
        );
    }
    await ownProject(tx, userId, input.projectId);
    const r = await tx.libraryAssetRevision.findFirst({
      where: { id: input.revisionId, assetId: id },
    });
    if (!r) throw notFound();
    await lock(tx, `library-adopt:${userId}:${input.operationId}`);
    const prior = await tx.libraryAssetInstance.findUnique({
      where: { userId_operationId: { userId, operationId: input.operationId } },
      include: { states: true },
    });
    if (prior) {
      if (
        prior.assetId !== id ||
        prior.projectId !== input.projectId ||
        prior.revisionId !== input.revisionId ||
        prior.name !== input.name
      )
        throw new AssetStoreError("采用操作标识已用于不同输入");
      return instanceSnapshot(prior);
    }
    const i = await tx.libraryAssetInstance.create({
      data: {
        userId,
        assetId: id,
        projectId: input.projectId,
        revisionId: input.revisionId,
        name: input.name,
        operationId: input.operationId,
      },
      include: { states: true },
    });
    await tx.libraryAssetAdoption.create({
      data: {
        instanceId: i.id,
        revisionId: i.revisionId,
        number: 1,
        operationId: input.operationId,
      },
    });
    return instanceSnapshot(i);
  };
  return transaction ? adopt(transaction) : assetTransaction(adopt);
}
export async function readAssetInstance(
  userId: string,
  id: string,
  db: AssetDb = prisma
) {
  const i = await db.libraryAssetInstance.findFirst({
    where: { id, userId },
    include: { states: true, asset: true },
  });
  if (!i || i.asset.userId !== userId || i.asset.deletedAt) throw notFound();
  await ownProject(db, userId, i.projectId);
  return instanceSnapshot(i);
}
export async function listProjectAssetInstances(
  userId: string,
  projectId: string
) {
  await ownProject(prisma, userId, projectId);
  const rows = await prisma.libraryAssetInstance.findMany({
    where: { userId, projectId, asset: { deletedAt: null } },
    include: { states: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(instanceSnapshot);
}
export async function createAssetState(
  userId: string,
  instanceId: string,
  raw: z.input<typeof AssetStateZ>,
  transaction?: AssetTransaction
) {
  const input = AssetStateZ.parse(raw);
  const create = async (tx: AssetTransaction) => {
    await lock(tx, `library-instance:${instanceId}`);
    await readAssetInstance(userId, instanceId, tx);
    if (input.parentStateId) {
      const parent = await tx.libraryAssetState.findFirst({
        where: { id: input.parentStateId, instanceId },
      });
      if (!parent) throw notFound();
      if (parent.storyBranchId !== input.storyBranchId)
        throw new AssetStoreError("跨叙事分支状态须先明确分支来源");
    }
    const hash = assetHash({
      scriptRevisionId: input.scriptRevisionId,
      occurrenceId: input.occurrenceId,
      storyBranchId: input.storyBranchId,
      storyTime: input.storyTime,
      data: input.data,
      parentStateId: input.parentStateId,
    });
    const prior = await tx.libraryAssetState.findUnique({
      where: {
        instanceId_operationId: { instanceId, operationId: input.operationId },
      },
    });
    if (prior) {
      if (prior.contentHash !== hash)
        throw new AssetStoreError("状态操作标识已用于不同输入");
      return { ...prior, data: prior.data as AssetJson };
    }
    const s = await tx.libraryAssetState.create({
      data: {
        instanceId,
        ...input,
        data: assetJson(input.data),
        contentHash: hash,
      },
    });
    return { ...s, data: s.data as AssetJson };
  };
  return transaction ? create(transaction) : assetTransaction(create);
}
async function checkBindingItems(
  tx: AssetTransaction,
  userId: string,
  projectId: string,
  items: AssetBindingItem[],
  source: { scriptRevisionId: string; storyBranchId: string }
) {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.instanceId))
      throw new AssetStoreError("同一实例不能重复绑定");
    seen.add(item.instanceId);
    const i = await readAssetInstance(userId, item.instanceId, tx);
    const adopted =
      i.revisionId === item.revisionId ||
      !!(await tx.libraryAssetAdoption.findFirst({
        where: { instanceId: i.id, revisionId: item.revisionId },
      }));
    if (i.projectId !== projectId || !adopted)
      throw new AssetStoreError("实例不属于本作品或尚未采用该设定版本");
    const m = await ownMedia(tx, userId, item.mediaId, i.assetId);
    if (
      m.variantId !== item.variantId ||
      m.variant.revisionId !== item.revisionId ||
      m.contentHash !== item.contentHash
    )
      throw new AssetStoreError("媒体与冻结设定不一致");
    if (
      item.required &&
      !assetApprovedForScope(
        {
          ...m,
          reviews: m.reviews.map((r) => ({
            ...r,
            scope: reviewScope(r.scope),
          })),
        },
        item.scope
      )
    )
      throw new AssetStoreError("必需参考尚未通过当前用途审核");
    const axes = m.variant.axes as AssetJson;
    if (
      typeof axes?.intent === "string" &&
      assetQuickVariant(axes.intent) &&
      !scopeCovers(item.scope, {
        ...assetVariantScope({ name: m.variant.name, axes }),
        style: item.scope.style,
      })
    )
      throw new AssetStoreError("请选择与此机位或状态相符的审核用途");
    await requireCurrentVariantAnchor(tx, userId, m);
    const states = await tx.libraryAssetState.findMany({
      where: {
        id: { in: [item.startStateRevisionId, item.endStateRevisionId] },
        instanceId: i.id,
      },
    });
    if (
      states.some(
        (s) =>
          s.scriptRevisionId !== source.scriptRevisionId ||
          s.storyBranchId !== source.storyBranchId
      )
    )
      throw new AssetStoreError("状态不属于本镜脚本版本或叙事分支");
    await readPrivateAssetImage(userId, m.objectKey, m.contentHash);
    if (
      !states.some((s) => s.id === item.startStateRevisionId) ||
      !states.some((s) => s.id === item.endStateRevisionId)
    )
      throw new AssetStoreError("剧情起止状态引用错误");
  }
  for (const item of items) {
    if (item.relation) {
      const target = await tx.libraryAssetInstance.findFirst({
        where: { id: item.relation.targetInstanceId, userId, projectId },
        include: { asset: true },
      });
      const kind =
        item.relation.type === "embedded_in" ? "location" : "character";
      if (!target || target.asset.kind !== kind)
        throw new AssetStoreError("道具关联目标类型错误");
    }
    if (
      item.relation &&
      (!seen.has(item.relation.targetInstanceId) ||
        item.relation.targetInstanceId === item.instanceId)
    )
      throw new AssetStoreError("持有或嵌入对象须绑定本镜的另一实例");
  }
}
async function assertPropHolderExclusivity(
  tx: AssetTransaction,
  userId: string,
  projectId: string,
  sceneId: string,
  input: z.infer<typeof BindSceneAssetsZ>
) {
  const candidates = input.items.filter(
    (i) => i.relation && ["held_by", "worn_by"].includes(i.relation.type)
  );
  if (!candidates.length) return;
  const props = await tx.libraryAssetInstance.findMany({
    where: {
      id: { in: candidates.map((i) => i.instanceId) },
      userId,
      projectId,
      asset: { kind: "prop" },
    },
    select: { id: true },
  });
  const propIds = new Set(props.map((p) => p.id));
  const pointers = await tx.libraryShotPointer.findMany({
    where: {
      userId,
      projectId,
      sceneId: { not: sceneId },
      currentBindingId: { not: null },
    },
    select: { currentBindingId: true },
  });
  const current = await tx.libraryAssetBinding.findMany({
    where: {
      id: { in: pointers.map((p) => p.currentBindingId!) },
      userId,
      projectId,
      scriptRevisionId: input.scriptRevisionId,
      storyBranchId: input.storyBranchId,
      storyTime: input.storyTime,
    },
  });
  for (const item of candidates) {
    if (!propIds.has(item.instanceId)) continue;
    for (const binding of current)
      for (const previous of binding.items as unknown as AssetBindingItem[]) {
        if (
          previous.instanceId === item.instanceId &&
          previous.relation &&
          ["held_by", "worn_by"].includes(previous.relation.type) &&
          previous.relation.targetInstanceId !== item.relation!.targetInstanceId
        )
          throw new AssetStoreError(
            `同一叙事时刻的唯一道具在另一当前镜头有不同持有人（${binding.sceneId}）`,
            409,
            "ASSET_HOLDER_CONFLICT"
          );
      }
  }
}
function bindingSnapshot(
  b: Prisma.LibraryAssetBindingGetPayload<object>
): AssetBindingSnapshot {
  return {
    ...b,
    items: b.items as unknown as AssetBindingItem[],
    createdAt: b.createdAt.toISOString(),
  };
}
export async function bindSceneAssets(
  userId: string,
  sceneId: string,
  raw: z.input<typeof BindSceneAssetsZ>,
  transaction?: AssetTransaction
) {
  const input = BindSceneAssetsZ.parse(raw);
  const bind = async (tx: AssetTransaction) => {
    await lock(tx, `library-shot:${sceneId}`);
    const scene = await tx.scene.findFirst({
      where: { id: sceneId, project: { userId } },
      select: { projectId: true },
    });
    if (!scene) throw notFound();
    // 同时刻的不同镜头共享一把锁；仅按镜头锁会让两个并发持有人都通过。
    await lock(
      tx,
      `library-story-slot:${assetHash({ projectId: scene.projectId, scriptRevisionId: input.scriptRevisionId, storyBranchId: input.storyBranchId, storyTime: input.storyTime })}`
    );
    await checkBindingItems(tx, userId, scene.projectId, input.items, input);
    await assertPropHolderExclusivity(
      tx,
      userId,
      scene.projectId,
      sceneId,
      input
    );
    const p = await tx.libraryShotPointer.findUnique({ where: { sceneId } });
    expected(p?.version ?? 0, input.expectedVersion);
    const b = await tx.libraryAssetBinding.create({
      data: {
        userId,
        sceneId,
        projectId: scene.projectId,
        version: input.expectedVersion + 1,
        scriptRevisionId: input.scriptRevisionId,
        occurrenceId: input.occurrenceId,
        storyBranchId: input.storyBranchId,
        storyTime: input.storyTime,
        items: assetJson(input.items),
        contentHash: assetHash(input),
      },
    });
    await tx.libraryShotPointer.upsert({
      where: { sceneId },
      create: {
        sceneId,
        userId,
        projectId: scene.projectId,
        version: b.version,
        currentBindingId: b.id,
        epoch: 1,
      },
      update: {
        version: b.version,
        currentBindingId: b.id,
        epoch: { increment: 1 },
      },
    });
    return bindingSnapshot(b);
  };
  return transaction ? bind(transaction) : assetTransaction(bind);
}
export async function readSceneAssetBindings(userId: string, sceneId: string) {
  const scene = await prisma.scene.findFirst({
    where: { id: sceneId, project: { userId } },
    select: { id: true },
  });
  if (!scene) throw notFound();
  const pointer = await prisma.libraryShotPointer.findFirst({
    where: { sceneId, userId },
  });
  const rows = await prisma.libraryAssetBinding.findMany({
    where: { sceneId, userId },
    orderBy: { version: "desc" },
  });
  return {
    version: pointer?.version ?? 0,
    epoch: pointer?.epoch ?? 0,
    currentBindingId: pointer?.currentBindingId ?? null,
    currentRenderId: pointer?.currentRenderId ?? null,
    binding: rows.find((b) => b.id === pointer?.currentBindingId)
      ? bindingSnapshot(rows.find((b) => b.id === pointer?.currentBindingId)!)
      : null,
    history: rows.map(bindingSnapshot),
  };
}
export async function createAssetPlan(
  userId: string,
  id: string,
  input: {
    variantId: string;
    expectedVersion: number;
    request: AssetPlanRequest;
    maxCalls?: number;
  }
) {
  return assetTransaction(async (tx) => {
    const a = await lockAsset(tx, userId, id);
    expected(a.version, input.expectedVersion);
    const v = await tx.libraryAssetVariant.findFirst({
      where: {
        id: input.variantId,
        userId,
        assetId: id,
        ...(input.request.target === "scene"
          ? {}
          : { revisionId: a.currentRevisionId }),
      },
    });
    if (!v) throw notFound();
    if (input.request.target === "scene") {
      const b = await tx.libraryAssetBinding.findFirst({
        where: {
          id: String(input.request.bindingId),
          sceneId: String(input.request.sceneId),
          userId,
        },
      });
      const pointer = await tx.libraryShotPointer.findFirst({
        where: { sceneId: String(input.request.sceneId), userId },
      });
      if (
        !b ||
        pointer?.currentBindingId !== b.id ||
        !(b.items as unknown as AssetBindingItem[]).some(
          (i) => i.variantId === v.id
        )
      )
        throw new AssetStoreError("镜头冻结绑定已变化或不含此素材");
    }
    if (
      !Number.isInteger(input.request.count) ||
      input.request.count < 1 ||
      input.request.count > 4
    )
      throw new AssetStoreError("候选数量须为1到4", 400);
    const maxCalls = input.maxCalls ?? input.request.count;
    if (maxCalls < input.request.count || maxCalls > 20)
      throw new AssetStoreError("计划调用预算不合法", 400);
    const p = await tx.libraryAssetPlan.create({
      data: {
        userId,
        assetId: id,
        variantId: v.id,
        baseAssetVersion: a.version,
        baseSelectionVersion: v.selectionVersion,
        request: assetJson(input.request),
        planHash: assetHash({
          assetId: id,
          variantId: v.id,
          baseAssetVersion: a.version,
          baseSelectionVersion: v.selectionVersion,
          request: input.request,
          maxCalls,
        }),
        maxCalls,
      },
      include: { jobs: { include: { attempts: true } } },
    });
    return planSnapshot(p);
  });
}
export async function readAssetPlan(
  userId: string,
  id: string,
  db: AssetDb = prisma
) {
  const p = await db.libraryAssetPlan.findFirst({
    where: { id, userId },
    include: {
      jobs: {
        orderBy: { ordinal: "asc" },
        include: { attempts: { orderBy: { number: "asc" } } },
      },
    },
  });
  if (!p) throw notFound();
  return planSnapshot(p);
}
// 同一素材可以有多张候选而不改变设定版本。报价和入队要核对同一批图及主图选择。
export function assetCandidateHash(
  variant: {
    id: string;
    selectedMediaId: string | null;
    selectionVersion: number;
  },
  media: { id: string; contentHash: string; technicalStatus: string }[]
) {
  return assetHash([
    variant.id,
    variant.selectedMediaId,
    variant.selectionVersion,
    media
      .filter((m) => m.technicalStatus === "valid")
      .map((m) => [m.id, m.contentHash])
      .sort(([a], [b]) => a.localeCompare(b)),
  ]);
}
export async function confirmAssetPlan(
  userId: string,
  id: string,
  raw: z.input<typeof ConfirmAssetPlanZ>,
  quick: boolean | "missing" | { candidateHash: string } = false,
  beforeQueue?: (tx: AssetTransaction, assetId: string) => Promise<void>
) {
  const input = ConfirmAssetPlanZ.parse(raw);
  const confirmedId = await assetTransaction(async (tx) => {
    await lock(tx, `library-confirm:${userId}:${input.idempotencyKey}`);
    const prior = await tx.libraryAssetPlan.findUnique({
      where: {
        userId_confirmationKey: {
          userId,
          confirmationKey: input.idempotencyKey,
        },
      },
    });
    if (prior) {
      if (!quick && (prior.id !== id || prior.planHash !== input.planHash))
        throw new AssetStoreError("同一确认标识已用于不同计划");
      return prior.id;
    }
    const p = await lockAssetPlan(tx, userId, id);
    expected(p.version, input.expectedVersion);
    if (p.planHash !== input.planHash)
      throw new AssetStoreError("生成计划内容已变更");
    if (p.status !== "DRAFT")
      throw new AssetStoreError("该计划已确认或暂停，请刷新查看");
    const a = await tx.libraryAsset.findFirst({
      where: { id: p.assetId, userId, deletedAt: null },
    });
    const v = await tx.libraryAssetVariant.findFirst({
      where: { id: p.variantId, userId, assetId: p.assetId },
    });
    if (!a || !v) throw notFound();
    if (
      a.version !== p.baseAssetVersion ||
      v.selectionVersion !== p.baseSelectionVersion
    )
      throw new AssetStoreError("设定或主参考已变更，请重建计划");
    if (quick) {
      await lock(tx, `library-quick-generation:${p.variantId}`);
      const active = await tx.libraryAssetPlan.findFirst({
        where: {
          userId,
          variantId: p.variantId,
          status: { in: ["QUEUED", "RUNNING", "UNKNOWN"] },
          request: { path: ["target"], equals: "asset" },
        },
        select: { id: true },
      });
      if (typeof quick === "object") {
        if (active)
          throw new AssetStoreError("已有出图任务，请先查看回执，未重复提交");
        const media = await tx.libraryAssetMedia.findMany({
          where: { userId, variantId: v.id, technicalStatus: "valid" },
          select: { id: true, contentHash: true, technicalStatus: true },
        });
        if (assetCandidateHash(v, media) !== quick.candidateHash)
          throw new AssetStoreError("候选图或主图选择已变化，请重新报价");
      }
      if (active) return active.id;
      // 批量核价与提交之间可能刚好有另一轮图片入库，持锁复查后再排队。
      if (
        quick === "missing" &&
        (v.selectedMediaId ||
          (await tx.libraryAssetMedia.findFirst({
            where: { userId, variantId: p.variantId, technicalStatus: "valid" },
            select: { id: true },
          })))
      )
        throw new AssetStoreError("已有图片，已跳过本次生成");
    }
    await beforeQueue?.(tx, p.assetId);
    const request = p.request as unknown as AssetPlanRequest;
    const credits = Number(request.estimatedCredits ?? request.maxCredits ?? 0);
    const owner = await tx.user.findUnique({
      where: { id: userId },
      select: { credits: true },
    });
    if (
      !owner ||
      !Number.isFinite(credits) ||
      credits < 0 ||
      owner.credits < credits
    )
      throw new AssetStoreError(
        "积分不足以执行本计划",
        402,
        "INSUFFICIENT_CREDITS"
      );
    await tx.libraryAssetPlan.update({
      where: { id },
      data: {
        status: "QUEUED",
        version: { increment: 1 },
        confirmationKey: input.idempotencyKey,
      },
    });
    await tx.libraryAssetJob.createMany({
      data: Array.from({ length: request.count }, (_, ordinal) => ({
        planId: id,
        userId,
        ordinal,
        runEpoch: p.runEpoch,
        status: "QUEUED",
      })),
    });
    return id;
  });
  return readAssetPlan(userId, confirmedId);
}
export async function pauseAssetPlan(userId: string, id: string) {
  await assetTransaction(async (tx) => {
    const p = await lockAssetPlan(tx, userId, id);
    if (["COMPLETED", "CANCELLED"].includes(p.status)) return;
    await tx.libraryAssetPlan.update({
      where: { id },
      data: {
        status: "PAUSED",
        runEpoch: { increment: 1 },
        version: { increment: 1 },
      },
    });
    await tx.libraryAssetJob.updateMany({
      where: {
        planId: id,
        status: {
          in: [
            "QUEUED",
            "CLAIMED",
            "SUBMITTING",
            "RESPONSE_SAVED",
            "STORAGE_PENDING",
          ],
        },
      },
      data: { stopRequestedAt: new Date() },
    });
    await tx.libraryAssetJob.updateMany({
      where: { planId: id, status: "QUEUED" },
      data: { status: "CANCELLED" },
    });
  });
  return readAssetPlan(userId, id);
}
/**
 * 全部结果不明的调用核对完后结束计划。不结束的话，同一造型会一直提示有任务
 * 在等核对，无法再生成。还没提交的候选一并取消，它们没有扣过积分。
 */
export async function releaseUnknownAssetPlan(
  tx: AssetTransaction,
  planId: string
) {
  if (await tx.libraryAssetJob.count({ where: { planId, status: "UNKNOWN" } }))
    return;
  const released = await tx.libraryAssetPlan.updateMany({
    where: { id: planId, status: "UNKNOWN" },
    data: {
      status: "NEEDS_REVIEW",
      error: "已核对没有生成，可以重新生成",
      version: { increment: 1 },
    },
  });
  if (released.count)
    await tx.libraryAssetJob.updateMany({
      where: { planId, status: "QUEUED" },
      data: { status: "CANCELLED" },
    });
}
export async function resolveAssetAttempt(
  userId: string,
  id: string,
  input: { outcome: "confirmed_failed" | "keep_unknown"; note: string }
) {
  return assetTransaction(async (tx) => {
    const attempt = await tx.libraryAssetAttempt.findFirst({
      where: { id, job: { userId } },
      include: { job: true },
    });
    if (!attempt) throw notFound();
    await lockAssetPlan(tx, userId, attempt.job.planId);
    if (attempt.status !== "UNKNOWN")
      throw new AssetStoreError("仅未知调用可核对");
    if (input.outcome === "confirmed_failed") {
      await tx.libraryAssetAttempt.update({
        where: { id },
        data: {
          status: "CONFIRMED_FAILED",
          errorCode: "USER_CONFIRMED_FAILED",
          response: assetJson({
            resolutionNote: input.note,
            prior: attempt.response,
          }),
        },
      });
      await tx.libraryAssetJob.update({
        where: { id: attempt.jobId },
        data: {
          status: "FAILED_SAFE",
          error: "已核对失败，可以重新生成。积分由平台核对后退回",
        },
      });
      await releaseUnknownAssetPlan(tx, attempt.job.planId);
    }
    if (input.outcome === "keep_unknown")
      await tx.libraryAssetAttempt.update({
        where: { id },
        data: {
          response: assetJson({
            resolutionNote: input.note,
            resolutionOutcome: input.outcome,
            prior: attempt.response,
          }),
        },
      });
    return { id, outcome: input.outcome, retryAutomatically: false };
  });
}
export async function recordAssetRender(
  userId: string,
  input: {
    sceneId: string;
    bindingId: string;
    kind: string;
    inputManifest: unknown;
    inputHash: string;
    outputKey: string;
    outputHash: string;
    parentRenderIds?: string[];
    jobId?: string;
    attemptId?: string;
    scope: unknown;
  },
  db: AssetDb = prisma
) {
  const b = await db.libraryAssetBinding.findFirst({
    where: { id: input.bindingId, sceneId: input.sceneId, userId },
  });
  if (!b) throw notFound();
  const { parentRenderIds = [], ...rest } = input;
  return db.libraryAssetRender.create({
    data: {
      ...rest,
      userId,
      inputManifest: assetJson(input.inputManifest),
      scope: assetJson(input.scope),
      parentRenderIds,
    },
  });
}
export async function assetUsage(userId: string, id: string) {
  await readAsset(userId, id);
  const instances = await prisma.libraryAssetInstance.findMany({
    where: { userId, assetId: id },
    include: { states: true },
  });
  const ids = new Set(instances.map((i) => i.id));
  const bindings = (
    await prisma.libraryAssetBinding.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    })
  ).filter((b) =>
    (b.items as unknown as AssetBindingItem[]).some((i) =>
      ids.has(i.instanceId)
    )
  );
  const allRenders = await prisma.libraryAssetRender.findMany({
    where: { userId },
    select: {
      id: true,
      sceneId: true,
      bindingId: true,
      kind: true,
      inputHash: true,
      outputHash: true,
      parentRenderIds: true,
      createdAt: true,
    },
  });
  // 导出可以挂在另一父镜头的binding；按所有真实父产物传播，不能只看首父。
  const bindingIds = new Set(bindings.map((b) => b.id));
  const children = new Map<string, string[]>();
  for (const render of allRenders)
    for (const parent of render.parentRenderIds as string[])
      children.set(parent, [...(children.get(parent) ?? []), render.id]);
  const visited = new Set<string>();
  const pending = allRenders
    .filter((r) => bindingIds.has(r.bindingId))
    .map((r) => r.id);
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...(children.get(id) ?? []));
  }
  const renders = allRenders.filter((r) => visited.has(r.id));
  return {
    instances: instances.map(instanceSnapshot),
    bindings: bindings.map(bindingSnapshot),
    renders: renders.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
export const readAssetMedia = (userId: string, id: string) =>
  requireAssetMedia(userId, id);

export async function adoptAssetRevision(
  userId: string,
  instanceId: string,
  input: { revisionId: string; expectedVersion: number; operationId: string }
) {
  return assetTransaction(async (tx) => {
    await lock(tx, `library-instance:${instanceId}`);
    const i = await readAssetInstance(userId, instanceId, tx);
    const prior = await tx.libraryAssetAdoption.findUnique({
      where: {
        instanceId_operationId: { instanceId, operationId: input.operationId },
      },
    });
    if (prior) {
      if (prior.revisionId !== input.revisionId)
        throw new AssetStoreError("采用标识已用于其他版本");
      return i;
    }
    expected(i.version, input.expectedVersion);
    const revision = await tx.libraryAssetRevision.findFirst({
      where: { id: input.revisionId, assetId: i.assetId },
    });
    if (!revision) throw notFound();
    await tx.libraryAssetAdoption.create({
      data: {
        instanceId,
        revisionId: revision.id,
        number: i.version + 1,
        operationId: input.operationId,
      },
    });
    const result = await tx.libraryAssetInstance.update({
      where: { id: instanceId },
      data: { revisionId: revision.id, version: { increment: 1 } },
      include: { states: true },
    });
    return instanceSnapshot(result);
  });
}
export async function copyAsset(
  userId: string,
  id: string,
  input: { name: string; operationId: string }
) {
  const original = await readAsset(userId, id);
  return createAsset(userId, {
    kind: original.kind,
    name: input.name,
    definition: original.revision.definition,
    source: {
      ...original.revision.source,
      copyOfAssetId: id,
      copyOfRevisionId: original.currentRevisionId,
    },
    operationId: input.operationId,
  });
}
