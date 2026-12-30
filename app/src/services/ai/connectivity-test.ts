/**
 * AI Provider 连通性测试统一门面
 *
 * 抽取自两个近乎重复的路由：
 *   - POST /api/ai-models/test（测试请求体里未保存的配置）
 *   - POST /api/ai-models/configs/[id]/test（测试已保存并解密后的配置）
 *
 * 两条路由的「协议连通性探测」核心逻辑（openai 兼容 / claude / gemini / grok /
 * replicate / fal / siliconflow / proxy-unified / flow2api 图片视频 SSE 探测 /
 * 各家 TTS 与视频厂商连通性、延迟测量、模型列举、错误归一化）此前各存一份，
 * 现统一收口到本模块。路由只保留：鉴权 + 参数校验 + 配置装配（body 解析 /
 * DB 解密）+ 调用门面 + 路由专属副作用（如落库 testStatus）+ HTTP 映射。
 *
 * 响应形状、状态码、SSRF 校验点、错误文案均保持与原路由一致（错误文案是
 * 用户可见的，前端 ProviderCard/ConfigDialog 直接展示 data.message）。
 *
 * 本文件只做「分发编排」；实际发起 fetch 的叶子探测在
 * connectivity-test-probes.ts，共享类型在 connectivity-test-types.ts。
 */

import { createLogger } from "@/lib/logger";
import type {
  ProviderCategory,
  ResolvedTestConfig,
  TestResult,
} from "./connectivity-test-types";
import {
  testOpenAIModelImage,
  testSiliconFlowModelImage,
  testProxyUnifiedImageModel,
  testFalModelImage,
  testReplicateModelImage,
  testOpenAIModelChat,
  testGeminiModel,
  testClaudeModel,
  testFlow2apiModel,
} from "./connectivity-test-probes";
import {
  testOpenAICompatible,
  testGemini,
  testClaude,
  testReplicate,
  testFal,
  testRunway,
  testLuma,
  testKling,
  testMinimax,
  testVolcengine,
  testFishAudio,
  testElevenLabs,
  testGptSovits,
} from "./connectivity-test-connection-probes";
import { resolveVolcengineCredentials } from "./providers/tts/volcengine-config";
import { resolveKlingCredentials } from "./providers/kling";
import {
  testChatGPTSpeech,
  testTTSModelListing,
} from "./connectivity-test-tts";
import { usesChatGPTSpeechTest } from "@/lib/tts-connectivity";
import { validWebSearchSetting, webSearchTransport } from "@/lib/ai-web-search";
import { searchWebWithModel } from "./web-search";
import { usesAsyncVideoApi } from "@/lib/async-video-settings";
import { MUSE_VIDEO_MODEL, MUSE_VIDEO_MODELS } from "@/lib/muse2api-settings";
import { testAsyncVideoModelListing } from "./connectivity-test-video";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import { runJimengCommand } from "./providers/jimeng-cli-command";

const log = createLogger("services:ai:connectivity-test");

export type { ProviderCategory, ResolvedTestConfig, TestResult };

const IMAGE_RUNTIME_PROTOCOLS = new Set([
  "openai",
  "grok",
  "siliconflow",
  "fal",
  "replicate",
  "proxy-unified",
  "flow2api",
]);

/**
 * 连通性测试门面。
 *
 * 有 modelId → 测模型可用性；否则只测提供商连通性。任何底层异常都归一化为
 * { success:false, errorType:"unknown" }，与原路由 try/catch 语义一致。
 */
