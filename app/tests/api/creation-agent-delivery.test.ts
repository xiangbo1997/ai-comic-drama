import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/creation-agent/delivery/route";

const deps = vi.hoisted(() => ({
  auth: vi.fn(),
  control: vi.fn(),
  authorize: vi.fn(),
  limit: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: deps.auth }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { strictPerUser: deps.limit },
  rateLimitHeaders: () => ({}),
}));
vi.mock("@/services/director-run-store", () => ({
  controlDirectorRun: deps.control,
}));
vi.mock("@/services/director-automation", () => ({
  authorizeDirector: deps.authorize,
}));
const id = "d".repeat(64);
const run = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/creation-agent/delivery", {
      method: "POST",
      body: JSON.stringify(body),
    })
  );
const pause = { id, sequence: 8, action: "pause" };
beforeEach(() => {
  vi.resetAllMocks();
  deps.auth.mockResolvedValue({ user: { id: "owner", status: "ACTIVE" } });
  deps.limit.mockResolvedValue({ success: true });
});
afterEach(() => vi.unstubAllEnvs());
it("未登录、停用、限流和夹带身份均不能控制导演", async () => {
  deps.auth
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ user: { id: "who", status: "BANNED" } });
  expect((await run(pause)).status).toBe(401);
  expect((await run(pause)).status).toBe(401);
  deps.limit.mockResolvedValueOnce({ success: false });
  expect((await run(pause)).status).toBe(429);
  expect((await run({ ...pause, userId: "other" })).status).toBe(400);
  expect(deps.control).not.toHaveBeenCalled();
});
it("旧配置里留着关闭也能恢复，过期序号拒绝，暂停仍可用", async () => {
  vi.stubEnv("DIRECTOR_RUNS", "0");
  deps.control.mockResolvedValueOnce(true);
  expect((await run({ ...pause, action: "resume" })).status).toBe(200);
  deps.control.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await run(pause)).status).toBe(409);
  expect((await run(pause)).status).toBe(200);
  expect(deps.control).toHaveBeenCalledWith("owner", id, 8, "pause");
});
it("授权只能来自当前账号并绑定序号和非负整数积分", async () => {
  const authorize = { ...pause, action: "authorize" };
  expect((await run({ ...authorize, extra: -1 })).status).toBe(400);
  expect((await run({ ...authorize, extra: 1.2 })).status).toBe(400);
  expect(deps.authorize).not.toHaveBeenCalled();
  deps.authorize.mockResolvedValue(true);
  expect((await run({ ...authorize, extra: 0 })).status).toBe(200);
  expect(deps.authorize).toHaveBeenCalledWith("owner", id, 8, 0);
});
