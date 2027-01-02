/**
 * 短剧创作服务门面
 *
 * 对外暴露「世界观→结构化脚本」等创作链能力，内部复用 Agent。
 * 可独立于 WorkflowEngine 使用（构造最小化 WorkflowContext）。
 */

import { DramaScriptAgent } from "./agents/drama-script-agent";
import { StoryboardTableAgent } from "./agents/storyboard-table-agent";
import { generateImage } from "./ai";
import { uploadFileFromUrl, isStorageConfigured } from "./storage";
import { buildGridImagePrompt } from "@/lib/prompts/grid-prompt";
import { createLogger } from "@/lib/logger";
import { DramaResearchInputZ } from "@/lib/drama-market-research";
import {
  researchDramaMarket,
  getUserDramaSearchConfig,
} from "./drama-market-research";
import { reviewDramaHooks } from "./drama-hook-review";
import { hasCurrentPassingDramaHookReview } from "@/lib/drama-hook-review";
import { audienceProfile } from "@/lib/screenplay/writing-agents";
import type { WorkflowContext } from "./agents/types";
import type { AIServiceConfig } from "@/types";
import type {
  DramaScriptInput,
  DramaScriptArtifact,
  StoryboardTableArtifact,
  StoryboardCell,
} from "@/types/drama";

const log = createLogger("services:drama-script");

export class DramaScriptReviewError extends Error {
  constructor(readonly artifact: DramaScriptArtifact) {
    super(
      `钩子审核${artifact.hookReview?.status === "UNKNOWN" ? "未完成" : "未通过"}，稿件保留待修：${artifact.hookReview?.issues.slice(0, 3).join("；") || artifact.hookReview?.summary || "请重新审核"}`
    );
    this.name = "DramaScriptReviewError";
  }
}

/** 构造独立于 workflow 的最小化上下文（复用 parseScriptWithAgent 同款模式） */
function buildStandaloneContext(config?: AIServiceConfig): WorkflowContext {
  const noop = () => {};
  return {
    workflowRunId: "standalone",
    projectId: "",
    userId: "",
    config: {
      llm: config,
      mode: "auto",
      maxImageReflectionRounds: 0,
      style: "anime",
    },
    artifacts: {
      get: () => undefined,
      set: noop,
      getAll: () => [],
    },
    emit: noop,
  };
}

/**
 * 根据世界观生成结构化短剧脚本（阶段1）。
 * @throws 生成失败时抛 Error，由调用方接住写入 GenerationTask
 */
