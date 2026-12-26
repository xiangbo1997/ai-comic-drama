import { expect, it } from "vitest";
import { segmentShots, paceRange, type Pace } from "@/lib/segment-planning";
import {
  timedOptionsSchema,
  timedDefaults,
  type TimedShot,
} from "@/lib/timed-storyboard";
import { compileVideoBoardCardPrompt } from "@/lib/video-board-shot-mentions";
import type { VideoBoardCard } from "@/lib/video-board";
const shots = (n: number, s = 3000) =>
  Array.from(
    { length: n },
    (_, i) =>
      ({ id: String(i), startMs: i * s, endMs: (i + 1) * s }) as TimedShot
  );
it("4到30秒为硬上限，场内按剧情分组，完整保留每镜且尽量避免短尾", () => {
  for (const cap of [4, 7, 15, 18, 25, 30]) {
    expect(
      timedOptionsSchema.parse({ ...timedDefaults, clipSec: cap }).clipSec
    ).toBe(cap);
    for (const [pace, lo, hi] of [
      ["dense", 8, 15],
      ["dialogue", 12, 20],
      ["action", 15, 25],
      ["atmosphere", 20, 30],
    ] as const) {
      expect(paceRange(pace, cap)).toEqual([
        Math.min(cap, lo),
        Math.min(cap, hi),
      ]);
      const input = shots(20);
      const parts = segmentShots("s", input, cap, () => pace as Pace);
      expect(parts.flatMap((p) => p.shots)).toEqual(input);
      expect(parts.every((p) => p.endMs - p.startMs <= cap * 1000)).toBe(true);
      if (cap === 30)
        expect(
          parts.every(
            (p) =>
              p.endMs - p.startMs >= lo * 1000 &&
              p.endMs - p.startMs <= hi * 1000
          )
        ).toBe(true);
    }
  }
  expect(
    segmentShots("s", shots(6), 15).every((p) => p.endMs - p.startMs >= 4000)
  ).toBe(true);
  expect(() => segmentShots("s", shots(1, 16000), 15)).toThrow();
});
it("Muse 图号随首尾调整，混合媒体各自编号，拒绝模式冲突和越界", () => {
  const refs = ["甲", "乙", "丙"].map((name, i) => ({
    id: String(i),
    name,
    alias: "@" + name,
    type: "image",
    mediaId: "m" + i,
    contentHash: String(i),
  }));
  const card = {
    prompt: "@甲 在 @丙 前",
    references: refs,
    startImageReferenceId: "1",
    muse: {
      endImageId: "2",
      media: [
        { id: "a", kind: "audio", name: "对白", role: "甲" },
        { id: "v", kind: "video", name: "示例" },
      ],
    },
  } as unknown as VideoBoardCard;
  const compiled = compileVideoBoardCardPrompt(card, "muse2api");
  expect(compiled.attachments.map((r) => r.id)).toEqual(["1", "2", "0"]);
  for (const token of ["@Audio1", "@Video1", "@Image3", "@Image2"])
    expect(compiled.submissionPrompt).toContain(token);
  expect(() => compileVideoBoardCardPrompt(card, "jimeng-cli")).toThrow();
  expect(() =>
    compileVideoBoardCardPrompt(
      { ...card, muse: { ...card.muse!, mode: "edit" } },
      "muse2api"
    )
  ).toThrow();
  expect(() =>
    compileVideoBoardCardPrompt(
      { ...card, muse: { media: Array(8).fill(card.muse!.media[0]) } },
      "muse2api"
    )
  ).toThrow();
});
