/**
 * Agent I/O Zod Schemas（Stage 3.4）
 *
 * 目的：给 workflow 节点间传递的数据加"运行时强校验"。TypeScript 的
 * `as` / `JSON.parse` 下游不会报错；Zod 能在节点边界把错误提早截获，
 * 并在 workflow persistence 反序列化时自动恢复类型。
 *
 * 设计：
 * - 不替换现有 `types.ts` 的 interface —— 它们作为 `z.infer<typeof Schema>` 的显式对齐版本
 * - 每个 Agent 暴露 Input/Output schema，供 state-machine / executor 校验
 * - 复用现有 script-parser-agent 内的 SceneScriptSchema 定义，避免重复
 */

import { z } from "zod";
import { normalizeScreenSide } from "@/lib/timed-storyboard-direction";
import { CAMERA_MOVEMENTS } from "@/lib/prompts";
import { HOOK_TYPES } from "@/types/series-bible";

// ============ 基础原语 ============

const ShotTypeSchema = z.string(); // 允许自定义字符串；UI 层枚举
const EmotionSchema = z.string();

/**
 * 运镜枚举（13 值，与 video-prompt 的 CAMERA_MOVEMENTS 唯一真源对齐）。
 * LLM 导演增强：解析器 / 视频导演产出的运镜都收窄到此枚举，非法值在校验层
 * 用 .catch(undefined) 回落（不因运镜写错让整镜结构校验失败）。
 */
export const CameraMovementSchema = z.enum(CAMERA_MOVEMENTS);

/**
 * 地点标签校验：LLM 产出的地点短标签。
 * trim 后空串归一为 undefined（不落无意义空值）；超 30 字截断（防 LLM 写成整段描述）。
 * 全程 .catch(undefined) 兜底：非字符串等异常值不因它让整镜结构校验失败。
 */
export const LocationKeySchema = z
  .string()
  .optional()
  .transform((v) => {
    const trimmed = v?.trim();
    if (!trimmed) return undefined;
    return trimmed.length > 30 ? trimmed.slice(0, 30) : trimmed;
  })
  .catch(undefined);

/**
 * 分镜级换装标注校验：LLM 产出的 [{name:角色名, outfit:服装短语}]。
 * - 元素级：name 非空 trim；outfit 非空 trim，超 20 字截断（防 LLM 写成整段描述）。
 * - 数组级：过滤掉 name/outfit 任一为空的条目；空数组归一为 undefined（不落无意义空值）。
 * - 全程 .catch(undefined) 兜底：非数组等异常值不因它让整镜结构校验失败（绝大多数分镜没有它）。
 */
export const CharacterOutfitsSchema = z
  .array(
    // 元素级宽松 trim（不 min 校验）：把非法元素留到数组级过滤，
    // 避免单个空条目让整数组 parse 失败后被外层 .catch 整体丢弃。
    z.object({
      name: z.string().trim(),
      outfit: z
        .string()
        .trim()
        .transform((v) => (v.length > 20 ? v.slice(0, 20) : v)),
    })
  )
  .optional()
  .transform((arr) => {
    if (!arr) return undefined;
    const cleaned = arr.filter((o) => o.name && o.outfit);
    return cleaned.length > 0 ? cleaned : undefined;
  })
  .catch(undefined);

/**
 * 角色站位（180 度轴线）—— {"角色名": "left" | "right" | "center"}。
 *
 * 为什么需要：对话戏是漫剧的绝对主体，而全库此前没有任何轴线概念——
 * LLM 每镜独立描述"某某在画面左侧"，无机制保证跨镜一致，结果 A 和 B 每两三镜
 * 就左右互换、视线对不上（两人都看向画面右边，像各自对着空气说话）。
 * 这在真人剪辑里是明确事故，在漫剧里观众说不出为什么，只会觉得"看着晕"。
 *
 * 作用域跟随 locationKey：换地点即新的一场戏，可重新定轴。
 * 宽容降级（对齐 LocationKeySchema 风格）：非法值回落 undefined，
 * 不因它让整镜结构校验失败——站位是增强项，缺了不该阻断解析。
 */
