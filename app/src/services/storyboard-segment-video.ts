import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { ZOMBIE_THRESHOLD_MS } from "@/lib/admin-dashboard";
import { assetHash } from "@/lib/assets/contracts";
import { contentSafetyMiddleware } from "@/lib/content-safety";
import { chargeCredits, InsufficientCreditsError } from "@/lib/credits";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
import { createLogger } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import type { StoryboardSegmentVideoTask } from "@/lib/storyboard-segment-video";
import { getVideoTierCosts } from "@/lib/system-config";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { lockLegacySceneWriter } from "@/services/assets/legacy-guard";
import {
  generatePrivateShotVideo,
  lockAssetVideoInput,
} from "@/services/assets/shot-video";
import { recordAssetRender } from "@/services/assets/store";
import { GenerationJobError } from "@/services/generation/jobs/types";
import {
  estimateVideoCost,
  resolveFinalVideoCost,
} from "@/services/generation/video-segmenter";
import { WritingHttpError } from "@/services/screenplay/errors";
import { prepareStoryboardSegmentVideo } from "@/services/storyboard-segment-video-plan";

const log = createLogger("services:storyboard-segment-video");
const interrupted =
  "整段生成状态未知。请先在视频通道核对原任务，再决定是否重试。";
const changed = "生成段或参考素材已更新，请重新核对整段制作输入。";
const updateIntervalMs = 30_000;

export const storyboardSegmentVideoQuery = z.object({
  sceneId: z.string().min(1).max(160),
  videoConfigId: z.string().min(1).max(160).optional(),
});

export const storyboardSegmentVideoRequest = storyboardSegmentVideoQuery.extend(
  {
    sourceFingerprint: z.string().min(1).max(160),
    prompt: z.string().trim().min(1).max(24_000),
  }
);

type Target = z.infer<typeof storyboardSegmentVideoQuery>;
type Request = z.infer<typeof storyboardSegmentVideoRequest>;
type Prepared = Awaited<ReturnType<typeof prepareStoryboardSegmentVideo>>;
type ActivePlan = Prepared & {
  config: NonNullable<Prepared["config"]>;
  input: NonNullable<Prepared["input"]>;
};

const taskInputSchema = z.object({
  prompt: z.string(),
  storyboardSegmentVideo: z.object({ sourceFingerprint: z.string() }),
});
const taskOutputSchema = z.object({
  videoUrl: z.string(),
  duration: z.number(),
});
const taskFields = {
  id: true,
  status: true,
  input: true,
  output: true,
  error: true,
  updatedAt: true,
} satisfies Prisma.GenerationTaskSelect;
type TaskRow = Prisma.GenerationTaskGetPayload<{ select: typeof taskFields }>;

function taskView(row: TaskRow): StoryboardSegmentVideoTask {
  const input = taskInputSchema.parse(row.input);
  const base = {
    id: row.id,
    sourceFingerprint: input.storyboardSegmentVideo.sourceFingerprint,
    prompt: input.prompt,
  };
  if (row.status === "COMPLETED") {
    const result = taskOutputSchema.safeParse(row.output);
    if (result.success) return { ...base, status: "COMPLETED", ...result.data };
  }
  if (row.status === "PROCESSING" && row.updatedAt >= staleCutoff())
    return { ...base, status: "PROCESSING" };
  return { ...base, status: "FAILED", error: row.error || interrupted };
}

function staleCutoff() {
  return new Date(Date.now() - ZOMBIE_THRESHOLD_MS);
}

function segmentTasks(userId: string, projectId: string, anchorId: string) {
  return {
    projectId,
    type: "VIDEO_GENERATE",
    AND: [
      { input: { path: ["userId"], equals: userId } },
      {
        input: {
          path: ["storyboardSegmentVideo", "anchorId"],
          equals: anchorId,
        },
      },
    ],
  } satisfies Prisma.GenerationTaskWhereInput;
}

export async function readStoryboardSegmentVideo(
  userId: string,
  projectId: string,
  target: Target
) {
  return prisma.$transaction(
    async (db) => {
      const { plan } = await prepareStoryboardSegmentVideo(
        userId,
        projectId,
        target.sceneId,
        target.videoConfigId,
        db
      );
      const where = segmentTasks(
        userId,
        projectId,
        plan.sceneIds[0] ?? target.sceneId
      );
      const active = await db.generationTask.findFirst({
        where: {
          ...where,
          status: "PROCESSING",
          updatedAt: { gte: staleCutoff() },
        },
        orderBy: { createdAt: "desc" },
        select: taskFields,
      });
      const latest =
        active ??
        (await db.generationTask.findFirst({
          where,
          orderBy: { createdAt: "desc" },
          select: taskFields,
        }));
      return { plan, task: latest ? taskView(latest) : undefined };
    },
    { isolationLevel: "RepeatableRead", timeout: 15_000 }
  );
}

