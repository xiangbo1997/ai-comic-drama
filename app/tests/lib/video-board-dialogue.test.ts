import { describe, expect, it } from "vitest";
import { boardDialogueLines } from "@/components/video-board/dialogue";
const voice = {
  id: "voice-ref",
  type: "voice" as const,
  alias: "@使用林秀兰的声音",
  name: "林秀兰",
  voiceId: "tts",
  provider: "volcano",
};
describe("画板配音对白范围", () => {
  it("UTF16范围逐字保留原稿，未绑定角色不继承别人音色", () => {
    const prompt =
      "😀宴会厅\n台词（陈国栋的声音·平淡）：秀兰，签了吧。\n台词（林秀兰@使用林秀兰的声音的声音·激动）：我三十年没上班？\n台词（陈子昂的声音·不耐）：妈，这事我来定。\n台词（林秀兰@使用林秀兰的声音的声音·坚决）：我不签。";
    const lines = boardDialogueLines(prompt, [voice]);
    expect(lines).toHaveLength(4);
    expect(lines.map((line) => line.referenceId)).toEqual([
      "",
      "voice-ref",
      "",
      "voice-ref",
    ]);
    expect(lines.map((line) => prompt.slice(line.start, line.end))).toEqual([
      "秀兰，签了吧。",
      "我三十年没上班？",
      "妈，这事我来定。",
      "我不签。",
    ]);
    expect(lines.map((line) => line.startMs)).toEqual([0, 0, 0, 0]);
  });
  it("支持作者无音色标记的旁白，等待明确选择", () => {
    expect(boardDialogueLines("旁白：三十年过去了。", [])[0]).toMatchObject({
      speaker: "旁白",
      referenceId: "",
      text: "三十年过去了。",
    });
  });
});