export async function testProviderConnectivity(
  config: ResolvedTestConfig
): Promise<TestResult> {
  const { modelId } = config;
  try {
    if ((config.apiProtocol || config.slug) === "jimeng-cli") {
      const issue = jimengCliAccessIssue(config.configOwnerId);
      if (issue || config.category !== "VIDEO")
        return {
          success: false,
          message: issue || "即梦CLI仅用于视频模型。",
          errorType: "config",
        };
      const status = await runJimengCommand(["status", "-j"]);
      if (status.data.logged_in !== true)
        return {
          success: false,
          message: "请先由管理员完成即梦CLI登录授权。",
          errorType: "auth",
        };
      const result = await runJimengCommand([
        "model",
        "list",
        "--type",
        "video",
        "--team-id",
        "0",
        "-j",
      ]);
      const models = Array.isArray(result.data.models)
        ? result.data.models
        : [];
      const found = models.some(
        (model) =>
          model &&
          typeof model === "object" &&
          "modelId" in model &&
          model.modelId === modelId
      );
      return {
        success: !modelId || found,
        message:
          modelId && !found
            ? "即梦目录中未找到当前模型，请重新选择。"
            : "即梦授权与视频模型目录连通；尚未验证实际生成权限或成片。",
        ...(modelId && !found ? { errorType: "model" as const } : {}),
      };
    }
    if (
      config.category === "VIDEO" &&
      ["muse2api", "minimax2api"].includes(config.apiProtocol || config.slug)
    ) {
      return await testAsyncVideoModelListing(
        config.apiKey,
        config.baseUrl || "",
        modelId ||
          ((config.apiProtocol || config.slug) === "minimax2api"
            ? "minimax-h3-max"
            : MUSE_VIDEO_MODEL),
        (config.apiProtocol || config.slug) === "muse2api"
          ? MUSE_VIDEO_MODELS
          : undefined
      );
    }
    if (config.category === "VIDEO" && usesAsyncVideoApi(config)) {
      return await testAsyncVideoModelListing(
        config.apiKey,
        config.baseUrl || "",
        modelId
      );
    }
    // 在模型聊天探测和自定义提供商兜底之前分发，兼容缺少 apiProtocol 的旧预设。
    if (
      config.category === "VIDEO" &&
      (config.apiProtocol || config.slug) === "kling"
    ) {
      const { accessKey, secretKey } = resolveKlingCredentials({
        apiKey: config.apiKey,
        extraConfig: config.extraConfig ?? undefined,
      });
      return await testKling(accessKey, secretKey, config.baseUrl || "");
    }
    if (config.category === "TTS") {
      const protocol =
        config.apiProtocol ||
        { "openai-tts": "openai", openai: "openai", grok: "grok" }[
          config.slug
        ] ||
        config.slug;
      if (config.baseUrl && usesChatGPTSpeechTest(protocol, config.baseUrl))
        return await testChatGPTSpeech(config.apiKey, config.baseUrl, modelId);
      if (protocol === "openai" || protocol === "grok") {
        return await testTTSModelListing(
          config.apiKey,
          config.baseUrl ||
            (protocol === "grok"
              ? "https://api.x.ai/v1"
              : "https://api.openai.com/v1"),
          modelId
        );
      }
      // 其余语音服务沿用自身鉴权探测，绝不发送聊天模型请求。
      return await testProviderConnection({
        ...config,
        slug: protocol,
        apiProtocol: undefined,
        enableCustomProviderFallback: false,
      });
    }
    if (
      config.category === "LLM" &&
      webSearchTransport(config.extraConfig) === "responses"
    ) {
      if ((config.apiProtocol || "openai") !== "openai" || !modelId)
        return {
          success: false,
          message: "联网搜索需要OpenAI兼容协议和明确模型",
          errorType: "config",
        };
      if (!validWebSearchSetting(config.extraConfig))
        return {
          success: false,
          message: "请检查搜索模型 ID 和搜索推理强度",
          errorType: "config",
        };
      // 搜索成功只能证明搜索模型可用，分开配置时还要验证对话通道。
      const searchModel = config.extraConfig?.webSearchModel || modelId;
      if (searchModel !== modelId) {
        const chat = await testModelAvailability(config, modelId);
        if (!chat.success) return chat;
      }
      const result = await searchWebWithModel(
        {
          apiKey: config.apiKey,
          baseUrl: config.baseUrl || "",
          model: searchModel,
          protocol: "openai",
          extraConfig: config.extraConfig || {},
        },
        "请实际联网查找OpenAI官方网站，回答一句简介并附真实来源链接。不要只凭已有知识回答。"
      );
      return {
        success: true,
        message: `联网搜索实测通过，${searchModel} 完成 ${result.toolCalls} 次搜索，返回 ${result.sources.length} 个来源引用。`,
      };
    }
    if (modelId) {
      return await testModelAvailability(config, modelId);
    }
    return await testProviderConnection(config);
  } catch (error) {
    log.error("Connectivity test error:", error);
    const message = error instanceof Error ? error.message : "测试失败";
    if (/\bHTTP 429\b/iu.test(message)) {
      return {
        success: false,
        message,
        errorCode: "HTTP_429",
        errorType: "network",
        suggestion:
          "上游账号池正在限流。关闭此配置的联网搜索能力后可继续使用普通文字对话，搜索恢复后再重新测试。",
      };
    }
    return {
      success: false,
      message,
      errorType: "unknown",
      suggestion: "请检查网络连接或稍后重试",
    };
  }
}

