import { describe, expect, it } from "vitest";
import { discussionBudget } from "@/lib/discussion-history";

/** 从新到旧放入，返回是否全部放下。 */
function collect(limit: number, count: number, size: number) {
  const budget = discussionBudget(limit);
  let all = true;
  for (let i = count; i > 0 && all; i--)
    all = budget.add({
      question: `第${i}问` + "要".repeat(50),
      answer: `开头${i}` + "文".repeat(size) + `结尾${i}`,
    });
  return { all, turns: budget.turns() };
}

describe("长对话缩短", () => {
  it("放得下时原样保留", () => {
    const { all, turns } = collect(48_000, 10, 2000);
    expect(all).toBe(true);
    expect(turns).toHaveLength(10);
    expect(turns.every((t) => t.answer.length > 2000)).toBe(true);
  });

  it("超出后只缩短较早的回复，作者的话和最近 6 轮不变", () => {
    const { all, turns } = collect(48_000, 20, 4000);
    expect(all).toBe(true);
    expect(turns).toHaveLength(20);
    expect(turns[0].answer).toMatch(/^开头1文[\s\S]*中间已省略[\s\S]*结尾1$/u);
    expect(turns.slice(0, 14).every((t) => t.answer.length < 700)).toBe(true);
    expect(turns.slice(-6).every((t) => t.answer.length > 4000)).toBe(true);
    expect(turns.every((t) => t.question.length > 50)).toBe(true);
  });

  it("缩短后仍放不下，省略最早的几轮且不超过上限", () => {
    const { all, turns } = collect(48_000, 200, 4000);
    expect(all).toBe(false);
    expect(turns.at(-1)?.question).toContain("第200问");
    expect(turns.length).toBeGreaterThan(20);
    const total = turns.reduce(
      (n, t) => n + t.question.length + t.answer.length,
      0
    );
    expect(total).toBeLessThanOrEqual(48_000);
  });

  it("单轮超过上限时不保留", () => {
    expect(collect(1000, 1, 2000)).toEqual({ all: false, turns: [] });
  });
});
