import {
  performSeriesCommand,
  readSeriesReceipt,
  sweepSeries,
} from "./creation-series";
import { randomUUID } from "node:crypto";
import { Prisma, type GenerationTask } from "@prisma/client";
import { assetLibraryHref, ASSET_LIBRARIES } from "@/lib/assets/library";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { createLogger } from "@/lib/logger";
import {
  CreationBriefDraftZ,
  creationHookRecoveryLabel,
  creationRunError,
  type CreationBrief,
  type CreationRun,
} from "@/lib/creation-agent";
import {
  resolveCreationIntent,
  type CreationConversation,
  type CreationIntent,
  type CreationNode,
  type CreationReceipt,
} from "@/lib/creation-conversation";
import {
  chatCreation,
  createCreationRun,
  readCreationRun,
  retryCreationRun,
  stopCreationRun,
} from "./creation-agent";
import {
  creationAssets,
  exportCreationEpisode,
  performCreationCommand,
} from "./creation-conversation-production";
import {
  latestAssistantExecution,
  readAssistantExecution,
} from "./assistant-execution/store";

const log = createLogger("creation-conversation");
const KIND = "creation_conversation_turn";
const isNewThread = (thread: string) =>
  thread === "new" || thread.startsWith("new-");
const staleAfter = 12 * 60_000;
const globalWorker = globalThis as unknown as {
  creationConversationWorker?: ReturnType<typeof setInterval>;
  creationConversationInFlight?: Set<string>;
};
const inFlight = (globalWorker.creationConversationInFlight ??=
  new Set<string>());

type TurnInput = {
  kind: string;
  userId: string;
  thread: string;
  requestId: string;
  message: string;
  retryToken?: string;
  seriesId?: string;
  configId?: string;
  modelId?: string;
};
type TurnOutput = {
  claim?: string;
  runId?: string;
  brief?: CreationBrief;
  goal?: CreationIntent;
  receipt?: CreationReceipt;
};

const inputOf = (row: GenerationTask) => row.input as unknown as TurnInput;
const outputOf = (row: GenerationTask) => (row.output ?? {}) as TurnOutput;
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

function owned(
  userId: string,
  thread?: string,
  requestId?: string
): Prisma.GenerationTaskWhereInput {
  return {
    type: "SCRIPT_PARSE",
    AND: [
      { input: { path: ["kind"], equals: KIND } },
      { input: { path: ["userId"], equals: userId } },
      ...(thread ? [{ input: { path: ["thread"], equals: thread } }] : []),
      ...(requestId
        ? [{ input: { path: ["requestId"], equals: requestId } }]
        : []),
    ],
  };
}

async function projectForThread(
  userId: string,
  thread: string,
  rows: GenerationTask[]
) {
  const runId = rows.map(outputOf).find((item) => item.runId)?.runId;
  if (runId) return readCreationRun(userId, runId);
  if (!isNewThread(thread)) return readCreationRun(userId, thread);
  const attached = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      AND: [
        { input: { path: ["kind"], equals: "creation_agent" } },
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["conversationThread"], equals: thread } },
      ],
    },
    select: { id: true },
  });
  return attached && readCreationRun(userId, attached.id);
}

export async function submitCreationTurn(
  userId: string,
  input: Omit<TurnInput, "userId" | "kind">
) {
  if (
    !isNewThread(input.thread) &&
    !(await readCreationRun(userId, input.thread))
  )
    throw new Error("该制作项目不存在。");
  const row = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-chat:${userId}:${input.thread}`},0))`;
    const existing = await tx.generationTask.findFirst({
      where: owned(userId, input.thread, input.requestId),
    });
    if (existing) {
      const accepted = inputOf(existing);
      if (
        accepted.message !== input.message ||
        accepted.retryToken !== input.retryToken ||
        accepted.seriesId !== input.seriesId
      )
        throw new Error("同一请求编号已提交另一条消息。");
      return existing;
    }
    const active = await tx.generationTask.findFirst({
      where: {
        ...owned(userId, input.thread),
        status: { in: ["PENDING", "PROCESSING"] },
      },
      select: { id: true, status: true, updatedAt: true },
    });
    if (
      active?.status === "PROCESSING" &&
      Date.now() - active.updatedAt.getTime() > staleAfter
    ) {
      await tx.generationTask.updateMany({
        where: {
          id: active.id,
          status: "PROCESSING",
          updatedAt: active.updatedAt,
        },
        data: {
          status: "FAILED",
          completedAt: new Date(),
          output: {
            receipt: {
              text: "上一条指令处理结果待核对。请先查看项目进度，再发送下一条指令。",
            },
          },
        },
      });
    } else if (active) {
      throw new Error(
        "Agent 正在处理上一条消息，请稍候。后台制作可以继续运行。"
      );
    }
    return tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PENDING",
        input: json({ ...input, userId, kind: KIND }),
      },
    });
  });
  wakeCreationConversation();
  return { id: row.id };
}

