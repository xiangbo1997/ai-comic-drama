import { nativeProviderProtocol } from "@/lib/native-provider-protocol";
import { Cpu, Image, Video, Volume2 } from "lucide-react";
import {
  asyncVideoApiBase,
  usesAsyncVideoApi,
} from "@/lib/async-video-settings";

export type AICategory = "LLM" | "IMAGE" | "VIDEO" | "TTS";

export interface APIProtocol {
  id: string;
  name: string;
  description: string;
  authHeader: string;
  defaultBaseUrl?: string;
  /** 只在对应的预置服务商里出现，自定义服务商不能选。 */
  presetOnly?: boolean;
  endpoints: {
    LLM: {
      main: string;
      list?: string;
    };
    IMAGE: {
      main: string;
      list?: string;
    };
    VIDEO: {
      main: string;
      list?: string;
    };
    TTS: {
      main: string;
      list?: string;
    };
  };
}

export const API_PROTOCOLS: APIProtocol[] = [
  {
    id: "jimeng-cli",
    name: "即梦视频（官方 CLI）",
    description:
      "使用服务器已授权的即梦账号，仅允许管理员绑定的网站账号调用视频模型",
    authHeader: "OAuth",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "jimeng-novel generate-video --no-canvas" },
      TTS: { main: "" },
    },
  },
  {
    id: "proxy-unified",
    name: "通用中转 (统一端点)",
    description: "适用于通过 /chat/completions 统一处理所有请求的中转站",
    authHeader: "Bearer",
    defaultBaseUrl: "",
    endpoints: {
      LLM: { main: "/chat/completions", list: "/models" },
      IMAGE: { main: "/chat/completions" },
      VIDEO: { main: "/chat/completions" },
      TTS: { main: "/chat/completions" },
    },
  },
  {
    id: "openai",
    name: "OpenAI 兼容",
    description:
      "OpenAI API 格式，适用于 OpenAI、DeepSeek、硅基流动、Ollama 等",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.openai.com/v1",
    endpoints: {
      LLM: { main: "/chat/completions", list: "/models" },
      IMAGE: { main: "/images/generations" },
      VIDEO: { main: "/videos/generations", list: "/models" },
      TTS: { main: "/audio/speech" },
    },
  },
  {
    id: "claude",
    name: "Claude (Anthropic)",
    description: "Anthropic Claude API 格式",
    authHeader: "x-api-key",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    endpoints: {
      LLM: { main: "/messages", list: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "gemini",
    name: "Gemini (Google)",
    description: "Google Gemini API 格式",
    authHeader: "key",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    endpoints: {
      LLM: { main: "/models/{model}:generateContent", list: "/models" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "azure-openai",
    name: "Azure OpenAI",
    description: "Microsoft Azure OpenAI 服务",
    authHeader: "api-key",
    endpoints: {
      LLM: {
        main: "/openai/deployments/{deployment}/chat/completions",
        list: "/openai/models",
      },
      IMAGE: { main: "/openai/deployments/{deployment}/images/generations" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "cohere",
    name: "Cohere",
    description: "Cohere API 格式",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.cohere.ai/v1",
    endpoints: {
      LLM: { main: "/chat", list: "/models" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "mistral",
    name: "Mistral AI",
    description: "Mistral AI API 格式（OpenAI 兼容）",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    endpoints: {
      LLM: { main: "/chat/completions", list: "/models" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "grok",
    name: "Grok (xAI)",
    description:
      "xAI/Grok 网关：对话、图像及语音；语音使用 /tts 和 text、voice_id 字段",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.x.ai/v1",
    endpoints: {
      LLM: { main: "/chat/completions", list: "/models" },
      IMAGE: { main: "/images/generations" },
      VIDEO: { main: "" },
      TTS: { main: "/tts", list: "/models" },
    },
  },
  {
    id: "flow2api",
    name: "Flow2API (图片/视频)",
    description:
      "Google Labs Flow 网关：Imagen/Gemini 图片 + Veo 视频，走 /v1/chat/completions + SSE",
    authHeader: "Bearer",
    defaultBaseUrl: "https://flow2api.cloudsentryai.com",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "/v1/chat/completions", list: "/v1/models" },
      VIDEO: { main: "/v1/chat/completions", list: "/v1/models" },
      TTS: { main: "" },
    },
  },
  {
    id: "minimax2api",
    name: "MiniMax2API 视频",
    description:
      "自部署MiniMax网关：H3/H3 Max为5–15秒，Hailuo 2.3为6/10秒无声视频。连接测试仅检查目录，生成按上游计费。",
    authHeader: "Bearer",
    defaultBaseUrl: "https://minimax2api.cloudsentryai.com/v1",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "/v1/videos/generations", list: "/v1/models" },
      TTS: { main: "" },
    },
  },
  {
    id: "muse2api",
    name: "Muse2API",
    description: "Muse 视频接口，支持起始参考图及多图参考",
    authHeader: "Bearer",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "/v1/videos", list: "/v1/models" },
      TTS: { main: "" },
    },
  },
  {
    id: "kling",
    name: "Kling 可灵",
    description: "可灵原生图生视频接口（API Key，兼容旧版 AK/SK）",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api-beijing.klingai.com",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "/v1/videos/image2video" },
      TTS: { main: "" },
    },
  },
  {
    id: "gpt-sovits",
    name: "GPT-SoVITS (语音克隆)",
    description:
      "自建 GPT-SoVITS 网关：参考音频克隆式中文 TTS，走 POST /tts；参考音频需先经 /upload_ref 上传拿到服务端路径",
    authHeader: "Bearer",
    defaultBaseUrl: "https://weed-attachment-section-knife.trycloudflare.com",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "/tts" },
    },
  },
  {
    id: "minimax",
    name: "MiniMax 官方",
    description: "MiniMax 官方视频接口，测试只核对密钥，不提交视频",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.minimax.io",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "/v1/video_generation" },
      TTS: { main: "" },
    },
  },
  {
    id: "luma",
    name: "Luma",
    description: "Luma 官方视频接口，图片需要公网能访问的地址",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.lumalabs.ai",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "/dream-machine/v1/generations" },
      TTS: { main: "" },
    },
  },
  {
    id: "fish-audio",
    name: "Fish Audio",
    description: "Fish Audio 官方语音接口，音色使用声音编号",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.fish.audio",
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "/v1/tts" },
    },
  },
  {
    id: "runway",
    name: "Runway",
    description: "Runway 官方视频接口",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.dev.runwayml.com",
    presetOnly: true,
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "/v1/image_to_video" },
      TTS: { main: "" },
    },
  },
  {
    id: "fal",
    name: "Fal.ai",
    description: "Fal.ai 官方图片接口",
    authHeader: "Bearer",
    defaultBaseUrl: "https://fal.run",
    presetOnly: true,
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "/{model}" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "replicate",
    name: "Replicate",
    description: "Replicate 官方图片接口",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.replicate.com",
    presetOnly: true,
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "/v1/predictions" },
      VIDEO: { main: "" },
      TTS: { main: "" },
    },
  },
  {
    id: "volcengine",
    name: "火山引擎",
    description: "火山引擎官方语音接口",
    authHeader: "Bearer",
    defaultBaseUrl: "https://openspeech.bytedance.com",
    presetOnly: true,
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "/api/v1/tts" },
    },
  },
  {
    id: "elevenlabs",
    name: "ElevenLabs",
    description: "ElevenLabs 官方语音接口",
    authHeader: "Bearer",
    defaultBaseUrl: "https://api.elevenlabs.io/v1",
    presetOnly: true,
    endpoints: {
      LLM: { main: "" },
      IMAGE: { main: "" },
      VIDEO: { main: "" },
      TTS: { main: "/text-to-speech/{voice}" },
    },
  },
];

