import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getUserLLMConfig } from "@/lib/ai-config";
import { getUserDramaSearchConfig } from "@/services/drama-market-research";
import { isTimeoutAbortError } from "@/services/ai/abort";
import { createLogger } from "@/lib/logger";
import {
  ScreenplayResearchReportZ,
  type ScreenplayResearchInput,
  type ScreenplayResearchTask,
} from "@/lib/screenplay/research";
import { WritingHttpError } from "./errors";
import { researchScreenplay } from "./research";

const KIND = "screenplay_research";
const taskId = (userId: string, operationId: string) =>
  `screenplay-research-${stableHash([userId, operationId])}`;
const log = createLogger("services:screenplay-research");
// 关键词提取、联网搜索和生成建议依次执行，合计最多约 8 分半。
const taskTimeoutMs = 10 * 60_000;

export async function readScreenplayResearch(
  userId: string,
  operationId: string
): Promise<ScreenplayResearchTask> {
  const task = await prisma.generationTask.findUnique({
    where: { id: taskId(userId, operationId) },
    select: { status: true, startedAt: true, output: true, error: true },
  });
  if (!task) throw new WritingHttpError("未找到搜索任务，请重新搜索", 404);
  if (task.status === "COMPLETED") {
    const result = ScreenplayResearchReportZ.safeParse(task.output);
    if (result.success) return { status: "completed", report: result.data };
  }
  if (
    task.status === "PROCESSING" &&
    task.startedAt &&
    Date.now() - task.startedAt.getTime() < taskTimeoutMs
  )
    return { status: "processing" };
  return {
    status: "failed",
    error:
      task.error ||
      (task.status === "PROCESSING"
        ? "搜索任务等待时间过长，请重新搜索。已填写的故事需求会保留。"
        : "未能读取选题建议，请重新搜索。"),
  };
}

export async function startScreenplayResearch(
  userId: string,
  operationId: string,
  input: ScreenplayResearchInput
) {
  const id = taskId(userId, operationId);
  if (
    await prisma.generationTask.findUnique({
      where: { id },
      select: { id: true },
    })
  )
    return null;
  const config = await getUserLLMConfig(userId);
  if (!config)
    throw new WritingHttpError("请先在共用模型设置中配置文字模型，再重新搜索");
  const { count } = await prisma.generationTask.createMany({
    data: {
      id,
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: { kind: KIND, userId },
      startedAt: new Date(),
    },
    skipDuplicates: true,
  });
  if (!count) return null;
  return async () => {
    try {
      const searchConfig = await getUserDramaSearchConfig(userId).catch(
        () => undefined
      );
      const report = await researchScreenplay(input, config, searchConfig);
      await prisma.generationTask.update({
        where: { id },
        data: { status: "COMPLETED", output: report, completedAt: new Date() },
      });
    } catch (error) {
      const timedOut = isTimeoutAbortError(error);
      log.warn("选题搜索任务失败", {
        taskId: id,
        type: error instanceof Error ? error.name : typeof error,
      });
      await prisma.generationTask.update({
        where: { id },
        data: {
          status: "FAILED",
          error: timedOut
            ? "文字模型响应超时，请稍后重新搜索。已填写的故事需求会保留。"
            : "选题建议生成失败，请稍后重新搜索。已填写的故事需求会保留。",
          completedAt: new Date(),
        },
      });
    }
  };
}