export async function generateDramaScript(
  input: DramaScriptInput,
  config?: AIServiceConfig,
  options?: {
    userId: string;
    hookRevision?: Parameters<DramaScriptAgent["run"]>[2];
    repairInvalidReport?: boolean;
  }
): Promise<DramaScriptArtifact> {
  const marketResearch =
    options?.hookRevision?.draft?.marketResearch ??
    input.marketResearch ??
    (await researchDramaMarket(
      DramaResearchInputZ.parse(input),
      config,
      options?.userId
        ? await getUserDramaSearchConfig(options.userId)
        : undefined
    ));
  // 直接填类型名的入口没有单独的类型字段，从“类型”里认。
  const writingAgentId =
    input.writingAgentId ?? audienceProfile(input.genre ?? "")?.id;
  input = { ...input, writingAgentId };
  const agent = new DramaScriptAgent();
  const ctx = buildStandaloneContext(config);
  const marketGuidance = options?.hookRevision?.draft
    ? options.hookRevision.draft.marketGuidance
    : options?.userId
      ? await (
          await import("./market-guidance")
        ).readMarketGuidance(options.userId)
      : null;
  const result = await agent.run(
    { ...input, marketResearch, ...(marketGuidance ? { marketGuidance } : {}) },
    ctx,
    options?.hookRevision
  );

  if (!result.success || !result.data) {
    throw new Error(result.error ?? "短剧脚本生成失败");
  }

  // 写与审分离；完整研究快照先附原稿再审核，确保审核指纹绑定实际输入。
  const artifact = {
    ...result.data,
    marketResearch,
    ...(marketGuidance ? { marketGuidance } : {}),
  };
  // 全剧调度器会保存每一份原稿、审核意见和重试记录。避免在同一轮内重复改稿。
  if (options?.repairInvalidReport || options?.hookRevision)
    return reviewDramaScript(
      artifact,
      config,
      options.repairInvalidReport,
      writingAgentId
    );
  try {
    return await reviewDramaScript(artifact, config, false, writingAgentId);
  } catch (error) {
    if (!(error instanceof DramaScriptReviewError)) throw error;
    const review = error.artifact.hookReview;
    const canRepair =
      review?.status === "NEEDS_REVISION" &&
      Array.isArray(review.dimensions) &&
      review.dimensions.some(
        ({ dimension, verdict, score }) =>
          (dimension === "causal_escalation" ||
            dimension === "ending_bridge") &&
          (verdict === "NEEDS_REVISION" || score < 70)
      );
    if (!canRepair) throw error;
    let repaired: Awaited<ReturnType<typeof agent.run>>;
    try {
      repaired = await agent.run(
        {
          ...input,
          marketResearch,
          ...(marketGuidance ? { marketGuidance } : {}),
        },
        ctx,
        {
          feedback: review.issues.join("\n") || review.summary,
          draft: error.artifact,
        }
      );
    } catch {
      // 修订模型调用失败时仍返回首稿审核错误，让调用方保存原稿和定位意见。
      throw error;
    }
    if (!repaired.success || !repaired.data) throw error;
    return reviewDramaScript(
      {
        ...repaired.data,
        marketResearch,
        ...(marketGuidance ? { marketGuidance } : {}),
      },
      config,
      false,
      writingAgentId
    );
  }
}

export async function reviewDramaScript(
  artifact: DramaScriptArtifact,
  config?: AIServiceConfig,
  repairInvalidReport = false,
  writingAgentId: string | undefined = audienceProfile(artifact.genre ?? "")?.id
): Promise<DramaScriptArtifact> {
  const hookReview = await reviewDramaHooks(
    artifact,
    config,
    repairInvalidReport,
    writingAgentId
  );
  const reviewed = { ...artifact, hookReview };
  if (!hookReview.pass || hookReview.status !== "PASS")
    throw new DramaScriptReviewError(reviewed);
  return reviewed;
}

/**
 * 由结构化脚本生成九宫格分镜表（阶段2，恰好 9 格）。
 * @throws 生成失败时抛 Error
 */
export async function generateStoryboardTable(
  script: DramaScriptArtifact,
  config?: AIServiceConfig
): Promise<StoryboardTableArtifact> {
  if (!hasCurrentPassingDramaHookReview(script))
    throw new Error("脚本缺少当前有效的钩子审核，请重新创作并审核后生成分镜表");
  const agent = new StoryboardTableAgent();
  const ctx = buildStandaloneContext(config);
  const result = await agent.run(script, ctx);

  if (!result.success || !result.data) {
    throw new Error(result.error ?? "九宫格分镜表生成失败");
  }

  return result.data;
}

/**
 * 由九宫格分镜表生成一张 3×3 合成图（阶段3）。
 * 调图像模型 → 落 R2 → 返回最终 URL。
 * @throws 生成失败时抛 Error
 */
export async function generateGridImage(
  cells: StoryboardCell[],
  style: string,
  aspectRatio: string,
  userId: string,
  config?: AIServiceConfig
): Promise<string> {
  const prompt = buildGridImagePrompt(cells, style);

  let imageUrl = await generateImage({
    prompt,
    aspectRatio: aspectRatio === "9:16" ? "9:16" : "16:9",
    config,
  });

  // 落 R2（失败降级用外部 URL，仿 generate-reference）
  if (isStorageConfigured()) {
    try {
      imageUrl = await uploadFileFromUrl(imageUrl, {
        fileName: `grid_${Date.now()}.webp`,
        contentType: "image/webp",
        fileType: "image",
        userId,
      });
    } catch (uploadError) {
      log.error("Failed to save grid image, using external URL:", uploadError);
    }
  }

  return imageUrl;
}
