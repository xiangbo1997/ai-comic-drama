import { randomUUID } from "node:crypto";
import type { GenerationTask, Prisma, PrismaClient } from "@prisma/client";
import type { CreationReceipt } from "@/lib/creation-conversation";
import { creationAgentEnabled } from "@/lib/creation-agent-toggle";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { sweepSeries } from "./creation-series";
import { exportCreationEpisode } from "./creation-conversation-production";
import { readAssistantExecution } from "./assistant-execution/store";
import { runOneDirectorStep } from "./director-run";
import { advanceGoal, goalsEnabled } from "./director/goal";
import { wakeDirector } from "./director/runtime";

const log = createLogger("production-scheduler");
const TICK_MS = 5000;
const CREATION_CONVERSATION_KIND = "creation_conversation_turn";
const RECONCILIATION_LEASE_MS = 120_000;

type SchedulerJob = "series" | "exports";

type SchedulerState = {
  timer?: ReturnType<typeof setInterval>;
  stopped: boolean;
  running: Record<SchedulerJob, boolean>;
};

const globalScheduler = globalThis as unknown as {
  productionScheduler?: SchedulerState;
};
const state = (globalScheduler.productionScheduler ??= createSchedulerState());

function createSchedulerState(): SchedulerState {
  return {
    stopped: true,
    running: {
      series: false,
      exports: false,
    },
  };
}

type CreationConversationInput = {
  kind?: string;
  userId?: string;
  requestId?: string;
};
type ReconciliationLease = { token: string; expires: number };
type CreationConversationOutput = {
  receipt?: CreationReceipt;
  reconcileLease?: ReconciliationLease;
  [key: string]: unknown;
};
type ReconciliationClaim = {
  id: string;
  userId: string;
  requestId: string;
  updatedAt: Date;
  output: CreationConversationOutput;
  token: string;
};

const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

function inputOf(row: GenerationTask): CreationConversationInput {
  return (row.input ?? {}) as CreationConversationInput;
}

function outputOf(row: GenerationTask): CreationConversationOutput {
  return (row.output ?? {}) as CreationConversationOutput;
}

