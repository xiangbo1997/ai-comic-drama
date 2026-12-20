import { expect, it } from "vitest";
import { buildVideoScenePrompt } from "@/lib/prompts/video-prompt";

const scene = {
  description: "阿青跑向码头。",
  shotType: "近景",
  nativeVoice: { speaker: "阿青" },
};

it("原声镜头保留说话人、对白和旁白，资产构图不要求复刻首图", () => {
  const prompt = buildVideoScenePrompt({
    ...scene,
    dialogue: "等等我！",
    nativeVoice: { ...scene.nativeVoice, narration: "船已经走远了。" },
    referenceOnly: true,
  });
  expect(prompt).toContain("对白角色为阿青");
  expect(prompt).toContain("嘴型同步");
  expect(prompt).toContain("剧本对白\n等等我！");
  expect(prompt).toContain("旁白\n船已经走远了。");
  expect(prompt).toContain("Compose a new opening shot");
  expect(prompt).not.toMatch(
    /setting from the first frame|no audible dialogue|ambient sound only/iu
  );
});

it.each(["阿青（OS）：再等等。", "画外音：再等等。", "VO: 再等等。"])(
  "画外原声保留原句且不指示人物开口 %s",
  (dialogue) => {
    const prompt = buildVideoScenePrompt({ ...scene, dialogue });
    expect(prompt).toContain(dialogue);
    expect(prompt).toContain("画中人物不做口型");
    expect(prompt).not.toMatch(/嘴型同步|ambient sound only/iu);
  }
);

it("无台词的镜头保留环境声，独立配音镜头不附加第二份原声", () => {
  expect(buildVideoScenePrompt(scene)).toContain("No spoken dialogue");
  const prompt = buildVideoScenePrompt({
    ...scene,
    dialogue: "等等我！",
    nativeVoice: undefined,
  });
  expect(prompt).toContain("no audible dialogue");
  expect(prompt).not.toContain("等等我！");
});
