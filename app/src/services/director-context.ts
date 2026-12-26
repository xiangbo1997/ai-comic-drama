import { z } from "zod";
import { prisma } from "@/lib/prisma";
import type { CreationRun } from "@/lib/creation-agent";
import type { CreationReceipt } from "@/lib/creation-conversation";
import { latestAssistantExecution } from "./assistant-execution/store";
import { readWritingWorkspace } from "./screenplay/store";
import { orchestrate, type DirectorFacts } from "./director-pipeline";
import { inspectDirectorBoard } from "./director-board";

const links = z.object({
  writingSource: z
    .object({
      workspaceId: z.string(),
      unitKey: z.string(),
      dependenciesHash: z.string().optional(),
      revisionId: z.string().optional(),
      contentHash: z.string().optional(),
    })
    .optional(),
  screenplayId: z.string().optional(),
  assetIds: z.array(z.string()).optional(),
});

const exportReceipt = z.object({
  videoUrl: z.string().min(1).optional(),
  size: z.number().positive().optional(),
  progress: z.number().min(0).max(100).optional(),
  verification: z
    .object({
      scope: z.literal("encoded_file_technical"),
      technicalStatus: z.enum(["passed", "failed", "unknown"]),
      contentHash: z.string().nullable(),
      observed: z.object({
        width: z.number().nullable(),
        height: z.number().nullable(),
        hasAudio: z.boolean().nullable(),
        durationSec: z.number().nullable(),
      }),
    })
    .nullish(),
});
function deliveryFacts(row: { id: string; status: string; output: unknown }) {
  const data = exportReceipt.safeParse(row.output).data;
  const check = data?.verification;
  const observed = check?.observed;
  return {
    id: row.id,
    status: row.status,
    hasFile: !!data?.videoUrl && !!data.size,
    technical: check?.technicalStatus,
    contentHash: check?.contentHash ?? undefined,
    progress: data?.progress,
    observed: observed
      ? [
          observed.width && observed.height
            ? observed.width + "×" + observed.height
            : "画幅待核",
          observed.durationSec ? observed.durationSec + " 秒" : "时长待核",
          observed.hasAudio === true
            ? "存在音轨"
            : observed.hasAudio === false
              ? "未发现音轨"
              : "音轨待核",
        ].join(" · ")
      : undefined,
  };
}

async function readReferences(
  userId: string,
  projectId: string | undefined,
  assetIds: string[]
) {
  if (!projectId && !assetIds.length) return [];
  const assets = await prisma.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      OR: [
        { id: { in: assetIds } },
        ...(projectId
          ? [{ projectId }, { instances: { some: { projectId, userId } } }]
          : []),
      ],
    },
    select: {
      id: true,
      name: true,
      currentRevisionId: true,
      instances: {
        where: { userId, projectId: projectId ?? "" },
        select: { revisionId: true },
      },
      plans: {
        where: { userId, status: "UNKNOWN" },
        take: 1,
        select: { id: true },
      },
    },
    orderBy: { id: "asc" },
    take: 61,
  });
  if (!assets.length) return [];
  const variants = await prisma.libraryAssetVariant.findMany({
    where: {
      userId,
      role: "base",
      revisionId: { in: assets.map((a) => a.currentRevisionId) },
    },
    select: {
      id: true,
      assetId: true,
      revisionId: true,
      selectedMediaId: true,
    },
  });
  const selected = await prisma.libraryAssetMedia.findMany({
    where: {
      userId,
      id: {
        in: variants.flatMap((v) =>
          v.selectedMediaId ? [v.selectedMediaId] : []
        ),
      },
    },
    select: {
      id: true,
      variantId: true,
      technicalStatus: true,
      contentHash: true,
      reviews: {
        where: { userId, status: "approved", revokedAt: null },
        select: { contentHash: true },
      },
    },
  });
  return assets.map((a) => {
    const v = variants.find(
      (v) => v.assetId === a.id && v.revisionId === a.currentRevisionId
    );
    const media = selected.find(
      (m) => m.id === v?.selectedMediaId && m.variantId === v.id
    );
    return {
      id: a.id,
      name: a.name,
      revisionId: a.currentRevisionId,
      selected: !!media,
      approved:
        media?.technicalStatus === "valid" &&
        media.reviews.some((r) => r.contentHash === media.contentHash),
      unknown: !!a.plans.length,
      outdated: a.instances.some((i) => i.revisionId !== a.currentRevisionId),
    };
  });
}

