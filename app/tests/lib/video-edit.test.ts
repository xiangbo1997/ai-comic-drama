import { applySubtitleOverrides } from "@/lib/subtitle-overrides";
import { describe, expect, it } from "vitest";
import {
  applyVideoEditTimeline,
  isVideoEditSegment,
  videoEditExportCoverage,
  videoEditSceneState,
  videoEditSegmentState,
  videoEditActionSchema,
  videoEditClipSchema,
  videoEditSpeechFits,
  videoEditDuration,
  videoEditTransitions,
  type VideoEditClip,
} from "@/lib/video-edit";

const adopted: VideoEditClip = {
  sceneId: "scene-1",
  sourceOrder: 1,
  sourceVersion: "video-1",
  videoUrl: "/uploads/original.mp4",
  imageUrl: "/uploads/original.png",
  audioUrl: null,
  sourceDurationMs: 5_250,
  startMs: 500,
  endMs: 4_250,
  speed: 1.25,
  dialogue: "原来是你。",
  narration: null,
  hasEmbeddedAudio: true,
};

describe("video editing timeline", () => {
  it("keeps the adopted media and script when the source scene is regenerated", () => {
    const current = {
      id: adopted.sceneId,
      videoUrl: "/uploads/new.mp4",
      duration: 8,
      dialogue: "已改稿",
    };
    const [clip] = applyVideoEditTimeline([current], [adopted]);
    expect(clip).toMatchObject({
      videoUrl: "/uploads/original.mp4",
      dialogue: "原来是你。",
      duration: 3.75,
      videoEdit: { startMs: 500, endMs: 4_250 },
    });
    expect(videoEditDuration(adopted)).toBe(3);
  });

  it("keeps edit ordering for adopted clips even when a source scene was deleted", () => {
    const second = { ...adopted, sceneId: "scene-2", sourceOrder: 2 };
    const timeline = applyVideoEditTimeline(
      [{ id: adopted.sceneId }],
      [second, adopted]
    );
    expect(timeline.map(({ id, order }) => [id, order])).toEqual([
      ["scene-2", 1],
      ["scene-1", 2],
    ]);
  });

  it("applies a fade only between the two clips for which it was set", () => {
    const transition = { type: "fade" as const, duration: 0.3 };
    const first = {
      ...adopted,
      outgoingTransition: { nextSceneId: "scene-2", transition },
    };
    const second = { ...adopted, sceneId: "scene-2" };
    expect(videoEditTransitions([first, second])).toEqual([transition]);
    expect(videoEditTransitions([second, first])).toEqual([
      { type: "none", duration: 0 },
    ]);
  });

  it("preserves explicit speech timing while accepting old clips", () => {
    const timed = {
      ...adopted,
      audioUrl: "/uploads/voice.mp3",
      speechStartMs: 750,
    };
    expect(videoEditClipSchema.parse(adopted).speechStartMs).toBeUndefined();
    expect(
      applyVideoEditTimeline([], [videoEditClipSchema.parse(timed)])[0]
        .videoEdit.speechStartMs
    ).toBe(750);
    expect(
      videoEditActionSchema.parse({
        action: "edit",
        sceneId: adopted.sceneId,
        expectedVersion: 0,
        startMs: 0,
        endMs: 2_000,
        speed: 1,
        speechStartMs: 750,
      })
    ).toHaveProperty("speechStartMs", 750);
    expect(videoEditSpeechFits(timed, 2_750)).toBe(true);
    expect(videoEditSpeechFits({ ...timed, speed: 2 }, 2_750)).toBe(false);
    expect(videoEditSpeechFits({ ...timed, audioUrl: null }, 1_000)).toBe(
      false
    );
    expect(videoEditSpeechFits({ ...timed, speechStartMs: 3_000 })).toBe(false);
  });

  it("tells which project scenes can join, are joined, or have a newer version", () => {
    const scene = {
      id: "scene-1",
      order: 1,
      description: "",
      videoUrl: adopted.videoUrl,
      videoStatus: "COMPLETED" as const,
    };
    expect(videoEditSceneState(scene, [])).toEqual({ state: "available" });
    expect(videoEditSceneState(scene, [adopted])).toMatchObject({
      state: "added",
    });
    expect(
      videoEditSceneState({ ...scene, videoUrl: "/new.mp4" }, [adopted])
    ).toMatchObject({ state: "outdated" });
    // 重新生成期间旧视频还在用，不能提示替换成尚未完成的版本。
    expect(
      videoEditSceneState(
        { ...scene, videoUrl: "/new.mp4", videoStatus: "PROCESSING" },
        [adopted]
      )
    ).toMatchObject({ state: "added" });
    expect(
      videoEditSceneState(
        { ...scene, videoUrl: null, videoStatus: "FAILED" },
        []
      )
    ).toMatchObject({ state: "unavailable", reason: "视频生成失败" });
  });

  it("treats copies as the same source material", () => {
    const copy = {
      ...adopted,
      sceneId: "copy:a",
      clipId: "copy:a",
      sourceSceneIds: ["scene-1"],
    };
    const scene = { id: "scene-1", order: 1, emotion: "紧张" };
    expect(videoEditExportCoverage([scene], [copy]).missing).toEqual([]);
    expect(applyVideoEditTimeline([scene], [adopted, copy])[1]).toMatchObject({
      id: "copy:a",
      emotion: "紧张",
      order: 2,
    });
    expect(isVideoEditSegment(copy)).toBe(false);
    const segmentCopy = { ...copy, sourceSceneIds: ["scene-1", "scene-2"] };
    expect(isVideoEditSegment(segmentCopy)).toBe(true);
    expect(
      videoEditSegmentState(
        {
          taskId: "t",
          videoUrl: "/other",
          sceneIds: ["scene-2", "scene-3"],
          orders: [2, 3],
        },
        [segmentCopy]
      )
    ).toEqual({ state: "covered", clipId: "copy:a" });
  });

  it("uses a clip's own subtitle before the older per-scene override", () => {
    const overrides = [{ sceneId: "scene-1", text: "旧编辑器" }];
    const [own, plain] = [
      applyVideoEditTimeline([], [{ ...adopted, subtitleText: "" }]),
      applyVideoEditTimeline([], [adopted]),
    ].map(
      (scenes) => applySubtitleOverrides(scenes, overrides)[0].subtitleText
    );
    expect(own).toBe("");
    expect(plain).toBe("旧编辑器");
  });
});
