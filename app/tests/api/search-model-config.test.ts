import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  auth: vi.fn(),
  find: vi.fn(),
  update: vi.fn(),
  many: vi.fn(),
  list: vi.fn(),
  provider: vi.fn(),
  upsert: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: m.auth }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    aIProvider: { findUnique: m.provider },
    userAIConfig: {
      findFirst: m.find,
      findMany: m.list,
      update: m.update,
      updateMany: m.many,
      upsert: m.upsert,
    },
  },
}));
vi.mock("@/lib/encryption", () => ({
  encrypt: () => ({ encrypted: "enc", iv: "iv" }),
  decrypt: () => "test-key",
  maskApiKey: () => "test****",
  encryptExtraConfig: (v: unknown) => v,
  decryptExtraConfig: (v: unknown) => v,
  isSensitiveExtraKey: () => false,
}));
import { POST, GET as listConfigs } from "@/app/api/ai-models/configs/route";
import { GET, PUT } from "@/app/api/ai-models/configs/[id]/route";
const row = () => ({
  id: "search-config",
  apiKey: "enc",
  apiKeyIv: "iv",
  selectedModel: "chat-model",
  testStatus: "SUCCESS",
  apiProtocol: "openai",
  customBaseUrl: null,
  extraConfig: { webSearchTransport: "responses", unrelated: "preserve" },
  provider: {
    category: "LLM",
    apiProtocol: "openai",
    isCustom: true,
    userId: "owner",
  },
});
const put = (body: unknown) =>
  PUT(
    new Request("https://app.example/api/ai-models/configs/search-config", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "search-config" }) }
  );
beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ user: { id: "owner" } });
  m.find.mockResolvedValue(row());
  m.provider.mockResolvedValue(row().provider);
  m.upsert.mockResolvedValue({ id: "result" });
  m.update.mockResolvedValue({ id: "search-config" });
});
const create = () =>
  POST(
    new Request("https://app.example/api/ai-models/configs", {
      method: "POST",
      body: JSON.stringify({
        providerId: "provider",
        apiKey: "test-key",
        extraConfig: {
          webSearchTransport: "responses",
          webSearchModel: "research",
          webSearchReasoningEffort: "high",
          note: "preserve",
        },
      }),
    })
  );
describe("独立搜索设置迁出后的文字配置", () => {
  it("仅允许账号自己的配置且提供商须为公共或本人创建", async () => {
    m.find.mockResolvedValue(null);
    expect((await put({})).status).toBe(404);
    expect(m.find).toHaveBeenCalledWith({
      where: { id: "search-config", userId: "owner" },
      include: { provider: true },
    });
    const provider = { ...row().provider, userId: "someone-else" };
    m.find.mockResolvedValue({ ...row(), provider });
    m.provider.mockResolvedValue(provider);
    expect((await put({ apiKey: "test-only" })).status).toBe(404);
    expect((await create()).status).toBe(400);
    expect(m.update).not.toHaveBeenCalled();
    expect(m.upsert).not.toHaveBeenCalled();
  });
  it("不回显旧搜索设置，文字测试结果不随旧联网配置变化", async () => {
    m.list.mockResolvedValue([
      row(),
      { ...row(), provider: { ...row().provider, userId: "other" } },
    ]);
    const list = await (await listConfigs()).json();
    expect(list.configs).toHaveLength(1);
    const detail = await (
      await GET(new Request("https://app.example/config"), {
        params: Promise.resolve({ id: row().id }),
      })
    ).json();
    expect(detail.extraConfig).toEqual({ unrelated: "preserve" });
    for (const config of [list.configs[0], detail]) {
      expect(config.testStatus).toBe("SUCCESS");
      expect(config).not.toHaveProperty("webSearchTransport");
    }
  });
  it("忽略旧客户端提交的搜索选项，保留其他字段和文字测试状态", async () => {
    expect((await create()).status).toBe(200);
    const write = m.upsert.mock.calls[0][0];
    expect(write.create.extraConfig).toEqual({ note: "preserve" });
    expect(write.update.extraConfig).toEqual({ note: "preserve" });
    expect(
      (
        await put({
          extraConfig: {
            webSearchTransport: "responses",
            webSearchModel: "research",
            webSearchReasoningEffort: "low",
            note: "new",
          },
        })
      ).status
    ).toBe(200);
    const data = m.update.mock.calls[0][0].data;
    expect(data.extraConfig).toEqual({ unrelated: "preserve", note: "new" });
    expect(data.testStatus).toBeUndefined();
  });
  it.each([{ selectedModel: "new-model" }, { apiProtocol: "claude" }])(
    "文字模型或协议改变后仍需重新测试 %#",
    async (body) => {
      expect((await put(body)).status).toBe(200);
      expect(m.update).toHaveBeenLastCalledWith({
        where: { id: "search-config" },
        data: expect.objectContaining({ testStatus: null, lastTestedAt: null }),
      });
    }
  );
});