// ============ 模型可用性测试（分发） ============

async function testModelAvailability(
  config: ResolvedTestConfig,
  modelId: string
): Promise<TestResult> {
  const { category, slug, apiKey, baseUrl, apiProtocol } = config;

  if (category === "IMAGE") {
    return testImageModelAvailability(
      slug,
      apiKey,
      baseUrl,
      modelId,
      apiProtocol
    );
  }

  // VIDEO 分类专属：flow2api 协议走 SSE 探测（仅已保存配置路由启用）
  if (
    config.enableFlow2apiVideoProbe &&
    category === "VIDEO" &&
    apiProtocol === "flow2api"
  ) {
    return testFlow2apiModel(apiKey, baseUrl, modelId);
  }

  // 根据协议选择测试方法
  const testByProtocol = (protocol: string) => {
    switch (protocol) {
      case "gemini":
        return testGeminiModel(apiKey, baseUrl, modelId);
      case "claude":
        return testClaudeModel(apiKey, baseUrl, modelId);
      default:
        return testOpenAIModelChat(apiKey, baseUrl || "", modelId);
    }
  };

  // slug 对应的默认协议
  const slugDefaultProtocol: Record<string, string> = {
    claude: "claude",
    gemini: "gemini",
    deepseek: "openai",
    openai: "openai",
    "silicon-flow": "openai",
    "openai-tts": "openai",
  };

  const effectiveProtocol =
    apiProtocol || slugDefaultProtocol[slug] || "openai";
  const fallbackProtocol = slugDefaultProtocol[slug];

  // 优先使用用户选择的协议测试
  const result = await testByProtocol(effectiveProtocol);

  // 如果失败且有不同的 fallback 协议，自动重试
  if (
    !result.success &&
    fallbackProtocol &&
    fallbackProtocol !== effectiveProtocol
  ) {
    const fallbackResult = await testByProtocol(fallbackProtocol);
    if (fallbackResult.success) {
      return {
        ...fallbackResult,
        message: `${fallbackResult.message}（使用 ${fallbackProtocol} 协议，建议修改 API 协议设置）`,
      };
    }
  }

  return result;
}

async function testImageModelAvailability(
  slug: string,
  apiKey: string,
  baseUrl: string | null,
  modelId: string,
  apiProtocol?: string | null
): Promise<TestResult> {
  const effectiveProtocol = apiProtocol || slug;
  const runtimeSupportIssue = getImageRuntimeSupportIssue(effectiveProtocol);
  if (runtimeSupportIssue) {
    return runtimeSupportIssue;
  }

  switch (effectiveProtocol) {
    case "grok":
    case "openai":
      return testOpenAIModelImage(apiKey, baseUrl || "", modelId);
    case "siliconflow":
      return testSiliconFlowModelImage(
        apiKey,
        baseUrl || "https://api.siliconflow.cn/v1",
        modelId
      );
    case "proxy-unified":
      return testProxyUnifiedImageModel(apiKey, baseUrl || "", modelId);
    case "flow2api":
      // 图片模型与视频模型走同一条 SSE 首帧探测
      return testFlow2apiModel(apiKey, baseUrl, modelId);
    case "fal":
      return testFalModelImage(apiKey, modelId);
    case "replicate":
      return testReplicateModelImage(apiKey, modelId);
    default:
      return {
        success: false,
        message: `当前项目尚未接入「${effectiveProtocol}」协议的图片生成运行时`,
        errorType: "config",
        suggestion:
          "请改用 OpenAI 兼容、Grok、SiliconFlow、Fal、Replicate、Flow2API 或通用中转协议",
      };
  }
}

