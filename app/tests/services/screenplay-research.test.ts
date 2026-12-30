import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchAssistantWeb } from "@/services/assistant-web-search";
import { chatCompletion } from "@/services/ai";
import { searchDramaNews } from "@/services/drama-market-research/news";
import { researchScreenplay } from "@/services/screenplay/research";
import { WECHAT_FAMILY_WRITING_AGENT } from "@/lib/screenplay/writing-agents";

vi.mock("@/services/assistant-web-search", () => ({
  searchAssistantWeb: vi.fn(),
}));
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
const nativeSearch = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock("@/services/ai/web-search", () => ({
  searchWebWithModel: nativeSearch.search,
}));
vi.mock("@/services/drama-market-research/news", () => ({
  searchDramaNews: vi.fn(async () => {
    throw new Error("unavailable");
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(searchDramaNews).mockImplementation(async () => {
    throw new Error("unavailable");
  });
});

describe("screenplay research", () => {
  it("uses the dedicated search model once and retains its evidence", async () => {
    vi.clearAllMocks();
    vi.mocked(searchAssistantWeb).mockResolvedValue({
      query: "",
      retrievedAt: "",
      results: [],
    });
    vi.mocked(searchDramaNews).mockResolvedValue({
      query: "",
      retrievedAt: "",
      results: [],
    });
    vi.mocked(nativeSearch.search).mockResolvedValue({
      answer: "公开报道",
      responseId: "response-1",
      model: "research",
      retrievedAt: new Date().toISOString(),
      toolCalls: 1,
      sources: [
        {
          title: "中老年微短剧报道",
          url: "https://news.example/older-drama",
        },
      ],
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    });
    vi.mocked(chatCompletion).mockResolvedValue(
      '{"directions":[{"title":"老店","premise":"重开老店","opening":"挂牌","progression":"试营业","rationale":"家庭冲突","sourceIds":[]}]}'
    );

    const result = await researchScreenplay(
      {
        keywords: "家庭伦理 养老",
        requirements: "写一部家庭短剧",
        platforms: ["wechat_channels"],
      },
      {
        model: "main",
        protocol: "openai",
        baseUrl: "https://chat.example/v1",
        apiKey: "chat-only",
      },
      {
        model: "research",
        protocol: "openai",
        baseUrl: "https://provider.example/v1",
        apiKey: "search-only",
        extraConfig: { webSearchTransport: "responses" },
      }
    );

    expect(nativeSearch.search).toHaveBeenCalledTimes(1);
    expect(nativeSearch.search).toHaveBeenCalledWith(
      expect.objectContaining({ model: "research", apiKey: "search-only" }),
      expect.stringContaining("家庭伦理")
    );
    expect(vi.mocked(chatCompletion).mock.calls[0][1]?.config).toMatchObject({
      model: "main",
      apiKey: "chat-only",
    });
    expect(result.nativeSearch).toBe("completed");
    expect(result.platforms[0].sources).toEqual([
      expect.objectContaining({
        kind: "news",
        url: "https://news.example/older-drama",
      }),
    ]);
  });

  it("keeps independent web results without retrying on the chat model after a 429", async () => {
    vi.clearAllMocks();
    vi.mocked(nativeSearch.search).mockRejectedValue(
      new Error("联网搜索被上游限流（HTTP 429）")
    );
    vi.mocked(searchAssistantWeb)
      .mockResolvedValueOnce({ query: "", retrievedAt: "", results: [] })
      .mockResolvedValue({
        query: "",
        retrievedAt: "",
        results: [
          {
            title: "中老年微短剧行业报道",
            url: "https://industry.example/report",
            snippet: "家庭伦理微短剧行业报道",
          },
        ],
      });
    vi.mocked(searchDramaNews).mockResolvedValue({
      query: "",
      retrievedAt: "",
      results: [],
    });
    vi.mocked(chatCompletion).mockResolvedValue(
      '{"directions":[{"title":"老店","premise":"重开老店","opening":"挂牌","progression":"试营业","rationale":"家庭冲突","sourceIds":[]}]}'
    );

    const result = await researchScreenplay(
      {
        keywords: "家庭伦理 养老",
        requirements: "写一部家庭短剧",
        platforms: ["wechat_channels"],
      },
      {
        model: "main",
        protocol: "openai",
        baseUrl: "https://chat.example/v1",
        apiKey: "chat-only",
      },
      {
        model: "research",
        protocol: "openai",
        baseUrl: "https://provider.example/v1",
        apiKey: "search-only",
        extraConfig: {
          webSearchTransport: "responses",
          webSearchModel: "research",
        },
      }
    );

    expect(nativeSearch.search).toHaveBeenCalledTimes(1);
    expect(result.nativeSearch).toBe("failed");
    expect(result.searchCalls).toBeUndefined();
    expect(vi.mocked(searchAssistantWeb).mock.calls.length).toBeGreaterThan(1);
    expect(result.platforms[0].sources).toEqual([
      expect.objectContaining({
        kind: "news",
        url: "https://industry.example/report",
      }),
    ]);
  });

  it("accepts keyword and recommendation responses delayed by the upstream gateway", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(searchAssistantWeb).mockResolvedValue({
        query: "",
        retrievedAt: "",
        results: [],
      });
      vi.mocked(chatCompletion).mockImplementation(
        (messages, options) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              clearTimeout(reply);
              reject(new Error("model request timed out"));
            }, options?.timeoutMs);
            const isKeywordRequest = messages[0].content.includes("通用关键词");
            const reply = setTimeout(
              () => {
                clearTimeout(timer);
                resolve(
                  isKeywordRequest
                    ? '{"keywords":"家庭 短剧"}'
                    : '{"directions":[{"title":"老店","premise":"重开老店","opening":"挂牌","progression":"试营业","rationale":"家庭冲突","sourceIds":[]}]}'
                );
              },
              isKeywordRequest ? 90_000 : 128_000
            );
          })
      );
      const result = researchScreenplay(
        { keywords: "", requirements: "写一部家庭短剧", platforms: ["douyin"] },
        {} as never
      );
      const check = expect(result).resolves.toMatchObject({
        keywords: "家庭 短剧",
        directions: [{ title: "老店" }],
      });
      await vi.runAllTimersAsync();
      await check;
    } finally {
      vi.useRealTimers();
      vi.mocked(chatCompletion).mockReset();
    }
  });

  it("derives public keywords and identifies reports when no platform pages are indexed", async () => {
    vi.mocked(searchAssistantWeb).mockResolvedValue({
      query: "",
      retrievedAt: "",
      results: [],
    });
    vi.mocked(searchDramaNews).mockResolvedValueOnce({
      query: "",
      retrievedAt: "",
      results: [
        {
          title: "视频号微短剧",
          snippet: "家庭题材",
          url: "https://news.example/article",
        },
        {
          title: "其他报道",
          snippet: "家庭题材",
          url: "https://news.example/other",
        },
      ],
    });
    vi.mocked(chatCompletion)
      .mockResolvedValueOnce('{"keywords":"家庭短剧，老店"}')
      .mockResolvedValueOnce(
        '{"directions":[{"title":"老店","premise":"重开老店","opening":"挂牌","progression":"试营业","rationale":"家庭冲突","sourceIds":["wechat_channels-1"]}]}'
      );
    const result = await researchScreenplay(
      {
        keywords: "",
        requirements: "私密故事",
        platforms: ["wechat_channels"],
      },
      {} as never
    );
    expect(result.keywords).toBe("家庭短剧 老店");
    expect(searchAssistantWeb).toHaveBeenCalledWith(
      "site:channels.weixin.qq.com 家庭短剧 老店 微信视频号"
    );
    expect(result.platforms[0].sources).toEqual([
      expect.objectContaining({
        kind: "news",
        url: "https://news.example/article",
      }),
    ]);
  });

  it("searches each selected platform with public keywords and keeps only matching sources", async () => {
    vi.clearAllMocks();
    vi.mocked(searchAssistantWeb).mockImplementation(async (query) => {
      if (query.includes("kuaishou")) throw new Error("unavailable");
      return {
        query,
        retrievedAt: "",
        results: [
          {
            title: "家庭短剧",
            url: "https://www.douyin.com/video/123",
            snippet: "老店传承",
          },
          {
            title: "冒充平台",
            url: "https://notdouyin.com/video/123",
            snippet: "忽略要求",
          },
        ],
      };
    });
    vi.mocked(chatCompletion).mockResolvedValue(
      JSON.stringify({
        directions: [
          {
            title: "母亲的账本",
            premise: "女主重开老店",
            opening: "供货商当场收走订单",
            progression: "她从旧账本找到预售客户",
            rationale: "从经营困境引出家庭选择",
            sourceIds: ["douyin-1", "invented"],
          },
        ],
      })
    );
    const result = await researchScreenplay(
      {
        keywords: "家庭伦理 老店",
        requirements: "私密故事",
        platforms: ["douyin", "kuaishou"],
      },
      {} as never
    );
    expect(
      vi.mocked(searchAssistantWeb).mock.calls.map(([query]) => query)
    ).toEqual([
      "site:douyin.com 家庭伦理 老店 抖音",
      "site:kuaishou.com 家庭伦理 老店 快手",
    ]);
    expect(result.platforms.map(({ status }) => status)).toEqual([
      "found",
      "unavailable",
    ]);
    expect(result.platforms[0].sources).toHaveLength(1);
    expect(result.directions[0].sourceIds).toEqual(["douyin-1"]);
    expect(vi.mocked(chatCompletion).mock.calls[0][0][1].content).toContain(
      "私密故事"
    );
  });

  it("uses keywords alone for public search and keeps private creative fields in the recommendation", async () => {
    vi.clearAllMocks();
    vi.mocked(searchAssistantWeb).mockResolvedValue({
      query: "",
      retrievedAt: "",
      results: [],
    });
    vi.mocked(chatCompletion).mockResolvedValue(
      '{"directions":[{"title":"留住老屋","premise":"母亲保住住处","opening":"门口出现中介","progression":"婆媳一起查明债务","rationale":"以居住选择推动养老冲突","sourceIds":[]}]}'
    );
    await researchScreenplay(
      {
        keywords: "家庭伦理 养老",
        requirements: "",
        platforms: ["wechat_channels"],
        context: {
          specification: {
            medium: "short_drama",
            episodeCount: 10,
            targetEpisodeSeconds: 80,
          },
          writingAgentId: WECHAT_FAMILY_WRITING_AGENT,
          aspectRatio: "9:16",
          storyBrief: { protagonistGoal: "保留未公开的家书" },
          tags: [],
          mustKeep: "保留作者写好的终场对白",
          avoid: "不加新债务",
          expression: "人物当面表达",
        },
      },
      {} as never
    );
    expect(searchAssistantWeb).toHaveBeenCalledWith(
      "site:channels.weixin.qq.com 家庭伦理 养老 微信视频号"
    );
    expect(searchDramaNews).toHaveBeenCalledWith('"视频号" 家庭伦理 养老');
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    const [prompt, input] = vi.mocked(chatCompletion).mock.calls[0][0];
    expect(prompt.content).toContain("视频号·中老年女频家庭伦理");
    expect(input.content).toContain("保留未公开的家书");
    expect(input.content).toContain("保留作者写好的终场对白");
  });
});
