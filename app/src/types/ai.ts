/**
 * AI 服务相关类型定义
 */

/** 认证方式 */
export type AuthType = "API_KEY" | "CHATGPT_TOKEN" | "OAUTH";

/** AI 服务配置（用户的 provider 配置） */
export interface AIServiceConfig {
  /** 已保存的用户模型配置 ID，供平台写作任务复用同一配置。 */
  configId?: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  /** 当前文字模型明确声明的单次输出上限，不含输入上下文。 */
  maxOutputTokens?: number;
  /**
   * 协议标识。值来自 DB（UserAIConfig.apiProtocol / AIProvider.apiProtocol）
   * 这一开放输入，由 lib/ai-config.ts 装配处的 isAIProviderProtocol 白名单校验
   * 把关：未知协议显式抛错，而非静默当 openai 处理。
   *
   * 空串是合法值且必须保留：视频 / TTS 的历史配置没有显式 protocol，
   * provider-factory 对空协议会退化为按 baseUrl 推断（见 getVideoProvider /
   * getTTSProvider 的 baseUrl 兼容分支）。收窄成纯枚举会把这批旧配置打死。
   */
  protocol: AIProviderProtocol | "";
  authType?: AuthType;
  /** 服务端从配置行绑定的归属；不能由浏览器扩展配置覆盖。 */
  configOwnerId?: string;
  /**
   * provider 特有的扩展配置：来自 UserAIConfig.extraConfig（jsonb）。
   * 承载各家非标准字段，如 GPT-SoVITS 的参考音频路径 refAudioPath / promptText 等。
   * 仅收窄为字符串键值对（非字符串值在装配层被过滤）。
   */
  extraConfig?: Record<string, string>;
}

/** LLM 消息 */
export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** LLM 调用选项 */
export interface LLMOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  config?: AIServiceConfig;
  /** 已确认自动执行：禁止传输层重试，未知结果交由持久回执核对。 */
  disableRetries?: boolean;
  /** 通过支持流式的兼容接口渐进接收，完成后仍返回整段正文。 */
  stream?: boolean;
  /** 仅显式请求结构化回复的调用使用。进度和回执不包含正文。 */
  jsonResponse?: {
    schema?: Record<string, unknown>;
    objectOnly?: boolean;
    onRequestId?: (id: string) => void;
    onProgress?: (chars: number) => Promise<void>;
  };
  /** 运行记录里的用途代码，例如 storyboard_part。见 services/ai/model-call.ts。 */
  purpose?: string;
  /** 运行记录里的集、场、段编号，只写编号，不写内容。 */
  unit?: string;
  /** 正常返回后拿到一个函数，内容没通过核对时用它补记原因代码。 */
  onRecord?: (reject: (code: string) => void) => void;
  /** 私有写作素材仅记录脱敏观测元数据，原文不进入外部trace。 */
  redactObservability?: boolean;
  /**
   * 单次调用超时（毫秒）。Hotfix2 引入：
   * 上游 LLM 中转站偶发卡住到 100+ 秒会导致 Cloudflare 524。
   * 在 chatCompletion facade 层用 Promise.race 实现，对所有 provider 通用。
   * 超时不会取消底层 fetch（无法跨 provider 注入 signal），但能让上层快速进入重试。
   */
  timeoutMs?: number;
}

/** 图像生成选项 */
export interface ImageGenerationOptions {
  prompt: string;
  /** 单张参考图（向后兼容；若提供 referenceImages 则优先用后者） */
  referenceImage?: string;
  /** 多张参考图（Stage 1.4 引入，用于 IP-Adapter 类多 reference 场景） */
  referenceImages?: string[];
  /** 负向提示词（Stage 1.4 引入；provider 能支持则传递，否则降级拼到 prompt 中） */
  negativePrompt?: string;
  aspectRatio?: import("@/lib/assets/image-options").AssetImageRatio;
  /** 经服务端模型能力校验的精确像素尺寸。 */
  size?: string;
  style?: string;
  /**
   * 随机种子；同一角色跨镜头复用同一 seed，可显著提升外貌一致性。
   * provider 不支持时会被透传忽略（OpenAI DALL-E 等），不影响功能。
   */
  seed?: number;
  config?: AIServiceConfig;
  /** 单次生成超时（毫秒）；缺省用 facade 层默认（3 分钟） */
  timeoutMs?: number;
  /** 已确认自动执行：禁止传输重试及另一个供应商兜底，未知结果交由receipt核对。 */
  disableRetries?: boolean;
}

