import { describe, it, expect } from "vitest";
import { allocateSubtitleWindows } from "@/lib/subtitle-segments";
import {
  canAlignEmbeddedDialogue,
  secondSpeechOnset,
} from "@/services/video-synthesis/embedded-subtitles";

const dialogue = "林桂芳：他哪天问过我？\n周岚：他说您一个人住，他不放心。";
const scene = { id: "a", order: 1, duration: 10, videoUrl: "a.mp4", dialogue };

describe("内嵌原声的第二句字幕", () => {
  it("仅有两个有足够声能的语段，读出第二段起始并保留最小阅读窗", () => {
    const levels = [
      ...Array(25).fill(-45),
      ...Array(54).fill(-17),
      ...Array(175).fill(-41),
      ...Array(80).fill(-19),
      ...Array(166).fill(-47),
    ];
    const onset = secondSpeechOnset(levels);
    expect(onset).toBeCloseTo(5.08);
    const segments = dialogue.split("\n");
    expect(allocateSubtitleWindows(segments, 10, undefined, onset)).toEqual([
      { text: segments[0], start: 0, end: 5.08 },
      { text: segments[1], start: 5.08, end: 10 },
    ]);
    const previous = allocateSubtitleWindows(segments, 10);
    for (const uncertain of [NaN, 0, 0.8, 9.95, 20]) {
      expect(
        allocateSubtitleWindows(segments, 10, undefined, uncertain)
      ).toEqual(previous);
    }
    expect(allocateSubtitleWindows(segments, 10, 6, onset)).toEqual(
      allocateSubtitleWindows(segments, 10, 6)
    );
  });
  it("连续声、短促声、弱信号、额外语段和相邻短停顿不改字幕", () => {
    const sound = Array(50).fill(-15);
    const pause = Array(80).fill(-45);
    expect(secondSpeechOnset([])).toBeUndefined();
    expect(secondSpeechOnset(sound)).toBeUndefined();
    expect(secondSpeechOnset([...sound, ...pause, -10])).toBeUndefined();
    expect(
      secondSpeechOnset([...sound, ...pause, ...sound, ...pause, ...sound])
    ).toBeUndefined();
    expect(
      secondSpeechOnset([...sound, ...pause, ...sound].map((v) => v - 25))
    ).toBeUndefined();
    expect(
      secondSpeechOnset([...sound, ...pause.slice(0, 15), ...sound])
    ).toBeUndefined();
  });
  it("有替代配音、人工字幕、画外电话、旁白、明确音频时点或非两句时保持既有时序", () => {
    expect(canAlignEmbeddedDialogue(scene, 10)).toBe(true);
    for (const overrides of [
      { speechStartSec: 0 },
      { audioUrl: "voice.mp3" },
      { narration: "旁白" },
      { subtitleText: "新字幕" },
      { dialogue: "一句。" },
      { dialogue: "VO：甲：没拍也说老房照卖。婚房尾款别提。" },
      { dialogue: "甲（电话）：第一句。第二句。" },
      { dialogue: "甲：第一句。\n乙（画外）：第二句。" },
    ])
      expect(canAlignEmbeddedDialogue({ ...scene, ...overrides }, 10)).toBe(
        false
      );
  });
});
