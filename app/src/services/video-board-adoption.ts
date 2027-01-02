import { directorEdit, takeSubtitleCues } from "@/lib/director-edit";
import type { Prisma } from "@prisma/client";
import { authorizedMachineReview } from "./director-automation";
import { replaceQualityClip, type QualityReview } from "@/lib/video-quality";
import {
  videoBoardDocumentSchema,
  type VideoBoardCard,
} from "@/lib/video-board";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import { storyboardSubtitle } from "@/lib/video-board-file";
import {
  readEpisodeSource,
  readVideoBoardRow,
  videoBoardCardInputHash,
} from "./video-board-store";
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
import { acceptByAuthor } from "./video-quality";
import { lockVideoBoard, requireVideoBoardProject } from "./video-board-store";
const execute = promisify(execFile);

/** 取本卡对应原镜的台词，作者改过正文或换了来源时不猜。 */
async function cardSubtitle(
  db: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  card: VideoBoardCard
) {
  if (!card.shotSources?.length) return "";
  const source = await readEpisodeSource(userId, projectId, db);
  const row =
    source &&
    (await db.timedStoryboardRevision.findFirst({
      where: { userId, id: source.revisionId, scope: source.scope },
      select: { document: true },
    }));
  const document = timedDocumentSchema.safeParse(row?.document);
  return document.success ? storyboardSubtitle(document.data, card) : "";
}
export const videoBoardAdoptSchema = z
  .object({
    operationId: z.string().min(1).max(160),
    resultId: z.string().min(1).max(160),
    expectedTimelineVersion: z.number().int().nonnegative(),
    reviewId: z.string().min(1).max(160).optional(),
    replaceClipId: z.string().min(1).max(200).optional(),
    overlap: z.enum(["replace", "append"]).optional(),
  })
  .strict();
