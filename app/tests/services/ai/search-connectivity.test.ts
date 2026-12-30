import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ search: vi.fn(), chat: vi.fn() }));
vi.mock("@/services/ai/connectivity-test-probes", () => ({
  testOpenAIModelChat: m.chat,
}));
vi.mock("@/services/ai/web-search", () => ({ searchWebWithModel: m.search }));
import { testProviderConnectivity } from "@/services/ai/connectivity-test";
const config = {
  category: "LLM" as const,
  slug: "custom-search",
  apiKey: "test-only",
  baseUrl: "https://search.example/v1",
  modelId: "configured-model",
  apiProtocol: "openai",
  extraConfig: { webSearchTransport: "responses" },
};
beforeEach(() => vi.clearAllMocks());
describe("文字配置仅探测对话接口", () => {
  it.each(["", "research", config.modelId])(
    "旧搜索模型为 %s 时只请求一次当前对话模型",
    async (webSearchModel) => {
      m.chat.mockResolvedValueOnce({ success: true, message: "对话通过" });
      m.search.mockRejectedValue(new Error("HTTP 429"));
      expect(
        await testProviderConnectivity({
          ...config,
          extraConfig: {
            ...config.extraConfig,
            webSearchModel,
            webSearchReasoningEffort: "low",
          },
        })
      ).toMatchObject({
        success: true,
        message: "对话通过",
      });
      expect(m.chat).toHaveBeenCalledTimes(1);
      expect(m.chat).toHaveBeenCalledWith(
        config.apiKey,
        config.baseUrl,
        config.modelId
      );
      expect(m.search).not.toHaveBeenCalled();
    }
  );
  it("文字对话测试失败时不切换到搜索模型", async () => {
    m.chat.mockResolvedValueOnce({ success: false, message: "主模型不可用" });
    expect(await testProviderConnectivity(config)).toMatchObject({
      success: false,
      message: "主模型不可用",
    });
    expect(m.search).not.toHaveBeenCalled();
  });
});
