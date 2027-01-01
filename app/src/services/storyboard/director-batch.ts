/**
 * 整批 AI 导演：一次提交多集，后台逐集调用单集导演。
 *
 * 批次状态放在 GenerationTask.output，和单集任务共用一张表，不新增数据表。
 * 所有读改写都先拿工作区的咨询锁，避免“停止”和执行进程互相覆盖。
 * 执行进程靠 updatedAt 续租，超过租期没有更新就由其他进程接手。
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getUserLLMConfig } from "@/lib/ai-config";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { rateLimiters } from "@/lib/rate-limit";
import { stableHash } from "@/lib/stable-hash";
import {
  storyboardSource,
  timedDirectorOptionsSchema,
  timedDocumentSchema,
  timedEpisodeSchema,
  type TimedDocument,
  type TimedEpisode,
} from "@/lib/timed-storyboard";
import {
  portableTimedDocument,
  portableTimedEpisode,
} from "@/lib/timed-storyboard-file";
import { WritingHttpError } from "@/services/screenplay/errors";
import { json } from "../assets/episode-source";
import {
  DIRECTOR_BACKGROUND_BUDGET_MS,
  DIRECTOR_ISSUE_PREFIX,
  DIRECTOR_RECEIPT_GRACE_MS,
} from "./director-receipt";
import {
  DIRECTOR_BUSY,
  DIRECTOR_VERSION_CHANGED,
  startDirection,
} from "./page-direction";
import { latest, lockWorkspace } from "./versions";

const log = createLogger("services:director-batch");
const KIND = "timed_storyboard_director_batch";
const TICK_MS = 5_000;
const HEARTBEAT_MS = 15_000;
const LEASE_MS = 60_000;
/** 单个网页进程同时推进的批次数。每个批次一次只做一集。 */
const MAX_ACTIVE = 2;
/** 连续失败通常是余额、密钥或通道问题，继续只会重复报错。 */
const PAUSE_AFTER_FAILURES = 2;

const itemSchema = z.object({
  episodeId: z.string(),
  title: z.string(),
  status: z.enum([
    "pending",
    "running",
    "ready",
    "failed",
    "unknown",
    "skipped",
  ]),
  taskId: z.string().optional(),
  error: z.string().optional(),
  /** 提交时本集分镜和原文的指纹，用来判断之后有没有改过。 */
  baseHash: z.string().optional(),
});
const outputSchema = z.object({
  state: z.enum(["running", "paused", "stopped", "done"]),
  owner: z.string().nullable(),
  failures: z.number().int().nonnegative(),
  note: z.string().optional(),
  items: z.array(itemSchema),
});
const inputSchema = z.object({
  kind: z.literal(KIND),
  userId: z.string(),
  scope: z.string(),
  settings: timedDirectorOptionsSchema,
  configId: z.string(),
  modelId: z.string(),
  model: z.string(),
});
type BatchItem = z.infer<typeof itemSchema>;
type BatchOutput = z.infer<typeof outputSchema>;

export const directorBatchRequest = z.object({
  action: z.literal("direct-batch"),
  expectedVersion: z.number().int().positive(),
  episodeIds: z.array(z.string().min(1).max(200)).min(1).max(100),
  settings: timedDirectorOptionsSchema,
  configId: z.string().regex(/^[a-z0-9_-]{1,100}$/i),
  modelId: z.string().max(200),
});

const hasLockedShots = (board?: TimedEpisode) =>
  !!board?.scenes.some(({ segments }) =>
    segments.some(({ shots }) => shots.some(({ locked }) => locked))
  );

/** 行号会随其他集的改动移动，只比较本集的文字。 */
function episodeBaseHash(
  document: TimedDocument,
  sources: ReturnType<typeof storyboardSource>["episodes"],
  episodeId: string
) {
  const source = sources.find(({ id }) => id === episodeId);
  return stableHash({
    board:
      document.boards.find((board) => board.episodeId === episodeId) ?? null,
    source:
      source?.scenes.map(({ location, lines }) => [
        location,
        lines.map(({ kind, speaker, text }) => [kind, speaker ?? "", text]),
      ]) ?? null,
  });
}

function readDocument(row: { document: Prisma.JsonValue }) {
  const document = portableTimedDocument(
    timedDocumentSchema.parse(row.document)
  );
  return {
    document,
    sources:
      document.mode === "table" ? [] : storyboardSource(document).episodes,
  };
}

const batchWhere = (userId: string, scope: string) => ({
  type: "SCRIPT_PARSE" as const,
  AND: [
    { input: { path: ["kind"], equals: KIND } },
    { input: { path: ["userId"], equals: userId } },
    { input: { path: ["scope"], equals: scope } },
  ],
});