export function getProtocolsForCategory(category: AICategory): APIProtocol[] {
  return API_PROTOCOLS.filter((protocol) => {
    if (protocol.presetOnly) return false;
    const endpoint = protocol.endpoints[category]?.main;
    return endpoint && endpoint.length > 0;
  });
}

const PRIMARY_PROTOCOL_IDS: Record<AICategory, string[]> = {
  LLM: ["openai", "claude", "gemini"],
  IMAGE: ["openai", "grok"],
  VIDEO: ["openai", "muse2api", "minimax2api", "jimeng-cli"],
  TTS: ["openai", "grok"],
};

export function getPrimaryProtocolsForCategory(
  category: AICategory
): APIProtocol[] {
  const available = getProtocolsForCategory(category);
  const primaryIds = new Set(PRIMARY_PROTOCOL_IDS[category] || []);
  const primary = available.filter((protocol) => primaryIds.has(protocol.id));
  return primary.length > 0 ? primary : available;
}

export function getAdvancedProtocolsForCategory(
  category: AICategory
): APIProtocol[] {
  const available = getProtocolsForCategory(category);
  const primaryIds = new Set(
    getPrimaryProtocolsForCategory(category).map((protocol) => protocol.id)
  );
  return available.filter((protocol) => !primaryIds.has(protocol.id));
}

