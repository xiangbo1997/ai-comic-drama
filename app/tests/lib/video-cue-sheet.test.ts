import { expect, it } from "vitest";
import {
  buildRenderPlan,
  formatSrt,
  transitionOverlap,
} from "@/lib/video-cue-sheet";
import { estimateBeatGrid, nearestBeat } from "@/lib/video-beat-grid";
it("合成资料使用实测窗口、起音偏移、字幕覆盖和实际音效，不包含存储地址", () => {
  const plan = buildRenderPlan(
    [
      {
        id: "one",
        narration: "门开了。",
        dialogue: "请进。",
        audioUrl: "private://secret",
        speechStartSec: 0.5,
      },
      { id: "two", dialogue: "再见", subtitleText: "" },
    ],
    {
      durations: [3, 1],
      voiceDurations: [2, undefined],
      secondOnsets: [],
      music: [],
      effects: [
        { url: "/sfx/xxx.mp3", triggerSec: 3.1, volume: 0.5, origin: "config" },
      ],
      includeAudio: true,
      includeSubtitles: true,
      disclosure: true,
    }
  );
  expect(plan.shots[1].startMs).toBe(3000);
  expect(plan.captions).toHaveLength(2);
  expect(formatSrt(plan.captions)).toContain("00:00:00,500 -->");
  expect(formatSrt(plan.captions)).not.toContain("再见");
  expect(plan.effects[0].startMs).toBe(3100);
  expect(JSON.stringify(plan)).not.toContain("secret");
  expect(transitionOverlap(1, 4, 2)).toBe(0.5);
});
it("匀速拍点能定位，静音和过远拍点不吸附", () => {
  const envelope = Array.from({ length: 2200 }, (_, i) =>
    i % 50 === 12 ? 1 : 0
  );
  const grid = estimateBeatGrid(envelope);
  expect(grid?.bpm).toBeCloseTo(120, 0);
  expect(nearestBeat(grid!, 1150)).toBe(1120);
  expect(nearestBeat(grid!, 1320)).toBeNull();
  expect(estimateBeatGrid(Array(1400).fill(0))).toBeNull();
});
