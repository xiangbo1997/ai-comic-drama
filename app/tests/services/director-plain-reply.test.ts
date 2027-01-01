import { expect, it } from "vitest";
import { plainReply } from "@/services/director/text-call";
import { readShootConsent, shootConsent } from "@/lib/clip-quote";

it("答复被包成 JSON 时只取里面的话，普通答复和故事方案不动", () => {
  expect(plainReply('{"reply":"先试拍第二段。"}')).toBe("先试拍第二段。");
  expect(plainReply('```json\n{"reply": "好"}\n```')).toBe("好");
  expect(plainReply(" 直接回答 ")).toBe("直接回答");
  expect(plainReply('{"intent":"page_action","confidence":0.9}')).toContain(
    "换个说法"
  );
  expect(plainReply('{"options":[]}')).toBe('{"options":[]}');
  expect(plainReply('{"reply":"没写完')).toBe('{"reply":"没写完');
});

it("同意拍摄的原话要写明集数、段数和积分，别的说法都不算", () => {
  expect(readShootConsent(shootConsent(2, [1, 3], 80))).toEqual({
    episode: 2,
    clips: [1, 3],
    credits: 80,
  });
  for (const text of ["同意", "同意，拍吧", "不同意花 80 积分拍第 2 集第 1 段"])
    expect(readShootConsent(text)).toBeUndefined();
});
