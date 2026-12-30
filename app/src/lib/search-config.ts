import type { UserSearchConfig } from "@prisma/client";
import { z } from "zod";
import { decrypt, maskApiKey } from "@/lib/encryption";
import {
  assertSafeUrlLiteral,
  isAllowlistedInternalUrl,
} from "@/lib/url-guard";
import type { AIServiceConfig } from "@/types";

export const searchModelId = z
  .string()
  .trim()
  .max(160)
  .regex(/^[\w][\w.:/-]*$/u);
export const searchGateway = z.object({
  baseUrl: z
    .string()
    .trim()
    .max(500)
    .transform((raw, ctx) => {
      try {
        const url = new URL(raw);
        if (
          (url.protocol !== "https:" &&
            !(url.protocol === "http:" && isAllowlistedInternalUrl(raw))) ||
          url.username ||
          url.password ||
          /[?#]/u.test(raw)
        )
          throw new Error();
        assertSafeUrlLiteral(url.href);
        // 允许直接粘贴目录或 Responses 的地址。
        return url.href
          .replace(/\/+$/u, "")
          .replace(/\/(models|responses)$/iu, "")
          .replace(/\/+$/u, "");
      } catch {
        ctx.addIssue({
          code: "custom",
          message:
            "请填写 HTTPS 网关地址或已放行的内部地址，不要包含凭据、查询参数或片段。",
        });
        return z.NEVER;
      }
    }),
  apiKey: z
    .string()
    .trim()
    .max(8192)
    .regex(/^[!-~]*$/u)
    .optional(),
});
export const searchVersion = z.object({ updatedAt: z.iso.datetime() });
export const searchSettings = searchGateway.extend({
  model: searchModelId,
  reasoningEffort: z.enum(["auto", "low", "medium", "high"]),
  isEnabled: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
});

export function searchTestPending(row: UserSearchConfig) {
  // 进程中断也允许重试，留出 180 秒上游超时和来源核对时间。
  return (
    row.testStatus === "PENDING" &&
    Date.now() - row.updatedAt.getTime() < 240_000
  );
}

export function searchVerified(row: UserSearchConfig) {
  return (
    row.isEnabled &&
    row.testStatus === "SUCCESS" &&
    row.lastTestedAt?.getTime() === row.updatedAt.getTime()
  );
}

export function publicSearchConfig(row: UserSearchConfig | null) {
  if (!row) return null;
  const {
    baseUrl,
    model,
    reasoningEffort,
    isEnabled,
    lastTestedAt,
    updatedAt,
  } = row;
  const expired = row.testStatus === "PENDING" && !searchTestPending(row);
  const stale = row.testStatus === "SUCCESS" && !searchVerified(row);
  let apiKeyMasked = "****";
  try {
    apiKeyMasked = maskApiKey(decrypt(row.apiKey, row.apiKeyIv));
  } catch {
    // 密钥轮换后仍可进入设置替换旧密钥。
    return {
      baseUrl,
      model,
      reasoningEffort,
      isEnabled,
      apiKeyMasked,
      updatedAt,
      lastTestedAt,
      testStatus: "FAILED",
      testMessage: "无法读取已保存的密钥，请重新填写并保存。",
    };
  }
  return {
    baseUrl,
    model,
    reasoningEffort,
    isEnabled,
    apiKeyMasked,
    updatedAt,
    lastTestedAt,
    testStatus: expired ? "FAILED" : stale ? null : row.testStatus,
    testMessage: expired
      ? "上次测试已超时，请重新测试搜索模型。"
      : stale
        ? null
        : row.testMessage,
  };
}

// 只装配独立搜索记录。禁止借用对话配置或平台兜底凭据。
export function searchServiceConfig(row: UserSearchConfig): AIServiceConfig {
  return {
    protocol: "openai",
    authType: "API_KEY",
    configOwnerId: row.userId,
    baseUrl: searchGateway.shape.baseUrl.parse(row.baseUrl),
    apiKey: decrypt(row.apiKey, row.apiKeyIv),
    model: searchModelId.parse(row.model),
    extraConfig: {
      webSearchTransport: "responses",
      webSearchReasoningEffort: row.reasoningEffort,
    },
  };
}