export interface CustomModel {
  id: string;
  name: string;
  protocol?: string;
}

export interface AIModel {
  id: string;
  name: string;
  costPerUnit?: number;
  description?: string;
}

export interface AIProvider {
  id: string;
  name: string;
  slug: string;
  category: "LLM" | "IMAGE" | "VIDEO" | "TTS";
  description: string | null;
  baseUrl: string | null;
  apiProtocol: string | null;
  models: AIModel[];
  configSchema: {
    fields: Array<{
      key: string;
      label: string;
      type: string;
      required: boolean;
    }>;
  } | null;
  isCustom?: boolean;
  userId?: string | null;
}

/** 旧预设曾将 accessKey 当作扩展字段；统一主密钥字段，亦支持自定义 Kling 协议。 */
export function getProviderConfigFields(
  provider: Pick<AIProvider, "configSchema">,
  protocol: string
): NonNullable<AIProvider["configSchema"]>["fields"] {
  if (protocol === "jimeng-cli") return [];
  if (protocol === "kling") {
    return [
      {
        key: "apiKey",
        label: "API Key / Access Key",
        type: "password",
        required: true,
      },
      {
        key: "secretKey",
        label: "Secret Key（仅 AK/SK 鉴权需要，API Key 留空）",
        type: "password",
        required: false,
      },
      {
        key: "mode",
        label: "生成模式（std / pro，默认 std）",
        type: "text",
        required: false,
      },
    ];
  }
  return (
    provider.configSchema?.fields || [
      { key: "apiKey", label: "API Key", type: "password", required: true },
    ]
  );
}

export type AuthType = "API_KEY" | "CHATGPT_TOKEN" | "OAUTH";

export interface UserConfig {
  id: string;
  providerId: string;
  provider: AIProvider;
  selectedModel: string | null;
  customBaseUrl: string | null;
  apiProtocol: string | null;
  customModels: CustomModel[] | null;
  authType: AuthType;
  tokenExpiresAt: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  testStatus: "SUCCESS" | "FAILED" | "PENDING" | null;
  lastTestedAt: string | null;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
  /**
   * provider 特有扩展字段（火山 appId/accessToken、SoVITS refAudioPath 等）。
   * 列表接口出于安全不返回；仅单条接口 GET /configs/[id] 返回，供编辑弹窗回填。
   */
  extraConfig?: Record<string, string> | null;
}

// 各供应商支持的认证方式
export const providerAuthMethods: Record<string, AuthType[]> = {
  openai: ["API_KEY", "CHATGPT_TOKEN"],
};

export const authTypeLabels: Record<AuthType, string> = {
  API_KEY: "API Key",
  CHATGPT_TOKEN: "ChatGPT 账号",
  OAUTH: "OAuth 认证",
};

export interface Preference {
  id: string;
  concurrencyMode: "SERIAL" | "PARALLEL";
  maxConcurrent: number;
}

export const categoryIcons = {
  LLM: Cpu,
  IMAGE: Image,
  VIDEO: Video,
  TTS: Volume2,
};

export const categoryLabels: Record<AICategory, string> = {
  LLM: "大语言模型",
  IMAGE: "图像生成",
  VIDEO: "视频生成",
  TTS: "语音合成",
};

