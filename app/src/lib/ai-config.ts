/**
 * AI 配置获取工具
 * 从用户配置中获取 AI 服务的 API Key 和 Base URL
 */

import { prisma } from "@/lib/prisma";
import { decrypt, decryptExtraConfig } from "@/lib/encryption";
import { assertSafeUrl } from "@/lib/url-guard";
import { isAIProviderProtocol } from "@/types/ai";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import type { AIServiceConfig } from "@/types";

export type { AIServiceConfig };

/**
 * 平台兜底配置账号 ID。
 *
 * 背景（转化漏斗修复）：新用户注册后未配置任何 AI provider key 时，
 * 第一步「文本→分镜」直接 400 死路，注册赠送的积分根本花不出去。
 * 解决：指定一个「平台兜底账号」（普通 User），平台管理员在
 * /settings/ai-models 里像配自己的模型一样为它配好 key（完全复用现有
 * UserAIConfig 体系，不写死任何供应商）。用户自己没配时，自动 fallback
 * 到这个账号的配置。env 留空则禁用兜底（行为同旧版）。
 *
 * ⚠️ 成本护栏：用平台兜底 key 的调用会消耗平台真金白银，必须配合
 * 消费上限 / 限流（见 lib/rate-limit + 后续护栏）。
 */
const PLATFORM_FALLBACK_USER_ID =
  process.env.PLATFORM_FALLBACK_USER_ID?.trim() || null;

/**
 * 判断给定 userId 是否正在使用平台兜底配置（即用户自己没配、回落到了平台账号）。
 * 供调用方做成本计量 / 限额。
 */
export function isUsingPlatformFallback(
  userId: string,
  resolvedFromUserId: string | null
): boolean {
  return (
    !!PLATFORM_FALLBACK_USER_ID &&
    resolvedFromUserId === PLATFORM_FALLBACK_USER_ID &&
    userId !== PLATFORM_FALLBACK_USER_ID
  );
}

/**
 * 把 UserAIConfig.extraConfig（jsonb，类型未知）安全收窄为 Record<string,string>。
 * 只保留值为字符串的条目（GPT-SoVITS 的 refAudioPath / promptText 等都是字符串）；
 * 无任何字符串条目时返回 undefined，避免下游拿到空对象误判"已配置"。
 *
 * 先经 decryptExtraConfig 还原敏感键（accessToken / secretKey 等在库中是
 * enc:v1: 密文）：这里是所有生成路径读取 extraConfig 的唯一收口，解密一次后
 * 下游 provider 全部看到明文，无需各自感知加密。
 */
