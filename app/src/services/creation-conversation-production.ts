import { stableHash } from "@/lib/stable-hash";
import { prisma } from "@/lib/prisma";
import { getSystemConfigs } from "@/lib/system-config";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import {
  buildTimedEpisode,
  storyboardSource,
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
import { queueAssetMainImage } from "./assets/generation";
import { readAsset } from "./assets/store";
import { exportProjectVideo } from "./project-video-export";
import { prepareScreenplayStoryboard } from "./screenplay/storyboard";
import { lockWritingWorkspace } from "./screenplay/store";
import { listVideoBoardGenerations } from "./video-board-generation";
import { readVideoBoardWorkspace } from "./video-board-store";
import { readVideoEditWorkspace } from "./video-edit";

async function creationAssets(userId: string, run: CreationRun) {
  const projectIds =
    run.result?.episodes.map((episode) => episode.projectId) ?? [];
  return prisma.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      OR: [
        ...(run.result?.assetIds ? [{ id: { in: run.result.assetIds } }] : []),
        ...(projectIds.length
          ? [{ instances: { some: { projectId: { in: projectIds }, userId } } }]
          : []),
        {
          revisions: {
            some: { source: { path: ["runId"], equals: run.id } },
          },
        },
      ],
    },
    select: { id: true, name: true, kind: true, currentRevisionId: true },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
}

export { creationAssets };

