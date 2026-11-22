import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PipelineProgress } from "@/app/(dashboard)/editor/[id]/components/PipelineProgress";
import type { ProjectDetail } from "@/types";

function project(strategy: "full" | "motion"): ProjectDetail {
  return {
    id: "p",
    title: "test",
    status: "DRAFT",
    style: "anime",
    aspectRatio: "9:16",
    inputText: null,
    characters: [],
    generationParams: { renderStrategy: strategy },
    scenes: ["image", null].map((imageUrl, order) => ({
      id: `s${order}`,
      order,
      imageUrl,
      videoUrl: "old-video",
      audioUrl: null,
      shotType: null,
      description: "test",
      dialogue: null,
      narration: null,
      emotion: null,
      duration: 5,
      imageStatus: "PENDING",
      videoStatus: "COMPLETED",
      audioStatus: "PENDING",
    })),
  };
}
describe("motion comic pipeline progress", () => {
  it("counts only usable pictures and requires missing images before export", () => {
    const html = renderToStaticMarkup(
      createElement(PipelineProgress, { project: project("motion") })
    );
    expect(html).toContain("画面 1/2");
    expect(html).toContain("视频（无需）");
    expect(html).toContain("先补齐 1 镜图片");
    expect(html).toContain("不会跳过分镜");
    expect(html).not.toContain("可导出预览");
    expect(html).not.toContain("视频（可选）");
  });
  it("retains existing full-video readiness and optional-video progress", () => {
    const html = renderToStaticMarkup(
      createElement(PipelineProgress, { project: project("full") })
    );
    expect(html).toContain("画面齐全，可导出");
    expect(html).toContain("视频（可选） 2/2");
  });
});
