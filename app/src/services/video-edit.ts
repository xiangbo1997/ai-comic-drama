import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { decrypt, encrypt } from "@/lib/encryption";
import { prisma } from "@/lib/prisma";
import {
  VIDEO_EDIT_TRIM_REQUIRED,
  isVideoEditSegment,
  videoEditClipSchema,
  videoEditClipsSchema,
  videoEditSpeechFits,
  type VideoEditAction,
  type VideoEditClip,
  type VideoEditSegmentCandidate,
  type VideoEditTimelineData,
  type VideoEditWorkspaceData,
} from "@/lib/video-edit";
import {
  assertAssetSceneOutputsCurrent,
  createAssetMediaDownloader,
  privateRenderId,
  snapshotAssetDownstream,
} from "@/services/assets/downstream";
import { WritingHttpError } from "@/services/screenplay/errors";

/** 撤销凭据：改之前的片段加密后交给页面，服务端不用另外存一份。 */
const UNDO_LIMIT = 48 * 1024;
const undoState = z.object({
  projectId: z.string(),
  /** 改完以后的样子。现在还是这样，才能退回去；连着撤销几步也对得上。 */
  after: z.string(),
  clips: videoEditClipsSchema,
});
const clipsHash = (clips: VideoEditClip[]) =>
  createHash("sha256")
    .update(JSON.stringify(videoEditClipsSchema.parse(clips)))
    .digest("hex");
function undoToken(
  projectId: string,
  after: VideoEditClip[],
  clips: VideoEditClip[]
) {
  const { encrypted, iv } = encrypt(
    gzipSync(
      JSON.stringify({ projectId, after: clipsHash(after), clips })
    ).toString("base64")
  );
  const token = `${iv}:${encrypted}`;
  return token.length <= UNDO_LIMIT ? token : undefined;
}
function readUndo(projectId: string, token: string) {
  const at = token.indexOf(":");
  try {
    const state = undoState.parse(
      JSON.parse(
        gunzipSync(
          Buffer.from(
            decrypt(token.slice(at + 1), token.slice(0, at)),
            "base64"
          )
        ).toString()
      )
    );
    if (state.projectId === projectId) return state;
  } catch {
    // 凭据不对时和过期一样处理。
  }
  throw new WritingHttpError("这一步已经不能撤销了。", 409);
}

const execute = promisify(execFile);
const emptyTimeline: VideoEditTimelineData = { version: 0, clips: [] };

export function videoEditTimelineData(
  row: { version: number; clips: unknown } | null
) {
  return row
    ? { version: row.version, clips: videoEditClipsSchema.parse(row.clips) }
    : emptyTimeline;
}

export async function readVideoEditWorkspace(
  userId: string,
  projectId: string,
  includeScenes = true
): Promise<VideoEditWorkspaceData> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: {
      id: true,
      title: true,
      aspectRatio: true,
      videoEditTimeline: true,
      scenes: includeScenes
        ? {
            orderBy: { order: "asc" },
            select: {
              id: true,
              order: true,
              description: true,
              videoUrl: true,
              videoStatus: true,
            },
          }
        : false,
    },
  });
  if (!project) throw new WritingHttpError("作品不存在", 404);
  const { videoEditTimeline, scenes, ...metadata } = project;
  return {
    project: metadata,
    ...(includeScenes && {
      segments: scenes?.length
        ? await readSegmentCandidates(userId, projectId, scenes)
        : [],
    }),
    scenes: scenes ?? [],
    timeline: videoEditTimelineData(videoEditTimeline),
  };
}

/** 同一组镜头生成多次时只列最新一次。来源镜头已被删除的片段不再提供。 */
async function readSegmentCandidates(
  userId: string,
  projectId: string,
  scenes: Array<{ id: string; order: number }>
): Promise<VideoEditSegmentCandidate[]> {
  const tasks = await prisma.generationTask.findMany({
    where: {
      projectId,
      type: "VIDEO_GENERATE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["userId"], equals: userId } },
        {
          input: {
            path: ["storyboardSegmentVideo", "anchorId"],
            string_starts_with: "",
          },
        },
      ],
    },
    orderBy: { completedAt: "desc" },
    take: 100,
    select: { id: true, input: true, output: true },
  });
  const orders = new Map(scenes.map(({ id, order }) => [id, order]));
  const seen = new Set<string>();
  return tasks
    .flatMap((task) => {
      const output = segmentResult.safeParse(task.output);
      const manifest = segmentManifest.safeParse(
        (task.input as { storyboardSegmentVideo?: unknown } | null)
          ?.storyboardSegmentVideo
      );
      if (!output.success || !manifest.success) return [];
      const { sceneIds } = manifest.data;
      const key = sceneIds.join("\n");
      if (seen.has(key) || sceneIds.some((id) => !orders.has(id))) return [];
      seen.add(key);
      return [
        {
          taskId: task.id,
          videoUrl: output.data.videoUrl,
          sceneIds,
          orders: sceneIds.map((id) => orders.get(id)!),
        },
      ];
    })
    .sort((left, right) => left.orders[0] - right.orders[0]);
}

