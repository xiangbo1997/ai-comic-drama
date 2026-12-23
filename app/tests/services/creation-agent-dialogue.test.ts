import { expect, it, vi } from "vitest";
import {
  creationEpisodeDurationIssue,
  creationEpisodeText,
  creationSpeech,
  creationWritingSettings,
} from "@/services/creation-agent-artifacts";
import { CreationBriefZ } from "@/lib/creation-agent";

vi.mock("@/services/screenplay/store", () => ({}));
vi.mock("@/services/assets/store", () => ({}));
const brief = CreationBriefZ.parse({
  title: "试拍",
  requirements: "按完整的分集稿核对口播时间。",
  seconds: 30,
});
function episode(dialogue: string) {
  const characters = ["林桂芳", "周岚"];
  return {
    title: "第一集",
    shots: [
      {
        heading: "门口",
        description: "手机响了",
        duration: 30,
        characters,
        location: "门口",
        cameraMovement: "固定",
        ...creationSpeech(dialogue, characters),
      },
    ],
  };
}

it("只计算对白，保留隐身说话人和分行换人", () => {
  const text =
    "陌生来电者（免提，画外）：他手机里。\n林桂芳：" + "问".repeat(71);
  const shot = episode(text);
  expect(shot.shots[0].speaker).toBe("陌生来电者（免提，画外）");
  expect(creationEpisodeText(shot)).toContain("\n" + text);
  expect(creationEpisodeDurationIssue(brief, shot, 0)).toBeNull();
  expect(
    creationEpisodeDurationIssue(brief, episode(text + "你"), 0)
  ).toContain("至少需要 31 秒");
});
it("说话人以标签为准，未标注对白和正文内的冒号原样保留", () => {
  expect(creationSpeech("周岚：建平说您同意了。", ["陈志强", "周岚"])).toEqual({
    speaker: "周岚",
    dialogue: "建平说您同意了。",
  });
  expect(creationSpeech("我只说过：复印。", ["林桂芳"])).toEqual({
    speaker: "林桂芳",
    dialogue: "我只说过：复印。",
  });
  expect(creationSpeech("放款记录呢？", []).dialogue).toBe("放款记录呢？");
  expect(creationSpeech("", ["林桂芳"])).toEqual({ speaker: "", dialogue: "" });
});

it("创作 Agent 进入剧本工作区时预填需求、创意和阶段约束", () => {
  const settings = creationWritingSettings(
    CreationBriefZ.parse({
      title: "婆婆不卖房",
      requirements:
        "林桂芳发现儿子擅自安排出售她的房子，决定取回房本并查清债务。",
      audience: "中老年女性",
      style: "真人写实",
      episodeCount: 10,
      seconds: 60,
    }),
    "config",
    "model"
  );
  expect(settings.requirements).toContain("林桂芳");
  expect(Object.values(settings.storyBrief ?? {}).every(Boolean)).toBe(true);
  expect(settings.mustKeep).toContain("用户明确提供");
  expect(settings.avoid).toContain("不得擅自增加");
  expect(settings.expression).toContain("故事需求审核");
  expect(settings.minimize).toBeTruthy();
  expect(settings.configId).toBe("config");
  expect(settings.modelId).toBe("model");
});
