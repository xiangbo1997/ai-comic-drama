import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getUserLLMConfig } from "@/lib/ai-config";
import { chatCompletion } from "../ai";

import {
  assetIdentity,
  imageMethod,
  treatments,
  type EpisodeItem,
  type EpisodeList,
  type Treatment,
} from "@/lib/assets/episode-list";
import { assetMessages, decideAssets } from "./episode-evidence";
import {
  readEpisodeSource,
  SourceConflict,
  episodeFamily,
  episodeKey,
  json,
  type Source,
  type Db,
} from "./episode-source";

type Result = {
  items: EpisodeItem[];
  changes: string[];
  hashes: Record<string, string>;
};
type Choices = { items: EpisodeItem[]; confirmed?: string };
const keys = (userId: string, d: Source) => {
  const family = episodeFamily(userId, d.source.workspaceId, d.source.episode);
  return {
    family,
    id: "judgment-" + episodeKey(family, d.source),
    author: "asset-choice-" + family,
  };
};
async function library(db: Db, userId: string, d: Source, names: string[]) {
  const bound = d.shots.flatMap((s) => [
    ...(s.assetIds ?? []),
    ...(s.references ?? []).map((r) => r.assetId),
  ]);
  const assets = await db.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      OR: [
        { id: { in: bound } },
        { projectId: null, name: { in: names } },
        {
          revisions: {
            some: {
              source: { path: ["workspaceId"], equals: d.source.workspaceId },
            },
          },
        },
        ...(d.runId
          ? [
              {
                revisions: {
                  some: { source: { path: ["runId"], equals: d.runId } },
                },
              },
            ]
          : []),
      ],
    },
    select: { id: true, kind: true, name: true, currentRevisionId: true },
    orderBy: { createdAt: "asc" },
  });
  const variants = await db.libraryAssetVariant.findMany({
    where: {
      userId,
      role: "base",
      revisionId: { in: assets.map((a) => a.currentRevisionId) },
      selectedMediaId: { not: null },
    },
    select: { selectedMediaId: true, assetId: true },
  });
  const media = await db.libraryAssetMedia.findMany({
    where: {
      userId,
      id: { in: variants.flatMap((v) => v.selectedMediaId ?? []) },
    },
    select: {
      id: true,
      contentHash: true,
      reviews: {
        where: { userId, revokedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  return assets.map((a) => {
    const m = media.find(
      (m) => m.id === variants.find((v) => v.assetId === a.id)?.selectedMediaId
    );
    return {
      assetId: a.id,
      name: a.name,
      kind: a.kind,
      mediaId: m?.id,
      approved:
        !!m &&
        m.reviews[0]?.status === "approved" &&
        m.reviews[0].contentHash === m.contentHash,
      bound: bound.includes(a.id),
    };
  });
}
export function forShot(items: EpisodeItem[], key: string) {
  return items
    .filter(
      (item) => item.shots.includes(key) || item.referenced?.includes(key)
    )
    .map((i) => ({
      name: i.name,
      kind: i.kind,
      image: imageMethod(i.method),
      method: treatments[i.method],
      reason: i.reason,
    }));
}
export async function episodeList(
  userId: string,
  d: Source,
  db: Db = prisma
): Promise<EpisodeList> {
  const { id, author } = keys(userId, d);
  const rows = await db.generationTask.findMany({
    where: { id: { in: [id, author] } },
  });
  const task = rows.find((t) => t.id === id);
  const choices = rows.find((t) => t.id === author)?.output as Choices | null;
  const result = task?.output as Result | null;
  const all = new Map((result?.items ?? []).map((i) => [i.id, i]));
  for (const i of choices?.items ?? []) {
    const model = all.get(i.id);
    all.set(i.id, {
      ...i,
      shots: model?.shots ?? [],
      appearances: model?.appearances ?? [],
      occurrences: model?.occurrences ?? 0,
    });
  }
  const assets = await library(
    db,
    userId,
    d,
    [...all.values()].map((i) => i.name)
  );
  for (const a of assets) {
    const key = assetIdentity(a.kind, a.name);
    if (
      !a.bound ||
      all.has(key) ||
      !["character", "location", "prop"].includes(a.kind)
    )
      continue;
    all.set(key, {
      id: key,
      name: a.name,
      kind: a.kind as EpisodeItem["kind"],
      method: "reuse",
      selected: true,
      reason: "分镜已绑定参考，保留现有档案。",
      manual: true,
      shots: [],
      appearances: [],
      score: 0,
      occurrences: 0,
    });
  }
  const items = [...all.values()].map((i) => {
    const matches = assets.filter(
      (a) => assetIdentity(a.kind, a.name) === i.id
    );
    const found =
      matches.find((a) => a.assetId === i.assetId) ??
      matches.find((a) => a.bound) ??
      (matches.length === 1 ? matches[0] : undefined);
    const referenced = found
      ? d.shots
          .filter(
            (s) =>
              s.references?.some((r) => r.assetId === found.assetId) ||
              s.screen?.some((r) => r.assetId === found.assetId)
          )
          .map((s) => s.key)
      : [];
    return {
      ...i,
      assetId: found?.assetId,
      mediaId: found?.mediaId,
      approved: found?.approved,
      referenced,
    };
  });
  const version = stableHash([id, items]);
  const timeout =
    task?.status === "PROCESSING" &&
    Date.now() - (task.startedAt ?? task.updatedAt).getTime() > 360000;
  return {
    source: d.source,
    status: !task
      ? "pending"
      : task.status === "COMPLETED"
        ? "ready"
        : task.status === "FAILED" || timeout
          ? "failed"
          : "processing",
    version,
    items,
    changes: (result?.changes ?? []).filter(
      (c) => !choices?.items?.some((i) => c.endsWith(" · " + i.name))
    ),
    confirmed: choices?.confirmed === version,
    error: timeout
      ? "文字判断结果不明，请核对原调用，系统不会自动重发。"
      : (task?.error ?? undefined),
    notes: d.shots.flatMap((s) =>
      forShot(items, s.key)
        .filter((i) => !i.image)
        .map((i) => s.key + " · " + i.name + " · " + i.method + "，" + i.reason)
    ),
  };
}
export function reconcile(
  before: EpisodeItem[],
  current: EpisodeItem[],
  affected?: string[]
) {
  const prior = new Map(before.map((i) => [i.id, i]));
  const after = new Map<string, EpisodeItem>();
  if (affected)
    for (const i of before)
      if (!i.shots.some((k) => affected.includes(k))) after.set(i.id, i);
  for (const i of current) {
    if (
      affected &&
      !i.shots.some((k) => affected.includes(k)) &&
      !prior.get(i.id)?.shots.some((k) => affected.includes(k))
    )
      continue;
    after.set(i.id, i);
  }
  const changes: string[] = [];
  for (const [id, i] of after) {
    const p = prior.get(id);
    if (!p) changes.push("新增 · " + i.name);
    else if (p.method !== i.method || p.reason !== i.reason)
      changes.push(
        (p.selected && !i.selected
          ? "去掉"
          : !p.selected && i.selected
            ? "新增"
            : "理由变化") +
          " · " +
          i.name
      );
  }
  for (const [id, i] of prior)
    if (!after.has(id)) changes.push("去掉 · " + i.name);
  return { items: [...after.values()], changes };
}
export async function judgeEpisode(
  userId: string,
  d: Source,
  config?: NonNullable<Awaited<ReturnType<typeof getUserLLMConfig>>>,
  retry = false
) {
  const { family, id } = keys(userId, d);
  const claim = retry
    ? await prisma.generationTask.updateMany({
        where: { id, status: "FAILED" },
        data: {
          status: "PROCESSING",
          startedAt: new Date(),
          error: null,
          completedAt: null,
        },
      })
    : await prisma.generationTask.createMany({
        skipDuplicates: true,
        data: [
          {
            id,
            type: "SCRIPT_PARSE",
            status: "PROCESSING",
            startedAt: new Date(),
            input: json({
              kind: "episode_asset_judgment",
              family,
              userId,
              source: d.source,
            }),
          },
        ],
      });
  if (!claim.count) return episodeList(userId, d);
  let submitted = false;
  try {
    const prior = await prisma.generationTask.findFirst({
      where: {
        status: "COMPLETED",
        id: { startsWith: "judgment-" },
        input: { path: ["family"], equals: family },
      },
      orderBy: { createdAt: "desc" },
    });
    const previous = prior?.output as Result | null;
    const hashes = Object.fromEntries(
      d.shots.map((s) => [s.key, s.hash ?? stableHash(s)])
    );
    const affected = previous
      ? [
          ...new Set([...Object.keys(hashes), ...Object.keys(previous.hashes)]),
        ].filter((k) => previous.hashes[k] !== hashes[k])
      : undefined;
    let current: EpisodeItem[] = [];
    if (!affected || affected.length) {
      const model =
        config ?? (await getUserLLMConfig(userId, d.configId, d.modelId));
      if (!model) throw Error();
      const known = await library(prisma, userId, d, []);
      const messages = assetMessages({
        text: d.text,
        shots: d.shots,
        previous: previous?.items,
        affected,
        library: known.map(({ name, kind, mediaId, bound }) => ({
          name,
          kind,
          hasImage: !!mediaId,
          bound,
        })),
      });
      submitted = true;
      const raw = await chatCompletion(messages, {
        config: model,
        temperature: 0.1,
        maxTokens: 16000,
        disableRetries: true,
        redactObservability: true,
        timeoutMs: 300000,
      });
      current = decideAssets(raw, d.shots);
    }
    const result = {
      ...reconcile(previous?.items ?? [], current, affected),
      hashes,
    };
    await prisma.generationTask.update({
      where: { id },
      data: {
        status: "COMPLETED",
        output: json(result),
        completedAt: new Date(),
      },
    });
  } catch {
    if (!submitted)
      await prisma.generationTask.deleteMany({
        where: { id, status: "PROCESSING" },
      });
    else
      await prisma.generationTask.update({
        where: { id },
        data: {
          status: "FAILED",
          error: "文字判断未取得可核对的结果，请核对原调用后重试。",
          completedAt: new Date(),
        },
      });
    if (!submitted) throw new SourceConflictModel();
  }
  return episodeList(userId, d);
}
class SourceConflictModel extends Error {
  status = 409;
  constructor() {
    super("请在剧本设置中选择可用的文字模型后重试。");
  }
}
export type Choice = {
  kind: EpisodeItem["kind"];
  name: string;
  method: Treatment;
  reason?: string;
};
export async function changeList(
  userId: string,
  workspaceId: string,
  episode: number,
  expected: string,
  choice?: Choice
) {
  return prisma.$transaction(async (tx) => {
    const family = episodeFamily(userId, workspaceId, episode);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${family},0))`;
    const d = await readEpisodeSource(userId, workspaceId, episode, tx);
    const { author } = keys(userId, d);
    const list = await episodeList(userId, d, tx);
    if (expected !== list.version || (!choice && list.status !== "ready"))
      throw new SourceConflict();
    const items = list.items.filter((i) => i.manual);
    if (choice) {
      const id = assetIdentity(choice.kind, choice.name);
      const prior = list.items.find((i) => i.id === id);
      const edit: EpisodeItem = {
        occurrences: 0,
        score: 0,
        appearances: [],
        shots: [],
        ...prior,
        ...choice,
        id,
        manual: true,
        selected: choice.method !== "describe" && choice.method !== "check",
        reason:
          choice.reason || "作者指定，" + treatments[choice.method] + "。",
      };
      items.splice(0, items.length, ...items.filter((i) => i.id !== id), edit);
    }
    const output = json({ items, confirmed: choice ? undefined : expected });
    await tx.generationTask.upsert({
      where: { id: author },
      create: {
        id: author,
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: json({ kind: "episode_asset_choice", family, userId }),
        output,
      },
      update: { output },
    });
    return episodeList(userId, d, tx);
  });
}
