import { describe, expect, it } from "vitest";
import { buildProviderHealthSummary } from "@/lib/provider-health";

describe("Provider 健康摘要", () => {
  it("只使用已有连通性结果并区分停用、失败和未验证", () => {
    const result = buildProviderHealthSummary([
      {
        id: "config-healthy",
        providerId: "provider-1",
        name: "已验证模型",
        slug: "verified",
        category: "VIDEO",
        selectedModel: "video-1",
        isEnabled: true,
        isDefault: true,
        testStatus: "SUCCESS",
        lastTestedAt: "2026-12-23T00:00:00.000Z",
      },
      {
        id: "config-failed",
        providerId: "provider-2",
        name: "失败模型",
        slug: "failed",
        category: "VIDEO",
        selectedModel: "video-2",
        isEnabled: true,
        isDefault: false,
        testStatus: "FAILED",
        lastTestedAt: "2026-12-22T00:00:00.000Z",
      },
      {
        id: "config-new",
        providerId: "provider-3",
        name: "未测试模型",
        slug: "new",
        category: "IMAGE",
        selectedModel: null,
        isEnabled: true,
        isDefault: false,
        testStatus: null,
        lastTestedAt: null,
      },
      {
        id: "config-disabled",
        providerId: "provider-4",
        name: "停用模型",
        slug: "disabled",
        category: "LLM",
        selectedModel: "llm-1",
        isEnabled: false,
        isDefault: false,
        testStatus: "SUCCESS",
        lastTestedAt: "2026-12-23T00:00:00.000Z",
      },
    ]);

    expect(result).toMatchObject({
      total: 4,
      healthy: 1,
      failed: 1,
      unverified: 1,
      disabled: 1,
    });
    expect(result.providers.map((provider) => provider.state)).toEqual([
      "HEALTHY",
      "FAILED",
      "DISABLED",
      "UNVERIFIED",
    ]);
    expect(result.providers[0].nextAction).toBe("连接测试通过，可继续预检");
  });
});
