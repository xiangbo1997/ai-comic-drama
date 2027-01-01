import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  preflightStatusLabel,
  VideoCompositionPreflightPanel,
} from "@/components/video-board/VideoCompositionPreflightPanel";

describe("video composition preflight labels", () => {
  it("maps persisted statuses to actionable Chinese labels", () => {
    expect(preflightStatusLabel("READY_FOR_PREVIEW")).toBe("可预览");
    expect(preflightStatusLabel("PREFLIGHT_BLOCKED")).toBe("需要处理");
    expect(preflightStatusLabel("UNKNOWN")).toBe("待核对");
  });

  it("preserves an unknown status for diagnostics", () => {
    expect(preflightStatusLabel("CUSTOM_STATUS")).toBe("CUSTOM_STATUS");
  });

  it("逐卡列出写法提醒，没有提醒的卡不出现", () => {
    const summary = {
      shots: 2,
      ready: 2,
      completed: 0,
      unknown: 0,
      stale: 0,
      estimatedCredits: 20,
    };
    const html = renderToStaticMarkup(
      createElement(VideoCompositionPreflightPanel, {
        preflight: {
          status: "ready",
          summary,
          blockers: [],
          sources: {},
          estimatedCreditsByShot: {},
          cards: [
            { id: "a", title: "抢红袋", wordingNotes: ["写法一"] },
            { id: "b", title: "出门" },
          ],
        } as never,
        cards: [],
        onLocate: () => {},
      })
    );
    expect(html).toContain("1 张卡有写法提醒，不影响提交");
    expect(html).toContain("写法一");
    expect(html).not.toContain("出门");
    expect(html).toContain("通过基础输入预检");
  });
});
