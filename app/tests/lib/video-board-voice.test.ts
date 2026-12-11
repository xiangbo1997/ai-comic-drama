import { describe, expect, it } from "vitest";
import {
  resolveVideoBoardVoiceLines,
  videoBoardVoiceRequestSchema,
  voiceJobFailureStatus,
} from "@/lib/video-board-voice";
const prompt =
  "😀\n台词（林秀兰@使用林秀兰的声音的声音·激动）：我三十年没上班？\n台词（陈国栋的声音·平淡）：秀兰，签了吧。";
const ref = {
  id: "voice",
  type: "voice" as const,
  alias: "@使用林秀兰的声音",
  name: "林秀兰",
  assetId: "asset",
  revisionId: "rev",
  voiceId: "voice-1",
  provider: "volcano",
};
const line = (text: string, referenceId = "voice") => ({
  start: prompt.indexOf(text),
  end: prompt.indexOf(text) + text.length,
  startMs: 300,
  referenceId,
});
describe("video board post-production voice", () => {
  it("keeps exact UTF16 dialogue source and resolves a role's own voice", () => {
    expect(
      resolveVideoBoardVoiceLines(prompt, [ref], [line("我三十年没上班？")], 8)
    ).toEqual([
      expect.objectContaining({
        text: "我三十年没上班？",
        speaker: "林秀兰",
        voiceId: "voice-1",
        startMs: 300,
      }),
    ]);
  });
  it("rejects partial or invented dialogue ranges and cross-role voice use", () => {
    expect(() =>
      resolveVideoBoardVoiceLines(prompt, [ref], [line("三十年")], 8)
    ).toThrow(/范围/);
    expect(() =>
      resolveVideoBoardVoiceLines(prompt, [ref], [line("秀兰，签了吧。")], 8)
    ).toThrow(/说话人/);
  });
  it("rejects duplicate selected lines, missing voices and starts outside video", () => {
    const input = line("我三十年没上班？");
    expect(() =>
      resolveVideoBoardVoiceLines(prompt, [ref], [input, input], 8)
    ).toThrow(/重复/);
    expect(() => resolveVideoBoardVoiceLines(prompt, [], [input], 8)).toThrow(
      /音色/
    );
    expect(() =>
      resolveVideoBoardVoiceLines(
        prompt,
        [ref],
        [{ ...input, startMs: 8000 }],
        8
      )
    ).toThrow(/开始/);
  });
  it("preserves uncertain external submissions as UNKNOWN and rejects malformed requests", () => {
    expect(voiceJobFailureStatus("fetch failed", true)).toBe("UNKNOWN");
    expect(voiceJobFailureStatus("HTTP 401", true)).toBe("UNKNOWN");
    expect(voiceJobFailureStatus("音轨超出视频", false)).toBe("FAILED");
    expect(
      videoBoardVoiceRequestSchema.safeParse({
        operationId: "op",
        resultId: "result",
        lines: [],
        mixOriginalAudio: true,
      }).success
    ).toBe(false);
  });
});
