import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";
import { findClipFrame, isClipFrame } from "@/lib/clip-frame";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
import { videoEditClipSchema, type VideoEditClip } from "@/lib/video-edit";
import {
  privateDerivedFilePath,
  savePrivateDerivedFile,
} from "@/services/assets/derived-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import { downloadFile } from "@/services/video-synthesis/ffmpeg-run";
import { readVideoEditWorkspace, videoEditTimelineData } from "./video-edit";

const execute = promisify(execFile);
const maxBytes = 200 * 1024 * 1024;

async function* boundedVideo(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes)
        throw new WritingHttpError("视频文件不能超过 200 MB", 413);
      yield value;
    }
    if (!size) throw new WritingHttpError("请选择有内容的视频文件", 422);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function inspectClip(file: string, demuxer: string) {
  const input = ["-v", "error", "-protocol_whitelist", "file", "-f", demuxer];
  const limits = { timeout: 15_000, maxBuffer: 64 * 1024 };
  try {
    const probe = await execute(
      "ffprobe",
      [
        ...input,
        "-show_entries",
        "format=duration:stream=codec_type,duration",
        "-of",
        "json",
        file,
      ],
      limits
    );
    const info = JSON.parse(probe.stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type: string; duration?: string }>;
    };
    const video = info.streams?.find(
      ({ codec_type }) => codec_type === "video"
    );
    const durationMs = Math.round(
      (Number(video?.duration) || Number(info.format?.duration)) * 1000
    );
    if (
      !video ||
      !Number.isFinite(durationMs) ||
      durationMs < 1 ||
      durationMs > 3_600_000
    )
      throw new Error("Invalid video duration");
    await execute(
      "ffmpeg",
      [
        ...input,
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
      limits
    );
    return {
      durationMs,
      hasEmbeddedAudio:
        info.streams?.some(({ codec_type }) => codec_type === "audio") ?? false,
    };
  } catch {
    throw new WritingHttpError(
      "无法解码视频，请重新导出为 MP4 或 WebM 后再导入。",
      422
    );
  }
}

export async function importVideoEditClip(
  userId: string,
  projectId: string,
  operationId: string,
  fileName: string,
  request: Request
) {
  if (!/^[a-f0-9-]{36}$/i.test(operationId))
    throw new WritingHttpError("导入操作标识无效");
  const ext = path.extname(fileName).toLowerCase();
  if (ext !== ".mp4" && ext !== ".webm")
    throw new WritingHttpError("请选择 MP4 或 WebM 文件", 422);
  if (Number(request.headers.get("content-length")) > maxBytes)
    throw new WritingHttpError("视频文件不能超过 200 MB", 413);
  if (!request.body) throw new WritingHttpError("请选择要导入的视频文件");

  const id = `file:${operationId}`;
  const workspace = await readVideoEditWorkspace(userId, projectId, false);
  if (workspace.timeline.clips.some((clip) => clip.sceneId === id))
    return { timeline: workspace.timeline, clipId: id };
  if (workspace.timeline.clips.length >= 500)
    throw new WritingHttpError("时间线最多可加入 500 个片段", 409);

  const directory = await mkdtemp(
    path.join(tmpdir(), "ai-comic-video-import-")
  );
  const mimeType = ext === ".mp4" ? "video/mp4" : "video/webm";
  try {
    const file = path.join(directory, `clip${ext}`);
    await pipeline(
      Readable.from(boundedVideo(request.body)),
      createWriteStream(file)
    );
    const { durationMs, hasEmbeddedAudio } = await runWithGenerationSlot(
      `video-edit-import:${operationId}`,
      () => inspectClip(file, ext === ".mp4" ? "mov" : "matroska")
    );
    const media = await savePrivateDerivedFile(userId, file, mimeType).catch(
      () => {
        throw new WritingHttpError(
          "文件内容与视频格式不符或无法存储，请核对后重试。",
          422
        );
      }
    );
    return await prisma.$transaction(async (tx) => {
      const owners = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "Project" WHERE id = ${projectId} AND "userId" = ${userId} FOR UPDATE
      `;
      if (!owners.length) throw new WritingHttpError("作品不存在", 404);
      const state = videoEditTimelineData(
        await tx.videoEditTimeline.findUnique({ where: { projectId } })
      );
      if (state.clips.some((clip) => clip.sceneId === id))
        return { timeline: state, clipId: id };
      if (state.clips.length >= 500)
        throw new WritingHttpError("时间线最多可加入 500 个片段", 409);
      const clip = videoEditClipSchema.parse({
        sceneId: id,
        sourceOrder:
          Math.max(0, ...state.clips.map((item) => item.sourceOrder)) + 1,
        sourceVersion: media.contentHash,
        videoUrl: `/api/projects/${encodeURIComponent(projectId)}/video-edit/media/${encodeURIComponent(operationId)}`,
        importedMedia: {
          name: path
            .basename(fileName)
            .replace(/[\r\n]/g, " ")
            .slice(0, 160),
          objectKey: media.objectKey,
          contentHash: media.contentHash,
          mimeType,
        },
        imageUrl: null,
        audioUrl: null,
        sourceDurationMs: durationMs,
        startMs: 0,
        endMs: durationMs,
        speed: 1,
        dialogue: null,
        narration: null,
        hasEmbeddedAudio,
      });
      const timeline = {
        version: state.version + 1,
        clips: [...state.clips, clip],
      };
      await tx.videoEditTimeline.upsert({
        where: { projectId },
        create: { projectId, ...timeline },
        update: timeline,
      });
      return { timeline, clipId: id };
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function createVideoEditDownloader(
  userId: string,
  clips: VideoEditClip[],
  fallback: typeof downloadFile
): typeof downloadFile {
  const download: typeof downloadFile = async (url, filename, directory) => {
    if (isClipFrame(url)) {
      const frame = findClipFrame(url, clips);
      if (!frame) throw new WritingHttpError("取画面的片段已不在剪辑里", 409);
      const video = await download(
        frame.clip.videoUrl,
        `frame-source-${filename}.mp4`,
        directory
      );
      const image = path.join(directory, filename);
      try {
        await execute(
          "ffmpeg",
          [
            "-v",
            "error",
            "-ss",
            (frame.atMs / 1_000).toFixed(3),
            "-i",
            video,
            "-frames:v",
            "1",
            "-q:v",
            "2",
            "-f",
            "mjpeg",
            "-y",
            image,
          ],
          { timeout: 30_000, maxBuffer: 64 * 1024 }
        );
      } finally {
        await rm(video, { force: true });
      }
      return image;
    }
    const media = clips.find((clip) => clip.videoUrl === url)?.importedMedia;
    if (!media) return fallback(url, filename, directory);
    const output = path.resolve(directory, filename);
    if (path.dirname(output) !== path.resolve(directory))
      throw new WritingHttpError("导出素材路径不合法");
    const { file } = await privateDerivedFilePath(
      userId,
      media.objectKey,
      media.contentHash
    );
    await mkdir(directory, { recursive: true });
    await copyFile(file, output);
    return output;
  };
  return download;
}