export async function runCreationTurn(id: string) {
  const claim = randomUUID();
  const claimed = await prisma.generationTask.updateMany({
    where: {
      id,
      status: "PENDING",
      type: "SCRIPT_PARSE",
      input: { path: ["kind"], equals: KIND },
    },
    data: { status: "PROCESSING", startedAt: new Date(), output: { claim } },
  });
  if (!claimed.count) return;
  const row = await prisma.generationTask.findUniqueOrThrow({ where: { id } });
  const input = inputOf(row);
  const history = await prisma.generationTask.findMany({
    where: {
      ...owned(input.userId, input.thread),
      id: { not: id },
      status: "COMPLETED",
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 24,
  });
  const prior = history.map(outputOf);
  let run: CreationRun | null = null;
  let brief = prior.find((item) => item.brief)?.brief;
  let goal = prior[0]?.goal;
  let receipt: CreationReceipt;
  let status: "COMPLETED" | "FAILED" = "COMPLETED";
  try {
    run = await projectForThread(input.userId, input.thread, history);
    const previous = prior
      .map((item) => item.receipt?.intent)
      .find((intent) => intent?.episode !== undefined);
    const series = run
      ? await readSeriesReceipt(input.userId, run.id)
      : undefined;
    const pending = /^确认全剧制作/u.test(input.message.trim())
      ? series?.pending
      : prior[0]?.receipt?.pending;
    const intent = resolveCreationIntent(input.message, previous, pending);
    if (input.retryToken && (!run || run.retry?.token !== input.retryToken)) {
      receipt = { text: "制作状态已更新，请查看当前分集和审核结果。" };
    } else if (
      input.seriesId &&
      (intent?.seriesAction !== "confirm" ||
        input.seriesId !== series?.series?.id)
    ) {
      receipt = { text: "当前计划和确认内容不一致，请重新查看全剧计划。" };
    } else if (run && intent?.command === "series") {
      receipt = await performSeriesCommand(input.userId, run, intent);
    } else if (
      run &&
      series?.series &&
      (intent?.command === "stop" || intent?.command === "retry") &&
      !intent.episode &&
      (!run.retry || intent.command === "stop")
    ) {
      receipt = await performSeriesCommand(input.userId, run, {
        command: "series",
        seriesAction: intent.command === "stop" ? "stop" : "resume",
      });
    } else if (run?.result) {
      receipt = await performCreationCommand(
        input.userId,
        run,
        intent ?? { command: "status", episode: previous?.episode },
        input.requestId
      );
    } else if (run) {
      receipt = await controlCreationRun(input, run, intent);
    } else if (
      (!intent &&
        /不要|别生成|暂不|不制作/u.test(input.message) &&
        /全剧|视频|成片/u.test(input.message)) ||
      (intent?.command === "series" && intent.seriesAction !== "plan")
    ) {
      goal = undefined;
      receipt = {
        text: "尚未启动制作。请先选择已有作品，或发来要制作的故事设定。",
      };
    } else if (intent && !brief && intent.command !== "series") {
      receipt = {
        text: "当前对话还没有作品。请先发来故事设定，或在工作区选择已有创作项目。",
      };
    } else {
      if (intent?.command === "series") goal = intent;
      if (
        goal?.seriesCount !== undefined &&
        (goal.seriesCount < 1 || goal.seriesCount > 10)
      )
        throw Error("每部作品支持 1 到 10 集，请调整集数。");
      const options = await prisma.userAIConfig.findFirst({
        where: {
          userId: input.userId,
          ...(input.configId && { id: input.configId }),
          isEnabled: true,
          testStatus: "SUCCESS",
          provider: { category: "LLM", isActive: true },
        },
        orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        select: { id: true, selectedModel: true },
      });
      if (!options)
        throw new Error("请在设置中启用并测试一个对话模型，再重试发送。");
      const modelId =
        input.modelId ||
        options.selectedModel ||
        (await getUserLLMConfig(input.userId, options.id))?.model;
      if (!modelId) throw new Error("请选择一个有效的对话模型。");
      const initial = CreationBriefDraftZ.parse({
        title: "未命名作品",
        requirements: "请根据用户的描述创作短剧",
        style: "国产都市写实风格",
      });
      const messages = history
        .slice(0, 5)
        .reverse()
        .flatMap((item) => [
          { role: "user" as const, content: inputOf(item).message },
          {
            role: "assistant" as const,
            content: outputOf(item).receipt?.text ?? "",
          },
        ]);
      const result = await chatCreation(
        input.userId,
        [...messages, { role: "user", content: input.message }],
        brief ?? initial,
        options.id,
        modelId,
        true
      );
      brief = {
        ...result.brief,
        ...(goal?.seriesCount && { episodeCount: goal.seriesCount }),
      };
      if (result.question) {
        receipt = { text: result.question };
      } else {
        run = await createCreationRun(
          input.userId,
          brief,
          options.id,
          modelId,
          input.requestId,
          input.thread
        );
        receipt = goal
          ? await performSeriesCommand(input.userId, run, goal)
          : {
              text: `已开始制作《${brief.title}》的 ${brief.episodeCount} 集剧本、资产和分镜。后台会保存每集进度。`,
            };
      }
    }
  } catch (cause) {
    status = "FAILED";
    receipt = {
      text:
        cause instanceof Error ? cause.message : "本轮处理失败，可重新发送。",
    };
  }
  await prisma.generationTask.updateMany({
    where: {
      id,
      status: "PROCESSING",
      output: { path: ["claim"], equals: claim },
    },
    data: {
      status,
      output: json({
        runId: run?.id,
        brief,
        receipt,
        goal: run ? undefined : goal,
      }),
      completedAt: new Date(),
    },
  });
}

async function controlCreationRun(
  input: TurnInput,
  run: CreationRun,
  intent?: CreationIntent
): Promise<CreationReceipt> {
  if (intent?.command === "retry" && run.retry) {
    const resumed = await retryCreationRun(
      input.userId,
      run.id,
      run.retry.token
    );
    if (resumed?.retry || !resumed)
      return { text: "制作状态已更新，请查看当前任务后再重试。" };
    const recovery = creationHookRecoveryLabel(resumed);
    if (recovery) return { text: `已安排${recovery}。` };
    return { text: "已从上次的制作检查点继续。" };
  }
  if (intent?.command === "stop") {
    await stopCreationRun(input.userId, run.id);
    return { text: "已停止后续制作步骤。" };
  }
  if (run.hookRetry)
    return {
      text: `Agent ${run.status === "queued" ? "稍后会自动" : "正在自动"}${creationHookRecoveryLabel(run)}。通过后会继续制作。`,
    };
  return {
    text: run.error
      ? `制作暂时受阻。 ${creationRunError(run)}${run.retry ? " 你可以回复“重试制作”。" : ""}`
      : `正在制作《${run.brief.title}》，已完成 ${run.completedEpisodes ?? 0}/${run.brief.episodeCount} 集的生成检查点。`,
  };
}

function wakeCreationConversation() {
  void sweepCreationConversation().catch((error) =>
    log.error("Agent 会话队列读取失败", error)
  );
  void sweepSeries().catch((error) => log.error("全剧制作队列读取失败", error));
  void reconcileCreationExports().catch((error) =>
    log.error("Agent 整集导出队列读取失败", error)
  );
}

async function sweepCreationConversation() {
  await prisma.generationTask.updateMany({
    where: {
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      updatedAt: { lt: new Date(Date.now() - staleAfter) },
      input: { path: ["kind"], equals: KIND },
    },
    data: {
      status: "FAILED",
      completedAt: new Date(),
      output: {
        receipt: { text: "上次指令的结果需要核对。可先发送“查看制作进度”。" },
      },
    },
  });
  const rows = await prisma.generationTask.findMany({
    where: {
      type: "SCRIPT_PARSE",
      status: "PENDING",
      input: { path: ["kind"], equals: KIND },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true },
    take: 8,
  });
  for (const { id } of rows) {
    if (inFlight.has(id) || inFlight.size >= 4) continue;
    inFlight.add(id);
    void runCreationTurn(id)
      .catch((error) => log.error("Agent 会话处理失败", error))
      .finally(() => inFlight.delete(id));
  }
}

async function reconcileCreationExports() {
  const rows = await prisma.generationTask.findMany({
    where: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["kind"], equals: KIND } },
        { output: { path: ["receipt", "exportAfterVideo"], equals: true } },
      ],
    },
    take: 30,
    orderBy: { updatedAt: "asc" },
  });
  for (const row of rows) {
    if (inFlight.has(row.id)) continue;
    inFlight.add(row.id);
    try {
      const output = outputOf(row);
      const { userId, requestId } = inputOf(row);
      const receipt = output.receipt;
      if (!receipt?.executionId || !receipt.intent?.episode) continue;
      const video = await readAssistantExecution(userId, receipt.executionId);
      if (!["completed", "failed", "stopped"].includes(video.status)) continue;
      let next: CreationReceipt;
      if (video.status === "completed") {
        next = await exportCreationEpisode(
          userId,
          video.projectId,
          receipt.intent.episode,
          requestId
        );
      } else {
        next = {
          text: `第 ${receipt.intent.episode} 集视频制作已结束，当前未合成整集。 ${video.error ?? ""}`,
        };
      }
      await prisma.generationTask.updateMany({
        where: { id: row.id, status: "COMPLETED", updatedAt: row.updatedAt },
        data: {
          output: json({
            ...output,
            receipt: { ...receipt, ...next, exportAfterVideo: false },
          }),
        },
      });
    } catch (error) {
      log.error("核对 Agent 整集导出任务失败", error);
    } finally {
      inFlight.delete(row.id);
    }
  }
}

