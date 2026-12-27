import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { assetVariantScope } from "@/lib/assets/authoring";
import type { MusePerformancePreview } from "@/lib/muse-performance";
import type { VideoBoardCard } from "@/lib/video-board";
import type { VideoBoardReference } from "@/lib/video-board-references";
import {
  assetTransaction,
  lockAsset,
  requireAssetMedia,
  reviewAssetMediaInTransaction,
  selectAssetMediaInTransaction,
} from "./assets/store";
import { lockWritingWorkspace } from "./screenplay/store";
import {
  lockVideoBoard,
  readVideoBoardRow,
  requireVideoBoardProject,
} from "./video-board-store";
import { assertEpisodeAsset } from "./episode-assets";

type Props = {
  userId: string;
  assets: readonly {
    id: string;
    name: string;
    kind: string;
    currentRevisionId: string | null;
  }[];
  projectId: string;
  boardVersion: number;
  revisionId: string;
  scope: string;
  workspaceId: string;
  workspaceVersion: number;
  recheckReferences: (tx: Prisma.TransactionClient) => Promise<void>;
  scriptId: string;
  cards: VideoBoardCard[];
  compile: (cards: VideoBoardCard[]) => MusePerformancePreview;
};
type Need = MusePerformancePreview["missingProps"][number];
type Binding = { prop: Need; reference: VideoBoardReference };
export const propsChanged =
  "道具图、分镜或审核状态已变化，请重新预览后再核对。";

// 候选与已核准主图分开处理。仅允许原作品、当前版本、能唯一对应到实例的道具。
async function inspect(
  db: Prisma.TransactionClient,
  ctx: Props,
  base: MusePerformancePreview
) {
  const { userId, assets } = ctx;
  const pending = [];
  const bound: Binding[] = [];
  const required = base.missingProps.filter((p) => p.required);
  for (const prop of required) {
    const holder = base.segments
      .flatMap((s) => s.shots)
      .flatMap((s) => s.director.stateBefore?.props ?? [])
      .find((p) => p.instanceId === prop.instanceId)?.holder;
    const matches = assets.filter(
      (a) =>
        a.kind === "prop" &&
        (a.name === prop.name ||
          (holder && holder + "的" + a.name === prop.name))
    );
    const asset = matches[0];
    if (matches.length !== 1 || !asset.currentRevisionId) continue;
    const variants = await db.libraryAssetVariant.findMany({
      where: {
        userId,
        assetId: asset.id,
        revisionId: asset.currentRevisionId,
        role: "base",
        revision: {
          asset: {
            userId,
            deletedAt: null,
            projectId: null,
            currentRevisionId: asset.currentRevisionId,
            kind: "prop",
            name: asset.name,
          },
        },
      },
      include: {
        media: {
          where: { userId, technicalStatus: "valid" },
          include: { reviews: true },
          orderBy: { id: "asc" },
        },
      },
    });
    if (variants.length !== 1) continue;
    const v = variants[0];
    const image = v.selectedMediaId
      ? v.media.find((m) => m.id === v.selectedMediaId)
      : v.media.length === 1
        ? v.media[0]
        : undefined;
    if (!image) continue;
    const scope = assetVariantScope({
      name: v.name,
      axes: v.axes as Record<string, unknown>,
    });
    const reference: VideoBoardReference = {
      id: "muse-prop-" + v.id,
      alias: "@" + asset.name + "-1",
      type: "image",
      kind: "prop",
      name: asset.name,
      assetId: asset.id,
      revisionId: asset.currentRevisionId,
      variantId: v.id,
      purpose: v.name,
      mediaId: image.id,
      contentHash: image.contentHash,
    };
    try {
      if (v.selectedMediaId && image.reviews.length) {
        // 不覆盖已选主图或绕过撤审。
        if (
          !image.reviews.some(
            (r) =>
              !r.revokedAt &&
              r.status === "approved" &&
              r.contentHash === image.contentHash
          )
        )
          continue;
        const media = await requireAssetMedia(userId, image.id, scope, db);
        assertEpisodeAsset({ userId, media, ref: reference, start: false });
        bound.push({ prop, reference });
      } else if (
        (!!v.selectedMediaId || !v.selectionVersion) &&
        !image.reviews.length &&
        !(await db.libraryAssetPlan.count({
          where: {
            userId,
            variantId: v.id,
            status: { in: ["RUNNING", "QUEUED", "UNKNOWN"] },
          },
        }))
      ) {
        await requireAssetMedia(userId, image.id, undefined, db);
        pending.push({
          prop,
          reference,
          scope,
          select: !v.selectedMediaId,
          selectionVersion: v.selectionVersion,
        });
      }
    } catch {
      // 道具文件损坏或用途不符时保留逐镜预览和缺失提示，不签发确认。
      continue;
    }
  }
  const proposed = [...pending, ...bound];
  if (
    new Set(proposed.map((p) => p.reference.assetId)).size !== proposed.length
  )
    return { bound: [], pending: [], key: undefined };
  const complete = required.length === proposed.length;
  const key =
    complete && pending.length
      ? stableHash([
          userId,
          ctx.projectId,
          ctx.boardVersion,
          ctx.revisionId,
          ctx.workspaceId,
          ctx.workspaceVersion,
          ctx.scriptId,
          base,
          bound,
          pending,
        ])
      : undefined;
  return { bound, pending, key };
}