function confirmPlan(
  prepared: Prepared,
  fingerprint: string
): asserts prepared is ActivePlan {
  if (prepared.plan.sourceFingerprint !== fingerprint)
    throw new WritingHttpError(changed, 409);
  if (prepared.plan.issue || !prepared.config || !prepared.input)
    throw new WritingHttpError(
      prepared.plan.issue || "整段制作输入尚未就绪。",
      409
    );
}

async function lockInputs(
  db: Prisma.TransactionClient,
  projectId: string,
  prepared: ActivePlan
) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`project-scenes:${projectId}`},0))`;
  for (const id of [...prepared.plan.sceneIds].sort())
    await lockLegacySceneWriter(db, id);
  await lockAssetVideoInput(
    db,
    projectId,
    prepared.plan.sceneIds[0],
    prepared.input
  );
}

function generationError(error: unknown) {
  if (
    error instanceof WritingHttpError ||
    error instanceof InsufficientCreditsError
  )
    return error.message;
  if (error instanceof GenerationJobError && [404, 409].includes(error.status))
    return changed;
  if (error instanceof Error) {
    if (error.message.endsWith("Muse 视频生成超时，未返回成片。"))
      return "Muse 视频生成超时，未返回成片。可重试本段或换一个视频模型。";
    const status = error.message.match(/HTTP (401|402|403|429)\b/)?.[1];
    if (status === "402")
      return "视频通道余额不足，请充值或选择其他模型后重试。";
    if (status === "401" || status === "403")
      return "视频通道拒绝了请求，请检查模型权限和密钥配置。";
    if (status === "429") return "视频通道请求过于频繁，请稍后重试。";
    if (error.message.includes("未取得任务 ID")) return interrupted;
  }
  return "整段视频未生成，请检查视频通道和本段参考素材后重试。";
}

export async function submitStoryboardSegmentVideo(
  userId: string,
  projectId: string,
  request: Request
) {
  const prepared = await prepareStoryboardSegmentVideo(
    userId,
    projectId,
    request.sceneId,
    request.videoConfigId
  );
  confirmPlan(prepared, request.sourceFingerprint);
  const { plan, config } = prepared;
  const anchorId = plan.sceneIds[0];
  const safety = await contentSafetyMiddleware(request.prompt, "video");
  if (!safety.safe)
    throw new WritingHttpError("整段提示词未通过内容检查，请修改后重试。");
  const prompt = safety.sanitizedText || request.prompt;
  const tiers = await getVideoTierCosts();
  const capability = getVideoModelCapability(
    config.protocol ?? "",
    config.model
  );
  const estimatedCost = estimateVideoCost(plan.duration, capability, tiers);
  const where = segmentTasks(userId, projectId, anchorId);
  const locked = await prisma.$transaction(
    async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`storyboard-segment-video:${projectId}:${anchorId}`},0))`;
      await lockInputs(db, projectId, prepared);
      const current = await prepareStoryboardSegmentVideo(
        userId,
        projectId,
        request.sceneId,
        request.videoConfigId,
        db
      );
      confirmPlan(current, request.sourceFingerprint);
      const processing = await db.generationTask.findFirst({
        where: { ...where, status: "PROCESSING" },
        orderBy: { createdAt: "desc" },
        select: taskFields,
      });
      if (processing && taskView(processing).status === "PROCESSING")
        return { task: processing, created: false };
      await db.generationTask.updateMany({
        where: {
          ...where,
          status: "PROCESSING",
          updatedAt: { lt: staleCutoff() },
        },
        data: { status: "FAILED", error: interrupted, completedAt: new Date() },
      });
      const user = await db.user.findUnique({
        where: { id: userId },
        select: { credits: true },
      });
      if (!user || user.credits < estimatedCost)
        throw new WritingHttpError(
          `积分不足，生成本段需要 ${estimatedCost} 积分。`,
          400
        );
      const task = await db.generationTask.create({
        data: {
          projectId,
          type: "VIDEO_GENERATE",
          status: "PROCESSING",
          cost: estimatedCost,
          input: {
            userId,
            prompt,
            storyboardSegmentVideo: {
              anchorId,
              sceneIds: plan.sceneIds,
              sourceFingerprint: plan.sourceFingerprint,
            },
            model: config.model,
            videoConfigId: request.videoConfigId ?? null,
            duration: plan.duration,
            aspectRatio: plan.aspect,
          },
        },
        select: taskFields,
      });
      return { task, created: true };
    },
    { timeout: 15_000 }
  );

  if (locked.created) {
    const task = locked.task;
    const pending = { id: task.id, status: "PROCESSING" as const };
    void runWithGenerationSlot(`video-segment:${task.id}`, async () => {
      const started = await prisma.generationTask.updateMany({
        where: pending,
        data: { startedAt: new Date() },
      });
      if (!started.count) return;
      const keepAlive = setInterval(() => {
        void prisma.generationTask
          .updateMany({ where: pending, data: { updatedAt: new Date() } })
          .catch(() =>
            log.warn("Could not update segment task heartbeat", {
              taskId: task.id,
            })
          );
      }, updateIntervalMs);
      keepAlive.unref();
      try {
        const current = await prepareStoryboardSegmentVideo(
          userId,
          projectId,
          request.sceneId,
          request.videoConfigId
        );
        confirmPlan(current, request.sourceFingerprint);
        const video = await generatePrivateShotVideo({
          userId,
          image: current.input.still ?? undefined,
          previousVideo: current.input.lineage[0],
          references: current.input.references,
          config: current.config,
          prompt,
          duration: plan.duration,
          aspectRatio: plan.aspect,
          trim: false,
          onTaskSubmitted: async (upstreamTaskId) => {
            await prisma.generationTask.updateMany({
              where: pending,
              data: {
                input: { ...(task.input as Prisma.JsonObject), upstreamTaskId },
              },
            });
          },
        });
        const chargedCost = resolveFinalVideoCost(
          estimatedCost,
          estimateVideoCost(video.duration, capability, tiers)
        );
        await prisma.$transaction(
          async (db) => {
            await lockInputs(db, projectId, prepared);
            const latest = await prepareStoryboardSegmentVideo(
              userId,
              projectId,
              request.sceneId,
              request.videoConfigId,
              db
            );
            confirmPlan(latest, request.sourceFingerprint);
            const first =
              latest.input.still?.renderId ?? latest.input.lineage[0]?.renderId;
            const manifest = {
              ...plan,
              prompt,
              protocol: current.config.protocol,
              sourceRevisionId: latest.input.sourceRevisionId,
              sourceImageHash:
                video.firstFrameHash ?? latest.input.still?.outputHash ?? null,
              actualDuration: video.duration,
            };
            const render = await recordAssetRender(
              userId,
              {
                sceneId: anchorId,
                bindingId: latest.input.bindingId,
                kind: "segment-video",
                inputManifest: manifest,
                inputHash: assetHash(manifest),
                outputKey: video.media.objectKey,
                outputHash: video.media.contentHash,
                parentRenderIds: first ? [first] : [],
                jobId: task.id,
                scope: {
                  mimeType: video.media.mimeType,
                  technicalOnly: true,
                  visualReview: "not_performed",
                },
              },
              db
            );
            const videoUrl = `/api/asset-renders/${render.id}/content`;
            const completed = await db.generationTask.updateMany({
              where: pending,
              data: {
                status: "COMPLETED",
                cost: chargedCost,
                output: { videoUrl, duration: video.duration },
                completedAt: new Date(),
              },
            });
            if (!completed.count) throw new WritingHttpError(interrupted, 409);
            await chargeCredits(db, {
              userId,
              amount: chargedCost,
              type: "GENERATE_VIDEO",
              source: "storyboard-segment-video",
              sourceId: task.id,
            });
          },
          { timeout: 15_000 }
        );
      } finally {
        clearInterval(keepAlive);
      }
    }).catch(async (error) => {
      log.warn("Storyboard segment generation did not complete", {
        taskId: task.id,
        type: error instanceof Error ? error.name : typeof error,
      });
      await prisma.generationTask
        .updateMany({
          where: pending,
          data: {
            status: "FAILED",
            error: generationError(error),
            completedAt: new Date(),
          },
        })
        .catch(() =>
          log.error("Could not save segment task failure", { taskId: task.id })
        );
    });
  }
  return { task: taskView(locked.task) };
}