export function startCreationConversationWorker() {
  if (globalWorker.creationConversationWorker) return;
  globalWorker.creationConversationWorker = setInterval(
    wakeCreationConversation,
    5000
  );
  globalWorker.creationConversationWorker.unref();
  wakeCreationConversation();
}

export async function readCreationConversation(
  userId: string,
  thread: string
): Promise<CreationConversation> {
  const [rows, projects] = await Promise.all([
    prisma.generationTask.findMany({
      where: owned(userId, thread),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 50,
    }),
    prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        AND: [
          { input: { path: ["kind"], equals: "creation_agent" } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 40,
    }),
  ]);
  const run = await projectForThread(userId, thread, rows);
  const series = run ? await readSeriesReceipt(userId, run.id) : undefined;
  const turns = rows.reverse().map((row) => ({
    id: inputOf(row).requestId,
    message: inputOf(row).message,
    status:
      row.status === "COMPLETED"
        ? ("ready" as const)
        : row.status === "FAILED"
          ? ("failed" as const)
          : row.status === "PROCESSING"
            ? ("processing" as const)
            : ("queued" as const),
    receipt: outputOf(row).receipt,
  }));
  return {
    run,
    turns,
    series,
    nodes: run?.result
      ? await creationNodes(
          userId,
          run,
          turns.flatMap((turn) => turn.receipt ?? []),
          series
        )
      : run?.writingWorkspaceId
        ? [
            {
              type: "script" as const,
              id: "writing-workspace",
              title: "剧本撰写",
              detail: `${run.completedEpisodes ?? 0} 集已保存，可继续读取`,
              href: `/screenplays/${run.writingWorkspaceId}`,
            },
          ]
        : [],
    projects: projects.map((project) => {
      const output = project.output as unknown as {
        brief?: CreationBrief;
        status?: string;
      };
      return {
        id: project.id,
        thread:
          (project.input as { conversationThread?: string })
            .conversationThread ?? project.id,
        title: output?.brief?.title ?? "未命名作品",
        episodeCount: output?.brief?.episodeCount ?? 1,
        ready: output?.status === "ready",
      };
    }),
  };
}

