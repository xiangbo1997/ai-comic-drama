import { beforeEach, describe, expect, it, vi } from "vitest";
import { safeFetch } from "@/lib/url-guard";
import { searchWebWithModel } from "@/services/ai/web-search";
import { searchDramaNews } from "@/services/drama-market-research/news";
import { searchAssistantWeb } from "@/services/assistant-web-search";
import { collectDramaResearchSources } from "@/services/drama-market-research/sources";
vi.mock("@/lib/url-guard", () => ({ safeFetch: vi.fn() }));
vi.mock("@/services/ai/web-search", () => ({ searchWebWithModel: vi.fn() }));
vi.mock("@/services/drama-market-research/news", () => ({
  searchDramaNews: vi.fn(),
}));
vi.mock("@/services/assistant-web-search", () => ({
  searchAssistantWeb: vi.fn(),
}));
const config = { protocol: "openai", model: "configured-search" } as never;
const input = {
  worldview: "私密创意绝不能发送到搜索引擎",
  genre: "家庭",
  style: "anime",
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(searchDramaNews).mockResolvedValue({
    query: "news",
    retrievedAt: new Date().toISOString(),
    results: [],
  });
  vi.mocked(searchAssistantWeb).mockResolvedValue({
    query: "rss",
    retrievedAt: new Date().toISOString(),
    results: [],
  });
  vi.mocked(searchWebWithModel).mockResolvedValue({
    answer: "联网回答不能代替来源正文",
    model: "configured-search",
    responseId: "response-1",
    toolCalls: 2,
    retrievedAt: new Date().toISOString(),
    sources: [
      { title: "榜文", url: "https://www.dataeye.com/news/month.html" },
    ],
    usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
  });
  vi.mocked(safeFetch).mockImplementation(async (url) =>
    url.includes("listHotRanking")
      ? new Response(JSON.stringify({ statusCode: 401 }), {
          headers: { "Content-Type": "application/json" },
        })
      : new Response(
          "<title>DataEye短剧热力榜</title><main>DataEye短剧百强榜：《测试作品》第一。</main>"
        )
  );
});
describe("项目共用联网搜索真实消费合同", () => {
  it("调用原生搜索工具后仍读取实际原文，保留搜索回执与401边界", async () => {
    const report = await collectDramaResearchSources(input, config);
    expect(searchWebWithModel).toHaveBeenCalledTimes(1);
    expect(vi.mocked(searchWebWithModel).mock.calls[0][1]).not.toContain(
      input.worldview
    );
    expect(searchAssistantWeb).not.toHaveBeenCalled();
    expect(report.searches[0]).toMatchObject({
      model: "configured-search",
      toolCalls: 2,
      responseId: "response-1",
      usage: { totalTokens: 30 },
    });
    expect(report.ranking.status).toBe("AUTH_REQUIRED");
    expect(report.sources[0]).toMatchObject({
      scope: "ARTICLE_TEXT",
      provider: "DATAEYE",
    });
    expect(report.sources[0].text).toContain("《测试作品》");
    expect(report.sources[0].text).not.toContain("联网回答不能代替");
  });
  it("未配置联网模型时使用RSS，不偷偷选择其它模型", async () => {
    const report = await collectDramaResearchSources(input);
    expect(searchWebWithModel).not.toHaveBeenCalled();
    expect(searchAssistantWeb).toHaveBeenCalledTimes(1);
    expect(report.sources).toEqual([]);
  });
  it("模型搜索失败保留不可用，不把回答或链接伪造为取得原文", async () => {
    vi.mocked(searchWebWithModel).mockRejectedValue(new Error("mock timeout"));
    const report = await collectDramaResearchSources(input, config);
    expect(report.searches[0].status).toBe("UNAVAILABLE");
    expect(report.sources).toEqual([]);
  });
});
