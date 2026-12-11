import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import {
  videoEditClipSchema,
  type VideoEditTimelineData,
} from "@/lib/video-edit";
import { privateDerivedFilePath } from "@/services/assets/derived-media";
import { WritingHttpError } from "@/services/screenplay/errors";
import { readVideoBoardResult } from "./video-board-generation";
import { videoEditTimelineData } from "./video-edit";
import { lockVideoBoard, requireVideoBoardProject } from "./video-board-store";
const execute = promisify(execFile);
export const videoBoardAdoptSchema = z
  .object({
    operationId: z.string().min(1).max(160),
    resultId: z.string().min(1).max(160),
    expectedTimelineVersion: z.number().int().nonnegative(),
    overlap: z.enum(["replace", "append"]).optional(),
  })
  .strict();
export async function adoptVideoBoardResult(
  userId: string,
  projectId: string,
  request: z.infer<typeof videoBoardAdoptSchema>
) {
  await requireVideoBoardProject(userId, projectId);
  const requestHash = assetHash(request);
  const prior = await prisma.$queryRaw<
    Array<{ requestHash: string; receipt: VideoEditTimelineData }>
  >`SELECT "requestHash",receipt FROM "VideoBoardAdoption" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
  if (prior[0]) {
    if (prior[0].requestHash !== requestHash)
      throw new WritingHttpError("采用操作内容不一致", 409);
    return prior[0].receipt;
  }
  const result = await readVideoBoardResult(userId, request.resultId);
  if (result.projectId !== projectId)
    throw new WritingHttpError("视频结果不属于当前作品", 403);
  const media = await privateDerivedFilePath(
    userId,
    result.outputKey!,
    result.contentHash!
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
      media.file,
    ],
    { timeout: 15_000 }
  );
  const probe = JSON.parse(stdout) as {
    format?: { duration: string };
    streams?: Array<{ codec_type: string; duration?: string }>;
  };
  const video = probe.streams?.find((s) => s.codec_type === "video");
  const duration = Math.round(
    (Number(video?.duration) || Number(probe.format?.duration)) * 1000
  );
  if (
    !video ||
    !Number.isFinite(duration) ||
    duration < 1 ||
    duration > 3_600_000
  )
    throw new WritingHttpError("视频时长或解码待核对", 422);
  await execute(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-threads",
      "1",
      "-i",
      media.file,
      "-map",
      "0:v:0",
      "-frames:v",
      "1",
      "-f",
      "null",
      "-",
    ],
    { timeout: 15_000 }
  );
  return prisma.$transaction(
    async (db) => {
      await lockVideoBoard(db, projectId);
      const owners = await db.$queryRaw<
        Array<{ id: string }>
      >`SELECT id FROM "Project" WHERE id=${projectId} AND "userId"=${userId} FOR UPDATE`;
      if (!owners.length) throw new WritingHttpError("作品不存在", 404);
      const replay = await db.$queryRaw<
        Array<{ requestHash: string; receipt: VideoEditTimelineData }>
      >`SELECT "requestHash",receipt FROM "VideoBoardAdoption" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
      if (replay[0]) {
        if (replay[0].requestHash !== requestHash)
          throw new WritingHttpError("采用操作内容不一致", 409);
        return replay[0].receipt;
      }
      await readVideoBoardResult(userId, result.id, db);
      const timeline = videoEditTimelineData(
        await db.videoEditTimeline.findUnique({ where: { projectId } })
      );
      if (timeline.version !== request.expectedTimelineVersion)
        throw new WritingHttpError(
          "剪辑已在其他页面更新，请重新读取后采用",
          409
        );
      const existing = timeline.clips.find((c) => c.resultId === result.id);
      if (existing) return timeline;
      const sourceIds = new Set(result.snapshot.card.sourceSceneIds);
      const overlaps = timeline.clips.filter((c) =>
        (c.sourceSceneIds ?? [c.sceneId]).some((id) => sourceIds.has(id))
      );
      if (overlaps.length && !request.overlap)
        return {
          conflict: true as const,
          error:
            "此结果覆盖已加入的来源镜头，请选择替换列出片段或作为独立片段加入",
          overlapClipIds: overlaps.map((c) => c.clipId ?? c.sceneId),
        };
      const remove = new Set(request.overlap === "replace" ? overlaps : []);
      const clips = timeline.clips
        .filter((c) => !remove.has(c))
        .map((c) => ({ ...c, clipId: c.clipId ?? `scene:${c.sceneId}` }));
      const clipId = `card:${result.id}`;
      const clip = videoEditClipSchema.parse({
        clipId,
        cardId: result.cardId,
        resultId: result.id,
        sourceSceneIds: [...sourceIds],
        inputVersion: result.snapshot.inputHash,
        sceneId: clipId,
        sourceOrder: clips.length + 1,
        sourceVersion: result.id,
        videoUrl: `/api/video-board-results/${result.id}/content`,
        imageUrl: null,
        audioUrl: null,
        sourceDurationMs: duration,
        startMs: 0,
        endMs: duration,
        speed: 1,
        dialogue: null,
        narration: null,
        hasEmbeddedAudio:
          probe.streams?.some((s) => s.codec_type === "audio") ?? false,
      });
      clips.push({ ...clip, clipId });
      if (clips.length > 500)
        throw new WritingHttpError("时间线最多容纳500个片段", 409);
      const receipt = { version: timeline.version + 1, clips };
      await db.videoEditTimeline.upsert({
        where: { projectId },
        create: { projectId, ...receipt },
        update: receipt,
      });
      await db.$executeRaw`INSERT INTO "VideoBoardAdoption" (id,"userId","projectId","operationId","requestHash",receipt) VALUES (${randomUUID()},${userId},${projectId},${request.operationId},${requestHash},${JSON.stringify(receipt)}::jsonb)`;
      return receipt;
    },
    { timeout: 30_000 }
  );
}
