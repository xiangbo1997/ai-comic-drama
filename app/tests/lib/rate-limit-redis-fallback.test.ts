import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { getRedis } = vi.hoisted(() => ({ getRedis: vi.fn() }));
vi.mock("@/lib/redis", () => ({ getRedis }));
vi.mock("@/lib/env", () => ({
  getRedisEnv: () => ({ REDIS_URL: "redis://fixture" }),
}));

import { rateLimiters } from "@/lib/rate-limit";

beforeEach(() => getRedis.mockReset());

it("keeps the per-user video quota when the Redis client is unavailable", async () => {
  getRedis.mockResolvedValue(null);
  const request = new NextRequest("http://localhost/api/generate/video");
  for (let index = 0; index < 5; index++)
    expect(
      (await rateLimiters.videoGeneration(request, "offline")).success
    ).toBe(true);
  expect((await rateLimiters.videoGeneration(request, "offline")).success).toBe(
    false
  );
  expect(
    (await rateLimiters.videoGeneration(request, "another-user")).success
  ).toBe(true);
});

it("falls back when the Redis command rejects or reports an error", async () => {
  const pipeline = {
    incr: vi.fn(),
    pttl: vi.fn(),
    exec: vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue([
        [new Error("command failed"), null],
        [null, 1000],
      ]),
  };
  getRedis.mockResolvedValue({ status: "ready", pipeline: () => pipeline });
  const request = new NextRequest("http://localhost/api/generate/video");
  for (let index = 0; index < 5; index++)
    expect(
      (await rateLimiters.videoGeneration(request, "redis-error")).success
    ).toBe(true);
  expect(
    (await rateLimiters.videoGeneration(request, "redis-error")).success
  ).toBe(false);
});

it("applies the local quota after the Redis command deadline", async () => {
  vi.useFakeTimers();
  try {
    const pipeline = {
      incr: vi.fn(),
      pttl: vi.fn(),
      exec: () => new Promise<never>(() => {}),
    };
    getRedis.mockResolvedValue({ status: "ready", pipeline: () => pipeline });
    const limiter = rateLimiters.strictPerUser;
    const request = new NextRequest("http://localhost/api/script/parse");
    const results = Promise.all(
      Array.from({ length: 4 }, () => limiter(request, "slow-redis"))
    );
    await vi.advanceTimersByTimeAsync(500);
    expect((await results).map(({ success }) => success)).toEqual([
      true,
      true,
      true,
      false,
    ]);
  } finally {
    vi.useRealTimers();
  }
});
