import { beforeEach, describe, expect, it, vi } from "vitest";
import { hookScript, hookVerdict } from "../fixtures/drama-hooks";
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
import { chatCompletion } from "@/services/ai";
import { reviewDramaHooks } from "@/services/drama-hook-review";

beforeEach(() => vi.resetAllMocks());
describe("短剧钩子独立审核调用", () => {
  it("只提交独立审核，包含实际台词/动作/时长和承诺计划", async () => {
    vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(hookVerdict()));
    const review = await reviewDramaHooks(hookScript());
    expect(review.pass).toBe(true);
    expect(chatCompletion).toHaveBeenCalledTimes(1);
    const messages = vi.mocked(chatCompletion).mock.calls[0][0];
    const text = messages.map((message) => message.content).join("\n");
    expect(text).toContain("独立审核");
    expect(text).toContain("原镜号");
    expect(text).toContain("先看收据。");
    expect(text).toContain("经办人核对流水后收回封条");
    expect(text).toContain("promisedPayoff");
    expect(text).toContain("script_text");
  });
  it.each(["invalid_json", "missing_dimension", "wrong_quote", "timeout"])(
    "%s返回UNKNOWN且不重试模型",
    async (kind) => {
      const raw = hookVerdict();
      if (kind === "missing_dimension") raw.dimensions.pop();
      if (kind === "wrong_quote")
        raw.dimensions[1].evidence[0].quote = "并不存在的动作";
      if (kind === "timeout")
        vi.mocked(chatCompletion).mockRejectedValue(
          new Error("secret-token upstream details")
        );
      else
        vi.mocked(chatCompletion).mockResolvedValue(
          kind === "invalid_json" ? "not JSON" : JSON.stringify(raw)
        );
      const review = await reviewDramaHooks(hookScript());
      expect(review.status).toBe("UNKNOWN");
      expect(review.pass).toBe(false);
      expect(JSON.stringify(review)).not.toContain("secret-token");
      expect(chatCompletion).toHaveBeenCalledTimes(1);
    }
  );
  it("计划缺失或镜号无效不发模型请求，明确要求修稿", async () => {
    const script = hookScript();
    delete script.hookPlan;
    const review = await reviewDramaHooks(script);
    expect(review.status).toBe("NEEDS_REVISION");
    expect(review.pass).toBe(false);
    expect(chatCompletion).not.toHaveBeenCalled();
  });
});
