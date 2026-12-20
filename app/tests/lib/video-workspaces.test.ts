import { describe, expect, it } from "vitest";
import { videoGenerationHref } from "@/lib/video-workspaces";

describe("video workspace links", () => {
  it("opens video-generation projects in the asset-aware board", () => {
    expect(videoGenerationHref("video-generation-episode-1")).toBe(
      "/video-generation/video-generation-episode-1"
    );
  });

  it("opens legacy projects in the scene editor so existing videos remain visible", () => {
    expect(videoGenerationHref("episode-b")).toBe("/editor/episode-b?legacy=1");
  });
});
