import type {
  AssistantExecutionSnapshot,
  AssistantExecutionPlan,
} from "@/lib/assistant-execution";
import type { CreationShotReceipt } from "@/lib/creation-conversation";
import { prisma } from "@/lib/prisma";
import type { InternalGenerationOptions } from "@/services/generation/jobs/types";

export function planShotReceipts(
  plan: AssistantExecutionPlan
): CreationShotReceipt[] {
  return plan.steps.flatMap((step) =>
    step.kind === "video" && step.videoSource && step.targetId
      ? [
          {
            order: plan.sceneIds.indexOf(step.targetId) + 1,
            source: step.videoSource,
            status: "planned" as const,
          },
        ]
      : []
  );
}

// 计划不等于上游收到。仅本人、本集、本次执行对应的实际视频任务有权回填图号。
export async function readShotReceipts(
  userId: string,
  execution: AssistantExecutionSnapshot
) {
  const shots = planShotReceipts(execution.plan);
  const steps = execution.steps.filter(
    (s) => s.kind === "video" && s.videoSource && s.taskId
  );
  if (!steps.length) return shots;
  const rows = await prisma.generationTask.findMany({
    where: {
      type: "VIDEO_GENERATE",
      projectId: execution.projectId,
      id: { in: steps.map((s) => s.taskId!) },
      AND: [
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["executionRunId"], equals: execution.id } },
      ],
    },
    select: { id: true, sceneId: true, status: true, input: true },
  });
  for (const row of rows) {
    const step = steps.find(
      (s) => s.taskId === row.id && s.targetId === row.sceneId
    );
    if (!step || !row.sceneId) continue;
    const shot = shots.find(
      (item) => item.order === execution.plan.sceneIds.indexOf(row.sceneId!) + 1
    );
    const data = row.input as {
      seriesVideo?: InternalGenerationOptions["seriesVideo"];
      upstreamVideoTasks?: { taskId?: string }[];
    };
    if (
      !shot ||
      !data?.seriesVideo ||
      shot.source !== data.seriesVideo.source ||
      data.seriesVideo.referenceKey !== step.referenceKey
    )
      continue;
    const accepted = data.upstreamVideoTasks?.some((item) => !!item.taskId);
    if (row.status === "FAILED") shot.status = "failed";
    else if (row.status === "COMPLETED") shot.status = "completed";
    else if (accepted) shot.status = "submitted";
    if (accepted || row.status === "COMPLETED")
      shot.references = data.seriesVideo.manifest.map(
        ({ slot, kind, name }) => ({ slot, kind, name })
      );
  }
  return shots;
}