function narrowExtraConfig(raw: unknown): Record<string, string> | undefined {
  const decrypted = decryptExtraConfig(raw);
  if (
    typeof decrypted !== "object" ||
    decrypted === null ||
    Array.isArray(decrypted)
  ) {
    return undefined;
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(decrypted)) {
    if (typeof value === "string") {
      result[key] = value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * P5：从一条 UserAIConfig(含 provider)装配为 AIServiceConfig。
 *
 * 这是四个 getUserXConfig 函数末尾完全重复的"解密 + 组装"逻辑的抽取。
 * 仅抽取真正同构的部分；各 category 的查询差异(configId/orderBy/默认 model）
 * 仍保留在各自函数中，避免"伪重复合并"引入行为变化。
 *
 * @param config 已 include provider 的配置行
 * @param fallbackModel 无 selectedModel 时的回退模型(LLM 用 provider 默认，其余用 "")
 * @param defaultProtocol 无任何 protocol 时的兜底(LLM 用 "openai"，其余用 "")
 */
async function assembleServiceConfig(
  config: {
    id: string;
    userId: string;
    apiKey: string;
    apiKeyIv: string;
    customBaseUrl: string | null;
    apiProtocol: string | null;
    selectedModel: string | null;
    authType: string | null;
    extraConfig?: unknown;
    provider: {
      baseUrl: string | null;
      apiProtocol: string | null;
      slug?: string;
    };
  },
  fallbackModel = "",
  defaultProtocol = ""
): Promise<AIServiceConfig> {
  const baseUrl = config.customBaseUrl || config.provider.baseUrl || "";

  // SSRF 运行时守卫（唯一收口）：四类生成（LLM/图/视/音）的 baseUrl 全部经过
  // 本函数装配。用户可在 /settings/ai-models 存任意 customBaseUrl，若不校验，
  // 触发生成时服务端就会向内网 / 云元数据（169.254.169.254）发起请求，泄露
  // IAM 凭证或探测内网。这里做 DNS 解析级校验（防 DNS rebinding），是保存时
  // assertSafeUrlLiteral 之外、真正阻断利用链的一道闸。
  // 仅对自定义 customBaseUrl 校验：内置 provider.baseUrl 是可信固定值，跳过
  // 以省一次 DNS 往返。
  if (config.customBaseUrl) {
    await assertSafeUrl(config.customBaseUrl);
  }

  // 协议白名单校验（唯一收口）：apiProtocol 在 DB 里是开放字符串，用户自建
  // provider 可以填任意值。不校验的话未知协议会被 provider-factory 的 switch
  // default 静默当 openai 处理，表现为「配了 X 协议却按 OpenAI 发请求」的
  // 难排查故障。空串是合法的历史配置形态（下游按 baseUrl 推断），放行。
  const rawProtocol =
    config.apiProtocol ||
    config.provider.apiProtocol ||
    // 早期 Kling seed 行没有 apiProtocol；按 slug 兼容这些已保存配置。
    (config.provider.slug === "kling" ? "kling" : defaultProtocol);
  if (rawProtocol !== "" && !isAIProviderProtocol(rawProtocol)) {
    throw new Error(
      `未知的 AI 协议「${rawProtocol}」，请在 AI 模型设置中检查该配置的协议类型`
    );
  }

  return {
    configId: config.id,
    // CLI凭据由官方本机OAuth存储持有，数据库没有可解密的API密钥。
    apiKey:
      rawProtocol === "jimeng-cli"
        ? ""
        : decrypt(config.apiKey, config.apiKeyIv),
    configOwnerId: config.userId,
    baseUrl,
    model: config.selectedModel || fallbackModel,
    protocol: rawProtocol,
    authType:
      (config.authType as "API_KEY" | "CHATGPT_TOKEN" | "OAUTH") || "API_KEY",
    extraConfig: narrowExtraConfig(config.extraConfig),
  };
}

/**
 * 获取用户默认的 LLM 配置
 * @param userId 用户 ID
 * @returns LLM 配置或 null
 */
export async function getUserLLMConfig(
  userId: string,
  configId?: string,
  model?: string,
  options?: { projectModel?: string }
): Promise<AIServiceConfig | null> {
  // 单次查询拿到"默认优先、否则最早创建"的 LLM 配置：orderBy isDefault desc
  // 让 isDefault=true 排最前，无默认时退到最早 enabled 配置。合并了原先
  // "先查 isDefault 再查任意 enabled"的两次串行 findFirst（每个生成请求省一次
  // DB 往返）。
  const effectiveConfig = await prisma.userAIConfig.findFirst({
    where: {
      userId,
      ...(configId ? { id: configId } : {}),
      isEnabled: true,
      provider: {
        category: "LLM",
        isActive: true,
      },
    },
    include: {
      provider: true,
    },
    orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
  });

  // 显式选中的通道不可降级到其他用户/平台配置，避免错用凭据与计费。
  if (configId && !effectiveConfig) {
    throw new Error("所选大语言模型配置不可用");
  }

  // 用户自己没配 LLM → 回落到平台兜底账号（若已配置）
  const finalConfig =
    effectiveConfig ||
    (!configId &&
    PLATFORM_FALLBACK_USER_ID &&
    userId !== PLATFORM_FALLBACK_USER_ID
      ? await prisma.userAIConfig.findFirst({
          where: {
            userId: PLATFORM_FALLBACK_USER_ID,
            isEnabled: true,
            provider: { category: "LLM", isActive: true },
          },
          include: { provider: true },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        })
      : null);

  if (!finalConfig) {
    return null;
  }

  let selectedConfig = finalConfig;
  const listedModels = [finalConfig.customModels, finalConfig.provider.models]
    .flatMap((value) => (Array.isArray(value) ? value : []))
    .filter(
      (
        value
      ): value is {
        id: string;
        protocol?: string;
        maxOutputTokens?: number;
        max_output_tokens?: number;
        max_completion_tokens?: number;
      } =>
        typeof value === "object" &&
        value !== null &&
        "id" in value &&
        typeof value.id === "string"
    );
  // 项目记录可能早于用户最近一次更换模型。只有绑定原配置时才使用历史选择。
  let candidate = model || (configId && options?.projectModel);
  if (candidate) {
    // 已保存的当前模型也是可信配置；旧自定义通道可能没有额外登记列表。
    // 其他覆盖值仍必须已登记，不能把任意请求字符串转发给上游。
    let selected = listedModels.find((item) => item.id === candidate);
    if (!selected && candidate !== finalConfig.selectedModel) {
      // 本轮显式指定的模型仍严格校验。旧项目仅能沿用同一通道已测试的当前模型。
      if (model) throw new Error("所选模型不在当前配置的可用模型列表中");
      if (!finalConfig.selectedModel || finalConfig.testStatus !== "SUCCESS")
        throw new Error(
          "项目原模型已不可用，请在制作管理中选择已测试的对话模型，再重新发送。"
        );
      candidate = finalConfig.selectedModel;
      selected = listedModels.find((item) => item.id === candidate);
    }
    selectedConfig = {
      ...finalConfig,
      selectedModel: candidate,
      apiProtocol: selected?.protocol || finalConfig.apiProtocol,
    };
  }
  const resolved = await assembleServiceConfig(
    selectedConfig,
    getDefaultModelForProvider(finalConfig.provider.slug),
    "openai"
  );
  // 自定义配置和提供商目录均可能标注上限，只取当前模型的有效值。
  const limits = listedModels
    .filter((item) => item.id === resolved.model)
    .flatMap((item) => [
      item.maxOutputTokens,
      item.max_output_tokens,
      item.max_completion_tokens,
    ])
    .filter(
      (n): n is number =>
        typeof n === "number" && Number.isSafeInteger(n) && n > 0
    );
  if (limits.length) resolved.maxOutputTokens = Math.min(...limits);
  return resolved;
}

/**
 * 获取用户默认的图像生成配置
 */
export async function getUserImageConfig(
  userId: string,
  configId?: string
): Promise<AIServiceConfig | null> {
  const selectedConfig = configId
    ? await prisma.userAIConfig.findFirst({
        where: {
          id: configId,
          userId,
          isEnabled: true,
          provider: {
            category: "IMAGE",
            isActive: true,
          },
        },
        include: {
          provider: true,
        },
      })
    : null;

  // 合并"默认优先、否则最早创建"为单次查询（orderBy isDefault desc）
  const effectiveConfig =
    selectedConfig ||
    (await prisma.userAIConfig.findFirst({
      where: {
        userId,
        isEnabled: true,
        provider: {
          category: "IMAGE",
          isActive: true,
        },
      },
      include: {
        provider: true,
      },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    }));

  // 用户自己没配 IMAGE → 回落到平台兜底账号（若已配置）
  const finalConfig =
    effectiveConfig ||
    (PLATFORM_FALLBACK_USER_ID && userId !== PLATFORM_FALLBACK_USER_ID
      ? await prisma.userAIConfig.findFirst({
          where: {
            userId: PLATFORM_FALLBACK_USER_ID,
            isEnabled: true,
            provider: { category: "IMAGE", isActive: true },
          },
          include: { provider: true },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        })
      : null);

  if (!finalConfig) {
    return null;
  }

  return await assembleServiceConfig(finalConfig, "", "openai");
}

/**
 * 获取用户默认的视频生成配置
 */
export async function getUserVideoConfig(
  userId: string,
  configId?: string,
  options?: { db: Pick<typeof prisma, "userAIConfig">; exact?: boolean }
): Promise<AIServiceConfig | null> {
  const db = options?.db ?? prisma;
  // C4：传入 configId 时优先取指定配置（多模型并行生成据此用不同 provider）
  const selectedConfig = configId
    ? await db.userAIConfig.findFirst({
        where: {
          id: configId,
          userId,
          isEnabled: true,
          provider: { category: "VIDEO", isActive: true },
        },
        include: { provider: true },
      })
    : null;

  if (options?.exact) {
    if (
      (selectedConfig?.apiProtocol || selectedConfig?.provider.apiProtocol) ===
      "jimeng-cli"
    ) {
      const issue = jimengCliAccessIssue(userId);
      if (issue) throw new Error(issue);
    }
    return selectedConfig ? assembleServiceConfig(selectedConfig) : null;
  }

  // 合并"默认优先、否则最早创建"为单次查询（orderBy isDefault desc）
  const effectiveConfig =
    selectedConfig ||
    (await db.userAIConfig.findFirst({
      where: {
        userId,
        isEnabled: true,
        provider: {
          category: "VIDEO",
          isActive: true,
        },
      },
      include: {
        provider: true,
      },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    }));

  // 用户自己没配 VIDEO → 回落到平台兜底账号（若已配置）
  const finalConfig =
    effectiveConfig ||
    (PLATFORM_FALLBACK_USER_ID && userId !== PLATFORM_FALLBACK_USER_ID
      ? await db.userAIConfig.findFirst({
          where: {
            userId: PLATFORM_FALLBACK_USER_ID,
            isEnabled: true,
            provider: { category: "VIDEO", isActive: true },
          },
          include: { provider: true },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        })
      : null);

  if (!finalConfig) {
    return null;
  }

  // CLI 登录态只供绑定账号使用，不能随平台默认配置回落给其他用户。
  if (
    (finalConfig.apiProtocol || finalConfig.provider.apiProtocol) ===
    "jimeng-cli"
  ) {
    const issue = jimengCliAccessIssue(userId);
    if (issue) throw new Error(issue);
  }
  return await assembleServiceConfig(finalConfig);
}

/**
 * 获取用户默认的 TTS 配置
 */
export async function getUserTTSConfig(
  userId: string,
  configId?: string
): Promise<AIServiceConfig | null> {
  // C4：传入 configId 时优先取指定配置（多音色并行生成据此用不同 provider）
  const selectedConfig = configId
    ? await prisma.userAIConfig.findFirst({
        where: {
          id: configId,
          userId,
          isEnabled: true,
          provider: { category: "TTS", isActive: true },
        },
        include: { provider: true },
      })
    : null;

  // 合并"默认优先、否则最早创建"为单次查询（orderBy isDefault desc）
  const effectiveConfig =
    selectedConfig ||
    (await prisma.userAIConfig.findFirst({
      where: {
        userId,
        isEnabled: true,
        provider: {
          category: "TTS",
          isActive: true,
        },
      },
      include: {
        provider: true,
      },
      orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
    }));

  // 用户自己没配 TTS → 回落到平台兜底账号（若已配置）
  const finalConfig =
    effectiveConfig ||
    (PLATFORM_FALLBACK_USER_ID && userId !== PLATFORM_FALLBACK_USER_ID
      ? await prisma.userAIConfig.findFirst({
          where: {
            userId: PLATFORM_FALLBACK_USER_ID,
            isEnabled: true,
            provider: { category: "TTS", isActive: true },
          },
          include: { provider: true },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
        })
      : null);

  if (!finalConfig) {
    return null;
  }

  return await assembleServiceConfig(finalConfig);
}

/**
 * 根据提供商 slug 获取默认模型
 */
function getDefaultModelForProvider(slug: string): string {
  const defaultModels: Record<string, string> = {
    deepseek: "deepseek-chat",
    openai: "gpt-4o-mini",
    claude: "claude-3-5-sonnet-20241022",
    gemini: "gemini-1.5-flash",
    "silicon-flow": "deepseek-ai/DeepSeek-V3",
  };
  return defaultModels[slug] || "gpt-4o-mini";
}