export async function adoptVideoBoardResult(
  userId: string,
  projectId: string,
  request: z.infer<typeof videoBoardAdoptSchema>,
  director?: {
    id: string;
    token: string;
    boardVersion: number;
    checkSource: (tx: Prisma.TransactionClient) => Promise<void>;
  }
) {
  await requireVideoBoardProject(userId, projectId);
  const requestHash = assetHash(request);
  const prior = await prisma.$queryRaw<
    Array<{ requestHash: string; receipt: VideoEditTimelineData }>
  >`SELECT "requestHash",receipt FROM "VideoBoardAdoption" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
  if (prior[0]) {
    if (prior[0].requestHash !== requestHash)
      throw new WritingHttpError("采用操作内容不一致", 409);
    return videoEditTimelineData(prior[0].receipt);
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
      await director?.checkSource(db);
      await lockVideoBoard(db, projectId);
      if (director) {
        const [active] = await db.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "DirectorRun" WHERE id=${director.id} AND "userId"=${userId} AND "projectId"=${projectId} AND status='RUNNING' AND checkpoint->>'token'=${director.token} AND (checkpoint->>'leaseUntil')::bigint>${Date.now()} FOR UPDATE`;
        if (!active) throw new WritingHttpError("本次导演跟进已暂停", 409);
      }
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
        return videoEditTimelineData(replay[0].receipt);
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
      if (
        (request.replaceClipId ||
          result.snapshot.qualityPolicy ||
          result.snapshot.repair) &&
        !request.reviewId
      )
        throw new WritingHttpError("请先完成当前候选的审核与确认", 409);
      if (request.reviewId) {
        if (request.overlap)
          throw new WritingHttpError(
            "审核采用只允许指定片段，不支持批量覆盖",
            409
          );
        const [review] = await db.$queryRaw<
          QualityReview[]
        >`SELECT * FROM "VideoQualityReview" WHERE "userId"=${userId} AND "projectId"=${projectId} AND kind='candidate' AND "targetId"=${result.id} ORDER BY "createdAt" DESC,id DESC LIMIT 1 FOR UPDATE`;
        const row = await readVideoBoardRow(projectId, db);
        const current =
          row &&
          videoBoardDocumentSchema
            .parse(row.document)
            .cards.find((c) => c.id === result.cardId);
        const originalHash =
          result.snapshot.repair?.baseCardHash ??
          result.snapshot.preparation?.baseCardHash ??
          videoBoardCardInputHash(result.snapshot.card);
        if (
          !current ||
          // 作者看着片子直接选用时，内容后来改过也可以接着用。
          (review?.decision?.by !== "author" &&
            (current.version !== result.snapshot.card.version ||
              videoBoardCardInputHash(current) !== originalHash)) ||
          review?.id !== request.reviewId ||
          (director && row?.version !== director.boardVersion) ||
          (!review.decision?.approved &&
            (!director ||
              !(await authorizedMachineReview(
                db,
                userId,
                projectId,
                review,
                director.id
              )))) ||
          review.status !== "completed" ||
          review.contentHash !== result.contentHash ||
          review.inputHash !== result.snapshot.inputHash
        )
          throw new WritingHttpError(
            "画板或审核已变化，请核对当前版本并完成复审",
            409
          );
      }
      const existing = timeline.clips.find((c) => c.resultId === result.id);
      if (existing) return timeline;
      const sourceIds = new Set(result.snapshot.card.sourceSceneIds);
      const overlaps = timeline.clips.filter((c) =>
        (c.sourceSceneIds ?? [c.sceneId]).some((id) => sourceIds.has(id))
      );
      if (overlaps.length && !request.replaceClipId && !request.overlap)
        return {
          conflict: true as const,
          error:
            "此结果覆盖已加入的来源镜头，请选择替换列出片段或作为独立片段加入",
          overlapClipIds: overlaps.map((c) => c.clipId ?? c.sceneId),
        };
      const remove = new Set(request.overlap === "replace" ? overlaps : []);
      const clips: VideoEditTimelineData["clips"] = timeline.clips
        .filter((c) => !remove.has(c))
        .map((c) => ({ ...c, clipId: c.clipId ?? `scene:${c.sceneId}` }));
      const clipId = `card:${result.id}`;
      const subtitleText = director
        ? ""
        : await cardSubtitle(db, userId, projectId, result.snapshot.card);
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
        speed: 1,
        ...(director
          ? directorEdit(result.snapshot.card, duration)
          : {
              endMs: duration,
              dialogue: null,
              narration: null,
              // 供应商未必逐字照念，台词先作为可改的字幕带入，不当成已核实的对白。
              ...(subtitleText && { subtitleText }),
            }),
        subtitleCues: takeSubtitleCues(result.snapshot.card),
        hasEmbeddedAudio:
          probe.streams?.some((s) => s.codec_type === "audio") ?? false,
      });
      if (request.replaceClipId) {
        const index = clips.findIndex(
          (c) => c.clipId === request.replaceClipId
        );
        if (index < 0)
          throw new WritingHttpError("目标片段已变化，请刷新时间线", 409);
        try {
          clips[index] = replaceQualityClip(clips[index], clip);
        } catch (error) {
          throw new WritingHttpError((error as Error).message, 409);
        }
      } else {
        if (request.reviewId && clips.some((c) => c.cardId === result.cardId))
          throw new WritingHttpError("此卡已在时间线中，请选择原位替换", 409);
        // 按片段顺序放，先用后面的段也不会乱。
        const row = await readVideoBoardRow(projectId, db);
        const order = row
          ? videoBoardDocumentSchema
              .parse(row.document)
              .cards.map((card) => card.id)
          : [];
        const place = order.indexOf(result.cardId);
        const later =
          place < 0
            ? -1
            : clips.findIndex((c) => order.indexOf(c.cardId ?? "") > place);
        clips.splice(later < 0 ? clips.length : later, 0, { ...clip, clipId });
      }
      if (clips.length > 500)
        throw new WritingHttpError("时间线最多容纳500个片段", 409);
      const receipt = { version: timeline.version + 1, clips };
      await db.videoEditTimeline.upsert({
        where: { projectId },
        create: { projectId, ...receipt },
        update: receipt,
      });
      await db.$executeRaw`INSERT INTO "VideoBoardAdoption" (id,"userId","projectId","operationId","requestHash",receipt) VALUES (${randomUUID()},${userId},${projectId},${request.operationId},${requestHash},${JSON.stringify(request.reviewId ? { ...receipt, before: timeline, reviewId: request.reviewId, ...(director && { directorRunId: director.id }) } : receipt)}::jsonb)`;
      return receipt;
    },
    { timeout: 30_000 }
  );
}

