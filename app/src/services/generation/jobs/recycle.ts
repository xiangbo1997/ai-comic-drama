import type { GenerationTask } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const sceneStatusFields = {
  IMAGE_GENERATE: "imageStatus",
  VIDEO_GENERATE: "videoStatus",
  AUDIO_GENERATE: "audioStatus",
} as const;

type Task = Pick<
  GenerationTask,
  "id" | "type" | "sceneId" | "createdAt" | "updatedAt"
>;

export async function recycleStaleGenerationTask(task: Task, error: string) {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.generationTask.updateMany({
      where: { id: task.id, status: "PROCESSING", updatedAt: task.updatedAt },
      data: { status: "FAILED", error, completedAt: new Date() },
    });
    if (!count) return false;

    const field =
      sceneStatusFields[task.type as keyof typeof sceneStatusFields];
    if (task.sceneId && field) {
      // 同一分镜已有较新的同类任务时，保留该任务反映的状态。
      const newerTask = await tx.generationTask.findFirst({
        where: {
          id: { not: task.id },
          sceneId: task.sceneId,
          type: task.type,
          createdAt: { gte: task.createdAt },
        },
        select: { id: true },
      });
      if (!newerTask)
        await tx.scene.updateMany({
          where: { id: task.sceneId, [field]: "PROCESSING" },
          data: { [field]: "FAILED" },
        });
    }
    return true;
  });
}
