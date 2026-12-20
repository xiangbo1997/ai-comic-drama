import { randomUUID } from "node:crypto";
import type { GenerationTask, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const sceneStatusFields = {
  IMAGE_GENERATE: "imageStatus",
  VIDEO_GENERATE: "videoStatus",
  AUDIO_GENERATE: "audioStatus",
} as const;

type Task = Pick<
  GenerationTask,
  | "id"
  | "type"
  | "sceneId"
  | "createdAt"
  | "updatedAt"
  | "status"
  | "input"
  | "output"
>;

export async function recycleStaleGenerationTask(task: Task, error: string) {
  return prisma.$transaction(async (tx) => {
    const input = (task.input ?? {}) as { kind?: string };
    const output = (task.output ?? {}) as {
      status?: string;
      checkpoint?: { episodes?: unknown[] };
      retry?: { phase?: "writing" | "saving" };
      [key: string]: unknown;
    };
    if (
      task.type === "SCRIPT_PARSE" &&
      input.kind === "creation_agent" &&
      Array.isArray(output.checkpoint?.episodes)
    ) {
      const phase: "writing" | "saving" =
        output.status === "saving" ? "saving" : "writing";
      const { count } = await tx.generationTask.updateMany({
        where: { id: task.id, status: "PROCESSING", updatedAt: task.updatedAt },
        data: {
          status: "PROCESSING",
          error: null,
          completedAt: null,
          output: {
            ...output,
            status: "queued",
            claimToken: null,
            leaseUntil: 0,
            retry: { phase, token: randomUUID() },
          } as Prisma.InputJsonValue,
        },
      });
      return count > 0;
    }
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