export const pickVideoBoardResultSchema = z
  .object({
    action: z.literal("use"),
    resultId: z.string().min(1).max(160),
  })
  .strict();
/** 作者说“就用这条”：检查过就放进剪辑，同一段已有的原位替换。 */
export async function pickVideoBoardResult(
  userId: string,
  projectId: string,
  resultId: string
): Promise<{
  state: "checking" | "used";
  concern?: string;
}> {
  await requireVideoBoardProject(userId, projectId);
  const accepted = await acceptByAuthor(userId, projectId, resultId);
  if (accepted.state === "checking") return { state: "checking" };
  const result = await readVideoBoardResult(userId, resultId);
  const timeline = videoEditTimelineData(
    await prisma.videoEditTimeline.findUnique({ where: { projectId } })
  );
  if (!timeline.clips.some((clip) => clip.resultId === resultId)) {
    const old = timeline.clips.find((clip) => clip.cardId === result.cardId);
    const adopted = await adoptVideoBoardResult(userId, projectId, {
      operationId: randomUUID(),
      resultId,
      expectedTimelineVersion: timeline.version,
      reviewId: accepted.reviewId,
      ...(old && { replaceClipId: old.clipId ?? `scene:${old.sceneId}` }),
    });
    if ("conflict" in adopted) throw new WritingHttpError(adopted.error, 409);
  }
  return {
    state: "used",
    ...(accepted.concern && { concern: accepted.concern }),
  };
}

export const undoReviewedAdoptionSchema = z
  .object({
    action: z.literal("undo"),
    operationId: z.string().uuid(),
    adoptionId: z.string().min(1).max(160),
    expectedTimelineVersion: z.number().int().positive(),
  })
  .strict();
export async function undoReviewedAdoption(
  userId: string,
  projectId: string,
  request: z.infer<typeof undoReviewedAdoptionSchema>
) {
  await requireVideoBoardProject(userId, projectId);
  return prisma.$transaction(
    async (db) => {
      await lockVideoBoard(db, projectId);
      const [owner] = await db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Project" WHERE id=${projectId} AND "userId"=${userId} FOR UPDATE`;
      if (!owner) throw new WritingHttpError("作品不存在", 404);
      const [prior] = await db.$queryRaw<
        { requestHash: string; receipt: VideoEditTimelineData }[]
      >`SELECT "requestHash",receipt FROM "VideoBoardAdoption" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.operationId}`;
      if (prior) {
        if (prior.requestHash !== assetHash(request))
          throw new WritingHttpError("操作内容不一致", 409);
        return videoEditTimelineData(prior.receipt);
      }
      const [last] = await db.$queryRaw<
        {
          receipt: VideoEditTimelineData & { before?: VideoEditTimelineData };
        }[]
      >`SELECT receipt FROM "VideoBoardAdoption" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=${request.adoptionId}`;
      const current = videoEditTimelineData(
        await db.videoEditTimeline.findUnique({ where: { projectId } })
      );
      if (
        !last?.receipt.before ||
        last.receipt.version !== current.version ||
        current.version !== request.expectedTimelineVersion ||
        assetHash(last.receipt.clips) !== assetHash(current.clips)
      )
        throw new WritingHttpError(
          "时间线已另行编辑，不能直接撤回，请先核对当前版本",
          409
        );
      const before = videoEditTimelineData(last.receipt.before);
      for (const c of before.clips.filter(
        (c) =>
          c.resultId &&
          !current.clips.some((other) => other.resultId === c.resultId)
      )) {
        const original = await readVideoBoardResult(userId, c.resultId!, db);
        if (original.projectId !== projectId)
          throw new WritingHttpError("原片已不可用，请核对项目", 409);
        await privateDerivedFilePath(
          userId,
          original.outputKey!,
          original.contentHash!
        );
      }
      const receipt = { version: current.version + 1, clips: before.clips };
      await db.videoEditTimeline.update({
        where: { projectId },
        data: receipt,
      });
      await db.$executeRaw`INSERT INTO "VideoBoardAdoption" (id,"userId","projectId","operationId","requestHash",receipt) VALUES (${randomUUID()},${userId},${projectId},${request.operationId},${assetHash(request)},${JSON.stringify(receipt)}::jsonb)`;
      return receipt;
    },
    { timeout: 30000 }
  );
}
