import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type {
  FullScript,
  ProductionBatches,
} from "@/lib/creation-conversation";
import {
  lockWritingWorkspace,
  readWritingWorkspace,
  writingFullyReviewed,
  WritingStoreError,
} from "./screenplay/store";
import { WritingHttpError } from "./screenplay/errors";
import { readSeriesReceipt, confirmLockedSeriesQuote } from "./creation-series";

type Project = { id: string; input: unknown; output: unknown };
const id = z.string().regex(/^[a-z0-9_-]{1,100}$/iu);
const sourceZ = z.object({
  id,
  input: z.object({
    userId: id,
    serialSource: z.string(),
    originalWorkspaceId: id.optional(),
  }),
  output: z.object({
    writingWorkspaceId: id,
    status: z.string().optional(),
    brief: z.object({
      title: z.string(),
      episodeCount: z.number().int().min(2).max(20),
    }),
  }),
});
const batchZ = z.object({
  id,
  input: z.object({
    userId: id,
    sourceKind: z.literal("serial_production_import"),
    sourceRunId: id,
    sourceDigest: z.string().min(1),
    sourceWorkspaceId: id,
    sourceWorkspaceVersion: z.number().int().positive(),
    sourceEpisodes: z
      .array(z.object({ episode: z.number().int().positive() }))
      .min(1)
      .max(10),
  }),
  output: z.object({
    status: z.literal("ready"),
    result: z.object({ screenplayId: id, episodes: z.array(z.unknown()) }),
  }),
});

// 以原工作区标识关联重组稿。早期版本把标识保存在 serialSource 中。
function matchesOriginal(
  input: z.infer<typeof sourceZ>["input"],
  workspaceId: string
) {
  if (input.originalWorkspaceId)
    return input.originalWorkspaceId === workspaceId;
  try {
    return JSON.parse(input.serialSource)?.originalWorkspaceId === workspaceId;
  } catch {
    return false;
  }
}

// 归档稿和原稿都能打开对应的拍摄计划。同名项目、上一次超时的回执不能作为归属证据。
export function productionSource(
  userId: string,
  workspaceId: string,
  projects: Project[]
) {
  const parents = new Set<string>();
  for (const row of projects) {
    const b = batchZ.safeParse(row);
    if (b.success && b.data.input.userId === userId)
      parents.add(b.data.input.sourceRunId);
  }
  for (const row of projects) {
    if (!parents.has(row.id)) continue;
    const src = sourceZ.safeParse(row);
    if (!src.success || src.data.input.userId !== userId) continue;
    if (src.data.output.writingWorkspaceId === workspaceId) return src.data;
    if (matchesOriginal(src.data.input, workspaceId)) return src.data;
  }
}

// 正文独立于是否创建制作计划。拍摄副本只能看其明确关联的全剧，不按剧名匹配。
export function scriptSource(
  userId: string,
  workspaceId: string,
  projects: Project[]
) {
  const sources = projects.flatMap((row) => {
    const src = sourceZ.safeParse(row);
    return src.success &&
      src.data.input.userId === userId &&
      src.data.output.status === "ready"
      ? [src.data]
      : [];
  });
  const own = sources.find((s) => s.output.writingWorkspaceId === workspaceId);
  if (own) return own;
  for (const row of projects) {
    const batch = batchZ.safeParse(row);
    if (
      !batch.success ||
      batch.data.input.userId !== userId ||
      batch.data.output.result.screenplayId !== workspaceId
    )
      continue;
    const { sourceRunId, sourceWorkspaceId } = batch.data.input;
    return sources.find(
      (s) =>
        s.id === sourceRunId &&
        s.output.writingWorkspaceId === sourceWorkspaceId
    );
  }
  return sources.find((s) => matchesOriginal(s.input, workspaceId));
}

