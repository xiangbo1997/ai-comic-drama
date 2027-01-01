import { assetMessages, scriptShots, decideAssets } from "./episode-evidence";
import { imageMethod } from "@/lib/assets/episode-list";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getUserLLMConfig } from "@/lib/ai-config";
import { chatCompletion } from "@/services/ai";
import { AssetStoreError } from "./store";
import type { AssetKind } from "@/lib/assets/types";
const InputZ = z
  .object({
    projectId: z.string().min(1).max(160),
    llmConfigId: z.string().min(1).max(160),
  })
  .strict();
export interface ExtractedAssetCandidate {
  kind: AssetKind;
  name: string;
  description: string;
  evidence: string;
  sourceStart: number;
  sourceEnd: number;
  creativeSupplement: false;
}
interface AssetExtractionResult {
  sourceRevisionId: string;
  sourceHash: string;
  candidates: ExtractedAssetCandidate[];
  warnings: string[];
  decisions?: import("@/lib/assets/importance").AssetDecision[];
}
const receiptJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const objectValue = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const receiptError = (state: string) =>
  state === "INVALID"
    ? new AssetStoreError(
        "提取响应已保存但格式不合格，请核对原结果；刷新不会重复调用模型",
        422,
        "ASSET_EXTRACTION_INVALID"
      )
    : state === "UNKNOWN"
      ? new AssetStoreError(
          "提取调用结果未知，已停止重复提交；请核对供应商结果和费用",
          409,
          "ASSET_EXTRACTION_UNKNOWN"
        )
      : new AssetStoreError(
          "相同剧本与配置的提取正在执行，请等待原任务完成；不会重复调用模型",
          409,
          "ASSET_EXTRACTION_PROCESSING"
        );