async function creationNodes(
  userId: string,
  run: CreationRun,
  receipts: CreationReceipt[],
  summary?: CreationReceipt
): Promise<CreationNode[]> {
  const result = run.result!;
  const assets = await creationAssets(userId, run);
  const nodes: CreationNode[] = [
    {
      type: "script",
      id: "script",
      title: "完整剧本",
      detail: `${result.episodes.length} 集正文`,
      href: `/screenplays/${run.writingWorkspaceId ?? result.screenplayId}`,
    },
  ];
  const plans = [
    ...new Set(receipts.flatMap(({ assetPlanIds }) => assetPlanIds ?? [])),
  ];
  const [assetPlans, projections] = await Promise.all([
    prisma.libraryAssetPlan.findMany({
      where: { userId, id: { in: plans } },
      select: { assetId: true, status: true },
      orderBy: { createdAt: "desc" },
    }),
    prisma.libraryAssetVariant.findMany({
      where: {
        userId,
        revisionId: {
          in: assets.map(({ currentRevisionId }) => currentRevisionId),
        },
        role: "base",
        selectedMediaId: { not: null },
      },
      select: { assetId: true, selectedMediaId: true, revisionId: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  for (const asset of assets) {
    const mediaId = projections.find(
      ({ assetId }) => assetId === asset.id
    )?.selectedMediaId;
    const plan = assetPlans.find(({ assetId }) => assetId === asset.id);
    const detail =
      plan &&
      (
        {
          QUEUED: "出图排队中",
          RUNNING: "出图中",
          FAILED: "出图失败",
          UNKNOWN: "结果待核对",
        } as Record<string, string>
      )[plan.status];
    const library = ASSET_LIBRARIES.find((entry) => entry.kind === asset.kind);
    nodes.push({
      type: "asset",
      id: "asset:" + asset.id,
      title: asset.name,
      detail: mediaId ? "主图已入库" : detail || "仅有文字设定，尚未选定主图",
      ...(mediaId && {
        image: "/api/asset-media/" + encodeURIComponent(mediaId) + "/content",
      }),
      href:
        mediaId && library
          ? assetLibraryHref(library.kind, { assetId: asset.id })
          : `/asset-creation?assetId=${asset.id}&kind=${asset.kind}`,
      dependsOn: ["script"],
    });
  }
  const exports = await prisma.generationTask.findMany({
    where: {
      type: "EXPORT",
      id: { in: receipts.flatMap(({ exportTaskId }) => exportTaskId ?? []) },
    },
  });
  const boards = await prisma.timedStoryboardRevision.findMany({
    where: { userId, scope: result.storyboardId },
    orderBy: { version: "desc" },
    take: 1,
  });
  const boardAssets = (
    boards[0]?.document as
      | { boards?: Array<{ scenes?: Array<{ assetIds?: string[] }> }> }
      | undefined
  )?.boards;
  const latestExecutions = await Promise.all(
    result.episodes.map(({ projectId }) =>
      latestAssistantExecution(userId, projectId).catch(() => null)
    )
  );
  for (const [index, target] of result.episodes.entries()) {
    const episode = index + 1;
    const storyboard = [...receipts]
      .reverse()
      .find(
        ({ nodeId, intent }) =>
          nodeId === "storyboard:" + episode &&
          (intent?.command === "storyboard" ||
            intent?.command === "edit_storyboard")
      );
    const id = "storyboard:" + episode;
    nodes.push({
      type: "storyboard",
      id,
      episode,
      title: `第 ${episode} 集故事板`,
      detail: storyboard ? "已保存当前分镜" : `${target.sceneCount} 镜 · 初稿`,
      href:
        storyboard?.href ??
        `/storyboards?board=${encodeURIComponent(result.storyboardId.replace(/^standalone:/, ""))}&episodeId=${episode}`,
      dependsOn: [
        "script",
        ...new Set(
          boardAssets?.[index]?.scenes?.flatMap(({ assetIds }) =>
            (assetIds ?? []).map((id) => "asset:" + id)
          )
        ),
      ],
    });
    const produced = summary?.series?.episodes[index];
    if (produced?.href) {
      nodes.push({
        type: "video",
        id: "video:" + episode,
        episode,
        title: "第 " + episode + " 集视频",
        detail: produced.status + " · " + (produced.detail ?? ""),
        href: produced.href,
        dependsOn: [id],
      });
      if (produced.download)
        nodes.push({
          type: "export",
          id: "export:" + episode,
          episode,
          title: "第 " + episode + " 集成片",
          detail: "成片可播放与下载",
          href: produced.download,
          dependsOn: ["video:" + episode],
        });
      continue;
    }
    const video = latestExecutions[index];
    if (video?.confirmedAt) {
      const labels = {
        running: "片段生成中",
        paused: "制作暂停",
        completed: "片段视频就绪",
        stopping: "正在停止",
        stopped: "已停止",
        failed: "制作失败",
        planned: "待确认",
      };
      nodes.push({
        type: "video",
        id: "video:" + episode,
        episode,
        title: `第 ${episode} 集视频`,
        detail: `${labels[video.status]} · 已用 ${video.budget.spent} 积分${video.error ? " · " + video.error : ""}`,
        href: `/editor/${target.projectId}?legacy=1`,
        dependsOn: [id],
      });
    }
    const task = exports
      .filter(({ projectId }) => projectId === target.projectId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    if (task) {
      const output = task.output as {
        videoUrl?: string;
        progress?: number;
      } | null;
      const stale =
        task.status === "PROCESSING" &&
        Date.now() - task.updatedAt.getTime() > 10 * 60_000;
      nodes.push({
        type: "export",
        id: "export:" + episode,
        episode,
        title: `第 ${episode} 集成片`,
        detail: stale
          ? "导出已中断，可在对话重试"
          : task.status === "FAILED"
            ? "导出失败 · " + (task.error ?? "")
            : output?.videoUrl
              ? "成片可播放与下载"
              : `整集导出中 · ${output?.progress ?? 0}%`,
        href: output?.videoUrl,
        dependsOn: ["video:" + episode],
      });
    }
  }
  return nodes;
}
