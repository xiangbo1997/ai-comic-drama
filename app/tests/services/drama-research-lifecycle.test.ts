import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  getUserDramaSearchConfig,
  loadDramaResearch,
} from "@/services/drama-market-research";
import { getUserLLMConfig } from "@/lib/ai-config";
import { dramaResearchFingerprint } from "@/services/drama-market-research/sources";
import type { DramaMarketResearch } from "@/lib/drama-market-research";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    generationTask: { findFirst: vi.fn() },
    userAIConfig: { findMany: vi.fn() },
  },
}));
vi.mock("@/lib/ai-config", () => ({ getUserLLMConfig: vi.fn() }));

const input = {
  worldview: "母亲重开老店",
  genre: "家庭",
  style: "anime",
};
const report = (): DramaMarketResearch => ({
  version: 1,
  input,
  inputFingerprint: dramaResearchFingerprint(input),
  retrievedAt: "2026-12-03T11:00:00.000Z",
  ranking: {
    status: "AUTH_REQUIRED",
    url: "https://adxray-app.dataeye.com/rank/playlet-popularity",
    boardName: "剧查查短剧热力榜",
    metric: "DataEye短剧热力值（不等于播放量）",
    requestedDate: "2026-12-03",
    updatedAt: null,
    entries: [],
    reason: "官方榜单需要授权，未取得实时榜单",
  },
  searches: [],
  sources: [],
  analysis: {
    status: "UNKNOWN",
    summary: "未取得可用作品证据",
    works: [],
    recommendations: [],
    unknowns: ["当前最热短剧未知"],
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-03T12:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

describe("短剧研究服务端快照生命周期独立回归", () => {
  it("只使用本人启用且验证未过期的原生搜索配置，不按模型名猜搜索能力", async () => {
    const provider = { updatedAt: new Date("2026-12-02T10:00:00Z") };
    vi.mocked(prisma.userAIConfig.findMany).mockResolvedValue([
      {
        id: "name-only",
        selectedModel: "search-famous-model",
        extraConfig: {},
        testStatus: "SUCCESS",
        lastTestedAt: new Date("2026-12-03T10:00:00Z"),
        provider,
      },
      {
        id: "stale",
        extraConfig: { webSearchTransport: "responses" },
        testStatus: "SUCCESS",
        lastTestedAt: new Date("2026-12-01T10:00:00Z"),
        provider,
      },
      {
        id: "valid",
        extraConfig: { webSearchTransport: "responses" },
        testStatus: "SUCCESS",
        lastTestedAt: new Date("2026-12-03T10:00:00Z"),
        provider,
      },
    ] as never);
    vi.mocked(getUserLLMConfig).mockResolvedValue({
      protocol: "openai",
      model: "configured",
    } as never);
    expect(await getUserDramaSearchConfig("owner")).toMatchObject({
      model: "configured",
    });
    expect(prisma.userAIConfig.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: "owner",
          isEnabled: true,
          testStatus: "SUCCESS",
          provider: { category: "LLM", isActive: true },
        },
      })
    );
    expect(getUserLLMConfig).toHaveBeenCalledWith("owner", "valid");
  });

  it("没有已验证搜索配置时不读取他人或平台兜底密钥", async () => {
    vi.mocked(prisma.userAIConfig.findMany).mockResolvedValue([]);
    expect(await getUserDramaSearchConfig("owner")).toBeUndefined();
    expect(getUserLLMConfig).not.toHaveBeenCalled();
  });

  it("只读取当前用户与项目的已完成研究任务，不能把普通脚本任务当研究", async () => {
    vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
      output: report(),
    } as never);
    const result = await loadDramaResearch("owner", "p1", "research-1", input);
    expect(prisma.generationTask.findFirst).toHaveBeenCalledWith({
      where: {
        id: "research-1",
        projectId: "p1",
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        AND: [
          { input: { path: ["kind"], equals: "drama_market_research" } },
          { input: { path: ["userId"], equals: "owner" } },
        ],
      },
      select: { output: true },
    });
    expect(result.ranking.status).toBe("AUTH_REQUIRED");
    expect(result.analysis.status).toBe("UNKNOWN");
    expect(result.analysis.works).toEqual([]);
  });

  it.each([null, { output: {} }, { output: { ...report(), version: 2 } }])(
    "不存在或畸形快照不能成为有效研究：%j",
    async (task) => {
      vi.mocked(prisma.generationTask.findFirst).mockResolvedValue(
        task as never
      );
      await expect(
        loadDramaResearch("owner", "p1", "research-1", input)
      ).rejects.toThrow("研究不存在");
    }
  );

  it.each([
    { ...input, worldview: "母亲夺回公司" },
    { ...input, genre: "悬疑" },
    { ...input, style: "realistic" },
  ])("故事、题材或风格修改后旧研究失效：%j", async (changed) => {
    vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
      output: report(),
    } as never);
    await expect(
      loadDramaResearch("owner", "p1", "research-1", changed)
    ).rejects.toThrow("已改变");
  });

  it.each([
    { retrievedAt: "2026-12-03T05:59:59.000Z" },
    { retrievedAt: "2026-12-03T12:01:01.000Z" },
    { requestedDate: "2026-12-02" },
  ])("超时、未来时间或过期榜期不能复用：%j", async (change) => {
    const value = report();
    if (change.retrievedAt) value.retrievedAt = change.retrievedAt;
    if (change.requestedDate)
      value.ranking.requestedDate = change.requestedDate;
    vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
      output: value,
    } as never);
    await expect(
      loadDramaResearch("owner", "p1", "research-1", input)
    ).rejects.toThrow("已过期");
  });

  it("北京时间跨日即使未满六小时也不能冒充新日研究", async () => {
    vi.setSystemTime(new Date("2026-12-03T16:00:00.000Z"));
    const value = report();
    value.retrievedAt = "2026-12-03T15:59:00.000Z";
    vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
      output: value,
    } as never);
    await expect(
      loadDramaResearch("owner", "p1", "research-1", input)
    ).rejects.toThrow("已过期");
  });
});
