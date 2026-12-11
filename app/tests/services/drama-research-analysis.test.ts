import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import { analyzeDramaResearch } from "@/services/drama-market-research/analysis";
import {
  extractResearchArticle,
  parseDataEyeRanking,
  dramaResearchFingerprint,
} from "@/services/drama-market-research/sources";

vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
const input = { worldview: "母亲重开老店", genre: "家庭", style: "anime" };
const source = extractResearchArticle(
  "https://www.dataeye.com/a.html",
  "<title>报道</title><main>剧查查报道：短剧《老店》用母女共同经营化解矛盾。</main>",
  "2026-12-03T12:00:00Z"
);
const evidence = () => ({
  version: 1 as const,
  input,
  inputFingerprint: dramaResearchFingerprint(input),
  retrievedAt: source.accessedAt,
  ranking: parseDataEyeRanking({ statusCode: 401 }, "2026-12-03"),
  searches: [],
  sources: [source],
});
const analysis = () => ({
  status: "READY",
  summary: "从可读报道提炼机制，当前榜单未知",
  works: [
    {
      title: "老店",
      sourceId: source.id,
      evidenceQuote: "短剧《老店》用母女共同经营化解矛盾",
      premiseObserved: "报道描述共同经营",
      hookHypothesis: "可尝试亲情与经营两难，这是推断",
      payoffHypothesis: "通过共同解决具体经营问题兑现",
      originalApplication: "改为菜市场中母女公开核对一笔退货",
      limitations: "只读报道，未观看原剧",
    },
  ],
  recommendations: ["先兑现一个可见经营结果"],
  unknowns: ["未取得实时榜单"],
});
beforeEach(() => vi.clearAllMocks());
describe("市场分析引用原文", () => {
  it("无官方实时榜时不能把分析标为完整研究", async () => {
    vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(analysis()));
    const result = await analyzeDramaResearch(evidence());
    expect(result.status).toBe("PARTIAL");
    expect(result.works[0].title).toBe("老店");
  });
  it.each(["片名", "引文", "来源"])(
    "拒绝编造%s，保留UNKNOWN而非通过",
    async (kind) => {
      const data = analysis();
      if (kind === "片名") data.works[0].title = "不存在的爆款";
      if (kind === "引文") data.works[0].evidenceQuote = "完全不存在的台词";
      if (kind === "来源") data.works[0].sourceId = "fake";
      vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
      expect((await analyzeDramaResearch(evidence())).status).toBe("UNKNOWN");
    }
  );
  it("无可读来源不额外调用模型，也不凭常识补热门剧", async () => {
    const result = await analyzeDramaResearch({ ...evidence(), sources: [] });
    expect(result.status).toBe("UNKNOWN");
    expect(result.works).toEqual([]);
    expect(chatCompletion).not.toHaveBeenCalled();
  });
});