export const ScreenSideSchema = z
  .record(
    z.string(),
    z.preprocess(normalizeScreenSide, z.enum(["left", "right", "center"]))
  )
  .optional()
  .transform((rec) => {
    if (!rec) return undefined;
    const entries = Object.entries(rec).filter(([name]) => name.trim());
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
  })
  .catch(undefined);

// ============ ScriptArtifact ============

export const SceneScriptZ = z.object({
  id: z.number(),
  shotType: ShotTypeSchema,
  description: z.string().min(10),
  characters: z.array(z.string()),
  dialogue: z.string().nullable(),
  narration: z.string().nullable(),
  emotion: EmotionSchema,
  duration: z.number().min(1).max(60),
  // Stage 1.8：可选的镜头语言字段
  cameraAngle: z.string().optional(),
  lighting: z.string().optional(),
  composition: z.string().optional(),
  colorPalette: z.string().optional(),
  // LLM 导演增强：运镜（13 值枚举，非法回落 undefined）+ 运动节拍（中文可选）
  cameraMovement: CameraMovementSchema.optional().catch(undefined),
  actionBeat: z.string().optional(),
  beatType: z
    .enum(["impact", "reveal", "emotional", "calm"])
    .optional()
    .catch(undefined),
  isClimax: z.boolean().optional().catch(undefined),
  // 环境一致性：地点短标签（同地点共用同值，供场景锚定图分组）
  locationKey: LocationKeySchema,
  // 尾帧衔接下一镜（可选）：同地点且动作/时间连续时置 true，映射 Scene.videoLinkNext。
  // 非布尔等异常值 .catch(undefined) 兜底，不因它让整镜结构校验失败。
  linkNext: z.boolean().optional().catch(undefined),
  // 分镜级换装标注（仅剧情非默认着装时出现，供场景定妆照换装）
  characterOutfits: CharacterOutfitsSchema,
  // 180 度轴线：角色站位（多人对话戏必填）。同一 locationKey 内某角色的站位
  // 不得跨镜翻转，否则观众看到角色左右位置随机互换、视线对不上——这是
  // AI 漫剧最难察觉但最伤质感的破绽。宽容降级：非法值回落 undefined。
  screenSide: ScreenSideSchema,
});

export const ScriptArtifactZ = z.object({
  title: z.string().min(1),
  scenes: z.array(SceneScriptZ).min(1),
  characters: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string().min(5),
      })
    )
    .min(1),
  // 断点设计：与创作路径 drama-script-agent.ts 的 hookType 同源（HOOK_TYPES），
  // 供史官读取与钩子类型轮换。可选 + catch：老数据/漏填不阻断解析。
  hookType: z.enum(HOOK_TYPES).optional().catch(undefined),
  endingHook: z.string().optional().catch(undefined),
  segments: z.number().optional(),
});

export const ScriptParserInputZ = z.object({
  text: z.string().min(1),
});

// ============ CharacterBible ============

export const AppearanceZ = z.object({
  gender: z.string(),
  age: z.string(),
  hairStyle: z.string(),
  hairColor: z.string(),
  faceShape: z.string(),
  eyeColor: z.string(),
  bodyType: z.string(),
  skinTone: z.string(),
  height: z.string(),
  clothing: z.string(),
  accessories: z.string(),
});

export const VoiceProfileZ = z.object({
  gender: z.string(),
  age: z.string(),
  tone: z.string(),
});

/**
 * 语言指纹 — 对白差异化的依据。
 * 圣经原本 11 个字段全是外貌，写对白的环节拿不到「这个角色怎么说话」，
 * 结果全剧所有人一套中性书面语。检验标准：遮掉角色名能否认出是谁在说。
 * 全字段可选 + catch：LLM 漏填不阻断建档（外貌才是圣经的刚需产物）。
 */
export const SpeechFingerprintZ = z.object({
  register: z.string().optional().catch(undefined),
  sentenceStyle: z.string().optional().catch(undefined),
  verbalTic: z.string().optional().catch(undefined),
  taboo: z.string().optional().catch(undefined),
});

/**
 * 戏剧功能 — 角色凭什么留在这个故事里。
 * 无功能定位的配角是废戏，会稀释爽点密度；反派缺 want 则动机崩坏（为坏而坏）。
 */
