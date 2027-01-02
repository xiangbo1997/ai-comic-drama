import type { AIServiceConfig } from "@/types";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getUserLLMConfig } from "@/lib/ai-config";
import { getUserDramaSearchConfig } from "@/services/drama-market-research";
import { isTimeoutAbortError } from "@/services/ai/abort";
import { createLogger } from "@/lib/logger";
import {
  ScreenplayResearchReportZ,
  ScreenplayEvidenceZ,
  type ScreenplayEvidence,
  type ScreenplayResearchInput,
  type ScreenplayResearchTask,
} from "@/lib/screenplay/research";
import { WritingHttpError } from "./errors";
import { researchScreenplay } from "./research";

const KIND = "screenplay_research";
const taskId = (userId: string, operationId: string) =>
  `screenplay-research-${stableHash([userId, operationId])}`;
const log = createLogger("services:screenplay-research");
// 关键词提取、联网搜索和生成建议依次执行，建议不能用时再要一次，合计最多约 11 分半。
const taskTimeoutMs = 13 * 60_000;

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
  const checkpoint = ScreenplayEvidenceZ.safeParse(task.output);
  return {
    status: "failed",
    ...(checkpoint.success && { evidence: checkpoint.data }),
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
  input: ScreenplayResearchInput,
  options?: {
    binding: {
      thread: string;
      sessionId?: string;
      turnId: string;
      runId?: string;
      version?: number;
    };
    config: AIServiceConfig;
    reuse?: ScreenplayEvidence;
    onEvidence?: (evidence: ScreenplayEvidence) => Promise<void>;
  }
) {
  const id = taskId(userId, operationId);
  const binding = options?.binding;
  const basis = stableHash(
    JSON.parse(
      JSON.stringify({
        input,
        binding,
        reuse: options?.reuse,
        configId: options?.config.configId,
        model: options?.config.model,
      })
    )
  );
  const existing = async () => {
    const saved = await prisma.generationTask.findUnique({
      where: { id },
      select: { input: true },
    });
    if (!saved) return false;
    const prior = saved.input as { basis?: string };
    if (prior.basis !== basis)
      throw new WritingHttpError("选题条件已变化，请使用新的操作重新搜索", 409);
    return true;
  };
  if (await existing()) return null;
  const config = options?.config ?? (await getUserLLMConfig(userId));
  if (!config)
    throw new WritingHttpError("请先在共用模型设置中配置文字模型，再重新搜索");
  const { count } = await prisma.generationTask.createMany({
    data: {
      id,
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: {
        kind: KIND,
        userId,
        basis,
        ...(binding && {
          binding: JSON.parse(JSON.stringify(binding)),
          keywords: input.keywords,
          platforms: input.platforms,
        }),
      },
      startedAt: new Date(),
    },
    skipDuplicates: true,
  });
  if (!count) {
    await existing();
    return null;
  }
  return async () => {
    try {
      let configurationFailed = false;
      const searchConfig = options?.reuse
        ? undefined
        : await getUserDramaSearchConfig(userId).catch(() => {
            configurationFailed = true;
            return undefined;
          });
      const report = await researchScreenplay(input, config, searchConfig, {
        configurationFailed,
        reuse: options?.reuse,
        onEvidence: async (evidence) => {
          // 先持久化公开证据，后续创意模型失败时允许只重做建议。
          await prisma.generationTask.update({
            where: { id },
            data: { output: JSON.parse(JSON.stringify(evidence)) },
          });
          await options?.onEvidence?.(evidence);
        },
      });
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
