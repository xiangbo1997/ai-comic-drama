import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { jimengCliAccessIssue } from "@/lib/jimeng-cli-settings";
import { verifyTestProof } from "@/lib/config-test-proof";
import { prisma } from "@/lib/prisma";
import {
  encrypt,
  decrypt,
  maskApiKey,
  encryptExtraConfig,
  decryptExtraConfig,
} from "@/lib/encryption";
import { assertSafeUrlLiteral } from "@/lib/url-guard";
import { canUseProvider, withoutSearchSettings } from "../provider-config";
import {
  maskExtraConfig,
  preserveMaskedExtraConfig,
} from "../extra-config-mask";

import { createLogger } from "@/lib/logger";
const log = createLogger("api:ai-models:configs:[id]");

// GET /api/ai-models/configs/[id] - 获取单个配置详情
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const config = await prisma.userAIConfig.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      include: {
        provider: true,
      },
    });

    if (!config || !canUseProvider(config.provider, session.user.id)) {
      return NextResponse.json({ error: "配置不存在" }, { status: 404 });
    }

    return NextResponse.json({
      id: config.id,
      providerId: config.providerId,
      provider: config.provider,
      selectedModel: config.selectedModel,
      customBaseUrl: config.customBaseUrl,
      apiProtocol: config.apiProtocol,
      customModels: config.customModels,
      isEnabled: config.isEnabled,
      isDefault: config.isDefault,
      authType: config.authType,
      tokenExpiresAt: config.tokenExpiresAt,
      testStatus: config.testStatus,
      lastTestedAt: config.lastTestedAt,
      hasApiKey:
        (config.apiProtocol || config.provider.apiProtocol) !== "jimeng-cli" &&
        !!config.apiKey,
      apiKeyMasked:
        (config.apiProtocol || config.provider.apiProtocol) !== "jimeng-cli" &&
        config.apiKey
          ? maskApiKey(decrypt(config.apiKey, config.apiKeyIv))
          : null,
      // 先解密再掩码：库中敏感值是 enc:v1: 密文，直接掩码等于把密文前后缀
      // 回吐给前端（既无意义，也会让 PUT 的「掩码即未编辑」判据失效）。
      extraConfig: maskExtraConfig(
        withoutSearchSettings(decryptExtraConfig(config.extraConfig))
      ),
    });
  } catch (error) {
    log.error("Get config error:", error);
    return NextResponse.json({ error: "获取配置失败" }, { status: 500 });
  }
}