async function probeVideo(
  userId: string,
  projectId: string,
  sceneId: string,
  url: string,
  kind: "video" | "segment-video" = "video"
) {
  const snapshot = await snapshotAssetDownstream(
    userId,
    projectId,
    { sceneId },
    [url]
  );
  const render = snapshot.parents.find((parent) => parent.url === url);
  if (render && (render.kind !== kind || render.sceneId !== sceneId))
    throw new WritingHttpError("视频素材与所选分镜不一致", 409);

  const directory = await mkdtemp(path.join(tmpdir(), "ai-comic-video-edit-"));
  try {
    const file = await createAssetMediaDownloader(userId, snapshot)(
      url,
      "clip.mp4",
      directory
    );
    const { stdout } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=codec_type,duration",
        "-of",
        "json",
        file,
      ],
      { timeout: 15_000, maxBuffer: 64 * 1024 }
    );
    const info = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type: string; duration?: string }>;
    };
    const video = info.streams?.find((stream) => stream.codec_type === "video");
    const durationMs = Math.round(
      (Number(video?.duration) || Number(info.format?.duration)) * 1_000
    );
    if (
      !video ||
      !Number.isFinite(durationMs) ||
      durationMs < 1 ||
      durationMs > 3_600_000
    )
      throw new Error("Invalid video stream or duration");
    await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-xerror",
        "-threads",
        "1",
        "-i",
        file,
        "-map",
        "0:v:0",
        "-frames:v",
        "1",
        "-f",
        "null",
        "-",
      ],
      { timeout: 15_000, maxBuffer: 64 * 1024 }
    );
    return {
      durationMs,
      version: render?.id ?? createHash("sha256").update(url).digest("hex"),
      hasEmbeddedAudio:
        info.streams?.some((stream) => stream.codec_type === "audio") ?? false,
    };
  } catch {
    throw new WritingHttpError(
      "分镜视频待核对，当前无法读取或解码。请回到分镜画布检查后重试。",
      422
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const segmentManifest = z.object({
  sceneIds: z.array(z.string().min(1).max(128)).min(2).max(150),
});
const segmentResult = z.object({
  videoUrl: z.string().startsWith("/api/asset-renders/"),
});

async function segmentEditSource(
  userId: string,
  projectId: string,
  taskId: string,
  db: Prisma.TransactionClient
) {
  const task = await db.generationTask.findFirst({
    where: {
      id: taskId,
      projectId,
      type: "VIDEO_GENERATE",
      status: "COMPLETED",
      input: { path: ["userId"], equals: userId },
    },
    select: { output: true },
  });
  const output = segmentResult.safeParse(task?.output);
  if (!output.success)
    throw new WritingHttpError("该段视频尚未生成完成或不属于当前作品", 404);
  const videoUrl = output.data.videoUrl;
  const render = await db.libraryAssetRender.findFirst({
    where: {
      id: privateRenderId(videoUrl) ?? "",
      userId,
      kind: "segment-video",
      jobId: taskId,
    },
    select: { id: true, sceneId: true, inputManifest: true },
  });
  const manifest = segmentManifest.safeParse(render?.inputManifest);
  if (
    !render ||
    !manifest.success ||
    manifest.data.sceneIds[0] !== render.sceneId
  )
    throw new WritingHttpError("该段视频的来源镜头待核对", 409);
  const { sceneIds } = manifest.data;
  const scenes = await db.scene.findMany({
    where: { projectId, id: { in: sceneIds } },
    select: { id: true, order: true },
  });
  const first = scenes.find(({ id }) => id === render.sceneId);
  if (!first || scenes.length !== sceneIds.length)
    throw new WritingHttpError("该段的来源镜头已变化，请重新核对", 409);
  return {
    renderId: render.id,
    anchorId: first.id,
    sourceOrder: first.order,
    sceneIds,
    videoUrl,
  };
}

async function assertSpeechFits(
  userId: string,
  projectId: string,
  clip: VideoEditClip
) {
  if (!clip.speechStartMs) return;
  if (!clip.audioUrl || !videoEditSpeechFits(clip))
    throw new WritingHttpError("对白起点须在有配音的片段内", 422);
  const snapshot = await snapshotAssetDownstream(
    userId,
    projectId,
    { sceneId: clip.sceneId },
    [clip.audioUrl]
  );
  const directory = await mkdtemp(
    path.join(tmpdir(), "ai-comic-video-edit-audio-")
  );
  let seconds: number;
  try {
    const input = await createAssetMediaDownloader(userId, snapshot)(
      clip.audioUrl,
      "voice.mp3",
      directory
    );
    const result = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=codec_type,duration:format=duration",
        "-of",
        "json",
        input,
      ],
      { timeout: 15_000, maxBuffer: 64 * 1024 }
    );
    const info = JSON.parse(result.stdout) as {
      streams?: Array<{ codec_type?: string; duration?: string }>;
      format?: { duration?: string };
    };
    const audio = info.streams?.[0];
    seconds =
      audio?.codec_type === "audio"
        ? Number(audio.duration) || Number(info.format?.duration)
        : NaN;
  } catch {
    throw new WritingHttpError("无法确认配音时长，请核对音频后再保存", 422);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  if (!Number.isFinite(seconds) || seconds <= 0)
    throw new WritingHttpError("无法确认配音时长，请核对音频后再保存", 422);
  if (!videoEditSpeechFits(clip, seconds * 1000))
    throw new WritingHttpError(
      "对白超出片段末尾，请将对白起点提前或延长片段",
      422
    );
}

export async function updateVideoEditTimeline(
  userId: string,
  projectId: string,
  action: VideoEditAction
) {
  let target: VideoEditClip | undefined;
  const undo =
    action.action === "undo" ? readUndo(projectId, action.token) : undefined;
  if (action.action === "adopt-segment") {
    const workspace = await readVideoEditWorkspace(userId, projectId);
    const source = await segmentEditSource(
      userId,
      projectId,
      action.taskId,
      prisma
    );
    if (
      workspace.timeline.clips.some(
        ({ videoUrl }) => videoUrl === source.videoUrl
      )
    )
      return workspace.timeline;
    const media = await probeVideo(
      userId,
      projectId,
      source.anchorId,
      source.videoUrl,
      "segment-video"
    );
    const id = `segment:${source.renderId}`;
    target = videoEditClipSchema.parse({
      clipId: id,
      sceneId: id,
      sourceSceneIds: source.sceneIds,
      sourceOrder: source.sourceOrder,
      sourceVersion: source.renderId,
      videoUrl: source.videoUrl,
      imageUrl: null,
      audioUrl: null,
      sourceDurationMs: media.durationMs,
      startMs: 0,
      endMs: media.durationMs,
      speed: 1,
      dialogue: null,
      narration: null,
      hasEmbeddedAudio: media.hasEmbeddedAudio,
    });
  }
  if (action.action === "edit") {
    const { timeline } = await readVideoEditWorkspace(userId, projectId);
    const clip = timeline.clips.find(
      ({ sceneId }) => sceneId === action.sceneId
    );
    if (clip && timeline.version === action.expectedVersion)
      await assertSpeechFits(userId, projectId, {
        ...clip,
        startMs: action.startMs,
        endMs: action.endMs,
        speed: action.speed,
        speechStartMs: action.speechStartMs ?? clip.speechStartMs,
      });
  }
  if (action.action === "adopt" || action.action === "replace") {
    const workspace = await readVideoEditWorkspace(userId, projectId);
    const pinned = workspace.timeline.clips.find(
      (clip) => clip.sceneId === action.sceneId
    );
    if (pinned?.videoUrl === action.videoUrl) return workspace.timeline;
    if (pinned && action.action === "adopt")
      throw new WritingHttpError(
        "此分镜已加入，请在视频编辑中选择替换版本",
        409
      );
    const scene = await prisma.scene.findFirst({
      where: {
        id: action.sceneId,
        projectId,
        videoUrl: action.videoUrl,
        videoStatus: "COMPLETED",
      },
    });
    if (!scene?.videoUrl)
      throw new WritingHttpError(
        "此分镜视频版本已变更或尚未生成完成，请刷新后重试",
        409
      );
    await assertAssetSceneOutputsCurrent(userId, projectId, [scene], "full");
    const media = await probeVideo(userId, projectId, scene.id, scene.videoUrl);
    const oldFullRange =
      pinned?.startMs === 0 && pinned.endMs === pinned.sourceDurationMs;
    const shorter =
      !!pinned && !oldFullRange && pinned.endMs > media.durationMs;
    if (shorter && pinned.startMs >= media.durationMs)
      throw new WritingHttpError(
        "新版本比现有裁剪起点还短，请先调整当前裁剪",
        422
      );
    if (shorter && !(action.action === "replace" && action.allowTrim))
      throw Object.assign(
        new WritingHttpError(
          `新版本只有 ${(media.durationMs / 1000).toFixed(2)} 秒，替换后裁剪终点会从 ${(pinned.endMs / 1000).toFixed(2)} 秒改到视频末尾`,
          409
        ),
        { code: VIDEO_EDIT_TRIM_REQUIRED }
      );
    target = videoEditClipSchema.parse({
      sceneId: scene.id,
      sourceOrder: scene.order,
      sourceVersion: media.version,
      videoUrl: scene.videoUrl,
      imageUrl: scene.imageUrl,
      audioUrl: scene.audioUrl,
      sourceDurationMs: media.durationMs,
      startMs: pinned?.startMs ?? 0,
      endMs:
        pinned && !oldFullRange && !shorter ? pinned.endMs : media.durationMs,
      speed: pinned?.speed ?? 1,
      ...(pinned?.speechStartMs !== undefined && {
        speechStartMs: pinned.speechStartMs,
      }),
      ...(pinned?.filter !== undefined && { filter: pinned.filter }),
      ...(pinned?.subtitleText !== undefined && {
        subtitleText: pinned.subtitleText,
      }),
      ...(pinned?.clipId && { clipId: pinned.clipId }),
      ...(pinned?.outgoingTransition && {
        outgoingTransition: pinned.outgoingTransition,
      }),
      dialogue: scene.dialogue,
      narration: scene.narration,
      hasEmbeddedAudio: media.hasEmbeddedAudio,
    });
    await assertSpeechFits(userId, projectId, target);
  }

  return prisma.$transaction(async (tx) => {
    const owners = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Project" WHERE id = ${projectId} AND "userId" = ${userId} FOR UPDATE
    `;
    if (!owners.length) throw new WritingHttpError("作品不存在", 404);
    const state = videoEditTimelineData(
      await tx.videoEditTimeline.findUnique({ where: { projectId } })
    );
    const clips = [...state.clips];
    const currentIndex =
      "sceneId" in action
        ? clips.findIndex((clip) => clip.sceneId === action.sceneId)
        : -1;
    const current = clips[currentIndex];
    if (target && current?.videoUrl === target.videoUrl) return state;
    if (
      action.action === "duplicate" &&
      clips.some((clip) => clip.sceneId === `copy:${action.copyId}`)
    )
      return state;
    if ("expectedVersion" in action && action.expectedVersion !== state.version)
      throw new WritingHttpError("剪辑已在其他页面更新，请重新读取后保存", 409);
    if (target && action.action === "adopt-segment") {
      if (clips.some(({ videoUrl }) => videoUrl === target?.videoUrl))
        return state;
      const source = await segmentEditSource(
        userId,
        projectId,
        action.taskId,
        tx
      );
      if (source.videoUrl !== target.videoUrl)
        throw new WritingHttpError("核对期间视频版本已变化，请刷新后重试", 409);
      target.sourceOrder = source.sourceOrder;
      target.sourceSceneIds = source.sceneIds;
    } else if (target) {
      const matchingScenes = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Scene"
        WHERE id = ${target.sceneId} AND "projectId" = ${projectId}
          AND "videoUrl" = ${target.videoUrl} AND "videoStatus" = 'COMPLETED'
        FOR UPDATE
      `;
      if (!matchingScenes.length)
        throw new WritingHttpError(
          "核对期间分镜视频版本已变更，请刷新后重试",
          409
        );
      // 解码期间资产绑定或上一镜可能更新，采用前用事务内版本复核。
      await assertAssetSceneOutputsCurrent(
        userId,
        projectId,
        [
          {
            id: target.sceneId,
            imageUrl: target.imageUrl,
            videoUrl: target.videoUrl,
          },
        ],
        "full",
        tx
      );
    }

    if (undo) {
      if (undo.after !== clipsHash(state.clips))
        throw new WritingHttpError("后来又改过，这一步不能撤销了。", 409);
      clips.splice(0, clips.length, ...undo.clips);
    } else if (action.action === "transitions") {
      if (action.transitions.length !== clips.length - 1)
        throw new WritingHttpError("请重新读取时间线后设置转场", 409);
      for (const [index, transition] of action.transitions.entries()) {
        clips[index] = {
          ...clips[index],
          outgoingTransition: {
            nextSceneId: clips[index + 1].sceneId,
            transition,
          },
        };
      }
    } else if (
      (action.action === "adopt" || action.action === "adopt-segment") &&
      target
    ) {
      if (current)
        throw new WritingHttpError(
          "此分镜已加入，请在视频编辑中选择替换版本",
          409
        );
      const chosen = new Set(target.sourceSceneIds ?? [target.sceneId]);
      if (
        clips.some(
          (clip) =>
            (action.action === "adopt-segment" || isVideoEditSegment(clip)) &&
            (clip.sourceSceneIds ?? [clip.sceneId]).some((id) => chosen.has(id))
        )
      )
        throw new WritingHttpError(
          "时间线已有该范围的镜头。请先在视频编辑中处理重复片段",
          409
        );
      const sourceOrder = target.sourceOrder;
      const firstLaterClip = clips.findIndex(
        (clip) => clip.sourceOrder > sourceOrder
      );
      clips.splice(
        firstLaterClip < 0 ? clips.length : firstLaterClip,
        0,
        target
      );
    } else {
      if (!current) throw new WritingHttpError("此分镜尚未加入视频编辑", 404);
      if (action.action === "replace" && target) clips[currentIndex] = target;
      if (action.action === "duplicate") {
        const copyId = `copy:${action.copyId}`;
        // 原片段到下一段的转场由副本接上，原片段与副本之间直接切换。
        clips.splice(currentIndex + 1, 0, {
          ...current,
          clipId: copyId,
          sceneId: copyId,
          ...(!current.importedMedia && {
            sourceSceneIds: current.sourceSceneIds ?? [current.sceneId],
          }),
        });
      }
      if (action.action === "remove") clips.splice(currentIndex, 1);
      if (action.action === "move") {
        const destination =
          currentIndex + (action.direction === "earlier" ? -1 : 1);
        if (destination < 0 || destination >= clips.length) return state;
        clips.splice(currentIndex, 1);
        clips.splice(destination, 0, current);
      }
      if (action.action === "place") {
        const destination = Math.min(action.position, clips.length) - 1;
        if (destination === currentIndex) return state;
        clips.splice(currentIndex, 1);
        clips.splice(destination, 0, current);
      }
      if (action.action === "edit") {
        if (
          action.startMs >= action.endMs ||
          action.endMs > current.sourceDurationMs
        )
          throw new WritingHttpError(
            "裁剪终点须晚于起点，并位于原片范围内",
            422
          );
        const { subtitleText, ...rest } = current;
        const nextSubtitle =
          action.subtitleText === undefined
            ? subtitleText
            : (action.subtitleText ?? undefined);
        clips[currentIndex] = {
          ...rest,
          ...(nextSubtitle !== undefined && { subtitleText: nextSubtitle }),
          startMs: action.startMs,
          endMs: action.endMs,
          speed: action.speed,
          ...(action.speechStartMs !== undefined && {
            speechStartMs: action.speechStartMs,
          }),
          ...(action.filter !== undefined && { filter: action.filter }),
        };
      }
    }
    const version = state.version + 1;
    if (clips.length > 500)
      throw new WritingHttpError("时间线最多可加入 500 个分镜片段", 409);
    await tx.videoEditTimeline.upsert({
      where: { projectId },
      create: { projectId, version, clips },
      update: { version, clips },
    });
    const token = undoToken(projectId, clips, state.clips);
    return { version, clips, ...(token && { undo: token }) };
  });
}