export async function createDirectorBatch(
  userId: string,
  request: NextRequest,
  scope: string,
  input: z.infer<typeof directorBatchRequest>
) {
  const limit = await rateLimiters.strictPerUser(request, userId);
  if (!limit.success)
    throw new WritingHttpError("模型请求过于频繁，请稍后继续。", 429);
  const config = await getUserLLMConfig(
    userId,
    input.configId,
    input.modelId || undefined
  ).catch(() => null);
  if (!config) throw new WritingHttpError("文字模型配置不可用");
  await prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, userId, scope);
    const saved = await latest(userId, scope, tx);
    if (saved?.version !== input.expectedVersion)
      throw new WritingHttpError("分镜版本已变化，请重新打开已保存版本。", 409);
    if (
      await tx.generationTask.findFirst({
        where: { ...batchWhere(userId, scope), status: "PROCESSING" },
        select: { id: true },
      })
    )
      throw new WritingHttpError("该工作区已有整批导演正在执行。", 409);
    const { document, sources } = readDocument(saved);
    const items = [...new Set(input.episodeIds)].map((episodeId): BatchItem => {
      const board = document.boards.find(
        (entry) => entry.episodeId === episodeId
      );
      const source = sources.find(({ id }) => id === episodeId);
      if (!board && !source)
        throw new WritingHttpError("所选集已不存在，请重新读取分镜。", 409);
      const title = board?.title ?? source!.title;
      const reason = hasLockedShots(board)
        ? "本集有锁定镜头"
        : !board && !source!.scenes.some(({ lines }) => lines.length)
          ? "本集没有可拍内容"
          : undefined;
      return {
        episodeId,
        title,
        status: reason ? "skipped" : "pending",
        ...(reason && { error: reason }),
      };
    });
    if (items.every(({ status }) => status === "skipped"))
      throw new WritingHttpError("所选集都不能生成，请先解锁镜头。", 409);
    const output: BatchOutput = {
      state: "running",
      owner: null,
      failures: 0,
      items,
    };
    await tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        startedAt: new Date(),
        input: json({
          kind: KIND,
          userId,
          scope,
          settings: input.settings,
          configId: input.configId,
          modelId: input.modelId,
          model: config.model,
        } satisfies z.infer<typeof inputSchema>),
        output: json(output),
      },
    });
  });
  void sweepDirectorBatches();
  return readDirectorBatch(userId, scope);
}

const findBatch = (
  userId: string,
  scope: string,
  db: Prisma.TransactionClient = prisma
) =>
  db.generationTask.findFirst({
    where: batchWhere(userId, scope),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });

export async function readDirectorBatch(
  userId: string,
  scope: string,
  includeBoards = false
) {
  const row = await findBatch(userId, scope);
  if (!row) return { batch: null };
  const { model } = inputSchema.parse(row.input);
  const { state, note, items } = outputSchema.parse(row.output);
  const taskIds = items.flatMap(({ taskId, status }) =>
    taskId && (status === "running" || (includeBoards && status === "ready"))
      ? [taskId]
      : []
  );
  const tasks = new Map(
    (
      await prisma.generationTask.findMany({
        where: { id: { in: taskIds } },
        select: { id: true, output: true },
      })
    ).map((task) => [task.id, task.output])
  );
  const saved = includeBoards ? await latest(userId, scope) : null;
  const current = saved && readDocument(saved);
  return {
    batch: {
      id: row.id,
      state,
      model,
      note,
      createdAt: row.createdAt.toISOString(),
      items: items.map(
        ({ episodeId, title, status, error, taskId, ...item }) => {
          const output = taskId ? tasks.get(taskId) : undefined;
          const parsed =
            status === "ready" && includeBoards
              ? timedEpisodeSchema.safeParse(output)
              : undefined;
          const board = parsed?.success
            ? portableTimedEpisode(parsed.data)
            : undefined;
          const savedBoard = current?.document.boards.find(
            (entry) => entry.episodeId === episodeId
          );
          const adopted =
            !!board &&
            !!savedBoard &&
            stableHash(board) === stableHash(savedBoard);
          return {
            episodeId,
            title,
            status,
            error,
            ...(status === "running" && {
              checkpoint: (output as { label?: string } | null | undefined)
                ?.label,
            }),
            ...(board && {
              board,
              adopted,
              // 提交之后这一集又被改过，默认不采用，避免盖掉新修改。
              stale:
                !adopted &&
                !!current &&
                item.baseHash !==
                  episodeBaseHash(current.document, current.sources, episodeId),
            }),
          };
        }
      ),
    },
  };
}

