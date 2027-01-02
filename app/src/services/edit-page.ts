import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { checkEdit, type EditPage, type FilmExport } from "@/lib/edit-page";
import { buildEpisodeTimeline } from "@/lib/episode-timeline";
import { normalizeGenerationParams } from "@/lib/generation-params-normalize";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { videoBoardHref } from "@/lib/video-page";
import {
  videoEditSceneState,
  type VideoEditTimelineData,
} from "@/lib/video-edit";
import {
  videoGenerationHref,
  videoWorkspaceModules,
} from "@/lib/video-workspaces";
import type { GenerationParams } from "@/types/project";
import { WritingHttpError } from "./screenplay/errors";
import { pickVideoBoardResult } from "./video-board-adoption";
import { listVideoBoardGenerations } from "./video-board-generation";
import { readVideoBoardWorkspace } from "./video-board-store";
import {
  readVideoEditWorkspace,
  updateVideoEditTimeline,
  videoEditTimelineData,
} from "./video-edit";

const isBoard = (projectId: string) =>
  projectId.startsWith(videoWorkspaceModules["video-generation"].prefix);

/** 视频页每一段拍到哪里。 */
async function boardTakes(userId: string, projectId: string) {
  const [board, { groups }] = await Promise.all([
    readVideoBoardWorkspace(userId, projectId),
    listVideoBoardGenerations(userId, projectId),
  ]);
  const { cards } = board.document;
  const { items } = buildEpisodeTimeline({
    cards,
    savedCards: cards,
    groups: groups.map((group) => ({
      cardId: group.cardId,
      cardVersion: group.cardVersion,
      status: group.status,
      results: group.results.map(({ id, status, videoUrl }) => ({
        id,
        status,
        videoUrl,
      })),
    })),
    submitting: [],
    unknown: [],
    chosen: {},
  });
  return { board, items };
}

/** 放进来过又去掉的，不再催着放。 */
async function adoptedBefore(
  userId: string,
  projectId: string,
  resultIds: string[]
) {
  if (!resultIds.length) return new Set<string>();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT clip->>'resultId' AS id
    FROM "VideoBoardAdoption" a, jsonb_array_elements(a.receipt->'clips') clip
    WHERE a."projectId" = ${projectId} AND a."userId" = ${userId}
      AND clip->>'resultId' = ANY(${resultIds}::text[])`;
  return new Set(rows.map(({ id }) => id));
}

async function takesState(
  userId: string,
  projectId: string,
  timeline: VideoEditTimelineData
) {
  const { board, items } = await boardTakes(userId, projectId);
  const clipOf = (cardId: string) =>
    timeline.clips.filter((clip) => clip.cardId === cardId);
  const waiting = items.filter(
    ({ card, result }) => result && !clipOf(card.id).length
  );
  const before = await adoptedBefore(
    userId,
    projectId,
    waiting.flatMap(({ candidates }) => candidates.map(({ id }) => id))
  );
  const wasIn = (item: (typeof items)[number]) =>
    item.candidates.some(({ id }) => before.has(id));
  return {
    board,
    items,
    ready: waiting.filter((item) => !wasIn(item)),
    removed: waiting.filter(wasIn),
    newer: items.flatMap((item) => {
      const clip = clipOf(item.card.id)[0];
      return clip &&
        item.result &&
        !item.candidates.some(({ id }) => id === clip.resultId)
        ? [{ item, clip, resultId: item.result.id }]
        : [];
    }),
  };
}

/** 文件已经不在的片段。拍出来的查结果还在不在，别的导出时再核对。 */
async function missingFiles(clips: VideoEditTimelineData["clips"]) {
  const ids = clips.flatMap(({ resultId }) => resultId ?? []);
  if (!ids.length) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "VideoBoardCandidate"
    WHERE id = ANY(${ids}::text[]) AND status = 'COMPLETED' AND "outputKey" IS NOT NULL`;
  const found = new Set(rows.map(({ id }) => id));
  return clips.flatMap(({ sceneId, resultId }) =>
    resultId && !found.has(resultId) ? [sceneId] : []
  );
}

/** 改了配乐、字幕样式这些也算改过，要重新导出。 */
export const filmSettingsHash = (params: unknown) =>
  stableHash(normalizeGenerationParams(params) ?? {});

const exportInput = z.object({
  videoEditVersion: z.number().optional(),
  settingsHash: z.string().optional(),
  quality: z.string().optional(),
});
const exportOutput = z
  .object({ progress: z.number().optional(), videoUrl: z.string().optional() })
  .nullish();

async function filmExports(
  projectId: string,
  version: number,
  settingsHash: string
): Promise<FilmExport[]> {
  const tasks = await prisma.generationTask.findMany({
    where: {
      projectId,
      type: "EXPORT",
      input: { path: ["videoEdit"], equals: true },
    },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      status: true,
      input: true,
      output: true,
      error: true,
      createdAt: true,
    },
  });
  return tasks.map((task) => {
    const input = exportInput.safeParse(task.input).data;
    const output = exportOutput.safeParse(task.output).data;
    return {
      id: task.id,
      status:
        task.status === "COMPLETED"
          ? "completed"
          : task.status === "FAILED"
            ? "failed"
            : "processing",
      progress: output?.progress ?? 0,
      ...(task.error && { error: task.error }),
      ...(output?.videoUrl && { videoUrl: output.videoUrl }),
      ...(input?.quality && { quality: input.quality }),
      createdAt: task.createdAt.toISOString(),
      current:
        input?.videoEditVersion === version &&
        (!input.settingsHash || input.settingsHash === settingsHash),
    };
  });
}

