import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  provider: vi.fn(),
  all: vi.fn(),
  find: vi.fn(),
  upsert: vi.fn(),
  update: vi.fn(),
  many: vi.fn(),
  encrypt: vi.fn(),
  decrypt: vi.fn(),
  connectivity: vi.fn(),
  issue: vi.fn(),
  safe: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    aIProvider: { findUnique: m.provider },
    userAIConfig: {
      findFirst: m.find,
      findMany: m.all,
      upsert: m.upsert,
      update: m.update,
      updateMany: m.many,
    },
  },
}));
vi.mock("@/lib/jimeng-cli-settings", () => ({ jimengCliAccessIssue: m.issue }));
vi.mock("@/lib/encryption", () => ({
  encrypt: m.encrypt,
  decrypt: m.decrypt,
  maskApiKey: () => null,
  encryptExtraConfig: (v: unknown) => v,
  decryptExtraConfig: (v: unknown) => v,
  isSensitiveExtraKey: () => false,
}));
vi.mock("@/lib/url-guard", () => ({
  assertSafeUrl: m.safe,
  assertSafeUrlLiteral: m.safe,
}));
vi.mock("@/services/ai/connectivity-test", () => ({
  testProviderConnectivity: m.connectivity,
}));
import {
  GET as listConfigs,
  POST as create,
} from "@/app/api/ai-models/configs/route";
import { GET as getConfig, PUT } from "@/app/api/ai-models/configs/[id]/route";
import { POST as testNew } from "@/app/api/ai-models/test/route";
import { POST as testSaved } from "@/app/api/ai-models/configs/[id]/test/route";
const request = (body: unknown, method = "POST") =>
  new Request("https://app.example/api/config", {
    method,
    body: JSON.stringify(body),
  });
