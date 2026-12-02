import { describe, it, expect, vi } from "vitest";
import { deliverAfterFinalReview } from "../../scripts/science-daily/final-quality";
const approved = {
  approved: true,
  facts: true,
  readable: true,
  visualExplanation: true,
  hookFulfilled: true,
  blockingIssues: [],
  suggestions: [],
};
describe("日更成片质量优先于数量", () => {
  it("独立成片复核通过后才允许上传", async () => {
    const order: string[] = [];
    const deliver = vi.fn(async () => {
      order.push("deliver");
      return "ready";
    });
    expect(
      await deliverAfterFinalReview(async () => {
        order.push("review");
        return approved;
      }, deliver)
    ).toBe("ready");
    expect(order).toEqual(["review", "deliver"]);
  });
  it("拒绝、漏项、自报通过但有阻断都不能上传", async () => {
    for (const raw of [
      { ...approved, approved: false },
      { ...approved, facts: false },
      { ...approved, readable: false },
      { ...approved, visualExplanation: false },
      { ...approved, hookFulfilled: false },
      { ...approved, blockingIssues: ["整片没有机制演示"] },
      { approved: true },
    ]) {
      const deliver = vi.fn();
      await expect(
        deliverAfterFinalReview(async () => raw, deliver)
      ).rejects.toThrow();
      expect(deliver).not.toHaveBeenCalled();
    }
  });
  it("复核超时或未知立即停止，不重投，也不进入上传", async () => {
    const review = vi.fn(async () => {
      throw Error("unknown review");
    });
    const deliver = vi.fn();
    await expect(deliverAfterFinalReview(review, deliver)).rejects.toThrow(
      "unknown review"
    );
    expect(review).toHaveBeenCalledTimes(1);
    expect(deliver).not.toHaveBeenCalled();
  });
  it("可选审美建议不冒充阻断；交付失败不能改写审核或再次收费", async () => {
    const review = vi.fn(async () => ({
      ...approved,
      suggestions: ["辅助文字可再大些"],
    }));
    const deliver = vi.fn(async () => {
      throw Error("upload failed");
    });
    await expect(deliverAfterFinalReview(review, deliver)).rejects.toThrow(
      "upload failed"
    );
    expect(review).toHaveBeenCalledTimes(1);
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});

it("成片修订只允许针对明确拒绝且媒体已改变的原回执，不重投未知或已通过请求", async () => {
  const { assertMediaRevision } =
    await import("../../scripts/science-daily/final-quality");
  const review = {
    approved: false,
    facts: true,
    readable: true,
    visualExplanation: false,
    hookFulfilled: true,
    blockingIssues: ["重复画面"],
    suggestions: [],
  };
  const original = {
    status: "COMPLETED",
    fingerprint: "original-input",
    result: JSON.stringify(review),
  };
  const previous = { videoSha256: "old-video", review };
  const auth = {
    originalFingerprint: "original-input",
    originalVideoSha256: "old-video",
  };
  expect(() =>
    assertMediaRevision(original, previous, "new-video", auth)
  ).not.toThrow();
  expect(() =>
    assertMediaRevision(
      { ...original, status: "UNKNOWN" },
      previous,
      "new-video",
      auth
    )
  ).toThrow();
  expect(() =>
    assertMediaRevision(original, previous, "old-video", auth)
  ).toThrow();
  expect(() =>
    assertMediaRevision(original, previous, "new-video", {
      ...auth,
      originalFingerprint: "other",
    })
  ).toThrow();
  const approved = {
    ...review,
    approved: true,
    visualExplanation: true,
    blockingIssues: [],
  };
  expect(() =>
    assertMediaRevision(
      { ...original, result: JSON.stringify(approved) },
      { ...previous, review: approved },
      "new-video",
      auth
    )
  ).toThrow();
});

it("修订账本与前一轮已拒绝回执一一对应，第二轮只允许单条复核", async () => {
  const { mediaReviewFiles } =
    await import("../../scripts/science-daily/final-quality");
  expect(mediaReviewFiles()).toMatchObject({
    journal: "final-quality-requests.json",
    limit: 3,
  });
  expect(mediaReviewFiles("first")).toMatchObject({
    original: "final-quality-requests.json",
    journal: "media-recovery-requests.json",
    limit: 2,
  });
  expect(mediaReviewFiles("second")).toEqual({
    original: "media-recovery-requests.json",
    proof: "final-quality-review-round1.json",
    journal: "media-recovery-2-requests.json",
    limit: 1,
  });
});