export async function readFullScript(
  userId: string,
  workspaceId: string,
  projects?: Project[]
) {
  let source = projects && scriptSource(userId, workspaceId, projects);
  // 项目下拉框仅列最近 40 条，旧会话或只读讨论仍须能取回原稿的关联记录。
  if (
    !projects ||
    (projects.length >= 40 && source?.output.writingWorkspaceId !== workspaceId)
  ) {
    projects = await prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        AND: [
          { input: { path: ["kind"], equals: "creation_agent" } },
          { input: { path: ["userId"], equals: userId } },
          {
            OR: [
              { input: { path: ["serialSource"], not: Prisma.DbNull } },
              {
                output: {
                  path: ["result", "screenplayId"],
                  equals: workspaceId,
                },
              },
            ],
          },
        ],
      },
      select: { id: true, input: true, output: true },
      orderBy: { createdAt: "desc" },
    });
    source = scriptSource(userId, workspaceId, projects);
  }
  if (!source) return;
  const current = await readScriptEdition(userId, source);
  if (!current) return;
  // 仅原会话可以跟随直接后续稿。拍摄副本始终读取创建该批时指定的全剧。
  if (
    current.script.workspaceId === workspaceId &&
    !current.script.finalVersion
  ) {
    for (const row of projects) {
      const parsed = sourceZ.safeParse(row);
      if (!parsed.success) continue;
      const next = parsed.data;
      if (
        next.id === source.id ||
        next.input.userId !== userId ||
        next.output.status !== "ready" ||
        next.output.brief.episodeCount !== current.script.total ||
        !matchesOriginal(next.input, workspaceId)
      )
        continue;
      try {
        const origin = JSON.parse(next.input.serialSource);
        if (
          origin?.runId !== source.id ||
          origin.sourceVersion !== current.version
        )
          continue;
      } catch {
        continue;
      }
      const edition = await readScriptEdition(userId, next);
      if (edition?.script.finalVersion) return edition.script;
    }
  }
  return current.script;
}

async function readScriptEdition(
  userId: string,
  source: z.infer<typeof sourceZ>
) {
  const total = source.output.brief.episodeCount;
  const current = await prisma.writingWorkspace.findFirst({
    where: {
      id: source.output.writingWorkspaceId,
      operationId: "creation:" + source.id,
      userId,
      deletedAt: null,
    },
    select: {
      id: true,
      title: true,
      version: true,
      status: true,
      units: {
        select: { key: true, order: true, title: true },
        orderBy: { order: "asc" },
      },
      artifacts: {
        where: { kind: "script" },
        select: { unitKey: true, currentRevision: { select: { text: true } } },
      },
    },
  });
  if (!current || current.units.length !== total) return;
  const scripts = new Set(
    current.artifacts
      .filter((a) => a.currentRevision?.text.trim())
      .map((a) => a.unitKey)
  );
  if (
    !current.units.every(
      (u, i) =>
        u.order === i + 1 &&
        u.key === "episode-" + (i + 1) &&
        scripts.has(u.key)
    )
  )
    return;
  const script: FullScript = {
    workspaceId: current.id,
    title: current.title,
    total,
    episodeTitles: current.units.map((unit) => unit.title),
  };
  if (current.status === "completed") {
    // 工作区完成标记不能替代当前正文、上游依赖和终审引文的版本核对。
    try {
      const snapshot = await readWritingWorkspace(userId, current.id);
      if (snapshot.version !== current.version) return;
      if (writingFullyReviewed(snapshot)) {
        script.finalVersion = snapshot.version;
        script.finalRunId = source.id;
      }
    } catch (error) {
      if (error instanceof WritingStoreError && error.status === 404) return;
      throw error;
    }
  }
  return { script, version: current.version };
}
export function completeBatches(
  userId: string,
  parent: Project,
  rows: Project[]
) {
  const src = sourceZ.safeParse(parent);
  if (!src.success || src.data.input.userId !== userId || rows.length < 2)
    return;
  const items: Array<{
    runId: string;
    workspaceId: string;
    first: number;
    episodes: { episode: number }[];
    version: number;
    digest: string;
  }> = [];
  for (const row of rows) {
    const parsed = batchZ.safeParse(row);
    if (!parsed.success) return;
    const { id: runId, input, output } = parsed.data;
    if (
      input.userId !== userId ||
      input.sourceRunId !== src.data.id ||
      input.sourceWorkspaceId !== src.data.output.writingWorkspaceId ||
      input.sourceEpisodes.length !== output.result.episodes.length
    )
      return;
    items.push({
      runId,
      workspaceId: output.result.screenplayId,
      first: input.sourceEpisodes[0].episode,
      episodes: input.sourceEpisodes,
      version: input.sourceWorkspaceVersion,
      digest: input.sourceDigest,
    });
  }
  items.sort((a, b) => a.first - b.first);
  const all = items.flatMap((b) => b.episodes);
  if (
    new Set(items.map((b) => b.workspaceId)).size !== items.length ||
    items.some(
      (b) => b.version !== items[0].version || b.digest !== items[0].digest
    ) ||
    all.length !== src.data.output.brief.episodeCount ||
    all.some((e, i) => e.episode !== i + 1)
  )
    return;
  return items;
}

