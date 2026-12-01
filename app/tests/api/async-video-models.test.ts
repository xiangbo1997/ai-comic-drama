import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  provider: vi.fn(),
  config: vi.fn(),
  update: vi.fn(),
  fetch: vi.fn(),
  guard: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    aIProvider: { findUnique: m.provider },
    userAIConfig: { findFirst: m.config, update: m.update },
  },
}));
vi.mock("@/lib/encryption", () => ({
  decrypt: () => "owner-key",
  decryptExtraConfig: () => null,
}));
vi.mock("@/lib/url-guard", () => ({
  safeFetch: m.fetch,
  assertSafeUrl: m.guard,
}));
import { POST as testNew } from "@/app/api/ai-models/test/route";
import { POST as testSaved } from "@/app/api/ai-models/configs/[id]/test/route";
import { POST as listModels } from "@/app/api/ai-models/models/route";
const provider = {
  id: "vapi",
  slug: "custom-vapi",
  category: "VIDEO",
  baseUrl: "https://cn-vapi.chuangxiangai.asia/v1",
  apiProtocol: "openai",
  models: [],
};
const config = {
  id: "saved-vapi",
  providerId: "vapi",
  provider,
  customBaseUrl: "https://cn-vapi.chuangxiangai.asia",
  selectedModel: "kling-o3",
  apiProtocol: "openai",
  apiKey: "encrypted",
  apiKeyIv: "iv",
  extraConfig: null,
};
const request = (body: unknown) =>
  new Request("https://app.example/api/ai-models/test", {
    method: "POST",
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ user: { id: "owner" } });
  m.provider.mockResolvedValue(provider);
  m.config.mockResolvedValue(config);
  m.update.mockResolvedValue({});
  m.guard.mockResolvedValue(undefined);
  m.fetch.mockImplementation(() =>
    Promise.resolve(
      Response.json({
        data: [{ id: "kling-o3" }, { id: "gv6-grok-imagine-video-1.5" }],
      })
    )
  );
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Must not call chat"))
  );
});
afterEach(() => vi.unstubAllGlobals());
describe("项目视频设置 API 衔接", () => {
  it("已保存配置：用原 Key 只检查列表并标记诚实范围", async () => {
    const res = await testSaved(request({}), {
      params: Promise.resolve({ id: config.id }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.message).toContain("未验证生成权限");
    expect(m.config).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: config.id, userId: "owner" } })
    );
    expect(m.fetch).toHaveBeenCalledWith(
      config.customBaseUrl + "/v1/models",
      expect.objectContaining({
        method: "GET",
        headers: { Authorization: "Bearer owner-key" },
      })
    );
    expect(m.update).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("新配置测试走视频列表，不发聊天请求", async () => {
    const res = await testNew(
      request({
        providerId: "vapi",
        apiKey: "draft-key",
        customBaseUrl: config.customBaseUrl,
        modelId: "gv6-grok-imagine-video-1.5",
        apiProtocol: "openai",
      })
    );
    expect((await res.json()).success).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
  });
  it("刷新模型列表在根地址时也补齐 /v1", async () => {
    const res = await listModels(
      request({ providerId: "vapi", customBaseUrl: config.customBaseUrl })
    );
    expect((await res.json()).source).toBe("remote");
    expect(m.fetch.mock.calls[0][0]).toBe(config.customBaseUrl + "/v1/models");
  });
  it("匿名请求不解密或查询上游", async () => {
    m.auth.mockResolvedValue(null);
    expect((await testNew(request({}))).status).toBe(401);
    expect(m.fetch).not.toHaveBeenCalled();
    expect(m.config).not.toHaveBeenCalled();
  });
});
