import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateStoryboardTable } from "@/services/drama-script";
import { StoryboardTableAgent } from "@/services/agents/storyboard-table-agent";
import { validateDramaHookReview } from "@/lib/drama-hook-review";
import { hookScript, hookVerdict } from "../fixtures/drama-hooks";

vi.mock("@/services/agents/storyboard-table-agent", () => ({
  StoryboardTableAgent: vi.fn(),
}));
vi.mock("@/services/ai", () => ({
  generateImage: vi.fn(),
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300_000,
}));
vi.mock("@/services/storage", () => ({
  uploadFileFromUrl: vi.fn(),
  isStorageConfigured: vi.fn(),
}));
vi.mock("@/services/drama-market-research", () => ({
  researchDramaMarket: vi.fn(),
  getUserDramaSearchConfig: vi.fn(),
}));
const run = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(StoryboardTableAgent).mockImplementation(function () {
    return { run };
  } as never);
  run.mockResolvedValue({ success: true, data: { cells: [] } });
});

describe("九宫格服务审核门禁独立回归", () => {
  it("当前有效五维审核允许调用分镜模型", async () => {
    const script = hookScript();
    script.hookReview = validateDramaHookReview(script, hookVerdict(), {
      reviewedAt: "2026-12-03T12:00:00Z",
      model: "reviewer",
    });
    await generateStoryboardTable(script);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each(["changed", "removed-plan", "unknown", "missing-review"])(
    "%s不能绕过服务端门禁调用分镜模型",
    async (change) => {
      const script = hookScript();
      script.hookReview = validateDramaHookReview(script, hookVerdict(), {
        reviewedAt: "2026-12-03T12:00:00Z",
        model: "reviewer",
      });
      if (change === "changed") script.scenes[2].actionBeat += "随后重新封门";
      if (change === "removed-plan") delete script.hookPlan;
      if (change === "unknown") script.hookReview.status = "UNKNOWN";
      if (change === "missing-review") delete script.hookReview;
      await expect(generateStoryboardTable(script)).rejects.toThrow(
        "有效的钩子审核"
      );
      expect(run).not.toHaveBeenCalled();
    }
  );
});
