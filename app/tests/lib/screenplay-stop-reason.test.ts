import { describe, expect, it } from "vitest";
import {
  currentWritingStop,
  WRITING_STOP_NEXT,
  WRITING_STOP_REASONS,
  writingStopText,
  type WritingStopCode,
} from "@/lib/screenplay/stop-reason";

const snapshot = (
  code: WritingStopCode | undefined,
  status = "needs_review",
  active = false
) =>
  ({
    status,
    activeJob: active ? {} : null,
    jobs: [
      { stop: code && { code, stage: "script", at: "2027-01-01T00:00:00Z" } },
    ],
  }) as never;

describe("写作停止原因", () => {
  it("每种原因都有下一步", () => {
    expect(Object.keys(WRITING_STOP_NEXT).sort()).toEqual(
      Object.keys(WRITING_STOP_REASONS).sort()
    );
  });

  it("停下时给出阶段和原因", () => {
    const stop = currentWritingStop(snapshot("budget_exhausted"));
    expect(stop && writingStopText(stop)).toBe("正文，文字调用额度用完");
    expect(
      writingStopText({ code: "issues_left", stage: "final_review", at: "" })
    ).toBe("全剧终审，自动修改后仍有必须改的问题");
  });

  it("写完、重新开始或作者处理过以后不再显示旧原因", () => {
    expect(currentWritingStop(snapshot(undefined))).toBeUndefined();
    expect(currentWritingStop(snapshot("completed"))).toBeUndefined();
    expect(
      currentWritingStop(snapshot("issues_left", "running", true))
    ).toBeUndefined();
    expect(
      currentWritingStop(snapshot("issues_left", "paused"))
    ).toBeUndefined();
    expect(currentWritingStop(snapshot("author_paused", "paused"))?.code).toBe(
      "author_paused"
    );
  });
});
