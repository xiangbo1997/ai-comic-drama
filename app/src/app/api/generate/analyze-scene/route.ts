/**
 * 场景分析 API
 * 使用 LLM 分析场景描述和对话，提取角色动作、表情、互动等信息
 */

import { auth } from "@/lib/auth";
import { getSystemConfig } from "@/lib/system-config";
import { getUserLLMConfig } from "@/lib/ai-config";
import { chatCompletion } from "@/services/ai";
import {
  AnalyzeSceneRequest,
  SceneAnalysis,
  buildSceneAnalysisPrompt,
  parseSceneAnalysisResponse,
} from "@/lib/prompt-builder";
import { NextRequest, NextResponse } from "next/server";
import { rateLimiters, rateLimitHeaders } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { chargeCredits, InsufficientCreditsError } from "@/lib/credits";
import { randomUUID } from "node:crypto";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:generate:analyze-scene");

/** 场景描述长度上限：超此长度的 prompt 无助于分析，只是徒增 token 成本 */
const MAX_SCENE_DESCRIPTION = 4000;

/**
 * 场景分析积分成本：单次 LLM 调用（maxTokens 1024），定额 1 积分。
 * 与 script/parse 的按字计费不同——本端点输入已被 MAX_SCENE_DESCRIPTION 封顶，
 * 成本波动小，定额即可。
 */

export async function POST(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 在事务闭包内 TS 会丢失对 userId 的收窄，提前固化为局部常量
    const userId = session.user.id;

    // 限流：本端点每次调用都打一次 LLM，此前只有 auth() 无任何配额约束。
    // 计费：已按 ANALYZE_SCENE_COST 计费（成功后扣，见下方），限流仍作并发兜底。
    const rateLimitResult = await rateLimiters.imageGeneration(
      request,
      session.user.id
    );
    if (!rateLimitResult.success) {
      return NextResponse.json(
        {
          error: "请求过于频繁，请稍后再试",
          retryAfter: rateLimitResult.retryAfter,
        },
        { status: 429, headers: rateLimitHeaders(rateLimitResult) }
      );
    }

    const body: AnalyzeSceneRequest = await request.json();
    const { sceneDescription, dialogue, characters, emotion, shotType } = body;

    if (!sceneDescription) {
      return NextResponse.json(
        { error: "Scene description is required" },
        { status: 400 }
      );
    }

    if (sceneDescription.length > MAX_SCENE_DESCRIPTION) {
      return NextResponse.json(
        { error: `场景描述超过最大长度（${MAX_SCENE_DESCRIPTION} 字）` },
        { status: 400 }
      );
    }

    // 获取用户的 LLM 配置
    const llmConfig = await getUserLLMConfig(session.user.id);

    // 构建分析 prompt
    const analysisPrompt = buildSceneAnalysisPrompt({
      sceneDescription,
      dialogue,
      characters: characters || [],
      emotion,
      shotType,
    });

    // 调用 LLM 进行分析
    const response = await chatCompletion(
      [
        {
          role: "system",
          content:
            "你是一个专业的分镜师和图像生成专家。你的任务是分析场景描述，提取用于图像生成的关键信息。请始终以 JSON 格式输出结果。",
        },
        {
          role: "user",
          content: analysisPrompt,
        },
      ],
      {
        config: llmConfig || undefined,
        temperature: 0.3, // 使用较低温度以获得更一致的结果
        purpose: "scene_analysis",
        maxTokens: 1024,
      }
    );

    // 解析响应
    const analysis: SceneAnalysis = parseSceneAnalysisResponse(response);

    // 扣费（收口到 chargeCredits：事务 + 流水 + 余额校验）。
    // 时机为 LLM 调用成功后，失败路径不扣。本端点是一次性调用、无 task 落库，
    // 故 sourceId 用 randomUUID() 作流水唯一标识（不具幂等语义，也无需——
    // 每次 POST 都是一次独立的付费调用，天然无重放）。
    // 余额不足 → 400，与其他生成类端点的错误语义一致。
    // 单价走系统配置（后台可调）
    const ANALYZE_SCENE_COST = await getSystemConfig("COST_ANALYZE_SCENE");
    try {
      await prisma.$transaction(async (tx) => {
        await chargeCredits(tx, {
          userId,
          amount: ANALYZE_SCENE_COST,
          type: "GENERATE_SCRIPT",
          source: "generate:analyze-scene",
          sourceId: randomUUID(),
          note: "场景分析",
        });
      });
    } catch (chargeErr) {
      if (chargeErr instanceof InsufficientCreditsError) {
        return NextResponse.json(
          {
            error: "Insufficient credits",
            required: ANALYZE_SCENE_COST,
            current: chargeErr.available,
          },
          { status: 400 }
        );
      }
      throw chargeErr;
    }

    return NextResponse.json(analysis);
  } catch (error) {
    log.error("Scene analysis error:", error);
    return NextResponse.json(
      { error: "Failed to analyze scene" },
      { status: 500 }
    );
  }
}