async function loadBatches(
  userId: string,
  source: z.infer<typeof sourceZ>,
  db: Prisma.TransactionClient,
  lock = false
) {
  const rows = await db.generationTask.findMany({
    where: {
      type: "SCRIPT_PARSE",
      AND: [
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["kind"], equals: "creation_agent" } },
        { input: { path: ["sourceKind"], equals: "serial_production_import" } },
        { input: { path: ["sourceRunId"], equals: source.id } },
      ],
    },
    select: { id: true, input: true, output: true },
  });
  const parts = completeBatches(userId, source, rows);
  if (!parts) return;
  const parent = source.output.writingWorkspaceId;
  const ids = [parent, ...parts.map((p) => p.workspaceId)];
  if (lock)
    for (const id of ids.slice().sort())
      await lockWritingWorkspace(db, userId, id);
  const workspaces = await db.writingWorkspace.findMany({
    where: {
      userId,
      deletedAt: null,
      id: { in: ids },
    },
    select: { id: true, operationId: true, version: true, activeJobId: true },
  });
  const bound = (id: string, run: string) =>
    workspaces.find((w) => w.id === id && w.operationId === "creation:" + run);
  const origin = bound(parent, source.id);
  if (!origin || parts.some((p) => !bound(p.workspaceId, p.runId))) return;
  const batches = [];
  const plans = [];
  let missingProps = 0;
  for (const part of parts) {
    const receipt = await readSeriesReceipt(userId, part.runId, db);
    const series = receipt?.series;
    if (
      !series ||
      series.total !== part.episodes.length ||
      series.episodes.some((e, i) => e.episode !== i + 1)
    )
      return;
    const { status, completed, credits } = series;
    const ws = bound(part.workspaceId, part.runId)!;
    batches.push({
      workspaceId: ws.id,
      first: part.first,
      last: part.first + series.total - 1,
      status,
      completed,
      credits,
    });
    missingProps += series.missingPropImages?.length ?? 0;
    if (
      status === "awaiting_confirmation" &&
      receipt.pending?.seriesId === series.id &&
      receipt.pending.budget === credits
    )
      plans.push({
        runId: part.runId,
        seriesId: series.id,
        credits,
        version: ws.version,
      });
  }
  const total = source.output.brief.episodeCount;
  const credits = batches.reduce((sum, b) => sum + b.credits, 0);
  const ready =
    plans.length === parts.length &&
    origin.version === parts[0].version &&
    !workspaces.some((w) => w.activeJobId);
  const view: ProductionBatches = {
    sourceId: source.id,
    title: source.output.brief.title,
    total,
    credits,
    missingProps,
    batches,
    ...(ready && {
      quote: stableHash([
        source.id,
        origin.version,
        parts[0].digest,
        batches,
        plans,
        missingProps,
      ]),
    }),
  };
  return { view, plans };
}
export async function readProductionBatches(
  userId: string,
  workspaceId: string,
  projects: Project[]
) {
  const source = productionSource(userId, workspaceId, projects);
  if (source) return (await loadBatches(userId, source, prisma))?.view;
}
export const BatchConfirmationZ = z
  .object({
    sourceId: id,
    quote: z.string().regex(/^[a-f0-9]{64}$/u),
    budget: z.number().int().nonnegative(),
    total: z.number().int().min(2).max(20),
  })
  .strict();

export async function confirmProductionBatches(
  userId: string,
  input: z.infer<typeof BatchConfirmationZ>
) {
  return prisma.$transaction(
    async (tx) => {
      const changed = () =>
        new WritingHttpError("制作计划已变化，请重新读取各批进度。", 409);
      const row = await tx.generationTask.findFirst({
        where: {
          id: input.sourceId,
          type: "SCRIPT_PARSE",
          AND: [
            { input: { path: ["kind"], equals: "creation_agent" } },
            { input: { path: ["userId"], equals: userId } },
          ],
        },
        select: { id: true, input: true, output: true },
      });
      const source = sourceZ.safeParse(row);
      if (!source.success) throw changed();
      const current = await loadBatches(userId, source.data, tx, true);
      if (
        !current ||
        !current.view.quote ||
        input.quote !== current.view.quote ||
        input.total !== current.view.total ||
        input.budget !== current.view.credits
      )
        throw changed();
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { credits: true, status: true },
      });
      if (user.status === "BANNED" || user.credits < input.budget)
        throw new WritingHttpError(
          "当前账户无法覆盖全剧费用，本次未启动制作。",
          409
        );
      // 任一批已确认、被重提取或停止时，回滚本次的全部提交。后台只能领取提交后的计划。
      for (const plan of current.plans) {
        const result = await confirmLockedSeriesQuote(
          tx,
          userId,
          plan.runId,
          plan.seriesId,
          plan.credits
        );
        if (
          result.series?.status !== "running" ||
          result.series.id !== plan.seriesId ||
          result.series.credits !== plan.credits
        )
          throw changed();
      }
      return { started: current.view.total };
    },
    { timeout: 15000 }
  );
}
