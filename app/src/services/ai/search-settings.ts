import type { UserSearchConfig } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/encryption";
import {
  searchGateway,
  searchModelId,
  searchServiceConfig,
  searchSettings,
  searchTestPending,
} from "@/lib/search-config";
import { safeFetch } from "@/lib/url-guard";
import { searchWebWithModel } from "./web-search";
import { SearchResponseError, readSearchResponse } from "./search-response";

export class SearchSettingsError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}
export function readSearchConfig(userId: string) {
  return prisma.userSearchConfig.findUnique({ where: { userId } });
}

function checkVersion(row: UserSearchConfig | null, updatedAt: string | null) {
  if ((row?.updatedAt.toISOString() ?? null) !== updatedAt)
    throw new SearchSettingsError("搜索配置已变化，请刷新后重新操作。", 409);
  if (row && searchTestPending(row))
    throw new SearchSettingsError("正在测试搜索，请等待结果。", 409);
}

function nextVersion(row: UserSearchConfig) {
  return new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
}

function savedKey(row: UserSearchConfig | null, baseUrl: string) {
  if (!row || row.baseUrl !== baseUrl)
    throw new SearchSettingsError("首次配置或更换网关时，请输入搜索 API Key。");
  try {
    return decrypt(row.apiKey, row.apiKeyIv);
  } catch {
    throw new SearchSettingsError("无法读取已保存的密钥，请重新填写并保存。");
  }
}

export async function saveSearchConfig(
  userId: string,
  input: z.infer<typeof searchSettings>
) {
  const row = await readSearchConfig(userId);
  const { baseUrl, model, reasoningEffort, isEnabled, apiKey, updatedAt } =
    input;
  checkVersion(row, updatedAt);
  const fields = { baseUrl, model, reasoningEffort, isEnabled };
  if (!row) {
    if (!apiKey) throw new SearchSettingsError("请填写搜索 API Key。");
    const { encrypted, iv } = encrypt(apiKey);
    return prisma.userSearchConfig.create({
      data: { userId, ...fields, apiKey: encrypted, apiKeyIv: iv },
    });
  }
  if (!apiKey && row.baseUrl !== baseUrl)
    throw new SearchSettingsError("更换网关时，请重新填写搜索 API Key。");
  if (
    !apiKey &&
    baseUrl === row.baseUrl &&
    model === row.model &&
    reasoningEffort === row.reasoningEffort &&
    isEnabled === row.isEnabled
  )
    return row;
  const key = apiKey ? encrypt(apiKey) : null;
  return prisma.userSearchConfig.update({
    where: { userId, updatedAt: row.updatedAt },
    data: {
      ...fields,
      ...(key ? { apiKey: key.encrypted, apiKeyIv: key.iv } : {}),
      testStatus: null,
      lastTestedAt: null,
      testMessage: null,
      updatedAt: nextVersion(row),
    },
  });
}

export async function deleteSearchConfig(userId: string, updatedAt: string) {
  const row = await readSearchConfig(userId);
  checkVersion(row, updatedAt);
  await prisma.userSearchConfig.delete({
    where: { userId, updatedAt: new Date(updatedAt) },
  });
}

export async function listSearchModels(
  userId: string,
  input: z.infer<typeof searchGateway>
) {
  const apiKey =
    input.apiKey || savedKey(await readSearchConfig(userId), input.baseUrl);
  try {
    const response = await safeFetch(input.baseUrl + "/models", {
      headers: { Authorization: "Bearer " + apiKey },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new SearchSettingsError(
        `获取模型失败（HTTP ${response.status}），请检查网关和密钥，或手动输入模型 ID。`,
        502
      );
    }
    const data = JSON.parse(await readSearchResponse(response)) as {
      data?: unknown;
      models?: unknown;
    };
    const items = data.data ?? data.models;
    if (!Array.isArray(items)) throw new Error();
    const models = new Set<string>();
    for (const item of items) {
      const result = searchModelId.safeParse(
        typeof item === "string" ? item : item?.id
      );
      if (result.success && !result.data.includes(apiKey))
        models.add(result.data);
      if (models.size >= 2000) break;
    }
    return [...models];
  } catch (error) {
    if (error instanceof SearchSettingsError) throw error;
    throw new SearchSettingsError(
      "读取网关模型目录失败，请检查地址后重试或手动输入模型 ID。",
      502
    );
  }
}

export async function beginSearchTest(userId: string, updatedAt: string) {
  const row = await readSearchConfig(userId);
  checkVersion(row, updatedAt);
  if (!row?.isEnabled)
    throw new SearchSettingsError("请先启用并保存搜索配置。");
  // 先按版本领取，避免多标签页重复发起可能计费的请求。
  return prisma.userSearchConfig.update({
    where: { userId, updatedAt: row.updatedAt },
    data: {
      testStatus: "PENDING",
      lastTestedAt: null,
      testMessage: null,
      updatedAt: nextVersion(row),
    },
  });
}

export async function runSearchTest(row: UserSearchConfig) {
  let message: string;
  let success = false;
  try {
    const result = await searchWebWithModel(
      searchServiceConfig(row),
      "请实际联网检索 IANA 的 Example Domains 说明页，用一句话说明用途并附上来自 iana.org 的完整 HTTPS 来源链接。"
    );
    message = `已收到 ${result.toolCalls} 次搜索回执和 ${result.sources.length} 个来源。`;
    success = true;
  } catch (error) {
    // 不回传网关原文、请求头或第三方异常。
    message =
      error instanceof SearchResponseError
        ? error.message
        : error instanceof Error && error.name === "TimeoutError"
          ? "联网搜索超时，请稍后重新测试。"
          : "搜索测试未完成，请检查网关地址、密钥和 Responses 搜索支持后重试。";
  }
  const completed = nextVersion(row);
  // 超时后若已重试、更换配置或删除，前一次测试的回执不再生效。
  return prisma.userSearchConfig.updateMany({
    where: {
      userId: row.userId,
      updatedAt: row.updatedAt,
      testStatus: "PENDING",
    },
    data: {
      testStatus: success ? "SUCCESS" : "FAILED",
      testMessage: message,
      lastTestedAt: completed,
      updatedAt: completed,
    },
  });
}