export const DramaticFunctionZ = z.object({
  role: z.string().optional().catch(undefined),
  want: z.string().optional().catch(undefined),
  obstacle: z.string().optional().catch(undefined),
  action: z.string().optional().catch(undefined),
  flaw: z.string().optional().catch(undefined),
});

export const CharacterBibleEntryZ = z.object({
  name: z.string().min(1),
  description: z.string().min(5),
  canonicalPrompt: z.string().min(10),
  appearance: AppearanceZ,
  voiceProfile: VoiceProfileZ,
  speechFingerprint: SpeechFingerprintZ.optional().catch(undefined),
  dramaticFunction: DramaticFunctionZ.optional().catch(undefined),
  appearances: z.array(z.number()),
});

export const CharacterBibleZ = z.object({
  characters: z.array(CharacterBibleEntryZ).min(1),
});

export const CharacterBibleInputZ = z.object({
  script: ScriptArtifactZ,
  existingCharacters: z
    .array(
      z.object({
        name: z.string(),
        description: z.string().nullable().optional(),
        referenceImages: z.array(z.string()).optional(),
      })
    )
    .optional(),
});

// ============ Storyboard ============

export const SceneArtifactZ = z.object({
  id: z.number(),
  order: z.number(),
  shotType: ShotTypeSchema,
  description: z.string().min(10),
  imagePrompt: z.string().min(20),
  characters: z.array(z.string()),
  dialogue: z.string().nullable(),
  narration: z.string().nullable(),
  emotion: EmotionSchema,
  duration: z.number().min(1).max(60),
  cameraMovement: z.string().nullable().optional(),
  actionBeat: z.string().nullable().optional(),
  transition: z.string().nullable().optional(),
  // 环境一致性：地点短标签（供场景锚定图分组）
  locationKey: LocationKeySchema,
  // 分镜级换装标注（仅剧情非默认着装时出现，供场景定妆照换装）
  characterOutfits: CharacterOutfitsSchema,
  // 角色站位：从解析层透传到分镜层，供出图 prompt 表达轴线
  screenSide: ScreenSideSchema,
});

export const StoryboardArtifactZ = z.object({
  scenes: z.array(SceneArtifactZ).min(1),
});

export const StoryboardInputZ = z.object({
  script: ScriptArtifactZ,
  characterBible: CharacterBibleZ,
});

// ============ Image ============

export const ImageArtifactZ = z.object({
  sceneId: z.number(),
  imageUrl: z.string().url(),
  strategy: z.string(),
  attempts: z.number(),
  quality: z
    .object({
      score: z.number(),
      reasons: z.array(z.string()).optional(),
    })
    .optional(),
});

export const ImageGenerationInputZ = z.object({
  scene: SceneArtifactZ,
  characterBible: CharacterBibleZ,
  existingReferenceImages: z.record(z.string(), z.string()).optional(),
});

// ============ 便捷校验函数 ============

/**
 * 在 agent 边界校验输出；失败时打印详细错误并抛出。
 * 使用示例：
 *   const parsed = validateAgentOutput(ScriptArtifactZ, llmRaw, "script_parser");
 */
export function validateAgentOutput<T>(
  schema: z.ZodType<T>,
  data: unknown,
  agentName: string
): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issues = result.error.issues
    .map((i) => `- ${i.path.join(".")}: ${i.message}`)
    .join("\n");
  throw new Error(`[${agentName}] output schema validation failed:\n${issues}`);
}

/** 非破坏性校验：失败返回 null，供降级路径使用 */
export function tryValidateAgentOutput<T>(
  schema: z.ZodType<T>,
  data: unknown
): T | null {
  const result = schema.safeParse(data);
  return result.success ? result.data : null;
}

// ============ Inferred types ============
// 导出 infer 类型；建议新代码直接用这些类型（与 schema 同源），避免 interface 漂移。

export type InferredScriptArtifact = z.infer<typeof ScriptArtifactZ>;
export type InferredCharacterBible = z.infer<typeof CharacterBibleZ>;
export type InferredStoryboardArtifact = z.infer<typeof StoryboardArtifactZ>;
export type InferredImageArtifact = z.infer<typeof ImageArtifactZ>;