async function saveExtractionReceipt(
  id: string,
  state: string,
  output: unknown,
  error: string | null = null
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`asset-extraction:${id}`},0))`;
    const prior = await tx.generationTask.findUniqueOrThrow({ where: { id } });
    return tx.generationTask.update({
      where: { id },
      data: {
        input: receiptJson({
          ...objectValue(prior.input),
          receiptState: state,
        }),
        output: receiptJson(output),
        status:
          state === "COMPLETED"
            ? "COMPLETED"
            : ["UNKNOWN", "INVALID"].includes(state)
              ? "FAILED"
              : "PROCESSING",
        error,
        completedAt: ["COMPLETED", "UNKNOWN", "INVALID"].includes(state)
          ? new Date()
          : null,
      },
    });
  });
}
export async function resolveAssetExtractionModel(
  userId: string,
  configId: string
) {
  const selected = await prisma.userAIConfig.findFirst({
    where: {
      id: configId,
      userId,
      isEnabled: true,
      provider: { category: "LLM", isActive: true },
    },
    select: { id: true },
  });
  if (!selected) throw new AssetStoreError("所选文字模型配置不可用", 400);
  const config = await getUserLLMConfig(userId, configId);
  if (!config) throw new AssetStoreError("所选文字模型配置不可用", 400);
  const configHash = stableHash({
    configId: configId,
    model: config.model,
    protocol: config.protocol,
    baseUrl: config.baseUrl,
    authType: config.authType ?? "API_KEY",
    extraConfig: config.extraConfig ?? {},
    credentialHash: stableHash(config.apiKey),
  });
  return { config, configHash };
}

export function requestAssetExtraction(
  config: Awaited<ReturnType<typeof resolveAssetExtractionModel>>["config"],
  userContent: string
) {
  return chatCompletion(
    assetMessages({ text: userContent, shots: scriptShots(1, userContent) }),
    {
      config,
      disableRetries: true,
      redactObservability: true,
      temperature: 0.1,
      purpose: "asset_extraction",
      maxTokens: 12000,
      timeoutMs: 300_000,
    }
  );
}

export async function extractAssetCandidates(
  userId: string,
  raw: z.input<typeof InputZ>
): Promise<AssetExtractionResult> {
  const input = InputZ.parse(raw);
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, userId },
    include: { shortDramaScripts: { orderBy: { updatedAt: "desc" }, take: 1 } },
  });
  if (!project) throw new AssetStoreError("项目不存在或没有访问权限", 404);
  const savedScript = project.shortDramaScripts[0];
  // 优先保留用户原文；只有没有inputText时才采用已保存结构化稿的可追溯序列化快照。
  const text =
    project.inputText?.trim() ||
    (savedScript ? JSON.stringify(savedScript.scriptDoc) : "");
  if (!text) throw new AssetStoreError("请先保存项目剧本，再提取资产", 400);
  if (text.length > 80_000)
    throw new AssetStoreError(
      "剧本超过本次提取上限，请按已保存集段分别准备资产",
      400
    );
  const { config, configHash } = await resolveAssetExtractionModel(
    userId,
    input.llmConfigId
  );
  const sourceHash = stableHash(text);
  const sourceRevisionId = project.inputText?.trim()
    ? `project:${project.id}:${sourceHash}`
    : `script:${savedScript.id}:v${savedScript.version}:${sourceHash}`;
  const taskId = `asset-extract-${stableHash({ userId, projectId: project.id, sourceHash, configHash, promptVersion: "asset-extract-v1" })}`;
  const receipt = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`asset-extraction:${taskId}`},0))`;
    const prior = await tx.generationTask.findUnique({ where: { id: taskId } });
    if (prior) {
      const priorInput = objectValue(prior.input),
        output = objectValue(prior.output);
      if (
        priorInput.userId !== userId ||
        prior.projectId !== project.id ||
        priorInput.sourceHash !== sourceHash ||
        priorInput.configHash !== configHash
      )
        throw new AssetStoreError(
          "提取回执归属或来源不符",
          409,
          "ASSET_EXTRACTION_RECEIPT_MISMATCH"
        );
      if (priorInput.receiptState === "COMPLETED" && output.result)
        return { result: output.result as unknown as AssetExtractionResult };
      if (
        priorInput.receiptState === "UNKNOWN" ||
        priorInput.receiptState === "INVALID"
      )
        return { blocked: String(priorInput.receiptState) };
      if (typeof output.rawResponse === "string")
        return { rawResponse: output.rawResponse };
      // 租约过期只说明调用进程可能消失；不代表供应商没接到，不能重发。
      if (prior.startedAt && Date.now() - prior.startedAt.getTime() > 360_000) {
        await tx.generationTask.update({
          where: { id: taskId },
          data: {
            status: "FAILED",
            input: receiptJson({ ...priorInput, receiptState: "UNKNOWN" }),
            error: "原提取进程已失联，调用结果待核对",
          },
        });
        return { blocked: "UNKNOWN" };
      }
      return { blocked: "SUBMITTING" };
    }
    await tx.generationTask.create({
      data: {
        id: taskId,
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        projectId: project.id,
        startedAt: new Date(),
        input: receiptJson({
          kind: "asset-extraction-v1",
          userId,
          sourceHash,
          sourceRevisionId,
          sourceText: text,
          configId: input.llmConfigId,
          configHash,
          promptVersion: "asset-extract-v1",
          maxCalls: 1,
          usedCalls: 1,
          receiptState: "SUBMITTING",
          submissionIntentAt: new Date().toISOString(),
          supplierCost: "unknown",
        }),
      },
    });
    return { submit: true };
  });
  if (receipt.result) return receipt.result;
  if (receipt.blocked) throw receiptError(receipt.blocked);
  let response = receipt.rawResponse;
  if (typeof response !== "string") {
    try {
      response = await requestAssetExtraction(config, text);
    } catch {
      await saveExtractionReceipt(
        taskId,
        "UNKNOWN",
        { sourceHash, configHash },
        "提取调用结果未知，不自动重发"
      );
      throw receiptError("UNKNOWN");
    }
    // 原响应先落盘。后续解析/筛来源失败也只处理这份响应，不再次调模型。
    try {
      await saveExtractionReceipt(taskId, "RESPONSE_SAVED", {
        rawResponse: response,
        sourceHash,
        configHash,
      });
    } catch {
      throw receiptError("UNKNOWN");
    }
  }
  let decisions: ReturnType<typeof decideAssets>;
  try {
    decisions = decideAssets(response, scriptShots(1, text));
  } catch {
    await saveExtractionReceipt(
      taskId,
      "INVALID",
      { rawResponse: response, sourceHash, configHash },
      "已保存的提取响应格式不合格"
    );
    throw receiptError("INVALID");
  }
  const warnings: string[] = [],
    candidates: ExtractedAssetCandidate[] = [];
  if (!decisions.length && response.includes('"quote"'))
    warnings.push("缺少可定位的真实原文，未建档。");
  for (const item of decisions) {
    if (!imageMethod(item.method)) continue;
    const evidence = item.appearances[0].quote;
    const start = text.indexOf(evidence);
    if (start >= 0)
      candidates.push({
        kind: item.kind,
        name: item.name,
        evidence,
        description: evidence,
        sourceStart: start,
        sourceEnd: start + evidence.length,
        creativeSupplement: false,
      });
  }
  const result = {
    sourceRevisionId,
    sourceHash,
    candidates,
    decisions,
    warnings,
  };
  await saveExtractionReceipt(taskId, "COMPLETED", {
    rawResponse: response,
    result,
    sourceHash,
    configHash,
  });
  return result;
}