// 仅在派生预览中追加本镜可见的实例，原始导演卡和旧订单输入保持不动。
export function withPerformanceProps(
  cards: VideoBoardCard[],
  bindings: Binding[]
) {
  if (!bindings.length) return cards;
  const copy = structuredClone(cards);
  for (const card of copy)
    for (const { prop, reference } of bindings) {
      let used = false;
      for (const [index, source] of (card.shotSources ?? []).entries()) {
        if (!prop.shots.includes(source.shotId)) continue;
        const shot = card.direction!.shots[index];
        if (
          ![shot.stateBefore, shot.stateAfter].some((s) =>
            s?.props.some(
              (p) => p.instanceId === prop.instanceId && p.name === prop.name
            )
          )
        )
          throw Error(propsChanged);
        shot.referenceIds = [
          ...new Set([...(shot.referenceIds ?? []), reference.id]),
        ];
        used = true;
      }
      if (used) {
        if (
          card.references.some(
            (r) => r.id === reference.id || r.assetId === reference.assetId
          )
        )
          throw Error(propsChanged);
        // 素材库的简称已按持有人与实例唯一匹配，提示词使用导演稿全称。
        card.references.push({ ...reference, name: prop.name });
      }
    }
  return copy;
}

export async function preparePerformanceProps(
  ctx: Props,
  confirmedKey?: string
) {
  const base = ctx.compile(ctx.cards);
  const { userId, projectId } = ctx;
  const options = await inspect(prisma, ctx, base);
  const derive = (items: Binding[]) => {
    if (!items.length) return base;
    const plan = ctx.compile(withPerformanceProps(ctx.cards, items));
    const directors = new Map(
      base.segments.flatMap((s) =>
        s.shots.map((b) => [b.shotId, b.director] as const)
      )
    );
    for (const shot of plan.segments.flatMap((s) => s.shots))
      shot.director = directors.get(shot.shotId)!;
    return plan;
  };
  if (!confirmedKey)
    return {
      plan: derive(options.bound),
      key: options.key,
      images: options.pending.map((p) => ({
        name: p.prop.name,
        image:
          "/api/asset-media/" +
          encodeURIComponent(p.reference.mediaId!) +
          "/content",
        purpose: p.scope.purpose,
      })),
    };
  if (!options.key || options.key !== confirmedKey) throw Error(propsChanged);
  return assetTransaction(async (tx) => {
    // 与分镜导入保持同一锁顺序。图、剧本或画板在点击后发生变化时，整次确认失效。
    const workspace = await lockWritingWorkspace(tx, userId, ctx.workspaceId);
    if (workspace.version !== ctx.workspaceVersion) throw Error(propsChanged);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${ctx.scope}`},0))`;
    await lockVideoBoard(tx, projectId);
    await requireVideoBoardProject(userId, projectId, tx);
    const refs = [
      ...ctx.cards.flatMap((c) => c.references),
      ...[...options.bound, ...options.pending].map((p) => p.reference),
    ];
    for (const id of [...new Set(refs.flatMap((r) => r.assetId ?? []))].sort())
      await lockAsset(tx, userId, id);
    await ctx.recheckReferences(tx);
    const board = await readVideoBoardRow(projectId, tx);
    const source = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope: ctx.scope },
      orderBy: { version: "desc" },
      select: { id: true },
    });
    const script = await tx.writingArtifact.findFirst({
      where: {
        workspaceId: ctx.workspaceId,
        workspace: { userId, deletedAt: null },
        kind: "script",
        unitKey: "episode-1",
        currentRevisionId: ctx.scriptId,
        stale: false,
      },
      select: { id: true },
    });
    if (
      !script ||
      source?.id !== ctx.revisionId ||
      board?.version !== ctx.boardVersion
    )
      throw Error(propsChanged);
    const fresh = await inspect(tx, ctx, base);
    if (fresh.key !== confirmedKey) throw Error(propsChanged);
    for (const p of fresh.pending) {
      const { assetId, variantId, mediaId } = p.reference;
      if (p.select)
        await selectAssetMediaInTransaction(tx, userId, assetId!, {
          variantId: variantId!,
          mediaId: mediaId!,
          expectedSelectionVersion: p.selectionVersion,
        });
      await reviewAssetMediaInTransaction(tx, userId, assetId!, {
        mediaId: mediaId!,
        scope: p.scope,
        status: "approved",
        viewed: true,
        note: "作者在创作 Agent 核对道具主图及用途，关联第 1 集 1-1 的 Muse 预览。",
      });
    }
    const verified = await inspect(tx, ctx, base);
    const plan = derive(verified.bound);
    if (plan.missingProps.some((p) => p.required)) throw Error(propsChanged);
    return { plan, images: [], key: undefined };
  });
}
