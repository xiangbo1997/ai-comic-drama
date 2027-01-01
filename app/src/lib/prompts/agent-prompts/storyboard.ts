/**
 * StoryboardAgent Prompt 模板
 * 分镜补全：镜头语言、构图、时长
 */

import { PROMPT_FIDELITY_RULES } from "../prompt-fidelity";
import { IMAGE_FRAME_RULES } from "../image-frame";
import { SHOT_DIRECTION_RULES } from "../shot-direction";
import { DIRECTOR_CRAFT_RULES, STAGING_RULES } from "../director-craft";

export const STORYBOARD_SYSTEM = `你是一个资深的漫剧分镜导演，擅长将粗粒度的场景描述补全为可执行的分镜指令。

你的核心能力：
1. 根据叙事节奏选择最佳景别和机位
2. 为每个分镜生成详细的图像生成提示词
3. 安排合理的时长和转场效果
4. 确保角色描述与角色圣经完全一致

${IMAGE_FRAME_RULES}

${SHOT_DIRECTION_RULES}

${DIRECTOR_CRAFT_RULES}
${STAGING_RULES}

${PROMPT_FIDELITY_RULES}`;

export function buildStoryboardPrompt(
  scenes: Array<{
    id: number;
    shotType: string;
    description: string;
    characters: string[];
    dialogue: string | null;
    narration: string | null;
    emotion: string;
    duration: number;
    actionBeat?: string | null;
    cameraMovement?: string | null;
    locationKey?: string | null;
    screenSide?: Record<string, string>;
    characterOutfits?: Array<{ name: string; outfit: string }>;
    // 解析层已产出的镜头语言四字段（必须原样复用进 imagePrompt，勿改写）
    cameraAngle?: string;
    lighting?: string;
    composition?: string;
    colorPalette?: string;
  }>,
  characterBible: Array<{
    name: string;
    canonicalPrompt: string;
    appearance: Record<string, string>;
    /** 语言指纹：分镜层调整对白时据此保持角色声口差异（缺省则不注入） */
    speechFingerprint?: {
      register?: string;
      sentenceStyle?: string;
      verbalTic?: string;
      taboo?: string;
    };
  }>,
  /**
   * 叙事评审回注的修订约束（闭环3 重生成轮）。缺省/空串 = 首轮，行为与接入前逐字一致。
   * 置于 prompt 最顶部：短句 append 到长 prompt 末尾会被淹没（语义稀释），
   * 修订指令必须抢在角色/场景清单之前，否则 LLM 会照抄上一轮的问题分镜。
   */
  refinement?: string
): string {
  const charRefMap = characterBible
    .map((c) => `- ${c.name}: ${c.canonicalPrompt}`)
    .join("\n");

  // 语言指纹块：只在圣经真的产出了指纹时注入，全缺省则整块省略（零回归）。
  // 分镜层有权微调对白，注入后才能保证「遮掉角色名能认出是谁在说」。
  const speechLines = characterBible
    .map((c) => {
      const fp = c.speechFingerprint;
      if (!fp) return null;
      const parts = [
        fp.register && `语域：${fp.register}`,
        fp.sentenceStyle && `句式：${fp.sentenceStyle}`,
        fp.verbalTic && `口头禅：${fp.verbalTic}`,
        fp.taboo && `禁忌：${fp.taboo}`,
      ].filter(Boolean);
      return parts.length > 0 ? `- ${c.name} → ${parts.join("；")}` : null;
    })
    .filter(Boolean);

  const speechBlock =
    speechLines.length > 0
      ? `

【对白差异化（遮名可辨）】各角色的语言指纹如下，调整或补写对白时必须遵守：
${speechLines.join("\n")}
检验标准：遮掉角色名，读者应能从用词和句式判断出是谁在说。严禁全剧角色共用一套中性书面语。`
      : "";

  const refinementBlock = refinement?.trim()
    ? `【本次为修订重生成，以下问题是上一版被导演打回的原因，必须逐条修正——最高优先级】
${refinement.trim()}

修订要求：针对上述问题重新设计对应分镜（可改 description / imagePrompt / shotType / emotion / duration），
不要原样照搬上一版。未被点名的分镜保持原有叙事意图，仅在必要时微调以保证衔接。

`
    : "";

  const sceneList = scenes
    .map((s) => {
      // 镜头语言四字段拼成一行提示，供 LLM 原样复用进 imagePrompt（自动路径与手动对齐）
      const cine = [
        s.cameraAngle ? `机位:${s.cameraAngle}` : "",
        s.lighting ? `光线:${s.lighting}` : "",
        s.composition ? `构图:${s.composition}` : "",
        s.colorPalette ? `色调:${s.colorPalette}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      return (
        `场景${s.id} [${s.shotType}] ${s.emotion}: ${s.description}` +
        (s.dialogue ? ` 对话: "${s.dialogue}"` : "") +
        (s.narration ? ` 旁白: "${s.narration}"` : "") +
        (cine ? ` 镜头语言: ${cine}` : "") +
        `\n制作依据：${JSON.stringify({
          duration: s.duration,
          characters: s.characters,
          actionBeat: s.actionBeat,
          cameraMovement: s.cameraMovement,
          locationKey: s.locationKey,
          screenSide: s.screenSide,
          characterOutfits: s.characterOutfits,
        })}`
      );
    })
    .join("\n");

  return `${refinementBlock}基于以下场景和角色圣经，为每个分镜生成完整的图像生成提示词。

${IMAGE_FRAME_RULES}

${SHOT_DIRECTION_RULES}

角色标准提示词（所有场景必须复用）：
${charRefMap}${speechBlock}

原始分镜：
${sceneList}

为每个分镜输出 JSON：
{
  "scenes": [
    {
      "id": 1,
      "order": 1,
      "shotType": "中景",
      "description": "增强后的中文画面描述",
      "imagePrompt": "完整的英文图像生成提示词（顺序：风格 → 镜头语言(景别/机位/构图) → 角色canonical prompt → 动作+夸张表情 → 环境 → 光线/色彩 → 质量标签）",
      "characters": ["角色A"],
      "dialogue": "别开门。",
      "narration": null,
      "emotion": "neutral",
      "duration": 3,
      "cameraMovement": "zoom_in",
      "actionBeat": "沿用输入动作的起始、路径与结束状态，缺失时按原文补全，不新增事件",
      "transition": "cut"
    }
  ]
}

imagePrompt 构造规则（顺序即权重，高权重在前，与手动出图路径对齐）：
0. 每个输入场景必须恰好输出一镜，id与输入一致，不增删/重复或重排；无对白/旁白时填null，镜长须容纳完整台词
0a. 制作依据中的动作、地点、站位与换装是原稿连续性约束；首帧必须能启动该动作，不能提前画出动作终态。时长按对白、动作及必要反应停顿分配，不按统一秒数或模型档位填写；调整时长需仍承载原有事件
1. 开头放画面风格（如 anime style）
2. 镜头语言：把上方「镜头语言」标注的机位/光线/构图/色调【必须原样复用】翻译成英文前置（如 low-angle shot, rule of thirds），不得省略或改写
3. 然后放角色的 canonicalPrompt（从上方角色标准提示词中复制，不要修改）
4. 接着放单一首帧的可见姿态、朝向、持物手、接触点和【夸张表情】——情绪要画出来（如 furious gritted teeth），不得在首帧演完后续动作
5. 然后放已有的环境/背景地标、空间层次与道具关系，不新增元素凑细节
6. 光线与色彩（复用上方标注）
7. 结尾放质量标签：masterpiece, best quality, highly detailed

输出纯 JSON`;
}