// PUT /api/ai-models/configs/[id] - 更新配置
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const body = await request.json();
    const {
      apiKey,
      extraConfig,
      selectedModel,
      isEnabled,
      isDefault,
      customBaseUrl,
      apiProtocol,
      customModels,
      authType,
      tokenExpiresAt,
      testProof,
    } = body;

    // 检查配置是否存在且属于当前用户
    const existingConfig = await prisma.userAIConfig.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
      include: {
        provider: true,
      },
    });

    if (
      !existingConfig ||
      !canUseProvider(existingConfig.provider, session.user.id)
    ) {
      return NextResponse.json({ error: "配置不存在" }, { status: 404 });
    }

    const isJimengCli =
      (apiProtocol ||
        existingConfig.apiProtocol ||
        existingConfig.provider.apiProtocol) === "jimeng-cli";
    if (isJimengCli) {
      if (existingConfig.provider.category !== "VIDEO")
        return NextResponse.json(
          { error: "即梦 CLI 仅支持视频模型" },
          { status: 400 }
        );
      const issue = jimengCliAccessIssue(session.user.id);
      if (issue) return NextResponse.json({ error: issue }, { status: 403 });
    }

    // 准备更新数据
    const updateData: Record<string, unknown> = {};

    if (isJimengCli || apiKey !== undefined) {
      const { encrypted, iv } = encrypt(isJimengCli ? "" : apiKey);
      updateData.apiKey = encrypted;
      updateData.apiKeyIv = iv;
      updateData.testStatus = null;
      updateData.lastTestedAt = null;
    }

    if (extraConfig !== undefined) {
      // 浅合并：只覆盖本次提交的键，保留其余既有 extraConfig 字段。
      // 前端表单只回填了部分字段就保存时，整体覆盖会抹掉未回填的键
      // （如火山 appId/accessToken、SoVITS refAudioPath），故与现存对象 merge。
      // 合并与掩码还原都在明文空间进行：库中敏感值是 enc:v1: 密文，若拿密文与
      // 客户端提交的掩码串比对，永远判不出「未编辑」，真凭据会被掩码覆盖。
      const existingExtra =
        decryptExtraConfig(existingConfig.extraConfig) ?? {};
      // GET 已把 accessToken / secretKey 等掩码后下发；客户端原样回传时说明该字段
      // 未编辑，须还原库中真值，否则掩码串会把真凭据覆盖掉（同 apiKey 的保留语义）。
      const restoredExtra = preserveMaskedExtraConfig(
        extraConfig,
        existingExtra
      );
      // 落库前统一加密敏感键（含本次未编辑、从库中还原出来的明文值）
      const mergedExtra = {
        ...existingExtra,
        ...(restoredExtra as Record<string, unknown>),
      };
      updateData.extraConfig = encryptExtraConfig(
        withoutSearchSettings(mergedExtra)
      );
    }

    if (selectedModel !== undefined) {
      updateData.selectedModel = selectedModel;
      if (selectedModel !== existingConfig.selectedModel) {
        updateData.testStatus = null;
        updateData.lastTestedAt = null;
      }
    }

    if (isEnabled !== undefined) {
      updateData.isEnabled = isEnabled;
    }

    if (isDefault !== undefined) {
      // 如果设置为默认，先取消该分类下其他配置的默认状态
      if (isDefault) {
        await prisma.userAIConfig.updateMany({
          where: {
            userId: session.user.id,
            provider: { category: existingConfig.provider.category },
            isDefault: true,
            id: { not: id },
          },
          data: { isDefault: false },
        });
      }
      updateData.isDefault = isDefault;
    }

    if (isJimengCli || customBaseUrl !== undefined) {
      // SSRF 第一道闸：落库前拦非法协议 / 内网字面量（运行时再做 DNS 级校验）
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
      updateData.customBaseUrl = isJimengCli ? null : customBaseUrl || null;
      if ((customBaseUrl || null) !== existingConfig.customBaseUrl) {
        updateData.testStatus = null;
        updateData.lastTestedAt = null;
      }
    }

    if (apiProtocol !== undefined) {
      updateData.apiProtocol = apiProtocol || null;
      if ((apiProtocol || null) !== existingConfig.apiProtocol) {
        updateData.testStatus = null;
        updateData.lastTestedAt = null;
      }
    }

    if (customModels !== undefined) {
      updateData.customModels = customModels || null;
    }

    if (isJimengCli || authType !== undefined) {
      updateData.authType = isJimengCli ? "OAUTH" : authType;
    }

    if (isJimengCli || tokenExpiresAt !== undefined) {
      updateData.tokenExpiresAt =
        !isJimengCli && tokenExpiresAt ? new Date(tokenExpiresAt) : null;
    }

    // 凭证必须与保存后的完整配置一致，只改了其中一项也算没有测试过。
    if (testProof) {
      const savedKey =
        typeof updateData.apiKey === "string"
          ? decrypt(updateData.apiKey, updateData.apiKeyIv as string)
          : decrypt(existingConfig.apiKey, existingConfig.apiKeyIv);
      const extra =
        updateData.extraConfig !== undefined
          ? updateData.extraConfig
          : existingConfig.extraConfig;
      const value = <T>(key: string, saved: T) =>
        key in updateData ? (updateData[key] as T) : saved;
      if (
        verifyTestProof(testProof, {
          userId: session.user.id,
          providerId: existingConfig.providerId,
          apiKey: isJimengCli ? "" : savedKey,
          baseUrl: isJimengCli
            ? null
            : value("customBaseUrl", existingConfig.customBaseUrl) ||
              existingConfig.provider.baseUrl,
          apiProtocol:
            value("apiProtocol", existingConfig.apiProtocol) ||
            existingConfig.provider.apiProtocol,
          model: value("selectedModel", existingConfig.selectedModel),
          extraConfig: withoutSearchSettings(
            decryptExtraConfig(extra as typeof existingConfig.extraConfig)
          ),
        })
      ) {
        updateData.testStatus = "SUCCESS";
        updateData.lastTestedAt = new Date();
      }
    }

    const config = await prisma.userAIConfig.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json({ id: config.id, success: true });
  } catch (error) {
    log.error("Update config error:", error);
    return NextResponse.json({ error: "更新配置失败" }, { status: 500 });
  }
}

// DELETE /api/ai-models/configs/[id] - 删除配置
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    // 检查配置是否存在且属于当前用户
    const config = await prisma.userAIConfig.findFirst({
      where: {
        id,
        userId: session.user.id,
      },
    });

    if (!config) {
      return NextResponse.json({ error: "配置不存在" }, { status: 404 });
    }

    await prisma.userAIConfig.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    log.error("Delete config error:", error);
    return NextResponse.json({ error: "删除配置失败" }, { status: 500 });
  }
}