/** 视频生成选项 */
export interface VideoGenerationOptions {
  imageUrl: string;
  prompt?: string;
  /**
   * 请求时长（秒）。语义：调用方期望的单段时长。
   * - 接受 duration 参数的 provider 会在内部吸附到自家合法档位。Muse Video 2
   *   接受 4–30 秒整数，其他通道仍按各自能力表处理。
   * - 忽略 duration 的 provider（flow2api/Veo）透传忽略。
   * 分段生成（segmented-video）会为每段传入已规划好的档位或 undefined。
   */
  duration?: number;
  /** 视频输出档位；异步视频中转站（如 gv6）支持 480p/720p/1080p。 */
  resolution?: "480p" | "720p" | "1080p";
  /** 受鉴权保护的视频下载先转存到当前用户目录，返回可预览的普通 URL。 */
  storageContext?: { userId: string; projectId?: string };
  /** 上游接受后立即留存原任务 ID；回调失败时不得再次提交。 */
  onTaskSubmitted?: (taskId: string) => Promise<void>;
  /** 已有上游任务时只续查/下载，不重新创建。由受信任的服务端设置。 */
  resumeTaskId?: string;
  /** 作者确认过可以换 Muse 账号继续，仅对这一次提交有效。 */
  allowAccountSwitch?: boolean;
  /** 画幅；与图像端一致，便于 i2v provider 路由（flow2api/Veo 横/竖屏）。 */
  aspectRatio?: "1:1" | "9:16" | "16:9" | "21:9" | "4:3" | "3:4";
  /** 参考图 URL 列表（R2V 多参考图语义；目前 flow2api-video 使用） */
  referenceImages?: string[];
  /**
   * 尾帧图 URL（首尾帧衔接）：与 imageUrl（首帧）配对时 provider 路由到
   * FL（首尾帧插值）模型；通常传下一分镜的图片，实现相邻镜头无缝衔接。
   * 与 referenceImages 互斥消费：有尾帧时角色参考图不再混入图片输入。
   */
  lastFrameImage?: string;
  /**
   * 随机种子（v2 引入）；与图像端共用同一 identitySeed = FNV-1a(characterId)。
   * provider 不支持时透传忽略；目前 flow2api-video 在 message 元数据中携带。
   */
  seed?: number;
  /**
   * 身份维持前缀（v2 引入）：从 CharacterBible.canonicalPrompt 截取的核心外貌片段（≤200 字符）。
   * Provider 在拼最终 prompt 时会前置注入，强制视频模型遵循角色 DNA。
   * 与 image 端 openai-compatible.ts 的 FACE_ANCHOR_SUFFIX 互补：图像锁脸，视频锁身份。
   */
  identityPrompt?: string;
  /** 生成超时（毫秒）；默认 5 分钟，防止上游 API 卡死导致请求无限挂起。 */
  timeoutMs?: number;
  config?: AIServiceConfig;
}

/** TTS 合成选项 */
export interface TTSOptions {
  text: string;
  voiceId?: string;
  speed?: number;
  /**
   * 情绪（批3 引入）：项目内部情绪枚举
   * neutral|happy|sad|angry|surprised|fear。provider 各自映射到自家情绪能力
   * （火山 emotion 参数 / ElevenLabs voice_settings）；neutral/未知/缺省不做调整。
   */
  emotion?: string;
  config?: AIServiceConfig;
}

/** AI 服务类别 — 与 Prisma enum AICategory 对齐 */
export type AICategory = "LLM" | "IMAGE" | "VIDEO" | "TTS";

/**
 * AI Provider 协议类型。
 *
 * 单一真源：必须与 `services/ai/provider-factory.ts` 四个 get*Provider 的
 * switch case 一一对应。新增 provider 时两处同步补齐，否则该协议在类型层
 * 不可见（曾漏掉 flow2api / fish-audio / runway 三个已在跑的协议）。
 */
export const AI_PROVIDER_PROTOCOLS = [
  "openai",
  "claude",
  "gemini",
  "grok",
  "replicate",
  "fal",
  "siliconflow",
  "proxy-unified",
  "flow2api",
  "muse2api",
  "minimax2api",
  "minimax",
  "luma",
  "jimeng-cli",
  "runway",
  "kling",
  "volcengine",
  "elevenlabs",
  "gpt-sovits",
  "fish-audio",
] as const;

export type AIProviderProtocol = (typeof AI_PROVIDER_PROTOCOLS)[number];

/**
 * 运行时白名单校验：DB 里的 apiProtocol 是开放字符串（用户可自建 provider），
 * 装配 AIServiceConfig 前必须过这道闸，否则未知协议会被 provider-factory 的
 * switch default 静默当 openai 处理，表现为"配了 X 协议却按 OpenAI 发请求"
 * 的难排查故障。
 */
export function isAIProviderProtocol(
  value: unknown
): value is AIProviderProtocol {
  return (
    typeof value === "string" &&
    (AI_PROVIDER_PROTOCOLS as readonly string[]).includes(value)
  );
}