export async function buildCreationStoryboard(
  userId: string,
  run: CreationRun,
  episode: number,
  edit?: CreationIntent["edit"]
) {
  const result = run.result;
  if (!result) throw new Error("该项目还没有可操作的产物。");
  const workspaceId = run.writingWorkspaceId ?? result.screenplayId;
  const unitKey = "episode-" + episode;
  const [artifact, original] = await Promise.all([
    prisma.writingArtifact.findFirst({
      where: { workspaceId, kind: "script", unitKey, workspace: { userId } },
      select: {
        currentRevision: {
          select: { id: true, number: true, source: true, text: true },
        },
      },
    }),
    prisma.timedStoryboardRevision.findFirst({
      where: { userId, scope: result.storyboardId },
      orderBy: { version: "desc" },
    }),
  ]);
  const script = artifact?.currentRevision;
  if (!script) throw new Error(`第 ${episode} 集没有当前正文。`);
  const originalDocument =
    original && timedDocumentSchema.parse(original.document);
  const originalBoard = originalDocument?.boards[episode - 1];
  const isOriginal =
    script.number === 1 && script.source === "ai_agent" && originalBoard;
  const boardKey = `script-${script.id}`;
  const scope = `standalone:${boardKey}`;
  const href = `/storyboards?board=${encodeURIComponent(boardKey)}&episodeId=${episode}`;

  if (!isOriginal)
    await prepareScreenplayStoryboard(userId, workspaceId, unitKey, script.id);
  const assets = await creationAssets(userId, run);
  const board = await prisma.$transaction(async (tx) => {
    await lockWritingWorkspace(tx, userId, workspaceId);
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
            originalBoard!.title,
            script.text
          ),
          mode: "script",
          options: originalBoard!.options,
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
    if (document.boards[0] && !edit) return document.boards[0];
    const source = storyboardSource(document).episodes[0];
    if (
      !document.boards[0] &&
      !isOriginal &&
      !source?.scenes.some((scene) => scene.lines.length)
    )
      throw new Error("当前正文没有可用于分镜的场次与动作或对白。");
    const next =
      document.boards[0] ??
      (isOriginal
        ? { ...originalBoard, episodeId: String(episode) }
        : buildTimedEpisode(source, document.options));
    if (edit) {
      const shot = next.scenes.flatMap(({ segments }) =>
        segments.flatMap(({ shots }) => shots)
      )[edit.shot - 1];
      if (!shot)
        throw new Error(`第 ${episode} 集分镜里没有第 ${edit.shot} 镜。`);
      if (shot.locked)
        throw new Error(`第 ${edit.shot} 镜已锁定。请先核对该镜的锁定状态。`);
      if (shot[edit.field] === edit.value) return next;
      shot[edit.field] = edit.value;
    }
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
    await tx.timedStoryboardRevision.create({
      data: {
        userId,
        scope,
        version: (latest?.version ?? 0) + 1,
        document: timedDocumentSchema.parse({ ...document, boards: [next] }),
      },
    });
    return next;
  });
  return { board, href };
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
      unitKey: "episode-" + episode,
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
  const editPath = projectPath + "/video-edit";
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
  requestId: string
): Promise<CreationReceipt> {
  const result = run.result;
  if (!result) throw new Error("该项目还没有可操作的产物。");
  const episode =
    intent.episode ?? (result.episodes.length === 1 ? 1 : undefined);
  const target = episode && result.episodes[episode - 1];
  const pending = { ...intent, episode };
  if (intent.command === "status" && episode === undefined) {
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
    const assets = await creationAssets(userId, run);
    const selectedIds = intent.assetDecisionIds
      ? new Set(intent.assetDecisionIds)
      : undefined;
    const records = await Promise.all(
      assets.map(({ id }) => readAsset(userId, id))
    );
    const available = records.filter((asset) => {
      // 资产提取 Agent 只决定候选范围，用户已经绑定的主图仍保留，不绕过当前版本和权限校验。
      const sourceKind =
        asset.revision.source &&
        typeof asset.revision.source === "object" &&
        "kind" in asset.revision.source
          ? String(asset.revision.source.kind)
          : "";
      const explicitlyBound =
        asset.instances.some((instance) =>
          run.result?.episodes.some(
            (episode) => episode.projectId === instance.projectId
          )
        ) ||
        (sourceKind && sourceKind !== "creation_agent");
      if (selectedIds && !selectedIds.has(asset.id) && !explicitlyBound)
        return false;
      const base = asset.revision.variants.find(({ role }) => role === "base");
      const hasActivePlan = asset.plans.some(
        ({ status, variantId }) =>
          variantId === base?.id &&
          ["QUEUED", "RUNNING", "UNKNOWN"].includes(status)
      );
      return base && !base.selectedMediaId && !hasActivePlan;
    });
    const price = (await getSystemConfigs()).COST_IMAGE_NORMAL;
    const maxCredits = available.length * price;
    if (!available.length)
      return {
        text: assets.length
          ? selectedIds
            ? "提取方案中没有仍需主图的保留资产。已绑定素材保持不变。"
            : "当前资产已有主图或正在出图。可在画布查看各项状态。"
          : "这个项目还没有可出图的资产档案。",
        nodeId: assets[0] && "asset:" + assets[0].id,
      };
    const assetDecisionHash = stableHash(
      available
        .map((a) => [a.id, a.version, a.revision.id])
        .sort(([a], [b]) => String(a).localeCompare(String(b)))
    );
    const changed =
      intent.assetDecisionHash &&
      intent.assetDecisionHash !== assetDecisionHash;
    if (changed || intent.budget === undefined || intent.budget < maxCredits)
      return {
        text: `${changed ? "素材版本已变化，请重新确认。" : ""}剩余 ${available.length} 项资产需要主图，预计最多 ${maxCredits} 积分。请回复“${maxCredits} 积分”确认预算。`,
        pending: { ...intent, budget: maxCredits, assetDecisionHash },
      };
    const balance = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { credits: true },
    });
    if (balance.credits < maxCredits)
      return {
        text: `预计 ${maxCredits} 积分，当前余额 ${balance.credits}，尚未提交出图。余额补足后可在这里回复“继续”。`,
        pending: intent,
      };
    const ids: string[] = [];
    const errors: string[] = [];
    for (const asset of available) {
      try {
        const plan = await queueAssetMainImage(userId, asset.id, {
          expectedVersion: asset.version,
          operationId: requestId,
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
        ids.length ? `已提交 ${ids.length} 项资产出图。` : "资产出图暂未提交。",
        ...errors,
      ].join("\n"),
      assetPlanIds: ids,
      intent,
    };
  }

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
  const nodeId = "storyboard:" + episode;
  const editor = `/editor/${encodeURIComponent(target.projectId)}?legacy=1`;
  if (intent.command === "storyboard" || intent.command === "edit_storyboard") {
    const { board, href } = await buildCreationStoryboard(
      userId,
      run,
      episode,
      intent.edit
    );
    if (intent.edit)
      return {
        text: `第 ${episode} 集第 ${intent.edit.shot} 镜的${intent.edit.field === "visual" ? "画面" : "台词"}已保存为新分镜版本。`,
        nodeId,
        href,
        intent: pending,
      };
    const segments = board.scenes.reduce(
      (count, scene) => count + scene.segments.length,
      0
    );
    const bound = new Set(
      board.scenes.flatMap(({ assetIds }) => assetIds ?? [])
    ).size;
    return {
      text: `第 ${episode} 集分镜已保存。共 ${board.scenes.length} 个场次、${segments} 个片段，${board.options.aspect}，已关联 ${bound} 项资产档案。`,
      nodeId,
      href,
      intent: pending,
    };
  }

  if (intent.command === "status" && episode !== undefined)
    return episodeProductionStatus(
      userId,
      target.projectId,
      run.writingWorkspaceId ?? result.screenplayId,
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
    run.writingWorkspaceId ?? result.screenplayId,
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
      ...(run.configId && { llmConfigId: run.configId }),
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
  if (!intent.budget && cost > 0)
    return {
      text: `第 ${episode} 集${exportAfterVideo ? "仍需补齐视频后才能合成整集，" : ""}预计最多 ${cost} 积分。回复“确认”即可开始。`,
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
  requestId: string
): Promise<CreationReceipt> {
  const timeline = await prisma.videoEditTimeline.findUnique({
    where: { projectId },
    select: { version: true },
  });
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
    requestId
  );
  const payload = (await response.json()) as {
    taskId?: string;
    error?: string;
    agentMissingClips?: boolean;
  };
  if (!response.ok || !payload.taskId)
    return {
      text: payload.error ?? "整集导出未提交。",
      exportAfterVideo: !timeline && payload.agentMissingClips,
    };
  return {
    text: `第 ${episode} 集整集导出已提交。`,
    nodeId: "export:" + episode,
    exportTaskId: payload.taskId,
  };
}
