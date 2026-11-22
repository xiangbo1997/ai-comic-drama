import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettingsPanel } from "@/app/(dashboard)/editor/[id]/components/SettingsPanel";

describe("motion comic editor settings", () => {
  it("offers an accessible image-only mode without removing the existing strategies", () => {
    const html = renderToStaticMarkup(
      createElement(SettingsPanel, {
        style: "anime",
        aspectRatio: "9:16",
        onStyleChange() {},
        onAspectRatioChange() {},
        onRenderStrategyChange() {},
      })
    );
    expect(html).toContain('aria-label="出片模式"');
    for (const value of ["full", "hybrid", "motion"])
      expect(html).toContain(`value="${value}"`);
    expect(html).toContain("无需视频模型");
    expect(html).toContain('value="full" selected=""');
  });
});
