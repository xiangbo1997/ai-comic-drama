import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import { issueTestProof } from "@/lib/config-test-proof";
import { prisma } from "@/lib/prisma";
import { assertSafeUrl } from "@/lib/url-guard";
import {
  canUseProvider,
  withoutSearchSettings,
} from "../configs/provider-config";
import {
  testProviderConnectivity,
  type ProviderCategory,
} from "@/services/ai/connectivity-test";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:ai-models:test");

// POST /api/ai-models/test - 测试 API 连接（无需先保存配置）
// 测试请求体里携带的、尚未保存的配置：providerId + apiKey +（可选）
// customBaseUrl / extraConfig / modelId / apiProtocol。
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
      customBaseUrl,
      extraConfig,
      modelId,
      apiProtocol,
    } = body;

    if (!providerId) {
      return NextResponse.json(
        { error: "providerId 是必填项" },
        { status: 400 }
      );
    }

    // 获取提供商信息
    const provider = await prisma.aIProvider.findUnique({
      where: { id: providerId },
    });

    if (!provider || !canUseProvider(provider, session.user.id)) {
      return NextResponse.json({ error: "提供商不存在" }, { status: 404 });
    }

    const effectiveProtocol = apiProtocol || provider.apiProtocol;
    const isJimengCli = effectiveProtocol === "jimeng-cli";
    if (isJimengCli) {
      if (provider.category !== "VIDEO")
        return NextResponse.json(
          { error: "即梦 CLI 仅支持视频模型" },
          { status: 400 }
        );
      const issue = jimengCliAccessIssue(session.user.id);
      if (issue) return NextResponse.json({ error: issue }, { status: 403 });
    } else if (!apiKey) {
      return NextResponse.json({ error: "请输入 API Key" }, { status: 400 });
    }
    const effectiveBaseUrl = isJimengCli
      ? null
      : customBaseUrl || provider.baseUrl;

    // SSRF 防护：customBaseUrl 由用户完全控制，直接 fetch 会被诱导访问
    // 云元数据(169.254.169.254)/内网。校验协议白名单 + DNS 解析后内网拦截。
    if (effectiveBaseUrl) {
      try {
        await assertSafeUrl(effectiveBaseUrl);
      } catch (e) {
        return NextResponse.json(
          { error: e instanceof Error ? e.message : "非法的 Base URL" },
          { status: 400 }
        );
      }
    }

    const startTime = Date.now();
    const testResult = await testProviderConnectivity({
      category: provider.category as ProviderCategory,
      slug: provider.slug,
      apiKey: isJimengCli ? "" : apiKey,
      configOwnerId: session.user.id,
      baseUrl: effectiveBaseUrl,
      modelId,
      extraConfig: withoutSearchSettings<string>(extraConfig),
      apiProtocol: effectiveProtocol,
      // 自建渠道没有预置编号，保存前后都按协议测试。
      enableCustomProviderFallback: true,
    });
    const latency = Date.now() - startTime;

    return NextResponse.json({
      success: testResult.success,
      testProof: testResult.success
        ? issueTestProof({
            userId: session.user.id,
            providerId: provider.id,
            apiKey: isJimengCli ? "" : apiKey,
            baseUrl: effectiveBaseUrl,
            apiProtocol: effectiveProtocol,
            model: modelId,
            extraConfig: withoutSearchSettings(extraConfig),
          })
        : undefined,
      message: testResult.message,
      errorCode: testResult.errorCode,
      errorType: testResult.errorType,
      suggestion: testResult.suggestion,
      latency,
      testedModel: modelId,
      testedUrl: effectiveBaseUrl,
    });
  } catch (error) {
    log.error("Test connection error:", error);
    return NextResponse.json({ error: "测试连接失败" }, { status: 500 });
  }
}
