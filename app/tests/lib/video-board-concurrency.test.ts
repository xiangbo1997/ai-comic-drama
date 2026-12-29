import { describe, expect, it, vi } from "vitest";
import { readVideoBoardConcurrency } from "@/lib/video-board-concurrency";

describe("画板并发配置", () => {
  it("默认使用当前生产值 2", () => {
    expect(readVideoBoardConcurrency(undefined)).toBe(2);
  });

  it("只接受 1 或 2", () => {
    expect(readVideoBoardConcurrency("1")).toBe(1);
    expect(readVideoBoardConcurrency("2")).toBe(2);
  });

  it("其他值回退到 2 并告警", () => {
    const warn = vi.fn();
    expect(readVideoBoardConcurrency("3", warn)).toBe(2);
    expect(warn).toHaveBeenCalledOnce();
  });
});
