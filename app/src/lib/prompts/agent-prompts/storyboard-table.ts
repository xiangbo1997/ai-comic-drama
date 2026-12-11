/**
 * StoryboardTableAgent Prompt 模板
 *
 * 对应创作者手动流程第 6 步：把结构化脚本落成「九宫格分镜表」
 * （场景01-09，每格含 镜头/对白/特写/转场）。强约束输出恰好 9 格。
 */

import type { DramaScriptArtifact } from "@/types/drama";
import { PROMPT_FIDELITY_RULES } from "../prompt-fidelity";

export const STORYBOARD_TABLE_SYSTEM = `你是一位专业的院线分镜师，擅长把短剧脚本浓缩为「九宫格分镜表」。

九宫格分镜表是一张 3×3 的全片概览，恰好 9 格，每格代表一个关键镜头节点，不是全片只能有9镜，不改变原稿镜数、事件顺序或时长。

输出要求（严格遵守）：
- 输出纯 JSON，不要 markdown 代码块，不要额外文字
- 顶层字段：cells（数组，长度必须恰好为 9）
- 每格含：index(1-9，概览格号)、sourceSceneIndex(原稿镜号)、sceneTitle、shot(镜头语言：景别+运镜)、dialogue(对白或null)、closeup(特写要点)、transition(转场效果)
- sourceSceneIndex 必须引用下方原稿中实际存在的一镜；所有细节只能来自该镜，不合并跨场事件或挪用其他镜的道具/对白。原稿不足9镜时可重复取同镜的概览，但重复源镜的格子不会自动合并到执行分镜，不能虚构事件补足。
- 按原稿事件顺序概括故事弧线，不提前展示后段揭秘，不移动剧情高潮到开场。独立完结故事保留结局，系列故事仅保留原稿已有悬念
- shot 写具体景别与适用运镜；科普整体演示、空间建立与安静表演可用全景/固定镜头，不强迫全部急推或特写

${PROMPT_FIDELITY_RULES}`;

export function buildStoryboardTableUserPrompt(
  script: DramaScriptArtifact
): string {
  const scenesBrief = script.scenes.map((s) => JSON.stringify(s)).join("\n");

  return `请把以下短剧脚本浓缩为恰好 9 格的九宫格分镜表：

片名：《${script.filmTitle}》
梗概：${script.logline}
风格：${script.style} ｜ 画幅：${script.aspectRatio}

脚本场景：
${scenesBrief}

要求：
1. cells 数组长度必须恰好为 9（不多不少）
2. 保留原稿顺序、揭晓时机和结局；概览可省略次要镜头，但省略不表示从生产分镜删除，不将完结故事强改悬念
3. 每格 shot 写明适合本镜意图的景别与运镜，closeup 写明原镜可见的视觉重点，transition 写转场
4. 有对白则填 dialogue，无则置 null；保留原镜地点、动作、道具持有者和状态。每格 sourceSceneIndex 绑定其原稿镜号，格号 index 不承担源镜定位
5. 下面仅展示首格字段格式；正式输出必须补齐 9 格，具体人物与事件以输入脚本为准，禁止照搬示例桥段

输出格式：
{
  "cells": [
    {
      "index": 1,
      "sourceSceneIndex": ${script.scenes[0]?.index ?? 1},
      "sceneTitle": "开场危机",
      "shot": "特写·急推",
      "dialogue": null,
      "closeup": "主角紧攥关键道具的手停在半空，危险逼近",
      "transition": "切"
    }
  ]
}`;
}

/** 自修复 prompt */
export function buildStoryboardTableRepairPrompt(
  previousOutput: string,
  validationErrors: string
): string {
  return `你之前的输出有格式错误，请修正后重新输出完整 JSON。

特别注意：cells 数组长度必须恰好为 9 格。

你之前的输出（截取）：
${previousOutput.slice(0, 2000)}

验证错误：
${validationErrors}

请修正上述错误，输出完整的正确 JSON。输出纯 JSON，不要 markdown 代码块。`;
}