export async function claimCreationExportReconciliation(
  id: string,
  db: PrismaClient = prisma
): Promise<ReconciliationClaim | undefined> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"creation-export-reconcile:" + id},0))`;
    const row = await tx.generationTask.findUnique({ where: { id } });
    if (!row || row.status !== "COMPLETED") return;
    const input = inputOf(row);
    const output = outputOf(row);
    if (
      input.kind !== CREATION_CONVERSATION_KIND ||
      !output.receipt?.exportAfterVideo
    )
      return;
    if (output.reconcileLease && output.reconcileLease.expires > Date.now())
      return;

    const token = randomUUID();
    const lease = {
      token,
      expires: Date.now() + RECONCILIATION_LEASE_MS,
    } satisfies ReconciliationLease;
    const changed = await tx.generationTask.updateMany({
      where: {
        id,
        status: "COMPLETED",
        updatedAt: row.updatedAt,
        output: { path: ["receipt", "exportAfterVideo"], equals: true },
      },
      data: { output: json({ ...output, reconcileLease: lease }) },
    });
    if (!changed.count) return;
    const claimed = await tx.generationTask.findUnique({ where: { id } });
    if (!claimed) return;
    return {
      id,
      userId: input.userId ?? "",
      requestId: input.requestId ?? "",
      updatedAt: claimed.updatedAt,
      output: outputOf(claimed),
      token,
    };
  });
}

export async function finishCreationExportReconciliation(
  claim: ReconciliationClaim,
  next: CreationReceipt,
  db: PrismaClient = prisma
) {
  const current = await db.generationTask.findUnique({
    where: { id: claim.id },
  });
  if (!current || current.status !== "COMPLETED") return;
  const output = outputOf(current);
  const lease = output.reconcileLease;
  if (
    current.updatedAt.getTime() !== claim.updatedAt.getTime() ||
    !lease ||
    lease.token !== claim.token
  )
    return;
  await db.generationTask.updateMany({
    where: {
      id: claim.id,
      status: "COMPLETED",
      updatedAt: claim.updatedAt,
      output: { path: ["reconcileLease", "token"], equals: claim.token },
    },
    data: {
      output: json({
        ...output,
        receipt: { ...output.receipt, ...next, exportAfterVideo: false },
        reconcileLease: undefined,
      }),
    },
  });
}

export async function releaseCreationExportReconciliation(
  claim: ReconciliationClaim,
  db: PrismaClient = prisma
) {
  const current = await db.generationTask.findUnique({
    where: { id: claim.id },
  });
  if (!current || current.status !== "COMPLETED") return;
  const output = outputOf(current);
  const lease = output.reconcileLease;
  if (
    current.updatedAt.getTime() !== claim.updatedAt.getTime() ||
    !lease ||
    lease.token !== claim.token
  )
    return;
  await db.generationTask.updateMany({
    where: {
      id: claim.id,
      status: "COMPLETED",
      updatedAt: claim.updatedAt,
      output: { path: ["reconcileLease", "token"], equals: claim.token },
    },
    data: { output: json({ ...output, reconcileLease: undefined }) },
  });
}

let reconciliationSweepRunning = false;

export async function reconcileCreationExports() {
  if (reconciliationSweepRunning) return;
  reconciliationSweepRunning = true;
  try {
    const rows = await prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        AND: [
          { input: { path: ["kind"], equals: CREATION_CONVERSATION_KIND } },
          { output: { path: ["receipt", "exportAfterVideo"], equals: true } },
        ],
      },
      take: 30,
      orderBy: { updatedAt: "asc" },
    });
    for (const row of rows) {
      const rowOutput = outputOf(row);
      const rowReceipt = rowOutput.receipt;
      let video: Awaited<ReturnType<typeof readAssistantExecution>> | undefined;
      if (rowReceipt?.executionId && rowReceipt.intent?.episode) {
        if (!inputOf(row).userId) continue;
        try {
          video = await readAssistantExecution(
            inputOf(row).userId!,
            rowReceipt.executionId
          );
        } catch (error) {
          log.error(
            `读取导出视频状态失败（id=${row.id}）`,
            error instanceof Error ? error.name : "unknown"
          );
          continue;
        }
        if (!["completed", "failed", "stopped"].includes(video.status))
          continue;
      }
      const claim = await claimCreationExportReconciliation(row.id);
      if (!claim) continue;
      try {
        const output = claim.output;
        const receipt = output.receipt;
        if (!receipt?.executionId || !receipt.intent?.episode) {
          await finishCreationExportReconciliation(claim, {
            ...receipt,
            exportAfterVideo: false,
            text: "原视频订单保留在画板。请核对本集候选和合成范围。",
          });
          continue;
        }
        if (!claim.userId || !claim.requestId) {
          await finishCreationExportReconciliation(claim, {
            ...receipt,
            exportAfterVideo: false,
            text: "历史导出任务缺少归属信息，未自动重提。请核对原视频订单和整集范围。",
          });
          continue;
        }
        video ??= await readAssistantExecution(
          claim.userId,
          receipt.executionId
        );
        if (!["completed", "failed", "stopped"].includes(video.status)) {
          await releaseCreationExportReconciliation(claim);
          continue;
        }
        const next: CreationReceipt =
          video.status === "completed"
            ? await exportCreationEpisode(
                claim.userId,
                video.projectId,
                receipt.intent.episode,
                claim.requestId
              )
            : {
                text: `第 ${receipt.intent.episode} 集视频制作已结束，当前未合成整集。 ${video.error ?? ""}`,
              };
        await finishCreationExportReconciliation(claim, next);
      } catch (error) {
        await releaseCreationExportReconciliation(claim).catch((releaseError) =>
          log.error(
            `释放导出对账租约失败（id=${claim.id}）`,
            releaseError instanceof Error ? releaseError.name : "unknown"
          )
        );
        log.error(
          `导出对账任务失败（id=${claim.id}）`,
          error instanceof Error ? error.name : "unknown"
        );
      }
    }
  } finally {
    reconciliationSweepRunning = false;
  }
}

function runJob(name: SchedulerJob, task: () => Promise<unknown>) {
  if (state.stopped || state.running[name]) return;
  state.running[name] = true;
  void (async () => {
    try {
      await task();
    } catch (error) {
      log.error(
        `生产调度任务失败（job=${name}）`,
        error instanceof Error ? error.name : "unknown"
      );
    } finally {
      state.running[name] = false;
    }
  })();
}

function runUntrackedJob(name: string, task: () => Promise<unknown>) {
  if (state.stopped) return;
  void Promise.resolve(task()).catch((error) =>
    log.error(
      `生产调度任务失败（job=${name}）`,
      error instanceof Error ? error.name : "unknown"
    )
  );
}

export function productionSchedulerTick() {
  if (state.stopped) return;
  runJob("series", sweepSeries);
  runJob("exports", reconcileCreationExports);
  if (process.env.DIRECTOR_RUNS === "1")
    runUntrackedJob("directorRuns", () => runOneDirectorStep());
  if (creationAgentEnabled() && process.env.DIRECTOR_RUNTIME === "1")
    runUntrackedJob("directorRuntime", wakeDirector);
  // 拆一集分镜要几分钟，单独领取，不挡住汇报、导出和其他作品的目标。
  if (creationAgentEnabled() && goalsEnabled())
    runUntrackedJob("directorGoals", advanceGoal);
}

export function startProductionScheduler() {
  if (state.timer) return;
  state.stopped = false;
  if (process.env.DIRECTOR_RUNS === "1" && !process.env.DIRECTOR_RUNTIME)
    log.warn(
      "DIRECTOR_RUNS=1 但未设置 DIRECTOR_RUNTIME=1，导演 v2 不会启动。发布前请补齐配置。"
    );
  state.timer = setInterval(productionSchedulerTick, TICK_MS);
  state.timer.unref();
  productionSchedulerTick();
}

export function stopProductionScheduler() {
  if (state.timer) clearInterval(state.timer);
  state.timer = undefined;
  state.stopped = true;
}
