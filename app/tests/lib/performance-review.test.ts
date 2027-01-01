import { describe, expect, it } from "vitest";
import {
  performanceInputSchema,
  readPerformanceReviews,
  reviewPerformance,
} from "@/lib/performance-review";

const meta = { id: "r", createdAt: "2026-12-31T00:00:00Z", baseVersion: "v" };
const points = [
  { second: 10, percent: 50 },
  { second: 0, percent: 100 },
  { second: 3, percent: 90 },
];

describe("发布后数据复盘", () => {
  it("找出最大掉点并只和同一集上一次比较", () => {
    const first = reviewPerformance(
      { episode: 1, points, sharePercent: 1.2, completedPercent: 30 },
      [],
      meta
    );
    expect(first.biggestDrop).toEqual({ from: 3, to: 10, loss: 40 });
    expect(first.recommendation).not.toContain("上次");
    const other = reviewPerformance(
      { episode: 2, points, sharePercent: 5 },
      [first],
      meta
    );
    expect(other.recommendation).not.toContain("上次");
    const second = reviewPerformance(
      { episode: 1, points, sharePercent: 1.5, completedPercent: 28 },
      [first, other],
      meta
    );
    expect(second.recommendation).toContain("转发率比上次高 0.3 个百分点");
    expect(second.recommendation).toContain("看完比例比上次低 2 个百分点");
  });

  it("旧记录没有转发率也能读取，坏记录跳过", () => {
    const old = {
      ...meta,
      points,
      biggestDrop: null,
      recommendation: "保留",
    };
    expect(
      readPerformanceReviews({ performanceReviews: [old, { id: 1 }, null] })
    ).toEqual([old]);
    expect(readPerformanceReviews(null)).toEqual([]);
  });

  it("没有留存曲线时也能只记后台数据并和上次比较", () => {
    const input = { points: [], threeSecondPercent: 40 };
    expect(performanceInputSchema.safeParse(input).success).toBe(true);
    const first = reviewPerformance(input, [], meta);
    expect(first.biggestDrop).toBeNull();
    expect(first.recommendation).toContain("补充留存时间点");
    const second = reviewPerformance(
      { points: [], threeSecondPercent: 46, averageWatchSeconds: 21 },
      [{ ...first, averageWatchSeconds: 18 }],
      meta
    );
    expect(second.recommendation).toContain(
      "3 秒以上播放率比上次高 6 个百分点"
    );
    expect(second.recommendation).toContain("平均停留时长比上次高 3 秒");
    expect(readPerformanceReviews({ performanceReviews: [second] })).toEqual([
      second,
    ]);
  });

  it("全部留空或只有一个时间点时不保存", () => {
    expect(performanceInputSchema.safeParse({ points: [] }).success).toBe(
      false
    );
    expect(
      performanceInputSchema.safeParse({
        points: [{ second: 3, percent: 80 }],
        sharePercent: 1,
      }).success
    ).toBe(false);
  });

  it("拒绝超出范围的转发率", () => {
    expect(
      performanceInputSchema.safeParse({ points, sharePercent: 101 }).success
    ).toBe(false);
  });
});
