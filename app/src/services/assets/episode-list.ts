import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getUserLLMConfig } from "@/lib/ai-config";
import { randomUUID } from "node:crypto";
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
  rejected?: number;
};
type Choices = { items: EpisodeItem[]; confirmed?: string };
const judgmentTimeoutMs = 360000;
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
    ...(s.sceneAssetIds ?? []),
    ...(s.assetIds ?? []),
    ...(s.references ?? []).map((r) => r.assetId),
    ...(s.screen ?? []).flatMap((layer) => layer.assetId ?? []),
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
    const explicit = found
      ? d.shots
          .filter(
            (s) =>
              s.assetIds?.includes(found.assetId) ||
              s.references?.some((r) => r.assetId === found.assetId) ||
              s.screen?.some((r) => r.assetId === found.assetId)
          )
          .map((s) => s.key)
      : [];
    // 引文证明判断依据，出现范围还要覆盖未被引用的交接、场景与手工参考。
    const names = [i.name, ...(i.aliases ?? [])];
    const shots = d.shots
      .filter((s) => {
        if (
          i.appearances.some((a) => a.shot === s.key) ||
          explicit.includes(s.key)
        )
          return true;
        const states = [s.before, s.after];
        const facts =
          i.kind === "character"
            ? [
                ...(s.characters ?? []),
                ...(s.previous ?? []).flatMap((p) =>
                  p.holders.map((h) => h.name)
                ),
                ...states.flatMap((v) => [
                  ...(v?.people ?? []).map((p) => p.name),
                  ...(v?.props ?? []).flatMap((p) =>
                    p.holders.map((h) => h.name)
                  ),
                ]),
              ]
            : i.kind === "location"
              ? [s.location]
              : [
                  ...(s.objects ?? []),
                  ...(s.previous ?? []).map((p) => p.name),
                  ...(s.screen ?? []).map((x) => x.prop),
                  ...(s.references ?? []).map((x) => x.name),
                  ...states.flatMap((v) => (v?.props ?? []).map((p) => p.name)),
                ];
        return names.some((n) => facts.includes(n) || s.visible.includes(n));
      })
      .map((s) => s.key);
    const referenced = found
      ? d.shots
          .filter(
            (s) =>
              explicit.includes(s.key) ||
              (shots.includes(s.key) &&
                s.sceneAssetIds?.includes(found.assetId))
          )
          .map((s) => s.key)
      : [];
    return {
      ...i,
      shots,
      occurrences: shots.length,
      assetId: found?.assetId,
      mediaId: found?.mediaId,
      approved: found?.approved,
      referenced,
    };
  });
  const version = stableHash([id, items]);
  const timeout =
    task?.status === "PROCESSING" &&
    Date.now() - (task.startedAt ?? task.updatedAt).getTime() >
      judgmentTimeoutMs;
  return {
    source: d.source,
    rejected: result?.rejected,
    labels: Object.fromEntries(d.shots.map((s) => [s.key, s.label ?? "原文"])),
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
      ? "文字判断超时，可重新判断本集。"
      : (task?.error ?? undefined),
    notes: d.shots.flatMap((s) =>
      forShot(items, s.key)
        .filter((i) => !i.image)
        .map(
          (i) => s.label + " · " + i.name + " · " + i.method + "，" + i.reason
        )
    ),
  };
}
export function reconcile(
  before: EpisodeItem[],
  current: EpisodeItem[],
  affected?: string[]
) {
  const prior = new Map(before.map((i) => [i.id, i]));
  const after = new Map(prior);
  for (const i of current) {
    const p = prior.get(i.id);
    // 复判不确定时不能撤销已采用的处理方式。
    if (
      p?.selected &&
      !i.selected &&
      (i.method !== "describe" || !i.reason.trim())
    )
      continue;
    if (
      affected &&
      ![...i.shots, ...(p?.shots ?? [])].some((k) => affected.includes(k))
    )
      continue;
    if (!p || !affected) {
      after.set(i.id, i);
      continue;
    }
    const appearances = [
      ...new Map(
        [
          ...p.appearances.filter((a) => !affected.includes(a.shot)),
          ...i.appearances,
        ].map((a) => [a.shot + "\n" + a.quote, a])
      ).values(),
    ];
    const shots = [...new Set(appearances.map((a) => a.shot))];
    after.set(i.id, { ...i, appearances, shots, occurrences: shots.length });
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
  return { items: [...after.values()], changes };
}
class NothingFound extends Error {
  constructor() {
    super("没找到人物、场景和道具，可能是漏了。再找一次，或者自己加。");
  }
}

export async function judgeEpisode(
  userId: string,
  d: Source,
  config?: NonNullable<Awaited<ReturnType<typeof getUserLLMConfig>>>,
  retry = false
) {
  // 画板和审片只读已保存的清单，不应加载模型预算或调用适配器。
  const { directorText, DirectorTextError, textFailureReceipt } =
    await import("../director/text-call");
  const { family, id } = keys(userId, d);
  const ticket = randomUUID();
  const input = json({
    kind: "episode_asset_judgment",
    family,
    userId,
    source: d.source,
    ticket,
  });
  const owned = {
    id,
    status: "PROCESSING" as const,
    input: { path: ["ticket"], equals: ticket },
  };
  const expiredBefore = new Date(Date.now() - judgmentTimeoutMs);
  const claim = retry
    ? await prisma.generationTask.updateMany({
        where: {
          id,
          OR: [
            { status: "FAILED" },
            {
              status: "PROCESSING",
              OR: [
                { startedAt: { lt: expiredBefore } },
                { startedAt: null, updatedAt: { lt: expiredBefore } },
              ],
            },
          ],
        },
        data: {
          status: "PROCESSING",
          startedAt: new Date(),
          input,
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
            input,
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
    let current: EpisodeItem[] = [],
      rejected: string[] = [];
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
      let invalidQuotes: string[] = [];
      current = await directorText(
        "assets",
        model,
        messages,
        (raw) => {
          rejected = [];
          const rows = decideAssets(raw, d.shots, rejected);
          // 首次可以判断为无需固定。要求纠正引文后，空数组不能代替原句核验。
          if (!rows.length) {
            if (rejected.length) invalidQuotes = rejected.slice(0, 10);
            if (invalidQuotes.length)
              throw new DirectorTextError("invalid_schema", [
                "引文",
                ...invalidQuotes,
              ]);
          }
          return rows;
        },
        { userId, requestId: id, remaining: 330000 }
      );
    }
    const result = {
      ...reconcile(previous?.items ?? [], current, affected),
      hashes,
      rejected: rejected.length,
    };
    // 旧建议可以保留，失效的镜头编号与原句不能冒充当前证据。
    for (const item of result.items) {
      item.appearances = item.appearances.filter((a) =>
        d.shots.some(
          (s) =>
            s.key === a.shot &&
            (s.visible.includes(a.quote) ||
              s.originals.some((o) => o.includes(a.quote)) ||
              JSON.stringify(s.dialogue ?? []).includes(a.quote))
        )
      );
      item.shots = [...new Set(item.appearances.map((a) => a.shot))];
      item.occurrences = item.shots.length;
    }
    // 一集不可能没有人也没有地方。空清单当成没找到，让作者能再找一次。
    if (!result.items.length) throw new NothingFound();
    await prisma.generationTask.updateMany({
      where: owned,
      data: {
        status: "COMPLETED",
        output: json(result),
        completedAt: new Date(),
      },
    });
  } catch (error) {
    if (!submitted)
      await prisma.generationTask.deleteMany({
        where: owned,
      });
    else
      await prisma.generationTask.updateMany({
        where: owned,
        data: {
          status: "FAILED",
          error:
            error instanceof NothingFound
              ? error.message
              : error instanceof DirectorTextError &&
                  error.fields.includes("引文")
                ? "模型引文与镜头原句不符，纠正后仍无有效依据。请重新判断本集。"
                : textFailureReceipt(error).text.split("。")[0] +
                  "。请重新判断本集。",
          completedAt: new Date(),
        },
      });
    if (!submitted) throw new SourceConflictModel(!!d.configId);
  }
  return episodeList(userId, d);
}
class SourceConflictModel extends Error {
  status = 409;
  constructor(chosen: boolean) {
    // 剧本指定的模型不自动换成别的，免得用错账号。
    super(
      chosen
        ? "这部剧选的文字模型现在用不了，去剧本里换一个再来找。"
        : "还没有能用的文字模型，去模型配置里配好再来找。"
    );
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
          choice.reason ||
          (choice.method === "image"
            ? "你加的，要出图。"
            : "你选的，不用单独出图。"),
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
