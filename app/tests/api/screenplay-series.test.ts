import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { GET, POST } from "@/app/api/screenplay-series/[id]/route";
import {
  readScreenplaySeries,
  controlScreenplaySeries,
} from "@/services/screenplay/series";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: async () => ({ success: true }) },
}));
vi.mock("@/services/screenplay/series", () => ({
  readScreenplaySeries: vi.fn(async () => ({ title: "制作" })),
  controlScreenplaySeries: vi.fn(async () => ({
    receipt: { series: { status: "planning" } },
  })),
}));
const context = { params: Promise.resolve({ id: "writing" }) };
const url = "https://example.test/api/screenplay-series/writing";
function post(body: unknown, origin = "https://example.test") {
  return POST(
    new NextRequest(url, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify(body),
    }),
    context
  );
}
afterEach(() => {
  vi.unstubAllEnvs();
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("SCREENPLAY_WRITING_ENABLED", "true");
  vi.mocked(auth).mockResolvedValue({ user: { id: "user" } } as never);
});
it("拒绝未登录、禁用用户、跨站调用、缺少计划编号和伪造费用字段", async () => {
  expect(
    (
      await post(
        { action: "plan", expectedVersion: 1 },
        "https://external.test"
      )
    ).status
  ).toBe(403);
  for (const body of [
    { action: "confirm", budget: 1 },
    { action: "confirm", seriesId: "abc", budget: -1 },
    { action: "stop", seriesId: "abc", userId: "other" },
  ])
    expect((await post(body)).status).toBe(400);
  vi.mocked(auth).mockResolvedValue({
    user: { id: "user", status: "BANNED" },
  } as never);
  expect((await post({ action: "plan", expectedVersion: 1 })).status).toBe(401);
  vi.mocked(auth).mockResolvedValue(null as never);
  expect((await GET(new NextRequest(url), context)).status).toBe(401);
  expect(readScreenplaySeries).not.toHaveBeenCalled();
  expect(controlScreenplaySeries).not.toHaveBeenCalled();
});
it("读取和确认只传当前会话账号，进度不缓存", async () => {
  const response = await GET(new NextRequest(url), context);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(readScreenplaySeries).toHaveBeenCalledWith("user", "writing");
  const input = { action: "confirm", seriesId: "abc", budget: 0 };
  expect((await post(input)).status).toBe(200);
  expect(controlScreenplaySeries).toHaveBeenCalledWith(
    "user",
    "writing",
    input
  );
});