const params = { params: Promise.resolve({ id: "config-1" }) };
const provider = () => ({
  id: "provider-1",
  slug: "custom-jimeng",
  category: "VIDEO",
  apiProtocol: "jimeng-cli",
  baseUrl: null,
});
const row = () => ({
  id: "config-1",
  userId: "owner",
  provider: provider(),
  apiProtocol: "jimeng-cli",
  authType: "OAUTH",
  selectedModel: "seedance-2.0",
  customBaseUrl: null,
  apiKey: "encrypted-empty",
  apiKeyIv: "iv",
  extraConfig: null,
});
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ user: { id: "owner" } });
  m.issue.mockReturnValue(null);
  m.provider.mockResolvedValue(provider());
  m.find.mockResolvedValue(row());
  m.all.mockResolvedValue([row()]);
  m.upsert.mockResolvedValue({ id: "config-1" });
  m.update.mockResolvedValue({ id: "config-1" });
  m.many.mockResolvedValue({ count: 1 });
  m.encrypt.mockReturnValue({ encrypted: "encrypted-empty", iv: "iv" });
  m.decrypt.mockImplementation(() => {
    throw new Error("OAuth has no API key to decrypt");
  });
  m.connectivity.mockResolvedValue({
    success: true,
    message: "仅检查授权与模型列表，未生成视频",
  });
});
describe("Jimeng CLI configuration ownership", () => {
  it("reports server OAuth without claiming an encrypted empty key is an API key", async () => {
    const list = await (await listConfigs()).json();
    expect(list.configs[0]).toMatchObject({
      hasApiKey: false,
      apiKeyMasked: null,
    });
    const single = await (await getConfig(request({}), params)).json();
    expect(single).toMatchObject({ hasApiKey: false, apiKeyMasked: null });
  });
  it("creates OAuth video configuration with an encrypted empty key", async () => {
    expect(
      (
        await create(
          request({ providerId: "provider-1", selectedModel: "seedance-2.0" })
        )
      ).status
    ).toBe(200);
    expect(m.issue).toHaveBeenCalledWith("owner");
    expect(m.encrypt).toHaveBeenCalledWith("");
    expect(m.upsert.mock.calls[0][0].create).toMatchObject({
      authType: "OAUTH",
      apiKey: "encrypted-empty",
      customBaseUrl: null,
    });
  });
  it("rejects another website user before storing or testing the server account", async () => {
    m.issue.mockReturnValue("请管理员绑定当前账户");
    expect((await create(request({ providerId: "provider-1" }))).status).toBe(
      403
    );
    expect((await PUT(request({}, "PUT"), params)).status).toBe(403);
    expect((await testNew(request({ providerId: "provider-1" }))).status).toBe(
      403
    );
    expect((await testSaved(request({}), params)).status).toBe(403);
    expect(m.upsert).not.toHaveBeenCalled();
    expect(m.update).not.toHaveBeenCalled();
    expect(m.connectivity).not.toHaveBeenCalled();
  });
  it("rejects a non-video provider for the CLI protocol", async () => {
    m.provider.mockResolvedValue({ ...provider(), category: "LLM" });
    m.find.mockResolvedValue({
      ...row(),
      provider: { ...provider(), category: "LLM" },
    });
    expect((await create(request({ providerId: "provider-1" }))).status).toBe(
      400
    );
    expect((await PUT(request({}, "PUT"), params)).status).toBe(400);
    expect((await testNew(request({ providerId: "provider-1" }))).status).toBe(
      400
    );
    expect((await testSaved(request({}), params)).status).toBe(400);
  });
  it("ignores browser credentials and custom endpoints on CLI updates", async () => {
    expect(
      (
        await PUT(
          request(
            {
              apiKey: "do-not-use",
              authType: "API_KEY",
              customBaseUrl: "https://ignored.example",
            },
            "PUT"
          ),
          params
        )
      ).status
    ).toBe(200);
    expect(m.encrypt).toHaveBeenCalledWith("");
    expect(m.encrypt).not.toHaveBeenCalledWith("do-not-use");
    expect(m.update.mock.calls[0][0].data).toMatchObject({
      authType: "OAUTH",
      customBaseUrl: null,
    });
  });
  it("tests an unsaved CLI config without a key and passes the session owner", async () => {
    expect(
      (
        await testNew(
          request({
            providerId: "provider-1",
            apiKey: "ignore",
            customBaseUrl: "https://ignored.example",
          })
        )
      ).status
    ).toBe(200);
    expect(m.connectivity).toHaveBeenCalledWith(
      expect.objectContaining({
        apiProtocol: "jimeng-cli",
        apiKey: "",
        baseUrl: null,
        configOwnerId: "owner",
      })
    );
    expect(m.safe).not.toHaveBeenCalled();
  });
  it("tests a saved CLI config with the authenticated website owner", async () => {
    expect((await testSaved(request({}), params)).status).toBe(200);
    expect(m.connectivity).toHaveBeenCalledWith(
      expect.objectContaining({
        apiProtocol: "jimeng-cli",
        configOwnerId: "owner",
      })
    );
    expect(m.decrypt).not.toHaveBeenCalled();
  });
  it("still decrypts saved API credentials for an ordinary provider", async () => {
    m.find.mockResolvedValue({
      ...row(),
      apiProtocol: "openai",
      provider: { ...provider(), apiProtocol: "openai" },
    });
    m.decrypt.mockReturnValue("saved-api-key");
    expect((await testSaved(request({}), params)).status).toBe(200);
    expect(m.decrypt).toHaveBeenCalledOnce();
    expect(m.connectivity).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "saved-api-key" })
    );
  });
  it("keeps API key mandatory for other protocols", async () => {
    m.provider.mockResolvedValue({ ...provider(), apiProtocol: "openai" });
    expect((await create(request({ providerId: "provider-1" }))).status).toBe(
      400
    );
    expect((await testNew(request({ providerId: "provider-1" }))).status).toBe(
      400
    );
  });
});
