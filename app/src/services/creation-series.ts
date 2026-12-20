import { getUserLLMConfig } from "@/lib/ai-config";
import { resolveStyleId } from "@/lib/prompts/style-packs";
import { reviewSeriesClip } from "./assistant-execution/series-clip-review";
import { seriesImageReferences } from "./assistant-execution/series-continuity";
import {
  planShotReceipts,
  readShotReceipts,
} from "./assistant-execution/series-receipts";
import type { CreationShotReceipt } from "@/lib/creation-conversation";
import { archiveSeriesImage } from "./creation-series-assets";
import { randomUUID } from "node:crypto";
import {
  seriesCastPlan,
  startSeriesPortrait,
  verifySeriesPortrait,
  type SeriesCast,
} from "./creation-series-cast";
import { auditSeriesVideo } from "./creation-video-audit";
import type { GenerationTask, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import type { CreationRun } from "@/lib/creation-agent";
import type { AssistantExecutionOptions } from "@/lib/assistant-execution";
import { readCreationRun } from "./creation-agent";
import {
  prepareSeriesSource,
  assertSeriesSource,
} from "./creation-series-source";
import { buildAssistantExecutionPlan } from "./assistant-execution/planner";
import {
  controlAssistantExecution,
  createAssistantExecution,
  readAssistantExecution,
  executionJson,
  mutateExecution,
} from "./assistant-execution/store";
import { wakeAssistantExecutionWorker } from "./assistant-execution/worker";
import { exportCreationEpisode } from "./creation-conversation-production";
import { createLogger } from "@/lib/logger";

const logger = createLogger("creation-series");
const KIND = "creation_series_run";
type Stage =
  | "waiting_script"
  | "planning"
  | "awaiting_confirmation"
  | "running"
  | "stopping"
  | "stopped"
  | "blocked"
  | "failed"
  | "completed";
type Episode = {
  episode: number;
  status: string;
  detail?: string;
  projectId?: string;
  revisionId?: string;
  sceneCount?: number;
  unconfirmed?: boolean;
  credits?: number;
  fingerprint?: string;
  options?: AssistantExecutionOptions;
  executionId?: string;
  exportTaskId?: string;
  download?: string;
  mediaKey?: string;
  checked?: Record<
    string,
    { key: string; duration: number; warnings: string[]; issues: string[] }
  >;
  audit?: Awaited<ReturnType<typeof auditSeriesVideo>>;
  retries?: number;
  retryAt?: number;
  parked?: boolean;
  timeline?: number;
  archivedLocations?: string[];
  shots?: CreationShotReceipt[];
};
type Series = {
  status: Stage;
  episodes: Episode[];
  models?: string;
  cast?: SeriesCast[];
  confirmedAt?: string;
  error?: string;
  lease?: { token: string; expires: number };
  stop?: boolean;
};
type Input = { kind: string; runId: string; userId: string };
const stateOf = (row: GenerationTask) => row.output as unknown as Series;
const active: Stage[] = ["waiting_script", "planning", "running", "stopping"];
function owned(userId: string, runId: string): Prisma.GenerationTaskWhereInput {
  return {
    type: "SCRIPT_PARSE",
    AND: [
      { input: { path: ["kind"], equals: KIND } },
      { input: { path: ["userId"], equals: userId } },
      { input: { path: ["runId"], equals: runId } },
    ],
  };
}
function latest(
  userId: string,
  runId: string,
  db: Prisma.TransactionClient = prisma
) {
  return db.generationTask.findFirst({
    where: owned(userId, runId),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}
function total(state: Series) {
  return (
    state.episodes.reduce((n, e) => n + (e.credits ?? 0), 0) +
    (state.cast ?? []).reduce((n, c) => n + c.maxCost, 0)
  );
}
function receipt(row: GenerationTask): CreationReceipt {
  const state = stateOf(row);
  const count = state.episodes.length;
  const completed = state.episodes.filter((e) => e.download).length;
  const credits = total(state);
  const current = state.episodes.find((e) => !e.download && !e.parked);
  const drafts = state.episodes.filter((e) => e.unconfirmed).length;
  const status: Stage = state.stop ? "stopping" : state.status;
  const summary = {
    waiting_script:
      "正在生成剧本、审核剧情和整理分镜。完成后自动核对全剧制作计划。",
    planning:
      "正在逐集核对最新正文、分镜、模型和素材。已核对 " +
      state.episodes.filter((e) => e.fingerprint).length +
      "/" +
      count +
      " 集。",
    awaiting_confirmation:
      "将按顺序制作 " +
      count +
      " 集，共 " +
      state.episodes.reduce((n, e) => n + (e.sceneCount ?? 0), 0) +
      " 个镜头。" +
      (state.cast?.length
        ? "全剧复用 " + state.cast.length + " 张角色造型卡。"
        : "") +
      (drafts
        ? "其中 " +
          drafts +
          " 集使用尚未人工确认的 Agent 稿，保留原稿和历史版本。"
        : "") +
      (state.models ?? "") +
      " 预计新增最多 " +
      credits +
      " 积分。确认后自动完成画面、连续性检查、视频生成和逐集导出。回复“确认全剧制作”开始。",
    running:
      "已交付 " +
      completed +
      "/" +
      count +
      " 集。" +
      (current
        ? "第 " + current.episode + " 集" + current.status + "。"
        : "正在核对文件。"),
    stopping: "正在停止后续制作，已提交的任务将先核对结果。",
    stopped:
      "全剧制作已停止，已交付 " +
      completed +
      "/" +
      count +
      " 集。可继续全剧制作。",
    blocked: "全剧制作暂停。" + (state.error ?? "请核对当前集后继续。"),
    failed: "全剧制作未完成。" + (state.error ?? "请重试。"),
    completed:
      "全剧已完成，共 " + completed + " 集。每集均可单独打开或下载 MP4。",
  }[status];
  const preparing = state.cast?.find((c) => !c.ready);
  return {
    text:
      status === "running" && preparing
        ? "正在准备 " + preparing.name + " 的角色造型卡，完成后开始分集制作。"
        : summary,
    series: {
      id: row.id,
      status,
      total: count,
      completed,
      credits,
      episodes: state.episodes.map(
        ({ episode, status, detail, projectId, download, shots }) => ({
          ...(shots?.length && { shots }),
          episode,
          status,
          detail,
          ...(projectId && {
            href: "/editor/" + encodeURIComponent(projectId) + "?legacy=1",
          }),
          ...(download && { download }),
        })
      ),
    },
    ...(status === "awaiting_confirmation" && {
      pending: {
        command: "series" as const,
        seriesAction: "confirm" as const,
        seriesId: row.id,
        budget: credits,
      },
    }),
  };
}
export async function readSeriesReceipt(userId: string, runId: string) {
  const row = await latest(userId, runId);
  return row ? receipt(row) : undefined;
}

export async function performSeriesCommand(
  userId: string,
  run: CreationRun,
  intent: CreationIntent
): Promise<CreationReceipt> {
  const count = run.result?.episodes.length ?? run.brief.episodeCount;
  if (intent.seriesCount !== undefined && intent.seriesCount !== count)
    return {
      text:
        "当前作品共 " +
        count +
        " 集，和指令中的 " +
        intent.seriesCount +
        " 集不一致。尚未提交，请核对集数。",
    };
  const action = intent.seriesAction ?? "plan";
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"series:" + userId + ":" + run.id},0))`;
    const original = await tx.generationTask.findFirst({
      where: {
        id: run.id,
        type: "SCRIPT_PARSE",
        AND: [
          { input: { path: ["kind"], equals: "creation_agent" } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
      select: { id: true },
    });
    if (!original) throw Error("创作项目不存在。");
    const existing = await latest(userId, run.id, tx);
    const state = existing && stateOf(existing);
    if (action === "status")
      return existing
        ? receipt(existing)
        : {
            text:
              "当前作品共 " +
              count +
              " 集，尚未安排全剧成片。可发送“制作全剧视频”。",
          };
    if (action === "confirm") {
      if (
        !existing ||
        !state ||
        existing.id !== intent.seriesId ||
        state.status !== "awaiting_confirmation" ||
        state.stop
      )
        return { text: "这份全剧计划已变化或已经处理，请查看当前制作进度。" };
      if (intent.budget !== undefined && intent.budget < total(state))
        return { text: "给出的上限低于当前计划，未启动制作。请核对计划。" };
      const account = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { credits: true, status: true },
      });
      if (account.status === "BANNED" || account.credits < total(state))
        return {
          text: "账户当前无法覆盖全剧预估费用，尚未开始制作。核对账户后可再次确认。",
        };
      state.status = "running";
      state.confirmedAt = new Date().toISOString();
      return receipt(
        await tx.generationTask.update({
          where: { id: existing.id },
          data: { output: executionJson(state) },
        })
      );
    }
    if (action === "stop") {
      if (!existing || !state) return { text: "当前没有全剧任务。" };
      if (![...active, "awaiting_confirmation"].includes(state.status))
        return receipt(existing);
      // 独立停止位与执行租约一起保存。迟到的回执仍需登记，以便停止正确的子任务。
      state.stop = true;
      if (!state.lease) {
        state.status = "stopping";
      }
      return receipt(
        await tx.generationTask.update({
          where: { id: existing.id },
          data: { output: executionJson(state) },
        })
      );
    }
    if (
      existing &&
      state &&
      (active.includes(state.status) ||
        state.stop ||
        state.status === "awaiting_confirmation")
    )
      return receipt(existing);
    if (existing && state?.status === "completed" && action !== "resume")
      return receipt(existing);
    const episodes = Array.from({ length: count }, (_, index) => ({
      episode: index + 1,
      status: "待核对",
    }));
    const next: Series = {
      status: run.result ? "planning" : "waiting_script",
      episodes,
    };
    const created = await tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: { kind: KIND, runId: run.id, userId },
        output: executionJson(next),
        completedAt: new Date(),
      },
    });
    return receipt(created);
  });
}

async function mediaKey(userId: string, projectId: string) {
  const project = await prisma.project.findFirstOrThrow({
    where: { id: projectId, userId },
    select: {
      aspectRatio: true,
      scenes: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          order: true,
          description: true,
          dialogue: true,
          videoUrl: true,
          audioUrl: true,
          duration: true,
          videoStatus: true,
        },
      },
    },
  });
  const timeline = await prisma.videoEditTimeline.findUnique({
    where: { projectId },
    select: { version: true },
  });
  return {
    ready:
      project.scenes.length > 0 &&
      project.scenes.every((s) => s.videoUrl && s.videoStatus === "COMPLETED"),
    key: stableHash({ project, timeline }),
    version: timeline?.version ?? 0,
  };
}
async function planEpisode(
  userId: string,
  run: CreationRun,
  state: Series,
  e: Episode
) {
  if (!e.projectId || !e.revisionId) {
    Object.assign(e, await prepareSeriesSource(userId, run, e.episode));
    e.status = "正在核对镜头";
    return;
  }
  const projectId = e.projectId;
  const media = await mediaKey(userId, projectId);
  e.timeline = media.version;
  if (media.ready) {
    e.fingerprint = media.key;
    e.credits = 0;
    e.status = "待合成";
    e.detail = e.sceneCount + " 镜已就绪";
    const prior = await prisma.generationTask.findMany({
      where: {
        ...owned(userId, run.id),
        output: {
          path: ["episodes"],
          array_contains: [{ mediaKey: media.key, projectId }],
        },
      },
      orderBy: { createdAt: "desc" },
      take: 3,
    });
    for (const row of prior) {
      const old = stateOf(row).episodes.find(
        (item) =>
          item.projectId === projectId &&
          item.mediaKey === media.key &&
          item.download
      );
      if (old?.download && old.exportTaskId) {
        Object.assign(e, {
          download: old.download,
          mediaKey: media.key,
          exportTaskId: old.exportTaskId,
          status: "已交付",
        });
        break;
      }
    }
    return;
  }
  let options: AssistantExecutionOptions = {
    generateVideos: true,
    maxCredits: 10000,
    maxRepairRounds: 1,
    ...(run.configId && { llmConfigId: run.configId }),
  };
  let plan = await buildAssistantExecutionPlan(
    userId,
    projectId,
    options,
    true
  );
  if (plan.blockers.some((issue) => issue.includes("不支持参考图修复"))) {
    options = { ...options, maxRepairRounds: 0 };
    plan = await buildAssistantExecutionPlan(userId, projectId, options, true);
  }
  if (plan.blockers.length) throw Error(plan.blockers.join("。"));
  if (!Number.isSafeInteger(plan.estimatedCredits) || plan.estimatedCredits < 0)
    throw Error("模型报价不完整，请检查模型配置。");
  // 用本集实际报价作为子任务上限，所有分集之和等于本次确认的全剧上限。
  options = { ...options, maxCredits: Math.max(1, plan.estimatedCredits) };
  const quote = await buildAssistantExecutionPlan(
    userId,
    projectId,
    options,
    true
  );
  if (
    quote.blockers.length ||
    quote.estimatedCredits !== plan.estimatedCredits ||
    quote.configFingerprint !== plan.configFingerprint
  )
    throw Error("核价时模型配置有变化，请重新核对。");
  const models =
    "模型为 " +
    [quote.models.llm, quote.models.image, quote.models.video]
      .filter(Boolean)
      .join("、") +
    "。";
  if (state.models && state.models !== models)
    throw Error("各集模型配置发生变化，请重新核对。");
  state.models = models;
  e.status = "待制作";
  e.credits = quote.estimatedCredits;
  e.options = options;
  e.fingerprint = quote.fingerprint;
  const shots = planShotReceipts(quote);
  if (shots.length) e.shots = shots;
  e.detail =
    e.sceneCount +
    " 镜 · " +
    (e.unconfirmed ? "Agent 草稿 · " : "") +
    e.credits +
    " 积分上限";
}
async function stopCurrent(userId: string, state: Series, id: string) {
  state.status = "stopping";
  const e = state.episodes.find(
    (item) => item.executionId && !item.download && !item.parked
  );
  if (e?.executionId) {
    const current = await readAssistantExecution(userId, e.executionId);
    if (["running", "stopping", "planned", "paused"].includes(current.status)) {
      const stopped = await controlAssistantExecution(
        userId,
        e.executionId,
        "stop",
        "series-stop:" + id
      );
      if (stopped.status === "stopping") return;
    }
  }
  state.stop = false;
  state.status = "stopped";
}

// 只重做有明确失败回执且未结算的动作。保留原任务号，使用新操作号再次领取，沿用原预算与模型指纹。
async function retryFailedSteps(userId: string, e: Episode) {
  if (!e.executionId || !e.projectId || (e.retries ?? 0) >= 3) return false;
  const attempt = (e.retries ?? 0) + 1;
  const { result } = await mutateExecution(
    e.executionId,
    userId,
    async (state, task, tx) => {
      if (
        state.status !== "paused" ||
        state.resumeBlocked ||
        state.lease ||
        state.budget.reserved !== 0 ||
        state.steps.some(
          (step) => step.status === "unknown" || step.status === "running"
        )
      )
        return false;
      const failed = state.steps.filter((step) => step.status === "failed");
      if (
        !failed.length ||
        failed.some(
          (step) =>
            !step.taskId ||
            !["video", "image", "inspect", "prepare"].includes(step.kind)
        )
      )
        return false;
      for (const step of failed) {
        const receipt = await tx.generationTask.findFirst({
          where: {
            id: step.taskId,
            projectId: task.projectId,
            status: "FAILED",
            AND: [
              { input: { path: ["userId"], equals: userId } },
              { input: { path: ["executionRunId"], equals: task.id } },
            ],
          },
        });
        const output = receipt?.output as {
          unknown?: boolean;
          partialSegments?: unknown[];
          videoUrl?: string;
          imageUrl?: string;
        } | null;
        if (
          !receipt ||
          output?.unknown ||
          output?.videoUrl ||
          output?.imageUrl ||
          output?.partialSegments?.length ||
          /违规|安全|审核拒绝|敏感|禁止|权限|余额|不支持|内容规范|policy|moderation/iu.test(
            receipt.error ?? ""
          )
        )
          return false;
      }
      for (const step of failed) {
        step.id = step.id + ":retry" + attempt;
        step.status = "pending";
        delete step.error;
        delete step.taskId;
      }
      state.error = null;
      state.requiresAttention = false;
      return true;
    }
  );
  if (!result) return false;
  e.retries = attempt;
  e.retryAt = Date.now() + 15000 * attempt;
  e.detail = "将自动重试明确失败的镜头，已完成镜头保留。";
  return true;
}

async function auditClips(userId: string, e: Episode) {
  const project = await prisma.project.findFirstOrThrow({
    where: { id: e.projectId, userId },
    select: {
      aspectRatio: true,
      style: true,
      scenes: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          order: true,
          videoUrl: true,
          description: true,
          actionBeat: true,
          dialogue: true,
          narration: true,
          duration: true,
          audioUrl: true,
        },
      },
    },
  });
  e.checked ??= {};
  for (const [index, scene] of project.scenes.entries()) {
    if (!scene.videoUrl) throw Error("第 " + scene.order + " 镜没有视频。");
    const key = stableHash(scene);
    const prev = e.checked[scene.id];
    if (prev?.key === key) {
      if (prev.issues.length)
        throw Error(
          "第 " + scene.order + " 镜复核未过，" + prev.issues.join("、")
        );
      continue;
    }
    const receipt = e.shots?.find((item) => item.order === index + 1);
    const reviewFrames =
      receipt && e.executionId && e.projectId
        ? async (file: string) => {
            const config = await getUserLLMConfig(
              userId,
              e.options?.llmConfigId
            );
            if (!config) throw Error("片段视觉审核需要可用的模型配置。");
            const context = await seriesImageReferences(
              {
                userId,
                projectId: e.projectId!,
                runId: e.executionId!,
                operationKey: "clip-audit",
                kind: "inspect",
                options: {},
                maxCost: 0,
              },
              scene.id
            );
            if (!context.trusted) throw Error("无法核验本集参考素材归属。");
            return reviewSeriesClip(file, config, {
              visual: [
                resolveStyleId(project.style) === "realistic"
                  ? "真人摄影"
                  : project.style,
                scene.description,
                scene.actionBeat,
              ]
                .filter(Boolean)
                .join("\n"),
              cast: context.names,
              references: context.attachments
                .filter((a) => a.kind === "character")
                .map(({ name, url }) => ({ name, url })),
            });
          }
        : undefined;
    const report = await auditSeriesVideo(scene.videoUrl, {
      ...(reviewFrames && { reviewFrames }),
      dialogue: !!(scene.dialogue || scene.narration) && !scene.audioUrl,
      aspectRatio: project.aspectRatio ?? "9:16",
      targetSeconds: scene.duration,
    });
    e.checked[scene.id] = {
      key,
      duration: report.duration,
      warnings: report.warnings,
      issues: report.issues,
    };
    e.status = "镜头审核中";
    e.detail =
      "已检查 " +
      Object.keys(e.checked).length +
      "/" +
      project.scenes.length +
      " 镜";
    if (report.issues.length)
      throw Error(
        "第 " + scene.order + " 镜复核未过，" + report.issues.join("、")
      );
    return false;
  }
  return true;
}
async function advanceEpisode(
  userId: string,
  run: CreationRun,
  id: string,
  e: Episode
) {
  const { projectId, revisionId, episode } = e;
  if (!projectId || !revisionId || !e.fingerprint)
    throw Error("缺少已核对的正文和镜头版本。");
  const verify = () =>
    assertSeriesSource(userId, run, episode, projectId, revisionId);
  if (e.exportTaskId) {
    const task = await prisma.generationTask.findFirstOrThrow({
      where: { id: e.exportTaskId, type: "EXPORT", projectId },
    });
    const output = task.output as {
      progress?: number;
      videoUrl?: string;
    } | null;
    if (task.status === "FAILED")
      throw Error(task.error || "合成失败，请检查片段后重试。");
    if (task.status !== "COMPLETED") {
      if (Date.now() - task.updatedAt.getTime() > 20 * 60000)
        throw Error("成片导出长时间没有回执，请核对任务。");
      e.detail = "正在导出 MP4 · " + (output?.progress ?? 0) + "%";
      return;
    }
    if (
      !output?.videoUrl ||
      !/^(?:https?:\/\/|\/(?!\/))/u.test(output.videoUrl)
    )
      throw Error("导出未返回可播放的文件，请核对任务。");
    await verify();
    if ((await mediaKey(userId, projectId)).key !== e.mediaKey)
      throw Error("导出时素材有变化，请重新核对当前集。");
    const finalProject = await prisma.project.findFirstOrThrow({
      where: { id: projectId, userId },
      select: {
        aspectRatio: true,
        scenes: { select: { dialogue: true, narration: true } },
      },
    });
    e.audit = await auditSeriesVideo(output.videoUrl, {
      dialogue: finalProject.scenes.some((s) => !!(s.dialogue || s.narration)),
      aspectRatio: finalProject.aspectRatio ?? "9:16",
      targetSeconds: Object.values(e.checked ?? {}).reduce(
        (n, item) => n + item.duration,
        0
      ),
    });
    if (e.audit.issues.length)
      throw Error("整集复核未过，" + e.audit.issues.join("、"));
    e.download = output.videoUrl;
    e.status = "已交付";
    const warnings = [
      ...new Set([
        ...e.audit.warnings,
        ...Object.values(e.checked ?? {}).flatMap((c) => c.warnings),
      ]),
    ];
    e.detail =
      "720p MP4 · " +
      Math.round(e.audit.duration) +
      " 秒 · 已核对 " +
      Object.keys(e.checked ?? {}).length +
      " 镜" +
      (warnings.length ? " · 建议复看 " + warnings.join("、") : "");
    return;
  }
  if (e.options) {
    if (!e.executionId) {
      await verify();
      const execution = await createAssistantExecution(
        userId,
        "series:" + id + ":" + episode,
        projectId,
        e.options
      );
      if (
        execution.plan.fingerprint !== e.fingerprint ||
        execution.plan.estimatedCredits !== e.credits ||
        execution.plan.blockers.length ||
        !execution.options.generateVideos
      )
        throw Error("素材、模型或价格已变化，请重新核对计划。");
      e.executionId = execution.id;
      e.status = "准备开拍";
      return;
    }
    const execution = await readAssistantExecution(userId, e.executionId);
    if (execution.projectId !== projectId) throw Error("任务与本集不匹配。");
    if (
      e.shots?.length &&
      execution.steps.some((step) => step.videoSource && step.taskId)
    )
      e.shots = await readShotReceipts(userId, execution);
    // 以已落库的地点任务为准。只同步实际生成的场景图，不把剧情分镜充当空景或道具。
    for (const step of execution.steps) {
      if (
        step.kind !== "location" ||
        step.status !== "completed" ||
        !step.taskId ||
        e.archivedLocations?.includes(step.taskId)
      )
        continue;
      await archiveSeriesImage({
        userId,
        runId: run.id,
        taskId: step.taskId,
        projectId,
      });
      (e.archivedLocations ??= []).push(step.taskId);
    }
    if (execution.status === "planned") {
      await verify();
      if (execution.plan.fingerprint !== e.fingerprint)
        throw Error("计划发生变化。");
      await controlAssistantExecution(
        userId,
        execution.id,
        "confirm",
        "series-start:" + id
      );
      wakeAssistantExecutionWorker();
      e.status = "制作中";
      return;
    }
    if (execution.status === "running" || execution.status === "stopping") {
      const step = execution.steps.find(
        (x) => x.id === execution.currentStepId
      );
      e.status = "制作中";
      e.detail =
        (step?.label ?? "正在安排下一步") +
        " · " +
        execution.steps.filter((x) =>
          ["completed", "skipped"].includes(x.status)
        ).length +
        "/" +
        execution.steps.length +
        " 步";
      return;
    }
    if (execution.status === "paused") {
      if (e.retryAt) {
        if (Date.now() < e.retryAt) return;
        await verify();
        await controlAssistantExecution(
          userId,
          execution.id,
          "resume",
          "series-resume:" + id + ":" + e.retries
        );
        delete e.retryAt;
        wakeAssistantExecutionWorker();
        return;
      }
      if (
        execution.steps.some(
          (step) => step.status === "unknown" || step.status === "running"
        )
      ) {
        e.status = "待核对";
        e.detail = "正在等待原任务回执，不重复提交。";
        if (Date.now() - Date.parse(execution.updatedAt) < 30000) return;
      } else if (await retryFailedSteps(userId, e)) return;
    }
    if (execution.status !== "completed")
      throw Error(execution.error ?? "分集任务已暂停，请核对后继续。");
  }
  await verify();
  const media = await mediaKey(userId, projectId);
  if (!media.ready) throw Error("分镜仍有缺片，未合成残缺成片。");
  if (
    e.timeline !== media.version ||
    (!e.options && e.fingerprint !== media.key)
  )
    throw Error("剪辑或已有片段已变化，请重新核对。");
  if (!(await auditClips(userId, e))) return;
  const exported = await exportCreationEpisode(
    userId,
    projectId,
    episode,
    "series-export:" + id + ":" + episode
  );
  if (!exported.exportTaskId) throw Error(exported.text);
  e.mediaKey = media.key;
  e.exportTaskId = exported.exportTaskId;
  e.status = "合成中";
  e.detail = "正在导出 MP4";
}

// 每次仅推进一个可重放的动作。子任务与导出均先写入固定操作号，服务重启可从上次回执恢复。
export async function stepSeries(id: string) {
  const token = randomUUID();
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"series-step:" + id},0))`;
    const row = await tx.generationTask.findFirst({
      where: {
        id,
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: KIND },
      },
    });
    if (!row) return;
    const input = row.input as unknown as Input;
    const state = stateOf(row);
    if (
      !active.includes(state.status) ||
      (state.lease && state.lease.expires > Date.now())
    )
      return;
    state.lease = { token, expires: Date.now() + 120000 };
    const locked = await tx.generationTask.updateMany({
      where: { id, updatedAt: row.updatedAt },
      data: { output: executionJson(state) },
    });
    if (locked.count) return { input, state };
  });
  if (!claim) return;
  const {
    input: { userId, runId },
    state,
  } = claim;
  let current: Episode | undefined;
  try {
    if (state.stop || state.status === "stopping")
      await stopCurrent(userId, state, id);
    else {
      const run = await readCreationRun(userId, runId);
      if (!run) throw Error("创作项目已失效。");
      if (!run.result) {
        if (["failed", "unknown", "stopped"].includes(run.status))
          throw Error(run.error || "剧本生成已暂停，请先恢复剧本制作。");
        state.status = "waiting_script";
      } else if (run.result.episodes.length !== state.episodes.length)
        throw Error("作品集数已变化，请重新核对。");
      else if (
        state.status === "planning" ||
        state.status === "waiting_script"
      ) {
        state.status = "planning";
        current = state.episodes.find((e) => !e.fingerprint);
        if (current) await planEpisode(userId, run, state, current);
        if (state.episodes.every((e) => e.fingerprint)) {
          if (state.episodes.some((e) => !!e.options))
            state.cast = await seriesCastPlan(userId, run);
          state.status = state.episodes.every((e) => e.download)
            ? "completed"
            : "awaiting_confirmation";
        }
      } else if (state.status === "running" && state.confirmedAt) {
        current = state.episodes.find((e) => !e.download && !e.parked);
        if (!current && !state.episodes.every((e) => e.download)) {
          state.status = "blocked";
          state.error = "请查看未通过复核的集数。";
        }
        const member = state.cast?.find((c) => !c.ready);
        if (member) {
          if (!member.taskId) {
            if (current?.projectId && current.revisionId)
              await assertSeriesSource(
                userId,
                run,
                current.episode,
                current.projectId,
                current.revisionId
              );
            const task = await startSeriesPortrait(userId, run, member);
            member.taskId = task.taskId;
          } else {
            const result = await prisma.generationTask.findFirstOrThrow({
              where: {
                id: member.taskId,
                type: "IMAGE_GENERATE",
                input: { path: ["userId"], equals: userId },
              },
            });
            if (result.status === "FAILED")
              throw Error(member.name + " 的定妆图生成失败，请核对图像任务。");
            if (result.status === "COMPLETED") {
              const imageUrl = (result.output as { imageUrl?: string })
                ?.imageUrl;
              if (!imageUrl) throw Error("定妆图结果缺少图片，请检查。");
              await verifySeriesPortrait(userId, run, member, imageUrl);
              if (member.ready && member.taskId)
                await archiveSeriesImage({
                  userId,
                  runId: run.id,
                  projectId: run.result.episodes[0].projectId,
                  taskId: member.taskId,
                  characterId: member.id,
                });
            } else if (Date.now() - result.updatedAt.getTime() > 20 * 60000)
              throw Error(member.name + " 的定妆图待核对，未重复提交。");
          }
        } else if (current) await advanceEpisode(userId, run, id, current);
        if (state.episodes.every((e) => e.download)) state.status = "completed";
      }
    }
  } catch (error) {
    const message =
      error instanceof Error &&
      !/Prisma|invocation|\n\s*at /u.test(error.message)
        ? error.message.slice(0, 420)
        : "读取制作数据失败，现有进度已保存。";
    logger.error("全剧制作暂停", error);
    // 单集卡住时隔离问题，其他集仍按已确认的计划继续。跨项目来源冲突必须停下。
    if (
      state.status === "running" &&
      current &&
      current.executionId &&
      !/模型|配置|计划|权限|余额|正文|归属|价格|版本/u.test(message) &&
      state.episodes.some((e) => e !== current && !e.download && !e.parked)
    ) {
      current.parked = true;
    } else state.status = "blocked";
    state.error = (current ? "第 " + current.episode + " 集 · " : "") + message;
    if (current) {
      current.status = "待核对";
      current.detail = message;
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"series:" + userId + ":" + runId},0))`;
    const latest = await tx.generationTask.findUniqueOrThrow({ where: { id } });
    const persisted = stateOf(latest);
    if (persisted.lease?.token !== token) return;
    if (persisted.stop && state.status !== "stopped") {
      state.stop = true;
      state.status = "stopping";
    }
    delete state.lease;
    await tx.generationTask.update({
      where: { id },
      data: { output: executionJson(state) },
    });
  });
}
let sweeping = false;
export async function sweepSeries() {
  if (sweeping) return;
  sweeping = true;
  try {
    const rows = await prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: KIND },
        OR: active.map((status) => ({
          output: { path: ["status"], equals: status },
        })),
      },
      select: { id: true },
      orderBy: { updatedAt: "asc" },
      take: 8,
    });
    for (const row of rows)
      await stepSeries(row.id).catch((error) =>
        logger.error("读取全剧任务失败", error)
      );
  } finally {
    sweeping = false;
  }
}