export async function controlDirectorBatch(
  userId: string,
  scope: string,
  batchId: string,
  command: "stop" | "resume"
) {
  await prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, userId, scope);
    const row = await findBatch(userId, scope, tx);
    if (!row || row.id !== batchId)
      throw new WritingHttpError("找不到该批次，请重新读取。", 404);
    const output = outputSchema.parse(row.output);
    if (command === "stop") {
      if (output.state !== "running" && output.state !== "paused") return;
      // 执行中的那一集已经发出调用，让执行进程收完结果再退出。
      const working =
        output.state === "running" &&
        output.items.some(({ status }) => status === "running");
      await tx.generationTask.update({
        where: { id: row.id },
        data: {
          status: working ? "PROCESSING" : "COMPLETED",
          ...(!working && { completedAt: new Date() }),
          output: json({
            ...output,
            state: "stopped",
            note: undefined,
            ...(!working && { owner: null }),
          }),
        },
      });
      return;
    }
    if (output.state === "running") return;
    // 结果不明的集可能已经扣费，不自动重做。
    const items = output.items.map((item) =>
      item.status === "failed"
        ? {
            episodeId: item.episodeId,
            title: item.title,
            status: "pending" as const,
          }
        : item
    );
    if (
      !items.some(({ status }) => status === "pending" || status === "running")
    )
      throw new WritingHttpError("没有可以继续的集。", 409);
    await tx.generationTask.update({
      where: { id: row.id },
      data: {
        status: "PROCESSING",
        completedAt: null,
        output: json({
          ...output,
          state: "running",
          failures: 0,
          note: undefined,
          items,
        }),
      },
    });
  });
  void sweepDirectorBatches();
  return readDirectorBatch(userId, scope);
}

class LeaseLost extends Error {}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function runBatch(batchId: string, owner: string) {
  const row = await prisma.generationTask.findUniqueOrThrow({
    where: { id: batchId },
  });
  const { userId, scope, settings, configId, modelId } = inputSchema.parse(
    row.input
  );
  /** 在锁内确认仍由本进程执行，再写入。 */
  const change = (apply: (output: BatchOutput) => BatchOutput) =>
    prisma.$transaction(async (tx) => {
      await lockWorkspace(tx, userId, scope);
      const task = await tx.generationTask.findUnique({
        where: { id: batchId },
      });
      const output = task && outputSchema.parse(task.output);
      if (!output || output.owner !== owner) throw new LeaseLost();
      const next = apply(output);
      const active =
        next.state === "running" ||
        (next.state === "stopped" &&
          next.items.some(({ status }) => status === "running"));
      await tx.generationTask.update({
        where: { id: batchId },
        data: {
          status: active ? "PROCESSING" : "COMPLETED",
          ...(!active && { completedAt: new Date() }),
          output: json({ ...next, owner: active ? owner : null }),
        },
      });
      return next;
    });
  const patch = (episodeId: string, value: Partial<BatchItem>) =>
    change((output) => {
      const items = output.items.map((item) =>
        item.episodeId === episodeId ? { ...item, ...value } : item
      );
      const bad = value.status === "failed" || value.status === "unknown";
      const failures = bad
        ? output.failures + 1
        : value.status === "ready"
          ? 0
          : output.failures;
      const remaining = items.some(({ status }) => status === "pending");
      const paused =
        output.state === "running" &&
        remaining &&
        failures >= PAUSE_AFTER_FAILURES;
      return {
        ...output,
        items,
        failures,
        ...(paused && {
          state: "paused" as const,
          note: "连续两集没有完成，已暂停。请核对模型配置和余额后继续。",
        }),
      };
    });
  /** 单集任务已有结论时返回结果，仍在执行返回 null。 */
  const settled = async (
    taskId: string
  ): Promise<Partial<BatchItem> | null> => {
    const task = await prisma.generationTask.findUnique({
      where: { id: taskId },
    });
    if (!task) return { status: "unknown", error: "找不到本集任务记录" };
    if (task.status === "COMPLETED")
      return timedEpisodeSchema.safeParse(task.output).success
        ? { status: "ready", error: undefined }
        : { status: "unknown", error: "本集结果无法读取" };
    if (task.status === "FAILED")
      return task.error?.startsWith(DIRECTOR_ISSUE_PREFIX)
        ? {
            status: "failed",
            error: task.error.slice(DIRECTOR_ISSUE_PREFIX.length),
          }
        : {
            status: "unknown",
            error: "模型结果未核实，可能已扣费。请先核对通道记录。",
          };
    if (
      Date.now() - task.updatedAt.getTime() <
      DIRECTOR_BACKGROUND_BUDGET_MS + DIRECTOR_RECEIPT_GRACE_MS
    )
      return null;
    // 按场拆镜会逐场保存，可以从未完成的场次继续；其余方式无法确认是否已扣费。
    return (task.output as { parts?: unknown } | null)?.parts
      ? { status: "pending", taskId: undefined }
      : {
          status: "unknown",
          error: "执行中断，模型结果未知，可能已扣费。请先核对通道记录。",
        };
  };

