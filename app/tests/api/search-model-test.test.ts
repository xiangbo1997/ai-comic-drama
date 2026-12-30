import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  test: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    userAIConfig: {
      findFirst: m.find,
      update: m.update,
      updateMany: m.updateMany,
    },
  },
}));
vi.mock("@/lib/encryption", () => ({
  decrypt: () => "test-only",
  decryptExtraConfig: (v: unknown) => v,
  maskApiKey: (v: unknown) => v,
  isSensitiveExtraKey: () => false,
}));
vi.mock("@/lib/url-guard", () => ({ assertSafeUrl: vi.fn() }));
vi.mock("@/services/ai/connectivity-test", () => ({
  testProviderConnectivity: m.test,
}));
import { POST } from "@/app/api/ai-models/configs/[id]/test/route";
const config = {
  id: "search-config",
  apiKey: "encrypted",
  apiKeyIv: "iv",
  selectedModel: "chat-model",
  customBaseUrl: null,
  apiProtocol: "openai",
  extraConfig: { webSearchTransport: "responses", note: "keep" },
  updatedAt: new Date("2026-11-19T00:00:00Z"),
  provider: {
    category: "LLM",
    slug: "custom-search",
    baseUrl: "https://search.example/v1",
    apiProtocol: "openai",
    updatedAt: new Date("2026-11-18T00:00:00Z"),
  },
};
const call = (body: unknown = {}) =>
  POST(
    new Request(
      "https://app.example/api/ai-models/configs/search-config/test",
      { method: "POST", body: JSON.stringify(body) }
    ),
    { params: Promise.resolve({ id: "search-config" }) }
  );
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ user: { id: "owner" } });
  m.find.mockResolvedValue(config);
  m.test.mockResolvedValue({ success: true, message: "文字对话通过" });
});
describe("文字对话测试与搜索配置隔离", () => {
  it("旧客户端和历史配置均不能给对话探测附加搜索设置", async () => {
    m.updateMany.mockResolvedValue({ count: 1 });
    const response = await call({
      extraConfig: {
        webSearchModel: "research",
        webSearchReasoningEffort: "low",
      },
    });
    expect(await response.json()).toMatchObject({
      success: true,
      verificationStored: true,
    });
    expect(m.test).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "chat-model",
        extraConfig: { note: "keep" },
      })
    );
  });
  it("不向其他账号的自建网关发送已保存的凭据", async () => {
    m.find.mockResolvedValue({
      ...config,
      provider: { ...config.provider, isCustom: true, userId: "other" },
    });
    expect((await call()).status).toBe(404);
    expect(m.test).not.toHaveBeenCalled();
  });
  it("stores proof only for the owned configuration and provider revision actually tested", async () => {
    m.updateMany.mockResolvedValue({ count: 1 });
    expect(await (await call()).json()).toMatchObject({
      success: true,
      verificationStored: true,
    });
    expect(m.updateMany).toHaveBeenCalledWith({
      where: {
        id: config.id,
        userId: "owner",
        updatedAt: config.updatedAt,
        provider: { updatedAt: config.provider.updatedAt },
      },
      data: { testStatus: "SUCCESS", lastTestedAt: expect.any(Date) },
    });
    expect(m.update).not.toHaveBeenCalled();
  });
  it("does not mark a configuration changed during the request as verified", async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    expect(await (await call()).json()).toMatchObject({
      success: false,
      verificationStored: false,
      message: expect.stringContaining("配置已变化"),
    });
    expect(m.update).not.toHaveBeenCalled();
  });
});
