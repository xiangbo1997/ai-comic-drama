import { describe, expect, it } from "vitest";
import { preflightStatusLabel } from "@/components/video-board/VideoCompositionPreflightPanel";

describe("video composition preflight labels", () => {
  it("maps persisted statuses to actionable Chinese labels", () => {
    expect(preflightStatusLabel("READY_FOR_PREVIEW")).toBe("可预览");
    expect(preflightStatusLabel("PREFLIGHT_BLOCKED")).toBe("需要处理");
    expect(preflightStatusLabel("UNKNOWN")).toBe("待核对");
  });

  it("preserves an unknown status for diagnostics", () => {
    expect(preflightStatusLabel("CUSTOM_STATUS")).toBe("CUSTOM_STATUS");
  });
});
