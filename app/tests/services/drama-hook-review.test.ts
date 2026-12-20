import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  hookReferenceVerdict,
  hookScript,
  hookVerdict,
} from "../fixtures/drama-hooks";
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
import { chatCompletion, LONG_FORM_LLM_TIMEOUT_MS } from "@/services/ai";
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
  it("重新审核同一稿件时携带缺失字段并重新核对五维", async () => {
    const model = vi.mocked(chatCompletion);
    const script = hookScript();
    model.mockResolvedValueOnce(JSON.stringify({ summary: "未完成" }));
    const unknown = await reviewDramaHooks(script);
    expect(unknown.issues).toContain("请重新核对审核输出字段 dimensions。");
    model.mockResolvedValueOnce(JSON.stringify(hookVerdict()));
    const passing = await reviewDramaHooks({ ...script, hookReview: unknown });
    expect(model.mock.calls[1][0][1].content).toContain(
      "请重新核对审核输出字段 dimensions。"
    );
    expect(passing.inputFingerprint).toBe(unknown.inputFingerprint);
    expect(model.mock.calls[1][0][1].content).toContain(
      "至少两条证据，分别从开场镜"
    );
    expect(model.mock.calls[1][0][1].content).toContain("每维都输出 evidence");
    expect(model.mock.calls[1][1]?.timeoutMs).toBe(LONG_FORM_LLM_TIMEOUT_MS);
    expect(passing.status).toBe("PASS");
  });
  it("计划缺失或镜号无效不发模型请求，明确要求修稿", async () => {
    const script = hookScript();
    delete script.hookPlan;
    const review = await reviewDramaHooks(script);
    expect(review.status).toBe("NEEDS_REVISION");
    expect(review.pass).toBe(false);
    expect(chatCompletion).not.toHaveBeenCalled();
  });
  it("Agent 遇到结尾证据数组超长时立刻改用原稿证据编号复审", async () => {
    const script = hookScript();
    const invalid = hookVerdict();
    invalid.dimensions[3].evidence = Array(11).fill(
      invalid.dimensions[3].evidence[0]
    );
    const model = vi.mocked(chatCompletion);
    model.mockResolvedValueOnce(JSON.stringify(invalid));
    model.mockResolvedValueOnce(JSON.stringify(hookReferenceVerdict()));

    const review = await reviewDramaHooks(script, undefined, true);

    expect(model).toHaveBeenCalledTimes(2);
    const messages = model.mock.calls[1][0];
    expect(messages[0].content).toContain('形如 "1.description"');
    expect(messages[1].content).toContain("dimensions.3.evidence");
    expect(review.status).toBe("PASS");
    expect(review.dimensions[3].evidence).toContainEqual({
      sceneIndex: 4,
      field: "actionBeat",
      quote: script.scenes[3].actionBeat,
    });
  });
  it.each(["missing reference", "missing required trigger"])(
    "拒绝无效引用或缺少触发证据 (%s)",
    async (failure) => {
      const script = hookScript();
      script.hookPlan!.ending.triggerSceneIndex = 4;
      const model = vi.mocked(chatCompletion);
      const invalid = hookVerdict();
      invalid.dimensions[3].evidence = [];
      model.mockResolvedValueOnce(JSON.stringify(invalid));
      const unknown = await reviewDramaHooks(script);
      const references = hookReferenceVerdict();
      references.dimensions[3].evidence =
        failure === "missing reference"
          ? ["3.actionBeat", "4.actionBeat", "5.description"]
          : ["3.actionBeat", "4.narration"];
      if (failure === "missing required trigger")
        script.scenes[3].narration = "这笔账号到底是谁改的？";
      model.mockResolvedValueOnce(JSON.stringify(references));

      const review = await reviewDramaHooks(
        { ...script, hookReview: unknown },
        undefined,
        true
      );

      expect(model).toHaveBeenCalledTimes(2);
      expect(review.status).toBe("UNKNOWN");
      expect(review.issues.join()).toContain(
        failure === "missing reference" ? "dimensions.3.evidence" : "触发镜"
      );
    }
  );
});