// thread、run、series 均由服务端按用户归属解析，模型和浏览器不能提交资源 ID 列表。
export interface DirectorTarget {
  focus?: DirectorFacts["focus"];
  projectId?: string;
  seriesId?: string;
  thread?: string;
  run?: CreationRun;
  series?: CreationReceipt["series"];
  episode?: number;
  message?: string;
  workspaceId?: string;
}
export async function directorContext(userId: string, target: DirectorTarget) {
  const { run, thread } = target;
  const seriesId = target.seriesId ?? run?.result?.seriesId;
  const series = seriesId
    ? await prisma.series.findFirst({
        where: { id: seriesId, userId },
        select: {
          id: true,
          title: true,
          style: true,
          aspectRatio: true,
          storyBible: true,
          worldview: true,
          updatedAt: true,
          projects: {
            where: { userId },
            select: { id: true, episodeNumber: true },
            orderBy: { episodeNumber: "asc" },
            take: 101,
          },
        },
      })
    : null;
  if (seriesId && !series) return null;
  const episode =
    target.episode ?? (run?.brief.episodeCount === 1 ? 1 : undefined);
  const matches = episode
    ? series?.projects.filter((p) => p.episodeNumber === episode)
    : [];
  const projectId =
    target.projectId ??
    (episode
      ? (target.series?.episodes.find((e) => e.episode === episode)
          ?.projectId ??
        run?.result?.episodes[episode - 1]?.projectId ??
        (matches?.length === 1 ? matches[0].id : undefined))
      : undefined);
  if (episode && run && episode > run.brief.episodeCount) return null;
  if (episode && series && !projectId && !run) return null;
  const p = projectId
    ? await prisma.project.findFirst({
        where: {
          userId,
          id: projectId,
          ...(!thread && { seriesId: seriesId ?? null }),
        },
        select: {
          id: true,
          title: true,
          style: true,
          aspectRatio: true,
          inputText: true,
          generationParams: true,
          episodeNumber: true,
          seriesId: true,
          _count: { select: { scenes: true } },
          scenes: {
            orderBy: { order: "asc" },
            take: 120,
            select: {
              id: true,
              order: true,
              locationKey: true,
              screenSide: true,
              duration: true,
              dialogue: true,
              narration: true,
              shotType: true,
              cameraMovement: true,
              videoUrl: true,
              videoStatus: true,
            },
          },
        },
      })
    : null;
  if (projectId && !p) return null;
  if (target.projectId && target.episode && p?.episodeNumber !== target.episode)
    return null;
  const scope = thread
    ? "thread"
    : p
      ? "project"
      : series
        ? "series"
        : "workspace";
  const scopeId = thread ?? p?.id ?? series?.id ?? target.workspaceId;
  if (!scopeId) return null;
  const params = links.safeParse(p?.generationParams).data;
  const source = params?.writingSource;
  const workspaceId =
    target.workspaceId ??
    run?.writingWorkspaceId ??
    run?.result?.screenplayId ??
    source?.workspaceId ??
    params?.screenplayId ??
    (p
      ? (
          await prisma.writingWorkspace.findFirst({
            where: {
              userId,
              operationId: "project-writing-" + p.id,
              deletedAt: null,
            },
            select: { id: true },
          })
        )?.id
      : undefined);
  const memoryKey = series
    ? "series:" + series.id
    : p
      ? "project:" + p.id
      : undefined;
  const [writing, memory, assets, exec, delivery] = await Promise.all([
    workspaceId ? readWritingWorkspace(userId, workspaceId) : undefined,
    memoryKey
      ? prisma.assistantThread.findFirst({
          where: { userId, scopeKey: memoryKey },
          select: { id: true, memoryContent: true, memoryVersion: true },
        })
      : null,
    readReferences(
      userId,
      p?.id,
      run?.result?.assetIds ?? params?.assetIds ?? []
    ),
    p ? latestAssistantExecution(userId, p.id) : null,
    p
      ? prisma.generationTask.findFirst({
          where: { projectId: p.id, type: "EXPORT" },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true, output: true },
        })
      : null,
  ]);
  const number =
    episode ??
    p?.episodeNumber ??
    writing?.units.find((u) => u.key === source?.unitKey)?.order ??
    (writing?.units.length === 1 ? writing.units[0].order : undefined);
  const unitKey =
    source?.unitKey ?? writing?.units.find((u) => u.order === number)?.key;
  if (
    target.episode &&
    writing &&
    !writing.units.some(
      (u) => u.order === target.episode && u.key === unitKey
    ) &&
    !run
  )
    return null;
  const script = writing?.artifacts.find(
    (a) => a.kind === "script" && a.unitKey === unitKey
  );
  const board = script?.revisionId
    ? await prisma.timedStoryboardRevision.findFirst({
        where: { userId, scope: "standalone:script-" + script.revisionId },
        orderBy: { version: "desc" },
        select: { id: true, version: true, document: true },
      })
    : null;
  const original =
    !board &&
    script?.revisionNumber === 1 &&
    script.text === p?.inputText &&
    run?.result?.storyboardId === "standalone:" + run?.id
      ? await prisma.timedStoryboardRevision.findFirst({
          where: { userId, scope: run.result.storyboardId },
          orderBy: { version: "desc" },
          select: { id: true, version: true, document: true },
        })
      : null;
  const currentBoard = board ?? original;
  const facts: DirectorFacts = {
    focus: target.focus,
    scope,
    scopeId,
    projectId: p?.id,
    message: target.message ?? "",
    title:
      p?.title ??
      series?.title ??
      run?.brief.title ??
      writing?.title ??
      "新创作",
    seriesId,
    seriesVersion: series?.updatedAt.toISOString(),
    bible: series?.storyBible,
    worldview: series?.worldview ?? undefined,
    episode: number,
    episodes: run
      ? Array.from({ length: run.brief.episodeCount }, (_, i) => i + 1)
      : target.projectId
        ? []
        : series
          ? [
              ...new Set(
                series.projects.flatMap((p) =>
                  p.episodeNumber ? [p.episodeNumber] : []
                )
              ),
            ]
          : (writing?.units.map((u) => u.order) ?? []),
    run,
    series: target.series,
    writing,
    unitKey,
    sourceRevision: source?.revisionId,
    sourceHash: source?.contentHash,
    sourceDependencies: source?.dependenciesHash,
    inputText: p?.inputText ?? undefined,
    style: p?.style ?? series?.style ?? run?.brief.style,
    aspect:
      p?.aspectRatio ??
      series?.aspectRatio ??
      run?.brief.aspectRatio ??
      writing?.settings.aspectRatio,
    requirements: writing?.settings.requirements ?? run?.brief.requirements,
    memory: memory
      ? {
          content: memory.memoryContent,
          version: memory.memoryVersion,
          id: memory.id,
        }
      : undefined,
    scenes: p?.scenes,
    sceneCount: p?._count.scenes,
    assets: assets.slice(0, 60),
    delivery: delivery ? deliveryFacts(delivery) : undefined,
    truncated:
      assets.length > 60 ||
      (p?._count.scenes ?? 0) > 120 ||
      (series?.projects.length ?? 0) > 100,
    board:
      currentBoard && writing && unitKey
        ? inspectDirectorBoard(currentBoard, writing, unitKey, !!original)
        : undefined,
    execution: exec
      ? {
          id: exec.id,
          status: exec.status,
          unknown:
            exec.steps.some((s) => s.status === "unknown") ||
            exec.requiresAttention,
          blocked: exec.plan.blockers,
          credits: exec.budget.limit,
          estimated: exec.plan.estimatedCredits,
          spent: exec.budget.spent,
          reserved: exec.budget.reserved,
          version: exec.version,
          steps: exec.steps.map(({ kind, status, label, taskId }) => ({
            kind,
            status,
            label,
            taskId,
          })),
          models: [exec.plan.models.image, exec.plan.models.video]
            .filter(Boolean)
            .join(" / "),
        }
      : undefined,
  };
  return { report: orchestrate(facts), writing, unitKey };
}
