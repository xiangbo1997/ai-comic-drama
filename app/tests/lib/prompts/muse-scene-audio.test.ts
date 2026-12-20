import { describe, expect, it } from "vitest";
import { buildVideoScenePrompt } from "@/lib/prompts/video-prompt";

describe("Muse 逐镜原声", () => {
  const scene = {
    description: "雨停了，她推门而入。",
    style: "realistic",
    shotType: "近景",
    duration: 7,
    nativeVoice: { speaker: "林遥" },
  };
  it("自然真人口播包含说话人及完整原句，不向模型要求无声或动漫口型", () => {
    const dialogue = "等等——那是我父亲的信。";
    const prompt = buildVideoScenePrompt({
      ...scene,
      dialogue,
      beatType: "impact",
    });
    expect(prompt).toContain("林遥");
    expect(prompt.split(dialogue)).toHaveLength(2);
    expect(prompt).toContain("同步");
    expect(prompt).not.toMatch(
      /lip flap|no audible|ambient sound only|anime action/i
    );
  });
  it.each(["林遥（OS）：别开门。", "VO: 门外的人是谁？"])(
    "画外音原样提交并禁止对口型 %s",
    (dialogue) => {
      const prompt = buildVideoScenePrompt({ ...scene, dialogue });
      expect(prompt).toContain(dialogue);
      expect(prompt).toContain("不做口型");
      expect(prompt).not.toContain("嘴型同步");
    }
  );
  it("混合声源保留原文与顺序，标记本身不念出", () => {
    const dialogue = "林遥（OS）：还有谁在？\n卫兵（低声）：是我。";
    const prompt = buildVideoScenePrompt({
      ...scene,
      dialogue,
      shotType: "远景",
    });
    expect(prompt).toContain(dialogue);
    expect(prompt).toContain("不念");
    expect(prompt).toContain("不做口型");
    expect(prompt).toContain("嘴型同步");
  });
  it("已有配音及空镜仍保留原约束", () => {
    expect(
      buildVideoScenePrompt({
        ...scene,
        dialogue: "等等",
        nativeVoice: undefined,
      })
    ).toContain("no audible dialogue");
    expect(buildVideoScenePrompt({ ...scene, dialogue: null })).toContain(
      "No spoken dialogue"
    );
  });
  it("仅旁白镜头保留原文且画内人物不配口型", () => {
    const narration = "海风又一次吹响了号角。";
    const prompt = buildVideoScenePrompt({
      ...scene,
      nativeVoice: { narration },
    });
    expect(prompt).toContain(narration);
    expect(prompt).toContain("不做口型");
    expect(prompt).not.toContain("嘴型同步");
  });
});
