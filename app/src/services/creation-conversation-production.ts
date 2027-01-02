import { clipWithin } from "@/lib/segment-planning";
import { readVideoClipLimit } from "./storyboard/clip-limit";
import { withWorkStyle } from "./storyboard/work-settings";
import { editPageHref } from "@/lib/edit-page";
import { isTimedDurationWarning } from "@/lib/timed-storyboard";
import { stepMessage } from "@/lib/episode-steps";
import { lengthOptions } from "./storyboard/board-length";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import {
  clipQuestionOf,
  forgetStoryboard,
  interruptStoryboard,
  resumableStoryboard,
  savedStoryboard,
} from "./storyboard/saved-parts";
import { requireWritingEpisodeKey } from "./screenplay/episode-keys";
import { saveBoardVersion } from "./storyboard/versions";
import { proposeShots } from "./storyboard/shot-edit";
import { creationAssetScope } from "./director/asset-scope";
import type { Prisma } from "@prisma/client";
import { characterDetails } from "./episode-cast";
import { clipLimit, paceGuide } from "@/lib/segment-planning";
import { stableHash } from "@/lib/stable-hash";
import { prisma } from "@/lib/prisma";
import { getSystemConfigs } from "@/lib/system-config";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import {
  buildTimedEpisode,
  storyboardSource,
  timedDefaults,
  timedDocumentSchema,
} from "@/lib/timed-storyboard";
import type { CreationRun } from "@/lib/creation-agent";
import type {
  CreationIntent,
  CreationReceipt,
} from "@/lib/creation-conversation";
import { videoEditExportCoverage } from "@/lib/video-edit";
import {
  createAssistantExecution,
  controlAssistantExecution,
  latestAssistantExecution,
} from "./assistant-execution/store";
import { wakeAssistantExecutionWorker } from "./assistant-execution/worker";
import {
  defaultAssetImageModel,
  queueAssetMainImage,
} from "./assets/generation";
import { assetCandidateHash, readAsset } from "./assets/store";
import { exportProjectVideo } from "./project-video-export";
import {
  directScreenplayEpisode,
  type StoryboardRequest,
} from "./creation-storyboard-director";
import {
  prepareScreenplayStoryboard,
  verifyDirectorSource,
} from "./screenplay/storyboard";
import { handoffWritingUnit } from "./screenplay/handoff";
import {
  lockWritingWorkspace,
  readWritingWorkspace,
  writingWorkflowSnapshot,
} from "./screenplay/store";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import { listVideoBoardGenerations } from "./video-board-generation";
import { readVideoBoardWorkspace } from "./video-board-store";
import { readVideoEditWorkspace } from "./video-edit";

/**
 * 连续写作的正文按集保存。完成一集审核后即可交接成制作项目，后续集数不必等待。
 * 交接使用写作工作区的幂等键，重复发送不会创建第二份项目。
 */
