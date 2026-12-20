import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateDramaScript,
  generateStoryboardTable,
  DramaScriptReviewError,
} from "@/services/drama-script";
import { DramaScriptAgent } from "@/services/agents/drama-script-agent";
import { reviewDramaHooks } from "@/services/drama-hook-review";
import { researchDramaMarket } from "@/services/drama-market-research";
vi.mock("@/services/agents/drama-script-agent", () => ({
  DramaScriptAgent: vi.fn(),
}));
vi.mock("@/services/drama-hook-review", () => ({ reviewDramaHooks: vi.fn() }));
vi.mock("@/services/drama-market-research", () => ({
  researchDramaMarket: vi.fn(),
}));
vi.mock("@/services/ai", () => ({ generateImage: vi.fn() }));
vi.mock("@/services/storage", () => ({
  uploadFileFromUrl: vi.fn(),
  isStorageConfigured: vi.fn(),
}));
const run = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(DramaScriptAgent).mockImplementation(function () {
    return { run };
  } as never);
  vi.mocked(researchDramaMarket).mockResolvedValue({
    version: 1,
    analysis: { status: "PARTIAL" },
  } as never);
  run.mockResolvedValue({
    success: true,
    data: { filmTitle: "老店", scenes: [] },
  });
  vi.mocked(reviewDramaHooks).mockResolvedValue({
    pass: true,
    status: "PASS",
    issues: [],
  } as never);
});
describe("所有短剧生成入口共用研究与钩子门禁", () => {
  it("删除hookPlan或伪造缺失审核不能把新稿伪装旧稿进入九宫格", async () => {
    await expect(
      generateStoryboardTable({ filmTitle: "老店", scenes: [] } as never)
    ).rejects.toThrow("缺少当前有效的钩子审核");
    expect(run).not.toHaveBeenCalled();
  });
  it("先研究再写稿，完整快照附到成稿后再独立审核", async () => {
    const result = await generateDramaScript({ worldview: "母亲重开老店" });
    expect(researchDramaMarket).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].marketResearch).toBeDefined();
    expect(
      vi.mocked(reviewDramaHooks).mock.calls[0][0].marketResearch
    ).toBeDefined();
    expect(result.hookReview?.status).toBe("PASS");
  });
  it("自动创作可将 75 字风格完整交给市场研究和写稿", async () => {
    const style = "国产都市写实。".repeat(10) + "克制的表演";
    expect(style).toHaveLength(75);
    await generateDramaScript({ worldview: "母亲重开老店", style });
    expect(vi.mocked(researchDramaMarket).mock.calls[0][0].style).toBe(style);
    expect(run.mock.calls[0][0].style).toBe(style);
  });
  it.each(["NEEDS_REVISION", "UNKNOWN"])(
    "审核%s不能返回可交付剧本，保留失败草稿",
    async (status) => {
      vi.mocked(reviewDramaHooks).mockResolvedValue({
        pass: false,
        status,
        issues: ["开场承诺未兑现"],
      } as never);
      try {
        await generateDramaScript({ worldview: "母亲重开老店" });
        throw new Error("unexpected pass");
      } catch (error) {
        expect(error).toBeInstanceOf(DramaScriptReviewError);
        expect(
          (error as DramaScriptReviewError).artifact.hookReview?.status
        ).toBe(status);
      }
    }
  );
  it.each(["pass", "rejected", "failed"] as const)(
    "结尾承接定向修订结果为 %s",
    async (outcome) => {
      const first = { filmTitle: "老店", scenes: [] };
      const second = { filmTitle: "老店", scenes: [{ index: 1 }] };
      run.mockResolvedValueOnce({ success: true, data: first });
      const rejection = {
        pass: false,
        status: "NEEDS_REVISION",
        issues: ["ending_bridge：结果没有触发周岚翻账"],
        summary: "结尾承接缺少触发动作",
        dimensions: [
          {
            dimension: "ending_bridge",
            score: 40,
            verdict: "NEEDS_REVISION",
            reason: "缺少触发动作",
          },
        ],
      };
      vi.mocked(reviewDramaHooks).mockResolvedValueOnce(rejection as never);
      run.mockResolvedValueOnce(
        outcome === "failed"
          ? { success: false, error: "修订失败" }
          : { success: true, data: second }
      );
      vi.mocked(reviewDramaHooks).mockResolvedValueOnce({
        ...(outcome === "rejected"
          ? rejection
          : { pass: true, status: "PASS", issues: [], dimensions: [] }),
      } as never);
      const result = generateDramaScript({ worldview: "母亲重开老店" });
      if (outcome === "pass")
        await expect(result).resolves.toMatchObject(second);
      else
        await expect(result).rejects.toMatchObject({
          name: "DramaScriptReviewError",
          artifact: {
            ...(outcome === "failed" ? first : second),
            hookReview: rejection,
          },
        });
      expect(run).toHaveBeenCalledTimes(2);
      expect(run.mock.calls[1][2]).toMatchObject({
        feedback: "ending_bridge：结果没有触发周岚翻账",
        draft: first,
      });
      expect(vi.mocked(reviewDramaHooks)).toHaveBeenCalledTimes(
        outcome === "failed" ? 1 : 2
      );
    }
  );
});
