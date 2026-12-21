import { expect, it, vi } from "vitest";
import {
  creationEpisodeDurationIssue,
  creationEpisodeText,
  creationSpeech,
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