export function normalizeBaseUrl(url: string): {
  normalized: string;
  warnings: string[];
} {
  const warnings: string[] = [];
  let normalized = url.trim();

  while (normalized.endsWith("/")) {
    normalized = normalized.slice(0, -1);
  }

  const lowerUrl = normalized.toLowerCase();

  const versionPatterns = ["/v1", "/v2", "/v1beta", "/v1alpha"];
  for (const pattern of versionPatterns) {
    const regex = new RegExp(`(${pattern}).*${pattern}`, "i");
    if (regex.test(normalized)) {
      warnings.push(`URL 中包含重复的版本路径 "${pattern}"`);
    }
  }

  const endpointPatterns = [
    { pattern: "/chat/completions", name: "聊天接口" },
    { pattern: "/images/generations", name: "图像生成接口" },
    { pattern: "/videos/generations", name: "视频生成接口" },
    { pattern: "/audio/speech", name: "语音合成接口" },
    { pattern: "/tts", name: "语音合成接口" },
    { pattern: "/completions", name: "补全接口" },
    { pattern: "/models", name: "模型列表接口" },
    { pattern: "/messages", name: "消息接口" },
    { pattern: "/embeddings", name: "嵌入接口" },
  ];
  for (const { pattern, name } of endpointPatterns) {
    if (lowerUrl.includes(pattern)) {
      warnings.push(`URL 不应包含 ${name} 路径 "${pattern}"，请只填写基础地址`);
    }
  }

  return { normalized, warnings };
}

export function generateUrlPreview(
  baseUrl: string,
  protocol: APIProtocol,
  category: AICategory,
  endpointType: "main" | "list" = "main"
): string {
  const { normalized } = normalizeBaseUrl(baseUrl);
  if (
    category === "VIDEO" &&
    protocol.id !== "muse2api" &&
    usesAsyncVideoApi({ baseUrl: normalized })
  ) {
    return `${asyncVideoApiBase(normalized)}${endpointType === "list" ? "/models" : "/videos/generations"}`;
  }
  const path = protocol.endpoints[category]?.[endpointType];
  if (!path) return normalized;
  // /v1 去重：当协议 path 以 /v1 开头、用户填的 base 又以 /v1 结尾时，去掉 base
  // 的末尾 /v1，避免预览拼出 .../v1/v1/...。与后端 flow2apiChatUrl 的去重一致，
  // 保证「预览显示」= 实际请求 URL（此前预览误显 /v1/v1 吓人，实际请求正常）。
  const base =
    path.toLowerCase().startsWith("/v1/") && /\/v1$/i.test(normalized)
      ? normalized.replace(/\/v1$/i, "")
      : normalized;
  return `${base}${path}`;
}

export function getDefaultProtocolForProvider(slug: string): string {
  const protocolMap: Record<string, string> = {
    openai: "openai",
    deepseek: "openai",
    "silicon-flow": "openai",
    "openai-tts": "openai",
    claude: "claude",
    gemini: "gemini",
    mistral: "openai",
    cohere: "cohere",
    "gpt-sovits": "gpt-sovits",
    muse2api: "muse2api",
    minimax2api: "minimax2api",
    "jimeng-cli": "jimeng-cli",
  };
  return nativeProviderProtocol(slug) ?? protocolMap[slug] ?? "openai";
}

export type ModelAvailability = "available" | "unavailable" | "unknown";

export type ModelCapability =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "multimodal";

export interface ModelWithAvailability {
  id: string;
  name: string;
  availability: ModelAvailability;
}

export function inferModelCapability(modelId: string): ModelCapability[] {
  const id = modelId.toLowerCase();

  const imageModels = [
    "dall-e",
    "gpt-image",
    "flux",
    "stable-diffusion",
    "sd-",
    "sdxl",
    "midjourney",
    "imagen",
    "kandinsky",
    "playground",
    "ideogram",
    "recraft",
    "kolors",
    "cogview",
    "wanx",
    "jimeng",
  ];
  if (imageModels.some((m) => id.includes(m))) {
    return ["image"];
  }

  const videoModels = [
    "runway",
    "gen-3",
    "gen3",
    "pika",
    "kling",
    "luma",
    "dream-machine",
    "sora",
    "vidu",
    "cogvideo",
    "animate",
    "video",
  ];
  if (videoModels.some((m) => id.includes(m))) {
    return ["video"];
  }

  const audioModels = [
    "tts",
    "whisper",
    "speech",
    "voice",
    "audio",
    "eleven",
    "fish-audio",
    "cosyvoice",
    "chattts",
  ];
  if (audioModels.some((m) => id.includes(m))) {
    return ["audio"];
  }

  const multimodalModels = [
    "gpt-4o",
    "gpt-4-turbo",
    "gpt-4-vision",
    "claude-3",
    "gemini",
    "qwen-vl",
    "qwen2-vl",
    "glm-4v",
    "yi-vision",
    "internvl",
    "llava",
    "cogvlm",
    "minicpm-v",
  ];
  if (multimodalModels.some((m) => id.includes(m))) {
    return ["text", "multimodal"];
  }

  return ["text"];
}
