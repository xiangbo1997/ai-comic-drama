import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deriveMarketGuidance,
  readMarketGuidance,
  refreshMarketGuidance,
} from "@/services/market-guidance";
import { markGuidanceAge } from "@/lib/market-guidance";
import { prisma } from "@/lib/prisma";
import { collectDramaResearchSources } from "@/services/drama-market-research/sources";
vi.mock("@/lib/prisma", () => ({
  prisma: {
    generationTask: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
  },
}));
vi.mock("@/services/drama-market-research/sources", () => ({
  collectDramaResearchSources: vi.fn(),
}));
const source = {
  title: "11月AI榜",
  text: "本月AI仿真人作品增加，家庭和邻里题材出现在公开百强榜。",
  url: "https://www.dataeye.com/a.html",
  contentHash: "a".repeat(64),
  publishedAt: "2026-12-03",
  scope: "ARTICLE_TEXT",
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
  vi.mocked(prisma.$transaction).mockImplementation(
    async (run) => (run as (tx: unknown) => unknown)(prisma) as never
  );
  vi.mocked(prisma.generationTask.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.generationTask.create).mockResolvedValue({
    id: "guidance-1",
  } as never);
  vi.mocked(collectDramaResearchSources).mockResolvedValue({
    sources: [source],
  } as never);
});
afterEach(() => vi.useRealTimers());
describe("定期市场参考", () => {
  it("只摘原句并保留日期，不从文章捏造风格排名或蓝海档位", () => {
    const report = deriveMarketGuidance([source]);
    expect(report.status).toBe("PARTIAL");
    expect(report.observations.map((o) => o.category)).toContain("medium");
    expect(
      report.observations.every((o) => source.text.includes(o.quote))
    ).toBe(true);
    expect(report.observations[0].publishedAt).toBe("2026-12-03");
    expect(report).not.toHaveProperty("rank");
  });
  it("只有搜索摘要或无原文时保留未知", () => {
    expect(
      deriveMarketGuidance([{ ...source, scope: "SEARCH_SNIPPET" }]).status
    ).toBe("UNKNOWN");
    expect(deriveMarketGuidance([]).observations).toEqual([]);
  });
  it("缓存过期和未来时间如实显示STALE", () => {
    const report = deriveMarketGuidance([source]);
    expect(markGuidanceAge(report, Date.now() + 37 * 3600000).status).toBe(
      "STALE"
    );
    expect(
      markGuidanceAge({ ...report, observedAt: "2026-12-04T12:00:00Z" }).status
    ).toBe("STALE");
  });
  it("同用户同日刷新复用缓存且不重复网络读取", async () => {
    vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
      id: "cached",
      status: "COMPLETED",
    } as never);
    expect(await refreshMarketGuidance("owner")).toMatchObject({
      reused: true,
    });
    expect(collectDramaResearchSources).not.toHaveBeenCalled();
  });
  it("新日刷新仅读取公开资料，不使用模型配置", async () => {
    expect(await refreshMarketGuidance("owner")).toMatchObject({
      status: "COMPLETED",
      reused: false,
    });
    expect(collectDramaResearchSources).toHaveBeenCalledTimes(1);
    expect(vi.mocked(collectDramaResearchSources).mock.calls[0]).toHaveLength(
      1
    );
    expect(prisma.generationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "COMPLETED",
          output: expect.objectContaining({ status: "PARTIAL" }),
        }),
      })
    );
  });
  it("读取只限定本人且畸形记录不伪装可用", async () => {
    expect(await readMarketGuidance("owner")).toBeNull();
    expect(prisma.generationTask.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            { input: { path: ["userId"], equals: "owner" } },
          ]),
        }),
      })
    );
  });
});
