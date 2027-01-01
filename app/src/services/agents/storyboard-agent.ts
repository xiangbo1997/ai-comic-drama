/**
 * StoryboardAgent — 分镜补全
 * 将粗粒度场景补全为带 imagePrompt 的完整分镜
 */

import { chatCompletion, LONG_FORM_LLM_TIMEOUT_MS } from "@/services/ai";
import {
  STORYBOARD_SYSTEM,
  buildStoryboardPrompt,
} from "@/lib/prompts/agent-prompts";
import { createLogger } from "@/lib/logger";
import { calibrateSceneDurations } from "@/lib/shot-timing";
import {
  buildEmotionPhrase,
  inferEmotionIntensity,
} from "@/lib/prompts/emotion-grammar";
import { resolveLLMParams } from "./llm-params";
import { StoryboardArtifactZ } from "./schemas";
import type {
  Agent,
  AgentResult,
  StoryboardInput,
  StoryboardArtifact,
  SceneArtifact,
  WorkflowContext,
} from "./types";

const log = createLogger("agent:storyboard");

const StoryboardSchema = StoryboardArtifactZ;

const MAX_ATTEMPTS = 2;
// 每次处理的场景批次大小
const BATCH_SIZE = 15;

function extractJSON(text: string): unknown {
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    return JSON.parse(codeBlockMatch[1].trim());
  }
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    return JSON.parse(jsonMatch[0]);
  }
  throw new Error("No JSON found in response");
}

export class StoryboardAgent implements Agent<
  StoryboardInput,
  StoryboardArtifact