  for (;;) {
    let item: BatchItem | undefined;
    const state = await change((output) => {
      item = output.items.find(({ status }) => status === "running");
      if (output.state !== "running") return output;
      if (item) return output;
      item = output.items.find(({ status }) => status === "pending");
      return item
        ? {
            ...output,
            items: output.items.map((entry) =>
              entry === item ? { ...entry, status: "running" as const } : entry
            ),
          }
        : { ...output, state: "done" };
    });
    if (!item) return;
    const { episodeId, taskId } = item;
    if (taskId) {
      const result = await settled(taskId);
      if (result) await patch(episodeId, result);
      else await wait(TICK_MS);
      continue;
    }
    if (state.state !== "running") {
      // 停止时还没有发出调用，退回等待状态。
      await patch(episodeId, { status: "pending" });
      continue;
    }
    try {
      const saved = await latest(userId, scope);
      if (!saved) throw new WritingHttpError("分镜工作区已删除", 404);
      const { document, sources } = readDocument(saved);
      const board = document.boards.find(
        (entry) => entry.episodeId === episodeId
      );
      if (hasLockedShots(board)) {
        await patch(episodeId, { status: "skipped", error: "本集有锁定镜头" });
        continue;
      }
      const started = await startDirection(userId, scope, {
        action: "direct",
        background: true,
        expectedVersion: saved.version,
        episodeId,
        settings,
        configId,
        modelId,
      });
      await patch(episodeId, {
        taskId: started.id,
        baseHash: episodeBaseHash(document, sources, episodeId),
      });
      // 失败原因已写入单集任务，下一轮统一从任务读取。
      await started.run?.().catch(() => {});
    } catch (error) {
      if (error instanceof LeaseLost) throw error;
      const code =
        error instanceof WritingHttpError && "code" in error
          ? error.code
          : undefined;
      if (code === DIRECTOR_BUSY || code === DIRECTOR_VERSION_CHANGED) {
        // 用户正在单独细化某一集，或刚保存了新版本。
        await wait(code === DIRECTOR_BUSY ? TICK_MS : 200);
        continue;
      }
      if (!(error instanceof WritingHttpError))
        log.error("Director batch episode did not start", {
          batchId,
          type: error instanceof Error ? error.name : typeof error,
        });
      await patch(episodeId, {
        status: "failed",
        error:
          error instanceof WritingHttpError
            ? error.message
            : "本集没有开始，请稍后继续",
      });
    }
  }
}

const globalState = globalThis as unknown as {
  directorBatches?: { timer?: ReturnType<typeof setInterval>; active: number };
};
const state = (globalState.directorBatches ??= { active: 0 });

/** 领取没有执行者或租约已过期的批次。 */
export async function sweepDirectorBatches() {
  try {
    const rows = await prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: { path: ["kind"], equals: KIND },
      },
      orderBy: { createdAt: "asc" },
      take: 50,
    });
    for (const row of rows) {
      if (state.active >= MAX_ACTIVE) return;
      const output = outputSchema.parse(row.output);
      if (output.owner && Date.now() - row.updatedAt.getTime() < LEASE_MS)
        continue;
      const owner = randomUUID();
      // 条件里带读到的 updatedAt，两个进程同时领取时只有一个成功。
      const claimed = await prisma.generationTask.updateMany({
        where: {
          id: row.id,
          status: "PROCESSING",
          updatedAt: row.updatedAt,
        },
        data: { output: json({ ...output, owner }) },
      });
      if (!claimed.count) continue;
      state.active++;
      const heartbeat = setInterval(() => {
        void prisma.generationTask
          .updateMany({
            where: {
              id: row.id,
              status: "PROCESSING",
              output: { path: ["owner"], equals: owner },
            },
            data: { updatedAt: new Date() },
          })
          .catch(() => {});
      }, HEARTBEAT_MS);
      heartbeat.unref();
      void runBatch(row.id, owner)
        .catch((error) => {
          if (!(error instanceof LeaseLost))
            log.error("Director batch stopped unexpectedly", {
              batchId: row.id,
              type: error instanceof Error ? error.name : typeof error,
            });
        })
        .finally(() => {
          clearInterval(heartbeat);
          state.active--;
        });
    }
  } catch (error) {
    log.error("Could not sweep director batches", {
      type: error instanceof Error ? error.name : typeof error,
    });
  }
}

export function startDirectorBatchWorker() {
  if (state.timer) return;
  state.timer = setInterval(() => void sweepDirectorBatches(), TICK_MS);
  state.timer.unref();
  void sweepDirectorBatches();
}