export async function materializeSerialEpisode(
  userId: string,
  run: CreationRun,
  episode: number
): Promise<CreationRun> {
  const workspaceId = run.writingWorkspaceId ?? run.result?.screenplayId;
  if (!workspaceId)
    throw new Error("剧本工作区尚未准备好，请等待第 1 集正文保存后重试。");
  const workspace = await prisma.writingWorkspace.findFirst({
    where: { id: workspaceId, userId, deletedAt: null },
    select: {
      id: true,
      version: true,
      units: {
        where: { order: episode, unitType: "episode" },
        select: { key: true },
      },
    },
  });
  const unitKey = workspace?.units[0]?.key;
  const artifact = unitKey
    ? await prisma.writingArtifact.findFirst({
        where: {
          workspaceId,
          kind: "script",
          unitKey,
          workspace: { userId },
        },
        select: { currentRevisionId: true },
      })
    : null;
  if (!workspace || !unitKey || !artifact?.currentRevisionId)
    throw new Error(`第 ${episode} 集正文尚未保存，请先等待创作检查点。`);
  const handoff = await handoffWritingUnit(userId, workspaceId, {
    unitKey,
    revisionId: artifact.currentRevisionId,
    expectedVersion: workspace.version,
  });
  if (!handoff.projectId)
    throw new Error(`第 ${episode} 集制作项目交接失败，请刷新后重试。`);
  const project = await prisma.project.findFirst({
    where: { id: handoff.projectId, userId, episodeNumber: episode },
    select: {
      id: true,
      title: true,
      seriesId: true,
    },
  });
  if (!project)
    throw new Error(`第 ${episode} 集制作项目交接失败，请刷新后重试。`);
  const [sceneCount, characterCount] = await Promise.all([
    prisma.scene.count({ where: { projectId: project.id } }),
    prisma.projectCharacter.count({ where: { projectId: project.id } }),
  ]);
  const existing = (run.result?.episodes ?? []).map((item, index) => ({
    ...item,
    episode: item.episode ?? index + 1,
  }));
  const episodes = [
    ...existing.filter((item) => item.episode !== episode),
    {
      episode,
      projectId: project.id,
      title: project.title,
      sceneCount,
      assetCount: characterCount,
    },
  ].sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
  const result: NonNullable<CreationRun["result"]> = {
    screenplayId: workspaceId,
    storyboardId: "screenplay:" + workspaceId,
    ...(project.seriesId && { seriesId: project.seriesId }),
    episodes,
  };
  // 让刷新后的主 Agent 也能看到已交接的单集。最终整剧完成时，原有完成回执仍可覆盖这份临时结果。
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`creation-task:${run.id}`},0))`;
    const current = await tx.generationTask.findFirst({
      where: {
        id: run.id,
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: { path: ["userId"], equals: userId },
      },
      select: { output: true },
    });
    if (!current) return;
    await tx.generationTask.update({
      where: { id: run.id },
      data: {
        output: {
          ...((current.output as Record<string, unknown> | null) ?? {}),
          result: JSON.parse(JSON.stringify(result)),
          writingWorkspaceId: workspaceId,
        },
      },
    });
  });
  return { ...run, writingWorkspaceId: workspaceId, result };
}

async function creationAssets(userId: string, run: CreationRun) {
  return prisma.libraryAsset.findMany({
    where: creationAssetScope(userId, run),
    select: { id: true, name: true, kind: true, currentRevisionId: true },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
}

export { creationAssets };

// 仅展示同一作品、当前骨架版本唯一未决的正式审核。候选、过期稿及其他任务另行核对。
export function pendingSkeletonReview(
  snapshot: import("@/lib/screenplay/types").WritingSnapshot
): CreationReceipt["scriptReview"] {
  const job = snapshot.jobs[0];
  const current = snapshot.artifacts.find(
    (a) => a.kind === "skeleton" && a.unitKey === "global"
  );
  if (
    snapshot.activeJob ||
    snapshot.status !== "unknown" ||
    snapshot.jobs.filter((j) => j.status === "UNKNOWN").length !== 1 ||
    job?.status !== "UNKNOWN" ||
    job.action !== "review" ||
    job.artifactKind !== "skeleton" ||
    job.unitKey !== "global" ||
    job.reviewCandidateRevisionId ||
    !current?.revisionId ||
    current.stale ||
    current.projectionStatus !== "current" ||
    job.targetRevisionId !== current.revisionId
  )
    return;
  return {
    workspaceId: snapshot.id,
    version: snapshot.version,
    state: "unknown",
    upstream: "skeleton",
    unknownJob: { id: job.id, createdAt: job.createdAt },
  };
}

// 这里只读核对。正式准备和保存分镜时仍由剧本服务在锁内校验版本和审核依据。
export async function storyboardReviewStep(
  userId: string,
  workspaceId: string,
  question: NonNullable<CreationReceipt["clipQuestion"]>
): Promise<CreationReceipt | undefined> {
  const snapshot = writingWorkflowSnapshot(
    await readWritingWorkspace(userId, workspaceId)
  );
  const { episode, sourceId, suggested } = question;
  const unit = snapshot.units.find(
    (u) => u.order === episode && u.unitType === "episode"
  );
  const key = unit?.key;
  const script = snapshot.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === key
  );
  const step = (
    state: NonNullable<CreationReceipt["scriptReview"]>["state"],
    text: string
  ): CreationReceipt => ({
    clipQuestion: question,
    scriptReview: { workspaceId, version: snapshot.version, state },
    text: `第 ${episode} 集 · ${text} 分镜段长上限保留为 ${suggested} 秒。`,
  });
  if (!unit || !script || script.revisionId !== sourceId)
    return step("blocked", "正文版本已变化，请核对新稿后重新指定本集分镜。");
  const active = snapshot.activeJob;
  if (active)
    return active.action === "review" &&
      active.artifactKind === "script" &&
      active.unitKey === key &&
      !active.reviewCandidateRevisionId
      ? step("reviewing", "正在审核当前正文，通过后可继续生成分镜。")
      : step("blocked", "已有写作任务在处理，请等任务结束后再核对本集。");
  // 仅在本集当前正文的单次审核上提供核对操作，其他任务交还原工作区处理。
  const reviewJob = snapshot.jobs.find(
    (job) =>
      job.artifactKind === "script" &&
      job.unitKey === key &&
      job.action === "review" &&
      !job.reviewCandidateRevisionId &&
      job.targetRevisionId === sourceId
  );
  const unresolved = snapshot.jobs.filter((job) => job.status === "UNKNOWN");
  if (unresolved.length) {
    const skeleton = pendingSkeletonReview(snapshot);
    if (skeleton)
      return {
        ...step("unknown", "上游骨架与人物审核没有收到完整报告，分镜已暂停。"),
        scriptReview: skeleton,
      };
    if (
      unresolved.length !== 1 ||
      reviewJob?.status !== "UNKNOWN" ||
      script.stale ||
      script.projectionStatus !== "current"
    )
      return step(
        "blocked",
        "其他写作任务结果待核对，请打开正文，在写作进度下方处理上次调用。"
      );
    return {
      ...step("unknown", "上次正文审核没有收到完整的审核报告，分镜已暂停。"),
      scriptReview: {
        state: "unknown",
        workspaceId,
        version: snapshot.version,
        unknownJob: { id: reviewJob.id, createdAt: reviewJob.createdAt },
      },
    };
  }
  const latest = snapshot.jobs[0];
  if (
    latest?.action === "review" &&
    latest.artifactKind === "skeleton" &&
    !latest.reviewCandidateRevisionId &&
    latest.targetRevisionId &&
    latest.targetRevisionId ===
      snapshot.artifacts.find((a) => a.kind === "skeleton")?.revisionId &&
    (latest.status === "RESOLVED_RETRY" || latest.status === "RESOLVED_STOP")
  ) {
    const retry = latest.status === "RESOLVED_RETRY";
    return {
      ...step(
        "blocked",
        retry
          ? "已记录骨架审核重试选择。可委托创作 Agent 在现有文字预算内继续写作、审核和修订，尚未重新调用模型。"
          : "骨架审核已停止，原记录已保留。"
      ),
      scriptReview: {
        workspaceId,
        version: snapshot.version,
        state: "blocked",
        upstream: "skeleton",
      },
      ...(retry && {
        suggestions: [
          {
            label: "继续完成单集剧本",
            message:
              "按已确认的故事需求继续完成现有单集剧本，接续审核与修订，直到全剧终审。",
          },
        ],
      }),
    };
  }
  const manifest = writingProductionManifest(script, unit, snapshot);
  if (!manifest.blockers.length) return;
  if (
    script.stale ||
    script.projectionStatus !== "current" ||
    manifest.review.text === "pass" ||
    manifest.blockers.length > 1
  )
    return step(
      "blocked",
      manifest.blockers.find(
        (b) => b !== "审核通过或人工确认当前正文后可打开本集分镜。"
      ) ?? manifest.blockers[0]
    );
  if (manifest.review.text === "needs_review")
    return step(
      "blocked",
      "当前正文审核后需修订。可以在进度卡选择自动修好，或直接采用这一版再拆分镜。"
    );
  if (manifest.review.text === "unknown")
    return step(
      "blocked",
      "正文审核没有得出结论。可以在进度卡选择继续，或直接采用这一版再拆分镜。"
    );
  if (snapshot.budgetUsed >= snapshot.budgetLimit)
    return step("blocked", "文字调用预算已用完，请打开正文调整预算后再审核。");
  if (reviewJob?.status === "FAILED_CONTENT" || reviewJob?.status === "FAILED")
    return step(
      "required",
      reviewJob.error || "上次审核未完成，请核对后重试。"
    );
  if (reviewJob?.status === "RESOLVED_RETRY")
    return step(
      "required",
      "已允许重试，尚未提交新审核。点击下方审核按钮后才会调用模型。"
    );
  if (reviewJob?.status === "RESOLVED_STOP")
    return step(
      "required",
      "已停止上次审核并保留记录。分镜已暂停，需要继续时可重新审核。"
    );
  return step(
    "required",
    "当前正文尚未通过审核，先审核正文，通过后再生成分镜。"
  );
}

export async function buildCreationStoryboard(
  userId: string,
  run: CreationRun,
  episode: number,
  request?: StoryboardRequest
) {
  const result = run.result;
  const workspaceId = run.writingWorkspaceId ?? result?.screenplayId;
  if (!workspaceId)
    throw new Error("剧本工作区尚未准备好，请等待正文保存后重试。");
  const standalone =
    run.workflow === "screenplay" &&
    !result?.episodes.some((item, i) => (item.episode ?? i + 1) === episode);
  const expectedVersion = standalone ? run.writingVersion : undefined;
  const unitKey = await requireWritingEpisodeKey(
    prisma,
    userId,
    workspaceId,
    episode
  );
  const [artifact, original] = await Promise.all([
    prisma.writingArtifact.findFirst({
      where: { workspaceId, kind: "script", unitKey, workspace: { userId } },
      select: {
        currentRevision: {
          select: { id: true, number: true, source: true, text: true },
        },
      },
    }),
    !standalone && result
      ? prisma.timedStoryboardRevision.findFirst({
          where: { userId, scope: result.storyboardId },
          orderBy: { version: "desc" },
        })
      : null,
  ]);
  const script = artifact?.currentRevision;
  if (!script) throw new Error(`第 ${episode} 集没有当前正文。`);
  if (request?.sourceId && script.id !== request.sourceId)
    throw Error("分集正文已变化，请重新指定本集分镜上限。");
  const originalDocument =
    original && timedDocumentSchema.parse(original.document);
  const originalBoard = originalDocument?.boards[episode - 1];
  const isOriginal =
    script.number === 1 && script.source === "ai_agent" && originalBoard;
  const boardKey = `script-${script.id}`;
  const scope = `standalone:${boardKey}`;
  const href = `/storyboards?board=${encodeURIComponent(boardKey)}&episodeId=${episode}`;

  if (!isOriginal)
    await prepareScreenplayStoryboard(
      userId,
      workspaceId,
      unitKey,
      script.id,
      expectedVersion
    );
  const assets = await creationAssets(userId, run);
  // 长文本生成在事务外完成。已有镜头只回读，不重新调用模型或覆盖人工改动。
  const base = standalone
    ? await prisma.timedStoryboardRevision.findFirstOrThrow({
        where: { userId, scope },
        orderBy: { version: "desc" },
      })
    : undefined;
  const initial =
    base &&
    (await withWorkStyle(
      prisma,
      userId,
      timedDocumentSchema.parse(base.document)
    ));
  const videoLimit = await readVideoClipLimit(userId);
  if (initial && !initial.boards.length && request?.clipSec) {
    if (initial.options.skill === "seedance_15" && request.clipSec !== 15)
      throw Error(
        "当前为即梦 15 秒预设，请先在时间分镜切换为普通分镜，再选择其他上限。"
      );
    initial.options.clipSec = clipLimit.parse(request.clipSec);
  }
  if (
    initial &&
    !initial.boards.length &&
    initial.options.skill !== "seedance_15"
  )
    initial.options.clipSec = clipWithin(videoLimit, initial.options.clipSec);
  // 旧版在模型失败后会留下按单值推算的空白首版。只纠正这一种默认值，后续手动设置不动。
  const { seconds, secondsRange } = run.brief;
  if (
    secondsRange &&
    base?.version === 1 &&
    initial &&
    !initial.boards.length &&
    initial.options.minSec === Math.round(seconds * 0.9) &&
    initial.options.maxSec === Math.round(seconds * 1.1)
  ) {
    initial.options.minSec = secondsRange.min;
    initial.options.maxSec = secondsRange.max;
  }
  const progress = { userId, runId: run.id, episode, sourceId: script.id };
  const directed =
    initial && !initial.boards.length
      ? await directScreenplayEpisode(
          userId,
          run,
          initial,
          episode,
          assets,
          request && (await resumableStoryboard(progress, request)),
          assets.length
            ? (await characterDetails(prisma, userId, assets, workspaceId))
                .aliases
            : undefined
        ).catch(async (error) => {
          await interruptStoryboard(progress, request?.trace, request?.inbox);
          throw error;
        })
      : undefined;
  let reused = false;
  if (directed)
    await request?.progress?.(`正在核对第 ${episode} 集的正文版本并保存分镜…`);
  const board = await prisma.$transaction(async (tx) => {
    const workspace = await lockWritingWorkspace(tx, userId, workspaceId);
    if (directed) await request?.inbox?.verify(tx);
    if (expectedVersion !== undefined && workspace.version !== expectedVersion)
      throw new Error("剧本版本已变化，请刷新后重新核对本集分镜。");
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${scope}`}, 0))`;
    // 保持与剧本编辑同一行锁，提交前复核当前正文指针。
    const current = await tx.writingArtifact.findFirst({
      where: { workspaceId, kind: "script", unitKey },
      select: { currentRevisionId: true },
    });
    if (current?.currentRevisionId !== script.id)
      throw new Error("正文在制作中发生更新，请重新发送本集分镜指令。");
    const latest = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    const document = latest
      ? timedDocumentSchema.parse(latest.document)
      : timedDocumentSchema.parse({
          filename: `${run.brief.title} · 第${episode}集.json`,
          source: screenplayStoryboardBlock(
            episode,
            originalBoard?.title ?? `第${episode}集`,
            script.text
          ),
          // 旧制作副本逐镜建场，没有可核对的正文行号。作为带正文绑定的已排镜表导入。
          mode: isOriginal ? "table" : "script",
          options: originalBoard?.options ?? {
            ...timedDefaults,
            clipSec: clipWithin(videoLimit),
            aspect: run.brief.aspectRatio,
          },
          screenplay: {
            workspaceId,
            unitKey,
            revisionId: script.id,
            revisionNumber: script.number,
            style: run.brief.style,
            configId: run.configId,
            modelId: run.modelId,
          },
          boards: [],
        });
    if (
      standalone &&
      (!latest ||
        document.screenplay?.revisionId !== script.id ||
        document.screenplay.workspaceId !== workspaceId ||
        document.screenplay.unitKey !== unitKey ||
        document.boards.length > 1 ||
        (document.boards[0] &&
          document.boards[0].episodeId !== String(episode)))
    )
      throw new Error("分镜来源已变化，请重新核对当前集。");
    if (base && latest?.id !== base.id)
      throw new Error(
        "分镜在处理期间已有更新，请重新打开本集核对，已保留现有修改。"
      );
    if (standalone) await verifyDirectorSource(userId, document, tx);
    if (document.boards[0]) {
      reused = true;
      return document.boards[0];
    }
    const source = storyboardSource(document).episodes[0];
    if (
      !document.boards[0] &&
      !isOriginal &&
      !source?.scenes.some((scene) => scene.lines.length)
    )
      throw new Error("当前正文没有可用于分镜的场次与动作或对白。");
    if (!document.boards.length && !isOriginal && request?.clipSec)
      document.options.clipSec = clipLimit.parse(request.clipSec);
    const next =
      directed ??
      (isOriginal
        ? { ...originalBoard, episodeId: String(episode) }
        : buildTimedEpisode(source, document.options));
    for (const scene of next.scenes) {
      const names = new Set([
        scene.location,
        ...scene.characters,
        ...scene.props,
      ]);
      const matches = assets
        .filter((asset) => names.has(asset.name))
        .map(({ id }) => id);
      scene.assetIds = [...new Set([...(scene.assetIds ?? []), ...matches])];
    }
    await saveBoardVersion(tx, userId, scope, latest?.version ?? 0, {
      ...document,
      ...(directed && {
        options: directed.options,
        directionSkills: directed.directionSkills,
      }),
      boards: [next],
    });
    return next;
  });
  if (directed) await forgetStoryboard(progress);
  return { board, href, reused };
}

function statusLabel(status: string) {
  return (
    (
      {
        planned: "待确认",
        running: "生成中",
        stopping: "正在停止",
        paused: "已暂停",
        completed: "已完成",
        stopped: "已停止",
        failed: "失败",
      } as Record<string, string>
    )[status] ?? status
  );
}

async function productionSourceIssue(
  userId: string,
  workspaceId: string,
  episode: number,
  projectId: string
) {
  const project = await prisma.project.findFirstOrThrow({
    where: { id: projectId, userId },
    select: { inputText: true, generationParams: true },
  });
  const currentScript = await prisma.writingArtifact.findFirst({
    where: {
      workspaceId,
      unitKey: await requireWritingEpisodeKey(
        prisma,
        userId,
        workspaceId,
        episode
      ),
      kind: "script",
      workspace: { userId },
    },
    select: { currentRevision: { select: { id: true, text: true } } },
  });
  if (
    currentScript?.currentRevision &&
    project.inputText !== currentScript.currentRevision.text
  )
    return {
      text: `第 ${episode} 集正文已更新。请先确认当前正文并同步到该集制作项目，再继续视频制作。`,
      href: `/screenplays/${workspaceId}`,
    };

  if (currentScript?.currentRevision) {
    const scope = "standalone:script-" + currentScript.currentRevision.id;
    const published = await prisma.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const productionShots = (
      project.generationParams as {
        videoStoryboard?: {
          shots?: Array<{
            source?: { scope: string; version: number; episodeId: string };
          }>;
        };
      } | null
    )?.videoStoryboard?.shots;
    const currentVersionInProduction =
      productionShots?.length &&
      productionShots.every(
        ({ source }) =>
          source?.scope === scope &&
          source.version === published?.version &&
          source.episodeId === String(episode)
      );
    const knownEarlierSource = productionShots?.some(
      ({ source }) =>
        source?.scope?.startsWith("standalone:script-") &&
        source.scope !== scope
    );
    if (knownEarlierSource && !published)
      return {
        text: "制作项目的分镜仍带有旧正文来源。请从当前剧本核对分镜后再继续制作。",
        href: "/screenplays/" + workspaceId,
      };
    if (
      knownEarlierSource ||
      (published && published.version > 1 && !currentVersionInProduction)
    )
      return {
        text: `第 ${episode} 集分镜已有修订。请先将当前分镜交接到视频制作项目，确保沿用新版镜头。`,
        href: `/storyboards?board=${encodeURIComponent(scope.slice("standalone:".length))}&episodeId=${episode}`,
      };
  }
}

async function episodeProductionStatus(
  userId: string,
  projectId: string,
  workspaceId: string,
  episode: number,
  intent: CreationIntent
): Promise<CreationReceipt> {
  const [{ project, scenes, timeline }, board, execution, sourceIssue] =
    await Promise.all([
      readVideoEditWorkspace(userId, projectId),
      readVideoBoardWorkspace(userId, projectId, undefined, false).catch(
        () => null
      ),
      latestAssistantExecution(userId, projectId),
      productionSourceIssue(userId, workspaceId, episode, projectId),
    ]);
  const cards = board?.document.cards ?? [];
  const boardVideos = cards.length
    ? await listVideoBoardGenerations(userId, projectId).catch(() => null)
    : { groups: [] };
  const boardReadFailed = !board || !boardVideos;
  const currentGroups = cards.map((card) =>
    boardVideos?.groups.find(
      (group) =>
        group.cardId === card.id &&
        group.cardVersion === (card.version ?? board?.version)
    )
  );
  const sceneReady = scenes.filter(
    (scene) => scene.videoStatus === "COMPLETED" && scene.videoUrl
  ).length;
  const sceneRunning = scenes.filter(
    (scene) => scene.videoStatus === "PROCESSING"
  ).length;
  const sceneFailed = scenes.filter(
    (scene) => scene.videoStatus === "FAILED"
  ).length;
  const boardReady = currentGroups.filter((group) =>
    group?.results.some((result) => result.status === "COMPLETED")
  ).length;
  const boardRunning = currentGroups.filter(
    (group) => group?.status === "PROCESSING"
  ).length;
  const boardUnknown = currentGroups.filter(
    (group) => group?.status === "UNKNOWN"
  ).length;
  const boardFailed = currentGroups.filter(
    (group) => group?.status === "FAILED"
  ).length;
  const coverage = videoEditExportCoverage(scenes, timeline.clips);
  const awaitingResult =
    execution?.steps.some(({ status }) => status === "unknown") || boardUnknown;
  const processing =
    sceneRunning ||
    boardRunning ||
    execution?.status === "running" ||
    execution?.status === "stopping";
  const projectPath = "/editor/" + encodeURIComponent(projectId);
  const boardPath = "/video-generation/" + encodeURIComponent(projectId);
  const editPath = editPageHref(projectId);
  const scenePending = scenes.length - sceneReady - sceneRunning - sceneFailed;
  const group = "第 " + episode + " 集";
  const suggestions: NonNullable<CreationReceipt["suggestions"]> = [];
  const editSuggestion = { label: "打开" + group + "剪辑", href: editPath };

  if (sourceIssue)
    suggestions.push({
      label: "核对当前剧本和制作来源",
      href: sourceIssue.href,
    });
  if (intent.view === "rough-cut" || timeline.clips.length || sceneReady > 0)
    suggestions.push(editSuggestion);
  if (awaitingResult || processing)
    suggestions.push({
      label: "刷新" + group + "制作状态",
      message: "查看" + group + "制作状态",
    });
  if (cards.length || sceneFailed || awaitingResult)
    suggestions.push({
      label: cards.length ? "打开" + group + "视频画板" : "查看分镜视频任务",
      href: cards.length ? boardPath : projectPath + "?legacy=1",
    });
  if (
    !sourceIssue &&
    !boardReadFailed &&
    !awaitingResult &&
    !processing &&
    !cards.length &&
    scenePending > 0
  )
    suggestions.push({
      label: "补齐" + group + "视频",
      message: "生成" + group + "剩余视频",
    });
  if (!suggestions.length) suggestions.push(editSuggestion);

  const editing =
    timeline.clips.length && coverage.planned
      ? `粗剪时间线已加入 ${timeline.clips.length} 个片段，覆盖 ${coverage.adopted}/${coverage.planned} 个分镜。`
      : timeline.clips.length
        ? `剪辑时间线已加入 ${timeline.clips.length} 个片段。`
        : "剪辑时间线还没有加入片段。";
  return {
    text: [
      `${group}《${project.title}》`,
      ...(sourceIssue
        ? [
            sourceIssue.text,
            "以下是现有制作项目的记录，须核对与新版的对应关系。",
          ]
        : []),
      ...(intent.view === "rough-cut" ? [editing] : []),
      scenes.length
        ? `分镜视频 ${sceneReady}/${scenes.length} 已就绪，${scenePending} 待制作，${sceneRunning} 处理中，${sceneFailed} 失败。`
        : "制作项目没有已保存的分镜。",
      ...(boardReadFailed
        ? ["暂时无法核对视频画板状态。"]
        : cards.length
          ? [
              `视频画板有 ${cards.length} 张卡，${boardReady} 张有可选结果，${boardRunning} 张处理中，${boardFailed} 张有失败记录，${boardUnknown} 张待核对。`,
            ]
          : []),
      ...(intent.view === "rough-cut" ? [] : [editing]),
      ...(execution?.confirmedAt
        ? [
            `Agent 视频任务${statusLabel(execution.status)}，已用 ${execution.budget.spent} 积分。${execution.error ?? ""}`,
          ]
        : []),
      ...(awaitingResult ? ["有任务结果待核对，建议先查看原任务。"] : []),
    ].join("\n"),
    intent: { ...intent, episode },
    suggestions,
  };
}

export async function performCreationCommand(
  userId: string,
  run: CreationRun,
  intent: CreationIntent,
  requestId: string,
  request?: StoryboardRequest,
  currentPlan?: import("./agents/asset-extraction-agent").AssetExtractionPlan
): Promise<CreationReceipt> {
  let workingRun = run;
  let result = workingRun.result;
  const episode =
    intent.episode ??
    (workingRun.workflow === "screenplay" &&
    (intent.command === "storyboard" || intent.command === "edit_storyboard")
      ? workingRun.brief.episodeCount === 1
        ? 1
        : undefined
      : result?.episodes.length === 1
        ? 1
        : undefined);
  if (
    workingRun.workflow === "screenplay" &&
    (intent.command === "video" || intent.command === "export") &&
    episode !== undefined &&
    !result?.episodes.some(
      (item, index) => (item.episode ?? index + 1) === episode
    )
  )
    workingRun = await materializeSerialEpisode(userId, workingRun, episode);
  result = workingRun.result;
  const target = result?.episodes.find(
    (item, index) => (item.episode ?? index + 1) === episode
  );
  const pending = { ...intent, episode };
  // 时间分镜仅依赖通过核对的分集正文。交接成片和确认预算属于后续制作。
  if (intent.command === "storyboard" || intent.command === "edit_storyboard") {
    const total =
      workingRun.workflow === "screenplay"
        ? workingRun.brief.episodeCount
        : (result?.episodes.length ?? 0);
    if (episode === undefined)
      return {
        text: `这个项目共 ${total} 集。要处理第几集？`,
        pending: { ...intent, episode: undefined },
      };
    if (
      !Number.isInteger(episode) ||
      episode < 1 ||
      (workingRun.workflow === "screenplay" ? episode > total : !target)
    )
      return { text: `当前作品共 ${total} 集，请核对集号后再制作分镜。` };
    // 只在需要创建新分镜时询问。选择绑定正文版本，不负责审核、确认报价或提交视频。
    if (request?.askLimit && intent.command === "storyboard" && !intent.edit) {
      const workspaceId = workingRun.writingWorkspaceId ?? result?.screenplayId;
      if (!workspaceId) throw Error("请先准备本集正文。");
      const script = (
        await prisma.writingArtifact.findFirst({
          where: {
            workspaceId,
            workspace: { userId },
            unitKey: await requireWritingEpisodeKey(
              prisma,
              userId,
              workspaceId,
              episode
            ),
            kind: "script",
          },
          select: {
            currentRevision: {
              select: { id: true, source: true, number: true },
            },
          },
        })
      )?.currentRevision;
      if (!script) throw Error("请先完成第 " + episode + " 集正文。");
      if (request.sourceId && request.sourceId !== script.id)
        throw Error("分集正文已变化，请重新指定本集分镜上限。");
      const original =
        target &&
        script.number === 1 &&
        script.source === "ai_agent" &&
        !!(await prisma.timedStoryboardRevision.findFirst({
          where: { userId, scope: result!.storyboardId },
          select: { id: true },
        }));
      const saved = await prisma.timedStoryboardRevision.findFirst({
        where: { userId, scope: "standalone:script-" + script.id },
        orderBy: { version: "desc" },
      });
      const existing = saved && timedDocumentSchema.parse(saved.document);
      if (!original && !existing?.boards.length) {
        const kept = request.clipSec
          ? undefined
          : await savedStoryboard({
              userId,
              runId: workingRun.id,
              episode,
              sourceId: script.id,
            });
        const limit = await readVideoClipLimit(userId);
        const clipQuestion = clipQuestionOf(
          kept,
          { episode, sourceId: script.id },
          request.clipSec ?? request.projectLimit ?? existing?.options.clipSec,
          limit
        );
        if (workingRun.workflow === "screenplay" && !target) {
          const review = await storyboardReviewStep(
            userId,
            workspaceId,
            clipQuestion
          );
          if (review) return review;
        }
        if (!(request.sourceId && request.clipSec))
          return {
            clipQuestion,
            text:
              (kept?.shots
                ? `上次已拆好 ${kept.shots} 镜，保持 ${kept.clipSec} 秒会从断开的地方接着拆。`
                : "") +
              "第 " +
              episode +
              " 集分镜，每段视频最长几秒？这是一次生成的整段视频的长度，不是一个镜头的长度，里面连着放几镜。推荐 " +
              clipQuestion.suggested +
              " 秒，这次可选 4–" +
              (clipQuestion.max ?? 30) +
              " 秒。" +
              paceGuide +
              "超过所选上限的区间会缩短。确认后只生成分镜。",
          };
      }
    }
    const nodeId = "storyboard:" + episode;
    if (intent.command === "edit_storyboard" || intent.edit) {
      const workspaceId = workingRun.writingWorkspaceId ?? result?.screenplayId;
      if (!workspaceId || !intent.edit) return { text: "请指定要修改哪一镜。" };
      const { shot, field, value } = intent.edit;
      return proposeShots({
        userId,
        workspaceId,
        episode,
        requestId,
        range: { shot, dialogue: field === "dialogue" },
        message: request?.message ?? value,
      });
    }
    const { board, href, reused } = await buildCreationStoryboard(
      userId,
      workingRun,
      episode,
      request
    );
    const segments = board.scenes.flatMap((scene) => scene.segments);
    const shots = segments.reduce(
      (sum, segment) => sum + segment.shots.length,
      0
    );
    const bound = new Set(
      board.scenes.flatMap(({ assetIds }) => assetIds ?? [])
    ).size;
    const long = lengthOptions(episode, board);
    const warnings = board.warnings.filter(
      (w) => !long.text || !isTimedDurationWarning(w)
    );
    return {
      text: `第 ${episode} 集分镜${reused ? "已存在，保留当前版本" : "已保存"}。共 ${board.scenes.length} 个场次、${segments.length} 个片段、${shots} 镜，约 ${Math.round(board.durationMs / 1000)} 秒，每段上限 ${board.options.clipSec} 秒，${board.options.aspect}，已关联 ${bound} 项素材。${warnings.length ? "\n" + warnings.join(" ") : ""}${long.text ? "\n" + long.text : ""}`,
      nodeId,
      href,
      intent: pending,
      suggestions: [
        // 有分镜以后下一步就是参考图（文档 F0.4）。旧流程没有正式剧本，沿用原入口。
        ...(workingRun.workflow === "screenplay" &&
        workingRun.writingWorkspaceId
          ? [
              {
                label: "出参考图，先报价",
                message: stepMessage("images", episode),
              },
              ...long.suggestions,
            ]
          : []),
        // 即梦入口只给绑定了账号的用户。缺参考图时由导入这一步说明并给核价按钮。
        ...(!jimengCliAccessIssue(userId)
          ? [{ label: "导入到即梦", message: `把第${episode}集导入即梦画布` }]
          : []),
      ],
    };
  }

  // 剧本写作的作品只要有工作区就能按清单出图，不必先交接制作项目。
  if (
    !result &&
    !(intent.command === "assets" && workingRun.writingWorkspaceId)
  )
    throw new Error("该项目还没有可操作的产物。");
  if (result && intent.command === "status" && episode === undefined) {
    const snapshots = await Promise.allSettled(
      result.episodes.map(({ projectId }) =>
        readVideoEditWorkspace(userId, projectId)
      )
    );
    const next = snapshots.findIndex(
      (snapshot) =>
        snapshot.status === "fulfilled" &&
        snapshot.value.scenes.some(
          (scene) => scene.videoStatus !== "COMPLETED" || !scene.videoUrl
        )
    );
    return {
      text: snapshots
        .map((snapshot, index) => {
          if (snapshot.status === "rejected")
            return `第 ${index + 1} 集 · 暂时无法读取制作状态`;
          const { scenes, timeline } = snapshot.value;
          const ready = scenes.filter(
            (scene) => scene.videoStatus === "COMPLETED" && scene.videoUrl
          ).length;
          return `第 ${index + 1} 集 · ${scenes.length ? `分镜视频 ${ready}/${scenes.length} 已就绪` : "暂无分镜"} · 时间线 ${timeline.clips.length} 个片段`;
        })
        .join("\n"),
      ...(next >= 0 && {
        suggestions: [
          {
            label: `查看第 ${next + 1} 集剩余状态`,
            message: `查看第 ${next + 1} 集剩余制作状态`,
          },
        ],
      }),
    };
  }

  if (intent.command === "assets") {
    const all = await creationAssets(userId, workingRun);
    const byName = intent.assetNames;
    const kinds = intent.assetKinds;
    const redraw = intent.regenerate;
    if (
      redraw &&
      (!intent.allSharedAssets ||
        !byName?.length ||
        kinds ||
        intent.assetDecisionIds ||
        intent.episode ||
        intent.seriesCount)
    )
      return {
        text: "重画需要指定具体档案，本轮没有提交。",
        questions: [
          { question: "要为哪些素材新增候选图？请填写档案全名。", options: [] },
        ],
      };
    // 不模糊匹配名称，重名、缺失时让作者指定档案，不能扩大到同类或全库。
    if (byName?.some((name) => all.filter((a) => a.name === name).length !== 1))
      return {
        text: "有素材名称未匹配到唯一档案，请在共享资产中核对名称。我还没有提交出图。",
        questions: [{ question: "请填写要补图的共享资产全名。", options: [] }],
      };
    const assets = all.filter(
      (a) =>
        (!byName || byName.includes(a.name)) &&
        (!kinds || kinds.some((k) => k === a.kind))
    );
    const scopeLabel =
      byName?.join("、") ??
      kinds
        ?.map((k) => ({ character: "人物", location: "场景", prop: "道具" })[k])
        .join("、") ??
      "共享资产";
    let selectedIds = intent.allSharedAssets
      ? undefined
      : new Set(intent.assetDecisionIds ?? []);
    let listSources:
      | import("./assets/episode-plan").EpisodeQuoteSource[]
      | undefined;
    if (
      (workingRun.writingWorkspaceId || currentPlan?.sources?.length) &&
      (intent.allSharedAssets || selectedIds?.size)
    ) {
      const { planCreationAssets } =
        await import("./agents/asset-extraction-agent");
      // 仅复用本次服务端会话刚核对的清单，确认预算时仍须重新读取最新版本。
      const list =
        (workingRun === run && currentPlan) ||
        (await planCreationAssets(userId, workingRun, undefined, {
          action: "judge",
          episode: intent.episode,
        }));
      if (!list.ready) return { text: list.summary + " 未提交出图。" };
      listSources = list.sources;
      if (!listSources?.length)
        return { text: "本集清单来源待核对，请重新报价。未提交出图。" };
      // 历史报价里的档案可能已改为跟踪、叠字或声音。只能缩小原先选择，不扩大范围。
      const requested = selectedIds;
      selectedIds = new Set(
        list.selectedAssetIds.filter((id) => !requested || requested.has(id))
      );
      if (byName?.length && assets.some((a) => !selectedIds!.has(a.id)))
        return {
          text: "选中的档案未列为出设定图或沿用已有图，请先核对本集清单。未提交出图。",
        };
    }
    // 先按方案缩小要读取的集合，空方案不回退到完整资产库。
    const targetsInScope = selectedIds
      ? assets.filter((a) => selectedIds.has(a.id))
      : assets;
    const records = await Promise.all(
      targetsInScope.map(({ id }) => readAsset(userId, id))
    );
    const redrawHashes = new Map<string, string>();
    if (
      redraw &&
      intent.layout === "sheet" &&
      assets.some((a) => a.kind !== "character")
    )
      return {
        text: "四栏图只适用于人物。场景按每张一个机位出图，本轮没有提交。",
        questions: [{ question: "这次要重画哪些人物？", options: [] }],
      };
    let existing = 0,
      active = 0,
      unknown = 0;
    const available = records.filter((asset) => {
      const base = asset.revision.variants.find(({ role }) => role === "base");
      if (!base) return false;
      if (
        base.selectedMediaId ||
        base.media.some((m) => m.technicalStatus === "valid")
      ) {
        existing++;
        if (!redraw) return false;
      }
      const plans = asset.plans.filter(
        (p) => p.variantId === base.id && p.request.target !== "scene"
      );
      if (plans.some((p) => p.status === "UNKNOWN")) {
        unknown++;
        return false;
      }
      if (plans.some((p) => ["QUEUED", "RUNNING"].includes(p.status))) {
        active++;
        return false;
      }
      if (redraw)
        redrawHashes.set(asset.id, assetCandidateHash(base, base.media));
      return true;
    });
    const price = (await getSystemConfigs()).COST_IMAGE_NORMAL;
    const maxCredits = available.length * price;
    const summary = [
      `${selectedIds ? "筛选后" : scopeLabel}共 ${records.length} 项，已有图片 ${existing} 项。`,
      active ? `${active} 项正在出图。` : "",
      unknown ? `${unknown} 项结果待核对，请打开素材查看回执，暂不重提。` : "",
      records.length > existing + active + unknown + available.length
        ? "缺少基础版本的档案已跳过。"
        : "",
    ].join("");
    if (redraw && available.length !== records.length)
      return {
        text:
          summary +
          "重画范围中有档案暂不可用。请先核对原任务或档案，本轮没有提交。",
      };
    if (!available.length)
      return {
        text:
          selectedIds && !records.length
            ? "没有匹配到需出图的保留档案。请核对剧本和档案名称，或在对话中点名核价。"
            : records.length
              ? summary + "本轮无需提交出图。"
              : "当前范围还没有可出图的素材。",
        nodeId: targetsInScope[0] && "asset:" + targetsInScope[0].id,
      };
    // 人物的默认版式在报价前确定，报价、确认、实际请求使用同一份版式和模型。
    const hasCast = available.some((a) => a.kind === "character");
    const layout = hasCast ? (intent.layout ?? "sheet") : undefined;
    const model = await defaultAssetImageModel(userId);
    const imageQuote = {
      configId: model.configId,
      model: model.config.model,
      price,
      style: workingRun.brief.style,
      ...(layout && { layout }),
    };
    const targets = available
      .map((a) => [a.id, a.version, a.revision.id])
      .sort(([a], [b]) => String(a).localeCompare(String(b)));
    const assetDecisionHash = stableHash({
      targets,
      ...(listSources && { listSources }),
      scope: selectedIds ? "selected" : "explicit",
      missingOnly: imageQuote,
      ...(redraw && {
        regenerate: true,
        candidates: targets.map(([id]) => redrawHashes.get(String(id))),
      }),
      run: workingRun.id,
      version: workingRun.writingVersion,
    });
    const names =
      available
        .slice(0, 24)
        .map((a) => a.name)
        .join("、") + (available.length > 24 ? "等" : "");
    const quoteAction = redraw
      ? `用 ${imageQuote.model} 重画${scopeLabel}，每项新增 1 张候选图，保留原图和主图选择`
      : `用 ${imageQuote.model} 为 ${available.length} 项各补 1 张候选图（${names}）`;
    const changed =
      intent.assetDecisionHash &&
      intent.assetDecisionHash !== assetDecisionHash;
    if (
      changed ||
      intent.budget === undefined ||
      intent.budget < maxCredits ||
      !intent.assetDecisionHash
    )
      return {
        text: `${layout === "sheet" ? "人物采用面部特写和正、侧、背全身四栏图。" : layout === "single" ? "人物采用单视角。" : ""}${changed ? "出图范围、版本或报价已变化，请重新确认。" : ""}${summary}${quoteAction}，预计最多 ${maxCredits} 积分。请回复“${maxCredits} 积分”确认预算。`,
        pending: {
          ...intent,
          ...(layout && { layout }),
          budget: maxCredits,
          assetDecisionHash,
        },
      };
    const balance = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { credits: true },
    });
    if (balance.credits < maxCredits)
      return {
        text: `预计 ${maxCredits} 积分，当前余额 ${balance.credits}，尚未提交出图。余额补足后可重新确认这份报价。`,
        pending: intent,
      };
    const ids: string[] = [];
    const errors: string[] = [];
    const sources = listSources;
    const verifyQuote = sources
      ? (await import("./assets/episode-plan")).assertAssetQuote
      : undefined;
    for (const asset of available) {
      try {
        const plan = await queueAssetMainImage(userId, asset.id, {
          expectedVersion: asset.version,
          operationId: requestId,
          beforeQueue:
            verifyQuote && sources
              ? (tx, id) => verifyQuote(tx, userId, workingRun, id, sources)
              : undefined,
          quote: {
            ...imageQuote,
            ...(asset.kind !== "character" && { layout: undefined }),
            redrawCandidateHash: redrawHashes.get(asset.id),
          },
        });
        ids.push(plan.id);
      } catch (error) {
        errors.push(
          `${asset.name} · ${error instanceof Error ? error.message : "提交失败"}`
        );
      }
    }
    return {
      text: [
        summary,
        ids.length
          ? redraw
            ? `已提交 ${ids.length} 项重画，保留原图和主图选择。`
            : `已提交 ${ids.length} 项素材出图。`
          : "素材出图暂未提交。",
        ...errors,
      ]
        .filter(Boolean)
        .join("\n"),
      assetPlanIds: ids,
      ...(byName && { imageQuery: { names: byName } }),
      intent,
    };
  }

  if (!result) throw new Error("该项目还没有可操作的产物。");
  if (!target && episode !== undefined)
    return {
      text: `当前作品有 ${result.episodes.length} 集，第 ${episode} 集没有制作项目。`,
      suggestions: [{ label: "查看全剧制作进度", message: "查看制作进度" }],
    };
  if (!target || episode === undefined)
    return {
      text: `这个项目共 ${result.episodes.length} 集。要处理第几集？`,
      pending: { ...intent, episode: undefined },
    };
  const editor = `/editor/${encodeURIComponent(target.projectId)}?legacy=1`;
  if (intent.command === "status" && episode !== undefined)
    return episodeProductionStatus(
      userId,
      target.projectId,
      workingRun.writingWorkspaceId ?? result.screenplayId,
      episode,
      intent
    );

  const latest = await latestAssistantExecution(userId, target.projectId);
  if (intent.command === "stop" || intent.command === "retry") {
    if (!latest) return { text: `第 ${episode} 集暂无可操作的视频制作任务。` };
    const current = await controlAssistantExecution(
      userId,
      latest.id,
      intent.command === "stop" ? "stop" : "resume",
      requestId
    );
    wakeAssistantExecutionWorker();
    return {
      text: `第 ${episode} 集视频制作${statusLabel(current.status)}。`,
      executionId: current.id,
      nodeId: "video:" + episode,
      href: editor,
      intent: pending,
    };
  }

  const sourceIssue = await productionSourceIssue(
    userId,
    workingRun.writingWorkspaceId ?? result.screenplayId,
    episode,
    target.projectId
  );
  if (sourceIssue) return sourceIssue;

  const exportAfterVideo = intent.command === "export";
  if (exportAfterVideo) {
    const exported = await exportCreationEpisode(
      userId,
      target.projectId,
      episode,
      requestId
    );
    if (exported.exportTaskId || !exported.exportAfterVideo)
      return { ...exported, intent: pending };
  }

  if (
    latest &&
    (["running", "stopping"].includes(latest.status) ||
      latest.steps.some(({ status }) => status === "unknown"))
  )
    return {
      text: exportAfterVideo
        ? `第 ${episode} 集视频就绪后将自动合成整集。`
        : `第 ${episode} 集已有视频任务${statusLabel(latest.status)}，沿用原任务。`,
      executionId: latest.id,
      ...(exportAfterVideo && { exportAfterVideo }),
      nodeId: "video:" + episode,
      href: editor,
      intent: pending,
    };
  const plan = await createAssistantExecution(
    userId,
    requestId,
    target.projectId,
    {
      maxCredits:
        intent.budget && intent.budget > 0 && intent.budget <= 10000
          ? intent.budget
          : 10000,
      maxRepairRounds: 0,
      generateVideos: true,
      ...(workingRun.configId && { llmConfigId: workingRun.configId }),
    }
  );
  if (plan.plan.blockers.length)
    return {
      text: `第 ${episode} 集视频未提交。\n${plan.plan.blockers.join("\n")}`,
      href: editor,
    };
  const cost = plan.plan.estimatedCredits;
  const balance = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { credits: true },
  });
  if (balance.credits < cost)
    return {
      text: `第 ${episode} 集预计最多 ${cost} 积分，余额 ${balance.credits}，差 ${cost - balance.credits} 积分。该批次尚未提交，扣费为零。`,
      pending: { ...pending, budget: cost },
      href: editor,
    };
  if (cost > (intent.budget ?? 0))
    return {
      text: `第 ${episode} 集${exportAfterVideo ? "仍需补齐视频后才能合成整集，" : ""}预计最多 ${cost} 积分。请在回复中确认金额后开始。`,
      pending: { ...pending, budget: cost },
      href: editor,
    };
  const started = await controlAssistantExecution(
    userId,
    plan.id,
    "confirm",
    requestId
  );
  wakeAssistantExecutionWorker();
  return {
    text: exportAfterVideo
      ? `第 ${episode} 集已开始补齐视频，片段就绪后将自动合成整集。`
      : `第 ${episode} 集视频制作已提交。`,
    executionId: started.id,
    ...(exportAfterVideo && { exportAfterVideo }),
    nodeId: "video:" + episode,
    href: editor,
    intent: pending,
  };
}

export async function exportCreationEpisode(
  userId: string,
  projectId: string,
  episode: number,
  requestId: string,
  expectedTimelineVersion?: number,
  guard?: (tx: Prisma.TransactionClient) => Promise<void>,
  auditHash?: string
): Promise<CreationReceipt> {
  const timeline = await prisma.videoEditTimeline.findUnique({
    where: { projectId },
    select: { version: true },
  });
  if (
    expectedTimelineVersion !== undefined &&
    timeline?.version !== expectedTimelineVersion
  )
    return { text: "剪辑时间线已变化，请核对本集后重新合成。" };
  const response = await exportProjectVideo(
    userId,
    projectId,
    async () => ({
      format: "mp4",
      quality: "720p",
      ...(timeline && {
        videoEditVersion: timeline.version,
        videoEditScope: "full",
      }),
    }),
    requestId,
    guard,
    auditHash
  );
  const payload = (await response.json()) as {
    taskId?: string;
    error?: string;
    agentMissingClips?: boolean;
    needsOpening?: boolean;
  };
  if (!response.ok || !payload.taskId)
    return {
      text: payload.error ?? "整集导出未提交。",
      ...(payload.needsOpening && { openingProjectId: projectId }),
      exportAfterVideo: !timeline && payload.agentMissingClips,
    };
  return {
    text: `第 ${episode} 集整集导出已提交。`,
    nodeId: "export:" + episode,
    exportTaskId: payload.taskId,
  };
}