function getImageRuntimeSupportIssue(protocol: string): TestResult | null {
  if (IMAGE_RUNTIME_PROTOCOLS.has(protocol)) {
    return null;
  }

  return {
    success: false,
    message: `当前项目运行时不支持「${protocol}」协议的图片生成`,
    errorType: "config",
    suggestion:
      "请切换到 OpenAI 兼容、Grok、SiliconFlow、Fal、Replicate、Flow2API 或通用中转协议",
  };
}

// ============ 提供商连通性测试（无模型 ID，分发） ============

async function testProviderConnection(
  config: ResolvedTestConfig
): Promise<TestResult> {
  const { slug, apiKey, baseUrl, extraConfig, apiProtocol } = config;

  // 自定义提供商：根据 apiProtocol 决定测试方式（仅已保存配置路由启用）。
  // 未保存配置路由不启用该分支，保持其历史 switch 行为。
  if (
    config.enableCustomProviderFallback &&
    (slug.startsWith("custom-") ||
      (apiProtocol &&
        !["deepseek", "openai", "gemini", "claude"].includes(slug)))
  ) {
    const protocol = apiProtocol || "openai";
    switch (protocol) {
      case "openai":
      case "mistral":
      case "cohere":
        return testOpenAICompatible(
          apiKey,
          baseUrl || "https://api.openai.com/v1"
        );
      case "gemini":
        return testGemini(apiKey, null);
      case "claude":
        return testClaude(apiKey, null);
      default:
        return testOpenAICompatible(
          apiKey,
          baseUrl || "https://api.openai.com/v1"
        );
    }
  }

  switch (slug) {
    // LLM 提供商
    case "deepseek":
      return testOpenAICompatible(
        apiKey,
        baseUrl || "https://api.deepseek.com/v1"
      );
    case "openai":
      return testOpenAICompatible(
        apiKey,
        baseUrl || "https://api.openai.com/v1"
      );
    case "gemini":
      return testGemini(apiKey, baseUrl);
    case "claude":
      return testClaude(apiKey, baseUrl);

    // 图像提供商
    case "replicate":
      return testReplicate(apiKey);
    case "fal":
      return testFal(apiKey);
    case "silicon-flow":
      return testOpenAICompatible(
        apiKey,
        baseUrl || "https://api.siliconflow.cn/v1"
      );

    // 视频提供商
    case "runway":
      return testRunway(apiKey);
    case "luma":
      return testLuma(apiKey);
    case "minimax":
      return testMinimax(apiKey, extraConfig?.groupId || "");

    // TTS 提供商
    case "volcengine": {
      // 与生成路径共用同一凭证解析（volcengine-config），保证「测试通过 =
      // 生成能跑」：两处对 appId/accessToken 的取值优先级严格一致。
      const { appId, accessToken } = resolveVolcengineCredentials({
        apiKey,
        extraConfig: extraConfig ?? undefined,
      });
      return testVolcengine(appId, accessToken);
    }
    case "fish-audio":
      return testFishAudio(apiKey);
    case "elevenlabs":
      return testElevenLabs(apiKey);
    case "openai-tts":
      return testOpenAICompatible(
        apiKey,
        baseUrl || "https://api.openai.com/v1"
      );
    case "gpt-sovits":
      return testGptSovits(
        baseUrl || "https://weed-attachment-section-knife.trycloudflare.com"
      );

    default:
      // 已保存配置路由：有 baseUrl 时尝试 OpenAI 兼容兜底；否则报不支持。
      if (config.enableCustomProviderFallback && baseUrl) {
        return testOpenAICompatible(apiKey, baseUrl);
      }
      return { success: false, message: `不支持的提供商: ${slug}` };
  }
}
