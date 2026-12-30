import { getUserLLMConfig } from "@/lib/ai-config";
import { resolveStyleId } from "@/lib/prompts/style-packs";
import { reviewSeriesClip } from "./assistant-execution/series-clip-review";
import { seriesImageReferences } from "./assistant-execution/series-continuity";
import {
  planSeriesProps,
  missingSeriesPropImages,
} from "./assistant-execution/series-props";
import {
  planShotReceipts,
  readShotReceipts,
} from "./assistant-execution/series-receipts";
import type { CreationShotReceipt } from "@/lib/creation-conversation";
import type { CreationStage } from "@/lib/creation-production";
import {
  archiveSeriesImage,
  restoreSkippedCreationAssets,
} from "./creation-series-assets";
import { randomUUID } from "node:crypto";
import {
  seriesCastPlan,
  startSeriesPortrait,
  verifySeriesPortrait,
  type SeriesCast,
} from "./creation-series-cast";
import type { VideoAuditReport } from "./creation-video-audit";
import type { ExportVerification } from "@/lib/export-verification";
import {
  auditExportedEpisode,
  auditSelectedVideo,
  timelineAuditBinding,
} from "./export-media-review";
import {
  videoEditDuration,
  videoEditExportCoverage,
  type VideoEditClip,
} from "@/lib/video-edit";
import { videoEditTimelineData } from "./video-edit";
import type { GenerationTask, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import type { CreationRun } from "@/lib/creation-agent";
import type {
  AssistantExecutionOptions,
  AssistantExecutionSnapshot,
} from "@/lib/assistant-execution";
import { readCreationRun, stopCreationRun } from "./creation-agent";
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
import { videoGenerationHref } from "@/lib/video-workspaces";
import {
  planCreationAssets,
  type AssetExtractionPlan,
} from "./agents/asset-extraction-agent";

const logger = createLogger("creation-series");
const KIND = "creation_series_run";
const NO_EPISODES =
  "尚未交接制作分集。请先在创作 Agent 完成分镜交接，再核对全剧制作计划。";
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
  stage?: CreationStage;
  status: string;
  detail?: string;
  projectId?: string;
  revisionId?: string;
  sceneCount?: number;
  unconfirmed?: boolean;
  credits?: number;
  spent?: number;
  reserved?: number;
  repairRounds?: number;
  planWarnings?: string[];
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
  audit?: VideoAuditReport;
  retries?: number;
  retryAt?: number;
  waitingSince?: number;
  parked?: boolean;
  timeline?: number;
  archivedLocations?: string[];
  shots?: CreationShotReceipt[];
};
type Series = {
  status: Stage;
  reextracting?: boolean;
  episodes: Episode[];
  models?: string;
  cast?: SeriesCast[];
  propIds?: string[];
  assetDecisions?: AssetExtractionPlan["decisions"];
  assetPlanSummary?: string;
  selectedAssetIds?: string[];
  confirmedAt?: string;
  error?: string;
  lease?: { token: string; expires: number };
  stop?: boolean;
  managesScript?: boolean;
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
function episodeWarnings(e: Episode) {
  return [
    ...new Set([
      ...(e.planWarnings ?? []),
      ...Object.values(e.checked ?? {}).flatMap((clip) => clip.warnings),
      ...(e.audit?.warnings ?? []),
    ]),
  ];
}

function recordExecution(e: Episode, execution: AssistantExecutionSnapshot) {
  e.spent = execution.budget.spent;
  e.reserved = execution.budget.reserved;
  e.repairRounds = execution.repairRounds;
  const step =
    execution.steps.find((item) => item.id === execution.currentStepId) ??
    execution.steps.find((item) =>
      ["unknown", "failed"].includes(item.status)
    ) ??
    execution.steps.find((item) => item.status === "pending");
  if (step) e.stage = step.kind;
  return step;
}

function receipt(row: GenerationTask): CreationReceipt {
  const state = stateOf(row);
  const count = state.episodes.length;
  const completed = state.episodes.filter((e) => e.download).length;
  const credits = total(state);
  const current = state.episodes.find((e) => !e.download && !e.parked);
  const drafts = state.episodes.filter((e) => e.unconfirmed).length;
  const status: Stage = state.stop
    ? "stopping"
    : count === 0 && state.status !== "stopped"
      ? "blocked"
      : state.status;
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
      " 积分。确认全剧制作后自动完成画面、连续性检查、视频生成和逐集导出。",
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
    blocked:
      "全剧制作暂停。" +
      (count === 0 ? NO_EPISODES : (state.error ?? "请核对当前集后继续。")),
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
      ...(state.reextracting &&
        state.status === "planning" && { reextracting: true }),
      episodes: state.episodes.map((e) => {
        const { episode, status, detail, projectId, download, shots } = e;
        const warnings = episodeWarnings(e);
        return {
          ...(shots?.length && { shots }),
          episode,
          status,
          detail,
          stage: download
            ? "delivery"
            : (e.stage ??
              (state.status === "waiting_script" ? "script" : "storyboard")),
          sceneCount: e.sceneCount,
          checked: Object.values(e.checked ?? {}).filter(
            (c) => !c.issues.length
          ).length,
          retries: e.retries ?? 0,
          repairRounds: e.repairRounds ?? 0,
          credits: e.credits,
          spent: e.spent,
          reserved: e.reserved,
          ...(warnings.length && { warnings }),
          ...(e.parked && { parked: true }),
          ...(projectId && {
            projectId,
            href: videoGenerationHref(projectId),
          }),
          ...(download && { download }),
        };
      }),
      ...(state.assetDecisions && { assetDecisions: state.assetDecisions }),
      ...(state.assetPlanSummary && {
        assetPlanSummary: state.assetPlanSummary,
      }),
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
export async function readSeriesReceipt(
  userId: string,
  runId: string,
  db: Prisma.TransactionClient = prisma
) {
  const row = await latest(userId, runId, db);
  if (!row) return;
  const result = receipt(row);
  if (result.series?.status === "awaiting_confirmation") {
    const ids = stateOf(row).propIds ?? [];
    const missing = await missingSeriesPropImages(userId, ids, db);
    if (missing.length) {
      result.series.missingPropImages = missing;
      result.text += ` 其中 ${missing.length} 项关键道具缺少可用的已审图。可先在道具库补图并刷新，直接制作时将按分镜描述呈现这些道具。`;
    }
  }
  return result;
}

// 单批和分批确认共用同一份报价校验，批量确认持有所有相关作品锁。
async function confirmSeriesQuote(
  tx: Prisma.TransactionClient,
  userId: string,
  existing: GenerationTask | null,
  seriesId?: string,
  budget?: number
): Promise<CreationReceipt> {
  const state = existing && stateOf(existing);
  if (
    !existing ||
    !state ||
    existing.id !== seriesId ||
    state.status !== "awaiting_confirmation" ||
    state.stop
  )
    return { text: "这份全剧计划已变化或已经处理，请查看当前制作进度。" };
  if (!state.episodes.length) return { text: NO_EPISODES };
  if (budget !== undefined && budget < total(state))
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

export async function confirmLockedSeriesQuote(
  tx: Prisma.TransactionClient,
  userId: string,
  runId: string,
  seriesId: string,
  budget: number
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"series:" + userId + ":" + runId},0))`;
  return confirmSeriesQuote(
    tx,
    userId,
    await latest(userId, runId, tx),
    seriesId,
    budget
  );
}

// 仅供服务端核对历史事故。对话意图、模型工具和公开接口均不接受恢复指令。
type RestoreAssets = {
  command: "series";
  seriesAction: "restore_assets";
  seriesId: string;
  deletedAt: Date;
};

async function restoreZeroEpisodePlan(
  tx: Prisma.TransactionClient,
  userId: string,
  original: Pick<GenerationTask, "id" | "output">,
  previous: GenerationTask | null,
  request: RestoreAssets
): Promise<CreationReceipt> {
  const source = original.output as unknown as CreationRun;
  const result = source?.result;
  const ids = result?.assetIds;
  const state = previous && stateOf(previous);
  const at = request.deletedAt;
  if (
    !previous ||
    previous.id !== request.seriesId ||
    previous.status !== "COMPLETED" ||
    !(at instanceof Date) ||
    !Number.isFinite(at.getTime()) ||
    at < previous.createdAt ||
    at > previous.updatedAt ||
    !state ||
    state.status !== "completed" ||
    state.stop ||
    state.lease ||
    state.confirmedAt ||
    state.episodes.length ||
    state.selectedAssetIds?.length !== 0 ||
    source.status !== "ready" ||
    source.workflow !== "screenplay" ||
    !result ||
    result.episodes.length ||
    !source.writingWorkspaceId ||
    source.writingWorkspaceId !== result.screenplayId ||
    result.storyboardId !== "screenplay:" + source.writingWorkspaceId ||
    !ids?.length ||
    new Set(ids).size !== ids.length ||
    state.assetDecisions?.length !== ids.length ||
    new Set(state.assetDecisions.map((d) => d.assetId)).size !== ids.length ||
    state.assetDecisions.some(
      (d) =>
        !d.assetId ||
        !ids.includes(d.assetId) ||
        d.selected !== false ||
        d.occurrences !== 0 ||
        d.shots?.length !== 0
    )
  )
    throw Error("原任务与零集误删记录不符，未恢复任何档案。");
  await tx.writingWorkspace.findFirstOrThrow({
    where: {
      id: source.writingWorkspaceId,
      userId,
      deletedAt: null,
      operationId: "creation:" + original.id,
    },
    select: { id: true },
  });
  const count = await restoreSkippedCreationAssets(
    tx,
    userId,
    original.id,
    ids,
    at
  );
  const text = `创作 Agent 已恢复 ${count} 份原共享资产档案。`;
  const saved = await tx.generationTask.updateMany({
    where: { id: previous.id, updatedAt: previous.updatedAt },
    data: {
      output: executionJson({
        status: "blocked",
        episodes: [],
        error: NO_EPISODES,
        assetRecovery: {
          deletedAt: at.toISOString(),
          restoredAt: new Date().toISOString(),
          count,
          previous: previous.output,
        },
      }),
    },
  });
  if (saved.count !== 1) throw Error("全剧制作计划已变化，已撤销恢复。");
  return { text };
}

export async function performSeriesCommand(
  userId: string,
  run: CreationRun,
  intent: CreationIntent | RestoreAssets,
  managesScript = false
): Promise<CreationReceipt> {
  const count = run.result?.episodes.length ?? run.brief.episodeCount;
  if (
    intent.seriesAction !== "restore_assets" &&
    intent.seriesCount !== undefined &&
    intent.seriesCount !== count
  )
    return {
      text:
        "当前作品共 " +
        count +
        " 集，和指令中的 " +
        intent.seriesCount +
        " 集不一致。尚未提交，请核对集数。",
    };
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
      select: { id: true, output: true },
    });
    if (!original) throw Error("创作项目不存在。");
    const existing = await latest(userId, run.id, tx);
    if (intent.seriesAction === "restore_assets")
      return restoreZeroEpisodePlan(tx, userId, original, existing, intent);
    const action = intent.seriesAction ?? "plan";
    const source = original.output as unknown as CreationRun | null;
    if (
      action !== "stop" &&
      action !== "status" &&
      (!count || source?.result?.episodes.length === 0)
    )
      return { text: NO_EPISODES };
    const state = existing && stateOf(existing);
    if (action === "reextract") {
      // 同一把作品锁内替换未启动的报价，避免两份报价同时可确认或停掉执行中的任务。
      if (
        !existing ||
        !state ||
        existing.id !== intent.seriesId ||
        state.status !== "awaiting_confirmation" ||
        state.stop ||
        state.lease ||
        state.confirmedAt ||
        state.episodes.some((e) => e.executionId)
      )
        return { text: "这份计划已更新或已开拍，未重新提取。请刷新进度核对。" };
      state.status = "stopped";
      await tx.generationTask.update({
        where: { id: existing.id },
        data: { output: executionJson(state) },
      });
    }
    if (
      (action === "stop" || action === "resume") &&
      intent.seriesId &&
      existing?.id !== intent.seriesId
    )
      return { text: "全剧计划已更新，请刷新制作进度后再操作。" };
    if (action === "status")
      return !count
        ? { text: NO_EPISODES }
        : existing
          ? receipt(existing)
          : {
              text:
                "当前作品共 " +
                count +
                " 集，尚未安排全剧成片。可发送“制作全剧视频”。",
            };
    if (action === "confirm")
      return confirmSeriesQuote(
        tx,
        userId,
        existing,
        intent.seriesId,
        intent.budget
      );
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
    if (
      existing &&
      state?.status === "completed" &&
      state.episodes.length &&
      action !== "resume"
    )
      return receipt(existing);
    const episodes = Array.from({ length: count }, (_, index) => ({
      episode: index + 1,
      status: "待核对",
    }));
    const next: Series = {
      ...(action === "reextract" && { reextracting: true }),
      status: run.result ? "planning" : "waiting_script",
      episodes,
      ...(!run.result && managesScript && { managesScript: true }),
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
      title: true,
      style: true,
      generationParams: true,
      episodeNumber: true,
      series: { select: { storyBible: true } },
      aspectRatio: true,
      scenes: {
        orderBy: { order: "asc" },
        select: {
          id: true,
          order: true,
          description: true,
          dialogue: true,
          narration: true,
          actionBeat: true,
          imageUrl: true,
          videoUrl: true,
          audioUrl: true,
          duration: true,
          videoStatus: true,
        },
      },
    },
  });
  const row = await prisma.videoEditTimeline.findUnique({
    where: { projectId },
    select: { version: true, clips: true },
  });
  const timeline = row ? videoEditTimelineData(row) : null;
  const binding = timeline
    ? await timelineAuditBinding(userId, projectId, timeline)
    : null;
  const clips = timeline?.clips;
  const ready = clips
    ? clips.length > 0 &&
      !videoEditExportCoverage(project.scenes, clips).missing.length
    : project.scenes.length > 0 &&
      project.scenes.every((s) => s.videoUrl && s.videoStatus === "COMPLETED");
  const spoken = new Set(
    project.scenes.filter((s) => s.dialogue || s.narration).map((s) => s.id)
  );
  const hasDialogue = (clip: VideoEditClip) =>
    !!(
      clip.dialogue ||
      clip.narration ||
      (clip.sourceSceneIds ?? [clip.sceneId]).some((id) => spoken.has(id))
    );
  return {
    ready,
    project,
    clips,
    binding,
    hasDialogue,
    dialogue: clips ? clips.some(hasDialogue) : spoken.size > 0,
    aspectRatio: project.aspectRatio ?? "9:16",
    key: stableHash({ project, binding, auditVersion: 2 }),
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
    e.stage = "storyboard";
    Object.assign(e, await prepareSeriesSource(userId, run, e.episode));
    e.status = "正在核对镜头";
    return;
  }
  const projectId = e.projectId;
  e.stage = "prepare";
  const media = await mediaKey(userId, projectId);
  e.timeline = media.version;
  if (media.clips && !media.ready)
    throw Error("当前时间线未覆盖全部分镜，请加入缺失镜头后再确认整集制作。");
  if (media.ready) {
    e.stage = "audit";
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
          item.revisionId === e.revisionId &&
          item.mediaKey === media.key &&
          item.download
      );
      if (
        !old?.download ||
        !old.exportTaskId ||
        !old.audit ||
        old.audit.issues.length ||
        !old.checked ||
        Object.keys(old.checked).length !==
          (media.clips?.length ?? e.sceneCount) ||
        Object.values(old.checked).some((c) => c.issues.length)
      )
        continue;
      // 历史记录本身不能证明文件仍可交付。原文件已丢失时，复用镜头重新导出。
      const original = await prisma.generationTask.findFirst({
        where: {
          id: old.exportTaskId,
          projectId,
          type: "EXPORT",
          status: "COMPLETED",
          output: { path: ["videoUrl"], equals: old.download },
        },
        select: { id: true, output: true, input: true },
      });
      if (
        !original ||
        (original.input as { timelineAuditKey?: string } | null)
          ?.timelineAuditKey !== media.binding?.key
      )
        continue;
      const audit = await auditExportedEpisode(
        userId,
        projectId,
        old.download,
        {
          dialogue: media.dialogue,
          aspectRatio: media.aspectRatio,
          targetSeconds: old.audit.duration,
        },
        (original.output as { verification?: ExportVerification } | null)
          ?.verification
      ).catch(() => null);
      if (!audit || audit.issues.length) continue;
      await assertSeriesSource(userId, run, e.episode, projectId, e.revisionId);
      if ((await mediaKey(userId, projectId)).key !== media.key)
        throw Error("复用成片时素材已变化，请重新核对。");
      Object.assign(e, {
        download: old.download,
        mediaKey: media.key,
        exportTaskId: old.exportTaskId,
        checked: old.checked,
        shots: old.shots,
        audit,
        stage: "delivery",
        status: "已交付",
        detail: "已复核并复用本版成片",
      });
      break;
    }
    return;
  }
  if (!state.cast) {
    const projects = state.episodes.flatMap((ep) =>
      ep.projectId ? [ep.projectId] : []
    );
    const [cast, props] = await Promise.all([
      seriesCastPlan(userId, run, {}, projects),
      planSeriesProps(
        userId,
        projects,
        state.selectedAssetIds ?? run.result?.assetIds ?? []
      ),
    ]);
    state.cast = cast;
    state.propIds = props;
  }
  let options: AssistantExecutionOptions = {
    generateVideos: true,
    maxCredits: 10000,
    maxRepairRounds: 1,
    seriesCastIds: state.cast.map((actor) => actor.id),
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
  e.planWarnings = quote.warnings;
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
async function stopCurrent(
  userId: string,
  runId: string,
  state: Series,
  id: string
) {
  state.status = "stopping";
  // 只有同一轮全剧请求启动的写作任务才可联动停止。已有剧本由原入口单独控制。
  if (state.managesScript) await stopCreationRun(userId, runId);
  for (const e of state.episodes) {
    if (!e.executionId || e.download) continue;
    const current = await readAssistantExecution(userId, e.executionId);
    recordExecution(e, current);
    if (["running", "stopping", "planned", "paused"].includes(current.status)) {
      const stopped = await controlAssistantExecution(
        userId,
        e.executionId,
        "stop",
        "series-stop:" + id
      );
      recordExecution(e, stopped);
      if (stopped.status === "stopping") return;
    }
  }
  state.stop = false;
  state.status = "stopped";
}

// 只重做有明确失败回执且未结算的动作。保留原任务号，使用新操作号再次领取，沿用原预算与模型指纹。
async function retryFailedSteps(userId: string, e: Episode) {
  const scheduled = !!e.retryAt;
  const attempt = (e.retries ?? 0) + Number(!scheduled);
  if (!e.executionId || !e.projectId || attempt > 3 || !attempt) return false;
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
      // 重启可能发生在子任务换号之后、父任务恢复之前。只能接续同一次已登记的重试。
      if (!failed.length && scheduled)
        return state.steps.some(
          (step) =>
            step.status === "pending" && step.id.endsWith(":retry" + attempt)
        );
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
              {
                input: {
                  path: ["operationKey"],
                  equals: "assistant:" + task.id + ":" + step.id,
                },
              },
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
      // 先在父任务保存重试次数与等待时间，再改子任务。断电不会丢失失败记录或重置次数。
      if (!scheduled) return true;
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
  if (!result || scheduled) return result;
  e.retries = attempt;
  e.retryAt = Date.now() + 15000 * attempt;
  e.status = "等待重试";
  e.detail = "将自动重试明确失败的镜头，已完成镜头保留。";
  return true;
}

async function auditClips(
  userId: string,
  e: Episode,
  media: Awaited<ReturnType<typeof mediaKey>>
) {
  e.stage = "audit";
  const { project, clips } = media;
  // 时间线可包含多镜合一、重复采用或导入片段。按实际出现位置检查，不按分镜序号猜测来源。
  const selected = clips
    ? clips.map((clip, index) => ({
        id: clip.clipId ?? clip.sceneId,
        order: index + 1,
        videoUrl: clip.videoUrl,
        duration: clip.sourceDurationMs / 1000,
        description: null,
        actionBeat: null,
        dialogue: clip.dialogue,
        narration: clip.narration,
        audioUrl: clip.audioUrl,
      }))
    : project.scenes;
  e.checked ??= {};
  for (const sceneId of Object.keys(e.checked))
    if (!selected.some((s) => s.id === sceneId)) delete e.checked[sceneId];
  for (const [index, scene] of selected.entries()) {
    const clip = clips?.[index];
    const originalIndex = clip
      ? project.scenes.findIndex(
          (s) => s.id === clip.sceneId && s.videoUrl === clip.videoUrl
        )
      : index;
    const original = project.scenes[originalIndex];
    if (!scene.videoUrl) throw Error("第 " + scene.order + " 镜没有视频。");
    const key = stableHash({
      scene,
      clip,
      original,
      binding: media.binding?.key,
      auditVersion: 2,
      aspectRatio: project.aspectRatio,
      style: project.style,
    });
    const prev = e.checked[scene.id];
    if (prev?.key === key) {
      if (prev.issues.length)
        throw Error(
          "第 " + scene.order + " 镜复核未过，" + prev.issues.join("、")
        );
      continue;
    }
    const receipt =
      original && e.shots?.find((item) => item.order === originalIndex + 1);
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
              original.id
            );
            if (!context.trusted) throw Error("无法核验本集参考素材归属。");
            return reviewSeriesClip(file, config, {
              visual: [
                resolveStyleId(project.style) === "realistic"
                  ? "真人摄影"
                  : project.style,
                original.description,
                original.actionBeat,
                context.names.length &&
                  "本镜出镜人物为" + context.names.join("、"),
              ]
                .filter(Boolean)
                .join("\n"),
              cast: context.cardNames,
              references: context.attachments
                .filter((a) => a.kind === "character")
                .map(({ name, url }) => ({ name, url })),
            });
          }
        : undefined;
    const report = await auditSelectedVideo(
      userId,
      e.projectId!,
      clip ?? { videoUrl: scene.videoUrl },
      {
        ...(reviewFrames && { reviewFrames }),
        dialogue:
          (clip
            ? media.hasDialogue(clip)
            : !!(scene.dialogue || scene.narration)) && !scene.audioUrl,
        aspectRatio: project.aspectRatio ?? "9:16",
        targetSeconds: scene.duration,
      }
    );
    e.checked[scene.id] = {
      key,
      duration: clip ? videoEditDuration(clip) : report.duration,
      warnings: report.warnings,
      issues: report.issues,
    };
    e.status = "镜头审核中";
    e.detail =
      "已检查 " + Object.keys(e.checked).length + "/" + selected.length + " 镜";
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
    e.stage = "export";
    const task = await prisma.generationTask.findFirstOrThrow({
      where: { id: e.exportTaskId, type: "EXPORT", projectId },
    });
    const output = task.output as {
      progress?: number;
      videoUrl?: string;
      verification?: ExportVerification;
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
    const finalMedia = await mediaKey(userId, projectId);
    if (
      finalMedia.key !== e.mediaKey ||
      (task.input as { timelineAuditKey?: string } | null)?.timelineAuditKey !==
        finalMedia.binding?.key
    )
      throw Error("导出时素材有变化，请重新核对当前集。");
    e.stage = "delivery";
    e.audit = await auditExportedEpisode(
      userId,
      projectId,
      output.videoUrl,
      {
        dialogue: finalMedia.dialogue,
        aspectRatio: finalMedia.aspectRatio,
        targetSeconds: Object.values(e.checked ?? {}).reduce(
          (n, item) => n + item.duration,
          0
        ),
      },
      output.verification
    );
    if (e.audit.issues.length)
      throw Error("整集复核未过，" + e.audit.issues.join("、"));
    await verify();
    if ((await mediaKey(userId, projectId)).key !== e.mediaKey)
      throw Error("复核期间素材已变化，请重新核对当前集。");
    e.download = output.videoUrl;
    e.status = "已交付";
    const warnings = episodeWarnings(e);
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
      e.stage = "prepare";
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
      recordExecution(e, execution);
      e.status = "准备开拍";
      return;
    }
    const execution = await readAssistantExecution(userId, e.executionId);
    if (execution.projectId !== projectId) throw Error("任务与本集不匹配。");
    const activeStep = recordExecution(e, execution);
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
      if (run.result?.assetIds?.length)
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
      delete e.retryAt;
      delete e.waitingSince;
      e.status = "制作中";
      e.detail =
        (activeStep?.label ?? "正在安排下一步") +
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
      if (
        execution.steps.some(
          (step) => step.status === "unknown" || step.status === "running"
        )
      ) {
        e.status = "待核对";
        e.detail = "正在等待原任务回执，不重复提交。";
        e.waitingSince ??= Date.now();
        if (Date.now() - e.waitingSince < 20 * 60000) return;
        throw Error("原任务回执长时间未确认，请核对生成记录，未重复提交。");
      }
      if (execution.reconciledReceipt && !execution.resumeBlocked) {
        await verify();
        await controlAssistantExecution(
          userId,
          execution.id,
          "resume",
          "series-reconcile:" + id + ":" + execution.reconciledReceipt
        );
        delete e.waitingSince;
        e.status = "制作中";
        e.detail = "原任务回执已核实，继续制作。";
        wakeAssistantExecutionWorker();
        return;
      }
      if (e.retryAt) {
        if (Date.now() < e.retryAt) return;
        await verify();
        if (!(await retryFailedSteps(userId, e)))
          throw Error("原任务状态已变化，未重复提交，请核对生成记录。");
        await controlAssistantExecution(
          userId,
          execution.id,
          "resume",
          "series-resume:" + id + ":" + e.retries
        );
        delete e.retryAt;
        e.status = "重试中";
        wakeAssistantExecutionWorker();
        return;
      }
      if (await retryFailedSteps(userId, e)) return;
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
  if (!(await auditClips(userId, e, media))) return;
  if ((await mediaKey(userId, projectId)).key !== media.key)
    throw Error("镜头审核期间素材已变化，请重新核对。");
  e.stage = "export";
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
    const task = await tx.generationTask.findFirst({
      where: {
        id,
        type: "SCRIPT_PARSE",
        input: { path: ["kind"], equals: KIND },
      },
      select: { input: true },
    });
    if (!task) return;
    const input = task.input as unknown as Input;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"series:" + input.userId + ":" + input.runId},0))`;
    const row = await tx.generationTask.findUniqueOrThrow({ where: { id } });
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
      await stopCurrent(userId, runId, state, id);
    else {
      if (!state.episodes.length) throw Error(NO_EPISODES);
      const run = await readCreationRun(userId, runId);
      if (!run) throw Error("创作项目已失效。");
      if (run.result?.episodes.length === 0) throw Error(NO_EPISODES);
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
        delete state.managesScript;
        // 先绑定所有分集的实际制作副本，再用全剧出场证据选定妆角色和关键道具。
        current =
          state.episodes.find((e) => !e.projectId || !e.revisionId) ??
          state.episodes.find((e) => !e.fingerprint);
        if (
          !state.assetDecisions &&
          state.episodes.every((ep) => ep.projectId && ep.revisionId)
        ) {
          // 等待剧本和直接规划走同一路径，按实际制作副本取证，避免把未采用的草稿作为出镜依据。
          const plan = await planCreationAssets(
            userId,
            run,
            state.episodes.map((ep) => ep.projectId!),
            { action: "judge" }
          );
          // 出镜筛选只决定本次制作引用，未选中的共享档案和图片仍归作者所有。
          if (plan.ready === false) throw Error(plan.summary);
          state.assetDecisions = plan.decisions;
          state.assetPlanSummary = plan.summary;
          state.selectedAssetIds = plan.selectedAssetIds;
        }
        if (current) await planEpisode(userId, run, state, current);
        if (state.episodes.every((e) => e.fingerprint)) {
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
          if (current) current.stage = "cast";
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
              if (
                member.ready &&
                member.taskId &&
                run.result.assetIds?.length &&
                !run.result.storyboardId.startsWith("screenplay:")
              )
                await archiveSeriesImage({
                  userId,
                  runId: run.id,
                  projectId:
                    member.projectId ?? run.result.episodes[0].projectId,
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
      current.stage !== "cast" &&
      (current.executionId ||
        ["audit", "export", "delivery"].includes(current.stage ?? "")) &&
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
