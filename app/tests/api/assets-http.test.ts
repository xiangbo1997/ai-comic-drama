import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { assetApi, assetBody, assetBytes } from "@/services/assets/http";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(() => ({})),
}));
const request = (
  method = "GET",
  body?: string,
  headers: Record<string, string> = {}
) =>
  new NextRequest("https://comic.example/api/assets", {
    method,
    headers: {
      ...(body ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body ? { body } : {}),
  });
beforeEach(() => {
  vi.clearAllMocks();
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
});
describe("private asset API boundary", () => {
  it("requires authentication before invoking storage", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const run = vi.fn();
    const response = await assetApi(request(), run);
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(run).not.toHaveBeenCalled();
  });
  it("keeps the additive feature disabled without explicit enablement", async () => {
    delete process.env.UNIFIED_ASSETS_ENABLED;
    const run = vi.fn();
    expect((await assetApi(request(), run)).status).toBe(503);
    expect(run).not.toHaveBeenCalled();
  });
  it("wraps snapshots and trusts session ownership only", async () => {
    const run = vi.fn(async (owner) => ({ owner, items: [] }));
    const response = await assetApi(request(), run);
    expect(await response.json()).toEqual({
      data: { owner: "owner", items: [] },
    });
  });
  it("rejects cross-origin and cross-site mutations", async () => {
    const run = vi.fn();
    expect(
      (
        await assetApi(
          request("POST", "{}", { origin: "https://evil.example" }),
          run
        )
      ).status
    ).toBe(403);
    expect(
      (
        await assetApi(
          request("POST", "{}", { "sec-fetch-site": "cross-site" }),
          run
        )
      ).status
    ).toBe(403);
    expect(run).not.toHaveBeenCalled();
  });
  it("returns safe version conflicts and hides unexpected provider details", async () => {
    expect(
      (
        await assetApi(request(), async () => {
          throw Object.assign(new Error("版本冲突"), { status: 409 });
        })
      ).status
    ).toBe(409);
    const response = await assetApi(request(), async () => {
      throw new Error("secret https://provider/?token=private");
    });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("token");
  });
  it("enforces actual streamed bytes regardless of content-length", async () => {
    await expect(
      assetBytes(request("POST", '"abcdefgh"'), 4)
    ).rejects.toMatchObject({ status: 413 });
    await expect(
      assetBytes(request("POST", "{}", { "content-length": "100" }), 4)
    ).rejects.toMatchObject({ status: 413 });
  });
  it("rejects malformed JSON and parses bounded JSON", async () => {
    await expect(assetBody(request("POST", "{"))).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      assetBody(request("POST", "{}", { "content-type": "text/plain" }))
    ).rejects.toMatchObject({ status: 415 });
    expect(await assetBody(request("POST", '{"name":"林秀兰"}'))).toEqual({
      name: "林秀兰",
    });
  });
});
