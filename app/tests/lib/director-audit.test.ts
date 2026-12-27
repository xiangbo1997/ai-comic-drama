import { expect, it } from "vitest";
import {
  frameTimes,
  parseFrameReview,
  dialogueMatches,
} from "@/lib/director-audit";
it("取样覆盖动作起止且不越界", () => {
  expect(frameTimes(5, [{ startMs: 900, endMs: 2000 }])).toEqual([
    0, 900, 1450, 2000, 2500, 4800,
  ]);
  expect(frameTimes(0, [])).toEqual([]);
  expect(frameTimes(0.1, [])).toEqual([0, 50]);
});
it("空回复、未比对、画面问题和不在采样点的结论不能当通过", () => {
  const item = {
    identity: true,
    people: true,
    room: true,
    costume: true,
    props: true,
    action: true,
    continuity: true,
    lipSync: true,
    atMs: 100,
    note: "画面连贯",
  };
  expect(parseFrameReview(JSON.stringify(item), [100]).status).toBe("passed");
  expect(
    parseFrameReview(JSON.stringify({ ...item, people: false }), [100]).status
  ).toBe("failed");
  expect(
    parseFrameReview(JSON.stringify({ ...item, action: null }), [100]).status
  ).toBe("uncertain");
  for (const raw of ["{}", "无", JSON.stringify(item)])
    expect(parseFrameReview(raw, [200]).status).toBe("uncertain");
  expect(dialogueMatches("妈，你的退休金呢？", "妈 你的退休金呢")).toBe(true);
  expect(dialogueMatches("妈，你的退休金呢？", "妈")).toBe(false);
});
