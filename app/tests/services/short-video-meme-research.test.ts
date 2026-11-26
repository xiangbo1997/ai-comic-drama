import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/url-guard", () => ({
  safeFetch: vi.fn(),
  isAllowlistedInternalUrl: vi.fn(() => false),
}));
import { safeFetch, isAllowlistedInternalUrl } from "@/lib/url-guard";
import {
  verifyMemeResearch,
  buildMemeResearchRequest,
} from "@/services/short-video/hot-discovery/meme-research";
const url = "https://article.example/posts/dj";
const excerpt =
  "灶台变成打碟台，厨师一边打碟一边颠勺炒饭，整个厨房像蹦迪现场，反差来自正经做饭和电音表演的组合。";
const candidate = () => ({
  topicTitle: "来一份DJ炒饭",
  mechanismStatus: "VERIFIED",
  mechanism: "灶台变成打碟台，厨师一边打碟一边颠勺炒饭",
  evidence: [{ url, excerpt }],
  recognitionAnchors: [
    {
      id: "deck",
      description: "打碟与灶台并置",
      visibleCue: "打碟台",
      evidenceUrl: url,
    },
    {
      id: "wok",
      description: "厨师炒饭",
      visibleCue: "颠勺炒饭",
      evidenceUrl: url,
    },
  ],
  adaptationBoundary:
    "只核对页面玩法描述，未核实最早原作者；本片人物台词原创。",
});
const ai = (value: unknown = candidate()) => ({
  answer: `首推来一份DJ炒饭。\n\`\`\`meme-research\n${JSON.stringify(value)}\n\`\`\``,
  sources: [{ url, title: "DJ炒饭玩法" }],
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(safeFetch).mockResolvedValue(
    new Response(`<article>${excerpt}</article>`, {
      headers: { "content-type": "text/html" },
    })
  );
});
describe("原梗研究必须有实际正文", () => {
  it("引用页面正文匹配后才保留机制和锚点", async () => {
    expect(await verifyMemeResearch(ai(), "来一份DJ炒饭")).toMatchObject(
      candidate()
    );
    expect(safeFetch).toHaveBeenCalledTimes(1);
  });
  it("脚本裸比较符不吞掉后续正文，脚本本身不算来源证据", async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(
      new Response(
        `<html><head><script>if(a<0){x="fake"}</script></head><body><article>${excerpt}</article></body></html>`,
        { headers: { "content-type": "text/html" } }
      )
    );
    expect(
      (await verifyMemeResearch(ai(), "来一份DJ炒饭")).mechanismStatus
    ).toBe("VERIFIED");
  });
  it.each([
    "只有标题",
    "榜单第34名",
    `<script>${excerpt}</script><p>请登录</p>`,
    `<div hidden>${excerpt}</div><p>请登录</p>`,
    `<div aria-hidden="true"><span>${excerpt}</span></div>`,
    `<div style="display: none">${excerpt}</div>`,
    `<template>${excerpt}</template>`,
    `<h1>${excerpt}</h1>`,
  ])("页面内容不足不相信模型自报VERIFIED：%s", async (html) => {
    vi.mocked(safeFetch).mockResolvedValue(
      new Response(html, { headers: { "content-type": "text/html" } })
    );
    expect(await verifyMemeResearch(ai(), "来一份DJ炒饭")).toMatchObject({
      mechanismStatus: "TITLE_ONLY",
      mechanism: null,
      recognitionAnchors: [],
    });
  });
  it("原文锚点不能替模型臆造的机制背书", async () => {
    const c = candidate();
    c.mechanism = "顾客自己进锅才是原梗的玩法";
    expect(
      (await verifyMemeResearch(ai(c), c.topicTitle)).mechanismStatus
    ).toBe("TITLE_ONLY");
    expect(safeFetch).not.toHaveBeenCalled();
  });
  it("没有结构化研究时降级且不额外搜索", async () => {
    expect(
      await verifyMemeResearch(
        { answer: "推荐DJ炒饭", sources: [] },
        "来一份DJ炒饭"
      )
    ).toMatchObject({ mechanismStatus: "TITLE_ONLY" });
    expect(safeFetch).not.toHaveBeenCalled();
  });
  it("拒绝引用清单外链接和与正文无关的锚点", async () => {
    const c = candidate();
    c.evidence[0].url = "https://unlisted.example/";
    expect(
      (await verifyMemeResearch(ai(c), c.topicTitle)).mechanismStatus
    ).toBe("TITLE_ONLY");
    expect(safeFetch).not.toHaveBeenCalled();
    const d = candidate();
    d.recognitionAnchors[1].visibleCue = "顾客进锅";
    expect(
      (await verifyMemeResearch(ai(d), d.topicTitle)).mechanismStatus
    ).toBe("TITLE_ONLY");
  });
  it("拒绝搜索/榜单页、含凭据链接和内部allowlist目标", async () => {
    for (const bad of [
      "https://www.douyin.com/search/dj",
      "https://aweme-lq.snssdk.com/aweme/v1/hot/search/list/",
      "https://u:p@example.com/article",
    ]) {
      const c = candidate();
      c.evidence[0].url = bad;
      c.recognitionAnchors.forEach((a) => (a.evidenceUrl = bad));
      expect(
        (
          await verifyMemeResearch(
            { ...ai(c), sources: [{ url: bad, title: "标题" }] },
            c.topicTitle
          )
        ).mechanismStatus
      ).toBe("TITLE_ONLY");
    }
    vi.mocked(isAllowlistedInternalUrl).mockReturnValueOnce(true);
    expect(
      (await verifyMemeResearch(ai(), "来一份DJ炒饭")).mechanismStatus
    ).toBe("TITLE_ONLY");
    expect(safeFetch).not.toHaveBeenCalled();
  });
  it("超额内容和网络失败不丢失已有收费搜索结果", async () => {
    vi.mocked(safeFetch).mockResolvedValueOnce(
      new Response("a".repeat(262145), {
        headers: { "content-type": "text/html" },
      })
    );
    expect(
      (await verifyMemeResearch(ai(), "来一份DJ炒饭")).mechanismStatus
    ).toBe("TITLE_ONLY");
    vi.mocked(safeFetch).mockRejectedValueOnce(
      new Error("private transport error")
    );
    expect(
      JSON.stringify(await verifyMemeResearch(ai(), "来一份DJ炒饭"))
    ).not.toContain("private transport error");
  });
  it("选题必须绑定，不让研究掉到另一个话题", async () => {
    expect((await verifyMemeResearch(ai(), "别的话题")).mechanismStatus).toBe(
      "TITLE_ONLY"
    );
    expect(safeFetch).not.toHaveBeenCalled();
  });
  it("查询要求原梗证据和原创边界而非仅热榜标题", () => {
    const prompt = buildMemeResearchRequest();
    expect(prompt).toContain("meme-research");
    expect(prompt).toContain("正文");
    expect(prompt).toContain("TITLE_ONLY");
  });
});
