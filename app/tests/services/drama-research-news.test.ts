import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/url-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/url-guard")>()),
  safeFetch: mocks.fetch,
}));
import { searchDramaNews } from "@/services/drama-market-research/news";

const articleId = "CBMiExamplePublicNewsArticle123";
const intermediate = `https://news.google.com/rss/articles/${articleId}?oc=5`;
const article = `<div data-n-a-id="${articleId}" data-n-a-ts="1796309119" data-n-a-sg="PublicSignature123"></div>`;
const rss = (items: string) => `<rss><channel>${items}</channel></rss>`;
const entry = (url = intermediate, title = "DataEye短剧榜单") =>
  `<item><title>${title}</title><link>${url.replaceAll("&", "&amp;")}</link><description>榜单摘要</description><pubDate>Mon, 09 Nov 2026 08:00:00 GMT</pubDate></item>`;
const rpc = (
  publisher = "https://www.thepaper.cn/newsDetail_forward_34436966"
) =>
  `)]}'\n\n${JSON.stringify([
    ["wrb.fr", "Fbv4je", JSON.stringify(["garturlres", publisher, 1])],
  ])}`;

beforeEach(() => vi.resetAllMocks());

describe("短剧公开新闻检索", () => {
  it("通过公开RSS与文章页解析出媒体原链接，不把中转页当原文", async () => {
    mocks.fetch
      .mockResolvedValueOnce(new Response(rss(entry())))
      .mockResolvedValueOnce(new Response(article))
      .mockResolvedValueOnce(new Response(rpc()));
    const result = await searchDramaNews("DataEye 热力榜");
    expect(result).toMatchObject({
      query: "DataEye 热力榜",
      results: [
        {
          title: "DataEye短剧榜单",
          url: "https://www.thepaper.cn/newsDetail_forward_34436966",
          snippet: "榜单摘要",
          publishedAt: "2026-11-09T08:00:00.000Z",
        },
      ],
    });
    const searchUrl = new URL(mocks.fetch.mock.calls[0][0]);
    expect(searchUrl.origin).toBe("https://news.google.com");
    expect(searchUrl.pathname).toBe("/rss/search");
    expect(searchUrl.searchParams.get("q")).toBe("DataEye 热力榜");
    const articleUrl = new URL(mocks.fetch.mock.calls[1][0]);
    expect(articleUrl.searchParams.get("hl")).toBe("zh-CN");
    expect(articleUrl.searchParams.get("gl")).toBe("CN");
    expect(articleUrl.searchParams.get("ceid")).toBe("CN:zh-Hans");
    const [rpcUrl, options] = mocks.fetch.mock.calls[2];
    expect(rpcUrl).toBe(
      "https://news.google.com/_/DotsSplashUi/data/batchexecute?rpcids=Fbv4je"
    );
    const batch = JSON.parse(new URLSearchParams(options.body).get("f.req")!);
    const payload = JSON.parse(batch[0][0][1]);
    expect(payload.slice(-3)).toEqual([
      articleId,
      1796309119,
      "PublicSignature123",
    ]);
    expect(options.method).toBe("POST");
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
  });

  it("只解析四篇、去重，并保留已成功的部分结果", async () => {
    const ids = Array.from({ length: 6 }, (_, n) => `${articleId}${n}`);
    mocks.fetch.mockImplementation(async (raw: string, init?: RequestInit) => {
      const u = new URL(raw);
      if (u.pathname === "/rss/search")
        return new Response(
          rss(
            ids
              .map((id) => entry(`https://news.google.com/rss/articles/${id}`))
              .join("") +
              entry(`https://news.google.com/rss/articles/${ids[0]}`)
          )
        );
      if (u.pathname.startsWith("/rss/articles/")) {
        if (u.pathname.endsWith("0")) return new Response("captcha");
        return new Response(
          article.replaceAll(articleId, u.pathname.split("/").at(-1)!)
        );
      }
      expect(init?.method).toBe("POST");
      return new Response(rpc());
    });
    const result = await searchDramaNews("DataEye");
    expect(result.results).toHaveLength(1);
    expect(
      mocks.fetch.mock.calls.filter(([url]) =>
        new URL(url).pathname.startsWith("/rss/articles/")
      )
    ).toHaveLength(4);
  });

  it("拒绝RSS中的伪Google、跨域、带凭据和非文章入口", async () => {
    mocks.fetch.mockResolvedValue(
      new Response(
        rss(
          [
            "https://news.google.com.evil.test/rss/articles/ABC",
            "https://user:password@news.google.com/rss/articles/ABC",
            "http://news.google.com/rss/articles/ABC",
            "https://news.google.com:444/rss/articles/ABC",
            "https://news.google.com/other/ABC",
            "https://news.google.com/rss/articles/ABC?callback=https://evil.test",
          ]
            .map((url) => entry(url))
            .join("")
        )
      )
    );
    expect((await searchDramaNews("DataEye")).results).toEqual([]);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    "javascript:alert(1)",
    "http://example.com/article",
    "https://user:password@example.com/article",
    "https://127.0.0.1/article",
    "https://localhost/article",
    "https://example.com:444/article",
    "https://news.google.com/rss/articles/unresolved",
  ])("拒绝解析为危险或仍未解出的媒体URL：%s", async (publisher) => {
    mocks.fetch
      .mockResolvedValueOnce(new Response(rss(entry())))
      .mockResolvedValueOnce(new Response(article))
      .mockResolvedValueOnce(new Response(rpc(publisher)));
    await expect(searchDramaNews("DataEye")).rejects.toThrow("未能解析");
  });

  it("缺少或不匹配公开文章凭据时失败，不返回中转URL", async () => {
    mocks.fetch
      .mockResolvedValueOnce(new Response(rss(entry())))
      .mockResolvedValueOnce(
        new Response(article.replace(articleId, "anotherArticle123"))
      );
    await expect(searchDramaNews("DataEye")).rejects.toThrow("未能解析");
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it("清理RSS转义HTML摘要，并保留来源声明日期", async () => {
    mocks.fetch
      .mockResolvedValueOnce(
        new Response(
          rss(
            entry().replace(
              "榜单摘要",
              "&lt;a href=&quot;https://example.com&quot;&gt;榜单&lt;/a&gt;&amp;后续"
            )
          )
        )
      )
      .mockResolvedValueOnce(new Response(article))
      .mockResolvedValueOnce(new Response(rpc()));
    const result = await searchDramaNews("DataEye");
    expect(result.results[0].snippet).toBe("榜单 &后续");
  });

  it("只接受正确RPC结果，畸形响应不能变成搜索成功", async () => {
    mocks.fetch
      .mockResolvedValueOnce(new Response(rss(entry())))
      .mockResolvedValueOnce(new Response(article))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            [
              "wrb.fr",
              "other",
              JSON.stringify(["garturlres", "https://example.com"]),
            ],
          ])
        )
      );
    await expect(searchDramaNews("DataEye")).rejects.toThrow("未能解析");
  });

  it("每个阶段都限制响应大小，读取失败不伪造原文链接", async () => {
    for (const stage of ["rss", "article", "rpc"]) {
      mocks.fetch.mockReset();
      mocks.fetch.mockResolvedValueOnce(
        new Response(stage === "rss" ? "x".repeat(256_001) : rss(entry()))
      );
      if (stage !== "rss")
        mocks.fetch.mockResolvedValueOnce(
          new Response(stage === "article" ? "x".repeat(750_001) : article)
        );
      if (stage === "rpc")
        mocks.fetch.mockResolvedValueOnce(new Response("x".repeat(256_001)));
      await expect(searchDramaNews("DataEye")).rejects.toThrow();
    }
  });

  it("搜索服务错误、验证码、空查询明确失败；空RSS保留空结果", async () => {
    await expect(searchDramaNews(" ")).rejects.toThrow();
    await expect(searchDramaNews("x".repeat(301))).rejects.toThrow();
    for (const response of [
      new Response("failure", { status: 503 }),
      new Response("<html>captcha</html>"),
    ]) {
      mocks.fetch.mockResolvedValueOnce(response);
      await expect(searchDramaNews("DataEye")).rejects.toThrow();
    }
    mocks.fetch.mockResolvedValueOnce(new Response(rss("")));
    expect((await searchDramaNews("DataEye")).results).toEqual([]);
  });
});
