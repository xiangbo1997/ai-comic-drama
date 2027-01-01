import { describe, expect, it } from "vitest";
import { consentVerdict } from "@/lib/director-automation";
import type { QualityReview } from "@/lib/video-quality";

type Report = NonNullable<QualityReview["report"]>;
const review = (over: Record<string, unknown> = {}) => ({
  status: "completed" as const,
  decision: null,
  report: {
    duration: 5,
    issues: [],
    findings: [],
    metrics: { decodeStatus: "passed", visualCheck: "sampled" },
    ...over,
  } as unknown as Report,
});
const silent = review({
  metrics: {
    decodeStatus: "passed",
    visualCheck: "sampled",
    dialogueCheck: "missing_or_silent",
  },
});
const wrong = review({
  directorReview: { status: "failed", note: "人物换了衣服" },
});

describe("同意自动扣积分后怎样处理一段片子", () => {
  it("没有必改问题就采用，看片没跑成也不拦", () => {
    expect(consentVerdict(review())).toEqual({ kind: "approve" });
    expect(
      consentVerdict(review({ directorReview: { status: "not_run" } }))
    ).toEqual({ kind: "approve" });
  });
  it("有问题先重拍一次，重拍后能播放的采用并写明疑点", () => {
    expect(consentVerdict(wrong)).toMatchObject({
      kind: "repair",
      usable: true,
      doubt: "人物换了衣服",
    });
    expect(consentVerdict(wrong, 2)).toEqual({
      kind: "approve",
      doubt: "人物换了衣服",
    });
  });
  it("重拍后仍没有对白就停下，作者说接受才用", () => {
    expect(consentVerdict(silent)).toMatchObject({
      kind: "repair",
      usable: false,
    });
    expect(consentVerdict(silent, 2)).toMatchObject({ kind: "stop" });
    expect(consentVerdict(silent, 2, true)).toMatchObject({ kind: "approve" });
  });
  it("不能解码的片子接受也不用，作者已有决定的不动", () => {
    const broken = review({ metrics: { decodeStatus: "failed" } });
    expect(consentVerdict(broken, 1, true)).toMatchObject({ kind: "stop" });
    expect(
      consentVerdict({
        ...wrong,
        decision: { approved: false } as QualityReview["decision"],
      })
    ).toBeUndefined();
  });
});
