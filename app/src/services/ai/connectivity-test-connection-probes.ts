/**
 * AI Provider 连通性测试 —— 提供商连通性探测（无模型 ID）
 *
 * 承载「只验证 API Key/连通性、不指定具体模型」的叶子探测：OpenAI 兼容、
 * Gemini、Claude、Replicate、Fal、Runway、Luma、Kling、MiniMax、火山引擎、
 * Fish Audio、ElevenLabs。从 connectivity-test-probes.ts 拆出以满足 800 行
 * 上限。所有函数返回归一化 TestResult；错误文案为用户可见。
 */

import type { TestResult } from "./connectivity-test-types";
import { createKlingAuthorization, klingUrl } from "./providers/kling";
import { lumaUrl } from "./providers/luma";
import { minimaxUrl } from "./providers/minimax";
import { fishAudioUrl } from "./providers/tts/fish-audio";
import { safeFetch } from "@/lib/url-guard";

// OpenAI 兼容接口测试（DeepSeek、OpenAI、硅基流动等）
export async function testOpenAICompatible(
  apiKey: string,
  baseUrl: string
): Promise<TestResult> {
  const response = await fetch(`${baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (response.ok) {
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

// Gemini 连通性测试（honors baseUrl）
export async function testGemini(
  apiKey: string,
  baseUrl: string | null
): Promise<TestResult> {
  const url = baseUrl
    ? `${baseUrl}/models?key=${apiKey}`
    : `https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`;
  const response = await fetch(url);
  if (response.ok) {
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

// Claude 连通性测试（honors baseUrl）
export async function testClaude(
  apiKey: string,
  baseUrl: string | null
): Promise<TestResult> {
  const url = baseUrl
    ? `${baseUrl}/messages`
    : "https://api.anthropic.com/v1/messages";
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-3-5-haiku-20241022",
      max_tokens: 10,
      messages: [{ role: "user", content: "Hi" }],
    }),
  });
  if (response.ok || response.status === 400) {
    // 400 可能是参数问题，但说明 API Key 有效
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

// Replicate 测试
export async function testReplicate(apiKey: string): Promise<TestResult> {
  const response = await fetch("https://api.replicate.com/v1/account", {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (response.ok) {
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

// Fal.ai 测试（没有专门验证端点，尝试获取队列状态）
export async function testFal(apiKey: string): Promise<TestResult> {
  const response = await fetch("https://queue.fal.run/fal-ai/flux/requests", {
    headers: { Authorization: `Key ${apiKey}` },
  });
  if (response.ok || response.status === 404) {
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

// Runway 测试
export async function testRunway(apiKey: string): Promise<TestResult> {
  const response = await fetch("https://api.dev.runwayml.com/v1/tasks", {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "X-Runway-Version": "2024-11-06",
    },
  });
  if (response.ok || response.status === 404) {
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

/** 官方接口的鉴权核对：不提交生成，错误正文截短。 */
async function readProbe(
  url: string,
  apiKey: string
): Promise<{ data?: unknown; failure?: TestResult }> {
  const response = await safeFetch(url, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (response.ok)
    return { data: await response.json().catch(() => undefined) };
  const auth = response.status === 401 || response.status === 403;
  return {
    failure: {
      success: false,
      message: auth
        ? `密钥无效或没有权限（HTTP ${response.status}）`
        : `连接失败（HTTP ${response.status}）${(await response.text()).slice(0, 200)}`,
      errorType: auth ? "auth" : "network",
    },
  };
}

// Luma：读取一条历史记录，不提交生成。
export async function testLuma(
  apiKey: string,
  baseUrl = ""
): Promise<TestResult> {
  const { failure } = await readProbe(
    lumaUrl(baseUrl, "/generations?limit=1"),
    apiKey
  );
  return (
    failure ?? {
      success: true,
      message: "密钥有效；尚未验证实际生成。",
    }
  );
}

// 仅查询任务列表验证鉴权，不提交视频任务；不把凭据签发成功误当成上游认证通过。
export async function testKling(
  apiKey: string,
  secretKey: string,
  baseUrl = ""
): Promise<TestResult> {
  if (!apiKey.trim()) {
    return {
      success: false,
      message: "需要 API Key 或 Access Key",
      errorType: "config",
    };
  }
  try {
    const response = await safeFetch(
      klingUrl(baseUrl, "/videos/image2video?pageNum=1&pageSize=1"),
      {
        method: "GET",
        headers: {
          Authorization: createKlingAuthorization({
            apiKey,
            extraConfig: { secretKey },
          }),
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!response.ok) {
      return {
        success: false,
        message: `Kling 连接失败（HTTP ${response.status}）`,
        errorType: [401, 403].includes(response.status) ? "auth" : "network",
      };
    }
    const body: unknown = await response.json().catch(() => null);
    if (!body || typeof body !== "object" || !("code" in body)) {
      return {
        success: false,
        message: "Kling 响应不是有效的任务列表",
        errorType: "config",
      };
    }
    const data = body as { code: unknown; data?: unknown };
    if (data.code !== 0) {
      return {
        success: false,
        message: "Kling 鉴权或请求失败，请检查密钥、权限及服务地址",
        errorType: "auth",
      };
    }
    if (!Array.isArray(data.data)) {
      return {
        success: false,
        message: "Kling 响应缺少任务列表",
        errorType: "config",
      };
    }
    return {
      success: true,
      message: "Kling 连接成功（仅查询任务列表，未验证模型生成权限与余额）",
    };
  } catch {
    return {
      success: false,
      message: "Kling 连接失败，请检查网络或服务地址",
      errorType: "network",
    };
  }
}

// MiniMax：查询一个不存在的任务。密钥无效时返回鉴权业务码，有效时只提示任务不存在。
export async function testMinimax(
  apiKey: string,
  baseUrl = ""
): Promise<TestResult> {
  const { data, failure } = await readProbe(
    minimaxUrl(baseUrl, "/v1/query/video_generation?task_id=0"),
    apiKey
  );
  if (failure) return failure;
  const code = (data as { base_resp?: { status_code?: number } } | undefined)
    ?.base_resp?.status_code;
  if (code === undefined)
    return {
      success: false,
      message: "返回内容不是 MiniMax 官方接口的格式，请核对地址。",
      errorType: "config",
    };
  if (code === 1004 || code === 2049)
    return {
      success: false,
      message: `密钥无效（业务码 ${code}）`,
      errorType: "auth",
    };
  return { success: true, message: "密钥有效；尚未验证余额和实际生成。" };
}

// 火山引擎测试（TTS 需要复杂签名，这里简单验证格式）
export async function testVolcengine(
  appId: string,
  accessToken: string
): Promise<TestResult> {
  if (!appId || !accessToken) {
    return { success: false, message: "需要 App ID 和 Access Token" };
  }
  return { success: true, message: "配置格式正确（需实际调用验证）" };
}

// Fish Audio：读取余额。声音列表不登录也能读，不能用来核对密钥。
export async function testFishAudio(
  apiKey: string,
  baseUrl = ""
): Promise<TestResult> {
  const { data, failure } = await readProbe(
    fishAudioUrl(baseUrl, "/wallet/self/api-credit"),
    apiKey
  );
  if (failure) return failure;
  const credit = Number((data as { credit?: unknown } | undefined)?.credit);
  return {
    success: true,
    message: Number.isFinite(credit)
      ? `密钥有效，接口余额 ${credit}；尚未验证实际合成。`
      : "密钥有效；尚未验证实际合成。",
  };
}

// ElevenLabs 测试
export async function testElevenLabs(apiKey: string): Promise<TestResult> {
  const response = await fetch("https://api.elevenlabs.io/v1/user", {
    headers: { "xi-api-key": apiKey },
  });
  if (response.ok) {
    return { success: true, message: "连接成功" };
  }
  const error = await response.text();
  return {
    success: false,
    message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
  };
}

// GPT-SoVITS 自建网关测试：GET /health（无鉴权），gateway 为 up 即连通，
// 顺带回显 model_version 与两卡 worker 状态供用户确认后端就绪。
export async function testGptSovits(baseUrl: string): Promise<TestResult> {
  const base = baseUrl.replace(/\/+$/, "");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${base}/health`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = await response.text().catch(() => "");
      return {
        success: false,
        message: `连接失败: ${response.status} ${error.slice(0, 200)}`,
        errorType: response.status >= 500 ? "network" : "unknown",
        suggestion: "确认网关地址正确且服务已启动（GET /health 应返回 up）",
      };
    }
    const data = (await response.json()) as {
      gateway?: string;
      model_version?: string;
      workers?: Record<string, string>;
    };
    if (data.gateway !== "up") {
      return {
        success: false,
        message: `网关未就绪（gateway=${data.gateway ?? "未知"}）`,
        errorType: "network",
        suggestion: "让运维检查 GPT-SoVITS 后端进程是否存活",
      };
    }
    const workerInfo = data.workers
      ? Object.entries(data.workers)
          .map(([name, status]) => `${name}:${status}`)
          .join(", ")
      : "";
    return {
      success: true,
      message: `连接成功（model ${data.model_version ?? "未知"}${workerInfo ? `，${workerInfo}` : ""}）`,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return {
        success: false,
        message: "连接超时（10 秒内未响应 /health）",
        errorType: "network",
        suggestion: "确认网关地址可达",
      };
    }
    return {
      success: false,
      message: `网络错误: ${error instanceof Error ? error.message : "请求失败"}`,
      errorType: "network",
      suggestion: "确认网关地址正确",
    };
  } finally {
    clearTimeout(timeout);
  }
}