/** 剪辑页的情况。页面和创作 Agent 都读这一份。 */
export async function editPage(
  userId: string,
  projectId: string
): Promise<EditPage> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { generationParams: true, videoEditTimeline: true },
  });
  if (!project) throw new WritingHttpError("作品不存在", 404);
  const timeline = videoEditTimelineData(project.videoEditTimeline);
  const [board, scenes, missing, exports] = await Promise.all([
    isBoard(projectId) ? takesState(userId, projectId, timeline) : undefined,
    isBoard(projectId)
      ? []
      : prisma.scene.findMany({
          where: { projectId },
          orderBy: { order: "asc" },
          select: {
            id: true,
            order: true,
            description: true,
            videoUrl: true,
            videoStatus: true,
          },
        }),
    missingFiles(timeline.clips),
    filmExports(
      projectId,
      timeline.version,
      filmSettingsHash(project.generationParams)
    ),
  ]);
  const evidence = board?.board.episodeSource?.evidence;
  const work =
    evidence &&
    (await prisma.writingWorkspace.findFirst({
      where: { id: evidence.workspaceId, userId },
      select: { id: true, title: true },
    }));
  const available = scenes.filter(
    (scene) => videoEditSceneState(scene, timeline.clips).state === "available"
  );
  const number = (cardId?: string) =>
    (board?.items.findIndex(({ card }) => card.id === cardId) ?? -1) + 1;
  return {
    ...(work && { work: { ...work, episode: evidence!.episode } }),
    ...(board
      ? { shootHref: videoBoardHref(projectId) }
      : scenes.length && { shootHref: videoGenerationHref(projectId) }),
    planned: board?.items.length ?? scenes.length,
    shot:
      board?.items.filter(({ result, older }) => result || older.length)
        .length ?? scenes.filter(({ videoUrl }) => videoUrl).length,
    shooting:
      board?.items.filter(({ busy }) => busy).length ??
      scenes.filter(({ videoStatus }) => videoStatus === "PROCESSING").length,
    ready: board
      ? board.ready.map((item) => Number(item.number))
      : available.map(({ order }) => order),
    removed:
      board?.removed.map((item) => ({
        number: Number(item.number),
        resultId: item.result!.id,
      })) ?? [],
    newer:
      board?.newer.map(({ item, clip, resultId }) => ({
        clipId: clip.sceneId,
        number: Number(item.number),
        resultId,
      })) ?? [],
    numbers: Object.fromEntries(
      timeline.clips.flatMap(({ sceneId, cardId }) => {
        const at = number(cardId);
        return at ? [[sceneId, at]] : [];
      })
    ),
    checks: checkEdit({ clips: timeline.clips, missing }),
    exports,
  };
}

/** 把拍好、还没放进来过的都放进来。刚拍好的要先自动检查，再点一次就放。 */
export async function fillEdit(userId: string, projectId: string) {
  const { timeline, scenes } = await readVideoEditWorkspace(userId, projectId);
  const checking: number[] = [];
  const notes: string[] = [];
  let added = 0;
  if (isBoard(projectId)) {
    const { ready } = await takesState(userId, projectId, timeline);
    for (const { number, result } of ready) {
      const answer = await pickVideoBoardResult(userId, projectId, result!.id);
      if (answer.state === "checking") checking.push(Number(number));
      else {
        added++;
        if (answer.concern)
          notes.push(`第 ${Number(number)} 段：${answer.concern}`);
      }
    }
  } else
    for (const scene of scenes) {
      if (videoEditSceneState(scene, timeline.clips).state !== "available")
        continue;
      try {
        await updateVideoEditTimeline(userId, projectId, {
          action: "adopt",
          sceneId: scene.id,
          videoUrl: scene.videoUrl!,
        });
        added++;
      } catch (error) {
        if (!(error instanceof WritingHttpError)) throw error;
        // 一段放不进来，不影响后面的。
        notes.push(`第 ${scene.order} 段没放进来：${error.message}`);
      }
    }
  return { added, checking, notes };
}

/** 改整集的声音和样子。只动说到的那几项，别的设置留着。 */
export async function saveFilmStyle(
  userId: string,
  projectId: string,
  change: (current: GenerationParams) => Partial<GenerationParams>
) {
  await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<{ generationParams: unknown }[]>`
      SELECT "generationParams" FROM "Project"
      WHERE id = ${projectId} AND "userId" = ${userId} FOR UPDATE`;
    if (!row) throw new WritingHttpError("作品不存在", 404);
    const saved = (row.generationParams ?? {}) as Record<string, unknown>;
    const current = (normalizeGenerationParams(saved) ??
      {}) as GenerationParams;
    const asked = change(current);
    const next = normalizeGenerationParams(asked) ?? {};
    // 清空的项规整以后就没有了，要从存着的里面拿掉，不然去不掉。
    for (const key of Object.keys(asked))
      if (!Object.hasOwn(next, key)) delete saved[key];
    await tx.project.update({
      where: { id: projectId },
      data: {
        generationParams: { ...saved, ...next } as Prisma.InputJsonValue,
      },
    });
  });
}
