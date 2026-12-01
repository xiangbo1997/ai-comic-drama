import { describe, expect, it } from "vitest";
import {
  buildEnhancedPrompt,
  buildSceneAnalysisPrompt,
} from "@/lib/prompt-builder";
import { buildStoryboardPrompt } from "@/lib/prompts/agent-prompts/storyboard";

const original =
  "傍晚，阿宁右手按着半掩木门，左手握一只铜杯，侧身面向右；前景门框，中景阿宁，背景左窗射入暖光";

describe("生图首帧与原始场景保真", () => {
  it("先保留完整原始场景，再给粗略分析，不让摘要覆盖持物和空间细节", () => {
    const prompt = buildEnhancedPrompt({
      originalPrompt: original,
      characters: [],
      analysis: {
        characterActions: [],
        environment: "indoor scene",
        mood: "neutral",
      },
      shotType: "中景",
    });
    expect(prompt).toContain(original);
    expect(prompt.indexOf(original)).toBeLessThan(
      prompt.indexOf("indoor scene")
    );
    expect(prompt).toContain(
      "Source scene takes priority over inferred details"
    );
    expect(prompt).toContain("one single opening-frame instant");
    expect(prompt).toContain("contact points");
    expect(prompt).toContain("no sequential poses");
  });
  it("场景分析要求单一可见姿态、空间层次及主光源，不编动作后果", () => {
    const prompt = buildSceneAnalysisPrompt({
      sceneDescription: original,
      characters: [],
    });
    for (const detail of [
      original,
      "单一首帧",
      "持物手",
      "接触点",
      "前景/中景/背景",
      "主光源",
      "不新增",
    ]) {
      expect(prompt).toContain(detail);
    }
  });
  it("自动分镜沿用同一首帧纪律且不丢原始场景细节", () => {
    const prompt = buildStoryboardPrompt(
      [
        {
          id: 1,
          shotType: "中景",
          description: original,
          characters: [],
          dialogue: null,
          narration: null,
          emotion: "neutral",
          duration: 3,
        },
      ],
      []
    );
    for (const detail of [
      original,
      "单一首帧",
      "持物手",
      "接触点",
      "前景/中景/背景",
      "主光源",
      "不新增",
    ]) {
      expect(prompt).toContain(detail);
    }
  });
});
