import { describe, expect, it } from "vitest";
import {
  qualityScore,
  reviewFields,
  replaceQualityClip,
  repairGuidance,
} from "@/lib/video-quality";
const clip = {
  clipId: "c1",
  sceneId: "card:a",
  resultId: "a",
  cardId: "k",
  sourceOrder: 2,
  sourceDurationMs: 9000,
  startMs: 300,
  endMs: 7900,
  videoUrl: "/a",
  imageUrl: null,
  audioUrl: "/voice",
  speed: 1.2,
  dialogue: "尾款",
  narration: null,
  sourceVersion: "a",
  hasEmbeddedAudio: true,
  outgoingTransition: {
    nextSceneId: "c2",
    transition: { type: "fade" as const, duration: 0.2 },
  },
};
describe("逐镜质量", () => {
  it("缺证的维度不能给百分制总分", () => {
    expect(qualityScore([])).toBeNull();
    const checks = reviewFields.map((f) => ({
      key: f.key,
      pass: f.key !== "action",
    }));
    expect(qualityScore(checks)).toBe(85);
    expect(qualityScore([...checks.slice(1), checks[1]])).toBeNull();
  });
  it("只替换指定出现位置的媒体，保留裁点、速度、音轨和接缝", () => {
    const updated = replaceQualityClip(clip, {
      ...clip,
      resultId: "b",
      sceneId: "card:b",
      clipId: "c3",
      sourceVersion: "b",
      audioUrl: null,
      videoUrl: "/b",
      startMs: 0,
      speed: 1,
    });
    expect(updated).toMatchObject({
      ...clip,
      videoUrl: "/b",
      resultId: "b",
      sourceVersion: "b",
    });
    expect(() =>
      replaceQualityClip(clip, { ...clip, sourceDurationMs: 7200 })
    ).toThrow(/时长/);
    expect(() =>
      replaceQualityClip(clip, { ...clip, cardId: "other" })
    ).toThrow();
  });
  it("根据报告生成补拍动作，不改变原始对白", () => {
    expect(
      repairGuidance([
        {
          code: "FREEZE",
          suggestion: "保持动作推进",
          startMs: 4200,
          endMs: 5200,
        },
      ])
    ).toContain("4.20");
    expect(repairGuidance([])).toBe("");
  });
});
