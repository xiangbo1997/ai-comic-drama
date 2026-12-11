import { describe, expect, it } from "vitest";
import { selectSceneVisuals, missingMotionImages } from "@/lib/scene-visuals";
import { summarizeEditorReadiness } from "@/lib/editor-readiness";
import { normalizeGenerationParams } from "@/lib/generation-params-normalize";
import { computeDurations } from "@/components/preview-player/helpers";

describe("纯图片动态漫素材契约", () => {
  const scenes = [
    {
      id: "s",
      order: 0,
      imageUrl: "image",
      videoUrl: "old-video",
      duration: 3,
      audioUrl: null,
      dialogue: null,
      narration: null,
      subtitleText: undefined,
      cameraMovement: null,
      locationKey: null,
    },
  ];
  it("motion选择图片且保留原视频资产，切回原模式可用", () => {
    expect(selectSceneVisuals(scenes, "motion")[0].videoUrl).toBeNull();
    expect(scenes[0].videoUrl).toBe("old-video");
    for (const mode of [undefined, "full", "hybrid"])
      expect(selectSceneVisuals(scenes, mode)[0].videoUrl).toBe("old-video");
  });
  it("图片播放使用声明时长，不带入旧视频实测时长", () => {
    const selected = selectSceneVisuals(scenes, "motion");
    expect(computeDurations(selected, undefined, { s: 9 }).totalDuration).toBe(
      3
    );
    expect(computeDurations(scenes, undefined, { s: 9 }).totalDuration).toBe(9);
  });
  it("播放私有资产视频，同时保留图片动态漫的选择", () => {
    const imageUrl = "/api/asset-renders/asset-image/content";
    const videoUrl = "/api/asset-renders/asset-video/content";
    const bound = [{ ...scenes[0], imageUrl, videoUrl }];
    expect(selectSceneVisuals(bound, "full")[0].videoUrl).toBe(videoUrl);
    expect(selectSceneVisuals(bound, "motion")[0].videoUrl).toBeNull();
    const legacy = [{ ...bound[0], videoUrl: "old-unbound-video" }];
    expect(selectSceneVisuals(legacy, "full")[0].videoUrl).toBeNull();
  });
  it("缺图片不能借旧视频就绪或静默丢镜", () => {
    const partial = [...scenes, { id: "missing", videoUrl: "old-video" }];
    expect(missingMotionImages(partial, "motion").map((s) => s.id)).toEqual([
      "missing",
    ]);
    expect(missingMotionImages(partial, "full")).toEqual([]);
    expect(summarizeEditorReadiness(partial, "motion")).toMatchObject({
      visualCount: 1,
      missingVisualCount: 1,
      canExport: false,
    });
    expect(summarizeEditorReadiness(partial).canExport).toBe(true);
  });
  it("motion服务端白名单可保存重读，非法模式不接受", () => {
    expect(normalizeGenerationParams({ renderStrategy: "motion" })).toEqual({
      renderStrategy: "motion",
    });
    expect(normalizeGenerationParams({ renderStrategy: "anything" })).toEqual(
      {}
    );
  });
});