> {
  readonly name = "storyboard";

  async run(
    input: StoryboardInput,
    ctx: WorkflowContext
  ): Promise<AgentResult<StoryboardArtifact>> {
    let totalTokens = 0;
    const allScenes: SceneArtifact[] = [];

    const charRef = input.characterBible.characters.map((c) => ({
      name: c.name,
      canonicalPrompt: c.canonicalPrompt,
      appearance: c.appearance,
      speechFingerprint: c.speechFingerprint,
    }));

    // 分批处理（超长剧本场景数可能超过 15）
    const batches = this.splitBatches(input.script.scenes, BATCH_SIZE);

    for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
      const batch = batches[batchIdx];

      ctx.emit({
        type: "agent:thinking",
        workflowRunId: ctx.workflowRunId,
        step: "build_storyboard",
        data: {
          message:
            batches.length === 1
              ? `正在为 ${batch.length} 个分镜生成图像提示词...`
              : `正在处理第 ${batchIdx + 1}/${batches.length} 批分镜（${batch.length} 个）...`,
        },
        timestamp: new Date(),
      });

      const batchResult = await this.processBatch(
        batch,
        charRef,
        ctx,
        input.refinement
      );
      totalTokens += batchResult.tokensUsed;

      if (batchResult.scenes.length > 0) {
        allScenes.push(...batchResult.scenes);
      } else {
        // 降级：使用基础数据（画风透传，供情绪语法做漫画符号门控）
        allScenes.push(
          ...this.buildFallbackScenes(batch, charRef, ctx.config.style)
        );
      }
    }

    // 媒体回写按镜序查DB，不能沿用LLM可能跳号的id；新台词也要重新保护口播下限。
    const orderedScenes = calibrateSceneDurations(
      allScenes.map((s, idx) => ({ ...s, id: idx + 1, order: idx + 1 }))
    );

    log.info(`Storyboard completed: ${orderedScenes.length} scenes`);
    return {
      success: true,
      data: { scenes: orderedScenes },
      reasoning: `为 ${orderedScenes.length} 个分镜生成了完整的图像提示词`,
      attempts: 1,
      tokensUsed: totalTokens,
    };
  }

  private async processBatch(
    scenes: StoryboardInput["script"]["scenes"],
    charRef: Array<{
      name: string;
      canonicalPrompt: string;
      appearance: Record<string, string>;
      speechFingerprint?: StoryboardInput["characterBible"]["characters"][number]["speechFingerprint"];
    }>,
    ctx: WorkflowContext,
    /** 叙事评审回注的修订约束（闭环3 重生成轮），首轮为 undefined */
    refinement?: string
  ): Promise<{ scenes: SceneArtifact[]; tokensUsed: number }> {
    let tokensUsed = 0;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const storyboardParams = resolveLLMParams(ctx.config, {
          defaultTemperature: 0.4,
          defaultMaxTokens: 8192,
        });
        const response = await chatCompletion(
          [
            { role: "system", content: STORYBOARD_SYSTEM },
            {
              role: "user",
              content: buildStoryboardPrompt(scenes, charRef, refinement),
            },
          ],
          {
            temperature: storyboardParams.temperature,
            purpose: "workflow_storyboard",
            maxTokens: storyboardParams.maxTokens,
            config: ctx.config.llm,
            timeoutMs: LONG_FORM_LLM_TIMEOUT_MS,
          }
        );

        tokensUsed += Math.ceil(response.length / 4);

        const parsed = extractJSON(response);
        const result = StoryboardSchema.safeParse(parsed);

        if (result.success) {
          const generatedById = new Map(
            result.data.scenes.map((s) => [s.id, s])
          );
          // 补全不是增删镜：缺镜、重复或未知id会使角色/媒体错配，必须重试或降级。
          if (
            result.data.scenes.length !== scenes.length ||
            generatedById.size !== scenes.length ||
            new Set(scenes.map((s) => s.id)).size !== scenes.length ||
            !scenes.every((s) => generatedById.has(s.id))
          ) {
            log.warn(
              `Storyboard batch attempt ${attempt} scene identity mismatch`
            );
            continue;
          }
          // 回填解析层导演产出：cameraMovement / actionBeat 是解析器基于「全剧本
          // 记忆」设计的运动节拍（相邻镜不重复、动作跨镜连贯），storyboard LLM
          // 只负责 imagePrompt 精修，不应覆盖这份导演意图。按 scene id 回填，
          // 解析层有值则优先，缺失时保留 storyboard LLM 自身的值。
          const merged = scenes.map((src) => {
            const sc = generatedById.get(src.id)!;
            return {
              ...src,
              ...sc,
              // 连续性设定由全剧本决定，补全空值或局部改写不能清空地点、换装和轴线。
              locationKey: src.locationKey ?? sc.locationKey,
              characterOutfits: src.characterOutfits ?? sc.characterOutfits,
              screenSide: src.screenSide ?? sc.screenSide,
              cameraMovement: src?.cameraMovement ?? sc.cameraMovement,
              actionBeat: src?.actionBeat ?? sc.actionBeat,
            };
          });
          return { scenes: merged as SceneArtifact[], tokensUsed };
        }

        log.warn(`Storyboard batch attempt ${attempt} validation failed`);
      } catch (err) {
        log.warn(
          `Storyboard batch attempt ${attempt} failed: ${err instanceof Error ? err.message : "Unknown"}`
        );
      }
    }

    return { scenes: [], tokensUsed };
  }

  /** 降级方案：简单拼接 prompt */
  private buildFallbackScenes(
    scenes: StoryboardInput["script"]["scenes"],
    charRef: Array<{ name: string; canonicalPrompt: string }>,
    style?: string | null
  ): SceneArtifact[] {
    return scenes.map((s, idx) => {
      const charPrompts = s.characters
        .map((name) => {
          const ref = charRef.find((c) => c.name === name);
          return ref ? ref.canonicalPrompt : name;
        })
        .join(", ");

      // 情绪语法替代原 `${emotion} mood` 写法：后者正是 emotion-grammar.ts 文件头
      // 点名要消灭的「只标注不画出」——高潮镜因此被渲染成平静插画。改用夸张表情词 +
      // 漫画符号（画风门控，写实/油画自动无符号），与手动路径同源。
      const emotionPhrase = buildEmotionPhrase(
        s.emotion,
        inferEmotionIntensity(s.emotion, s.shotType),
        style
      );

      const imagePrompt = [
        charPrompts,
        s.description,
        `${s.shotType} shot`,
        emotionPhrase,
        "masterpiece, best quality, highly detailed",
      ]
        .filter(Boolean)
        .join(", ");

      return {
        ...s,
        id: s.id,
        order: idx + 1,
        shotType: s.shotType,
        description: s.description,
        imagePrompt,
        characters: s.characters,
        dialogue: s.dialogue,
        narration: s.narration,
        emotion: s.emotion,
        duration: s.duration,
        // 透传解析层导演产出（此前硬置 undefined，运镜/节拍全丢失）
        cameraMovement: s.cameraMovement,
        actionBeat: s.actionBeat,
        transition: undefined,
      };
    });
  }

  private splitBatches<T>(items: T[], size: number): T[][] {
    const batches: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
      batches.push(items.slice(i, i + size));
    }
    return batches;
  }
}
