import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import { prisma } from "@/lib/prisma";
import {
  encrypt,
  decrypt,
  maskApiKey,
  encryptExtraConfig,
} from "@/lib/encryption";
import { assertSafeUrlLiteral } from "@/lib/url-guard";
import {
  validWebSearchSetting,
  webSearchTransport,
  searchConfigurationVerified,
} from "@/lib/ai-web-search";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:ai-models:configs");

/**
 * 解密 API Key 后掩码展示；单条解密失败（如密钥轮换/密文损坏）不影响整体列表，返回占位掩码。
 */
function maskDecryptedKey(
  apiKey: string | null,
  apiKeyIv: string | null
): string | null {
  if (!apiKey || !apiKeyIv) return null;
  try {
    return maskApiKey(decrypt(apiKey, apiKeyIv));
  } catch (error) {
    log.error("解密 API Key 失败，返回占位掩码:", error);
    return "****";
  }
}

// GET /api/ai-models/configs - 获取用户的所有 AI 配置
export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const configs = await prisma.userAIConfig.findMany({
      where: { userId: session.user.id },
      include: {
        provider: true,
      },
      orderBy: [
        { provider: { category: "asc" } },
        { provider: { sortOrder: "asc" } },
      ],
    });

    // 返回配置（不包含真实 API Key，只返回掩码）
    const safeConfigs = configs.map((config) => ({
      id: config.id,
      providerId: config.providerId,
      provider: config.provider,
      selectedModel: config.selectedModel,
      customBaseUrl: config.customBaseUrl,
      apiProtocol: config.apiProtocol,
      customModels: config.customModels,
      webSearchTransport: webSearchTransport(config.extraConfig),
      isEnabled: config.isEnabled,
      isDefault: config.isDefault,
      authType: config.authType,
      tokenExpiresAt: config.tokenExpiresAt,
      testStatus:
        webSearchTransport(config.extraConfig) === "responses" &&
        !searchConfigurationVerified(config)
          ? null
          : config.testStatus,
      lastTestedAt: config.lastTestedAt,
      hasApiKey:
        (config.apiProtocol || config.provider.apiProtocol) !== "jimeng-cli" &&
        !!config.apiKey,
      // 先解密再掩码：展示真实 Key 的首尾若干位（旧实现误对密文掩码，无意义）
      apiKeyMasked:
        (config.apiProtocol || config.provider.apiProtocol) === "jimeng-cli"
          ? null
          : maskDecryptedKey(config.apiKey, config.apiKeyIv),
      createdAt: config.createdAt,
      updatedAt: config.updatedAt,
    }));

    return NextResponse.json({ configs: safeConfigs });
  } catch (error) {
    log.error("Get configs error:", error);
    return NextResponse.json({ error: "获取配置列表失败" }, { status: 500 });
  }
}

// POST /api/ai-models/configs - 创建新的 AI 配置
export async function POST(request: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const {
      providerId,
      apiKey,
      extraConfig,
      selectedModel,
      isDefault,
      customBaseUrl,
      apiProtocol,
      customModels,
      authType,
      tokenExpiresAt,
    } = body;

    if (!providerId) {
      return NextResponse.json(
        { error: "providerId 是必填项" },
        { status: 400 }
      );
    }

    // 检查提供商是否存在
    const provider = await prisma.aIProvider.findUnique({
      where: { id: providerId },
    });

    if (!provider) {
      return NextResponse.json({ error: "提供商不存在" }, { status: 400 });
    }

    const isJimengCli = (apiProtocol || provider.apiProtocol) === "jimeng-cli";
    if (isJimengCli) {
      if (provider.category !== "VIDEO")
        return NextResponse.json(
          { error: "即梦 CLI 仅支持视频模型" },
          { status: 400 }
        );
      const issue = jimengCliAccessIssue(session.user.id);
      if (issue) return NextResponse.json({ error: issue }, { status: 403 });
    }
    const effectiveAuthType = isJimengCli ? "OAUTH" : authType || "API_KEY";
    if (!isJimengCli && !apiKey)
      return NextResponse.json(
        {
          error:
            effectiveAuthType === "CHATGPT_TOKEN"
              ? "请输入 Access Token"
              : "请输入 API Key",
        },
        { status: 400 }
      );

    if (
      !validWebSearchSetting(extraConfig) ||
      (webSearchTransport(extraConfig) !== "off" &&
        (provider.category !== "LLM" ||
          (apiProtocol || provider.apiProtocol || "openai") !== "openai"))
    ) {
      return NextResponse.json(
        { error: "联网搜索能力仅支持文字模型的OpenAI Responses接口" },
        { status: 400 }
      );
    }

    // SSRF 第一道闸：customBaseUrl 落库前拦非法协议 / 内网字面量。
    // 运行时 provider fetch 前仍会经 assertSafeUrl 做 DNS 解析级校验。
    if (!isJimengCli && customBaseUrl) {
      try {
        assertSafeUrlLiteral(customBaseUrl);
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : "Base URL 不合法" },
          { status: 400 }
        );
      }
    }

    // 加密 API Key
    const { encrypted, iv } = encrypt(isJimengCli ? "" : apiKey);

    // 加密 extraConfig 中的凭据（accessToken / secretKey 等），与 apiKey 同等级别。
    // upsert 的 update/create 两个分支共用同一份密文，避免加密两次产生不同 IV。
    const encryptedExtraConfig = encryptExtraConfig(extraConfig);

    // 如果设置为默认，先取消该分类下其他配置的默认状态
    if (isDefault) {
      await prisma.userAIConfig.updateMany({
        where: {
          userId: session.user.id,
          provider: { category: provider.category },
          isDefault: true,
        },
        data: { isDefault: false },
      });
    }

    // 创建或更新配置
    const config = await prisma.userAIConfig.upsert({
      where: {
        userId_providerId: {
          userId: session.user.id,
          providerId,
        },
      },
      update: {
        apiKey: encrypted,
        apiKeyIv: iv,
        customBaseUrl: isJimengCli ? null : customBaseUrl || null,
        apiProtocol: apiProtocol || null,
        customModels: customModels || null,
        extraConfig: encryptedExtraConfig,
        selectedModel: selectedModel || undefined,
        isDefault: isDefault || false,
        authType: effectiveAuthType,
        tokenExpiresAt:
          !isJimengCli && tokenExpiresAt ? new Date(tokenExpiresAt) : null,
        testStatus: null,
        lastTestedAt: null,
      },
      create: {
        userId: session.user.id,
        providerId,
        apiKey: encrypted,
        apiKeyIv: iv,
        customBaseUrl: isJimengCli ? null : customBaseUrl || null,
        apiProtocol: apiProtocol || null,
        customModels: customModels || null,
        extraConfig: encryptedExtraConfig,
        selectedModel: selectedModel || undefined,
        isDefault: isDefault || false,
        authType: effectiveAuthType,
        tokenExpiresAt:
          !isJimengCli && tokenExpiresAt ? new Date(tokenExpiresAt) : null,
      },
    });

    return NextResponse.json({ id: config.id, success: true });
  } catch (error) {
    log.error("Create config error:", error);
    return NextResponse.json({ error: "创建配置失败" }, { status: 500 });
  }
}
