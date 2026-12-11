import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { GET, HEAD } from "@/app/api/asset-media/[id]/content/route";
import { readAssetMedia } from "@/services/assets/store";
import { privateAssetImageResponse } from "@/services/assets/private-media";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(() => ({})),
}));
vi.mock("@/services/assets/store", () => ({ readAssetMedia: vi.fn() }));
vi.mock("@/services/assets/private-media", () => ({
  privateAssetImageResponse: vi.fn(
    async () =>
      new Response("private", {
        headers: { "Cache-Control": "private, no-store" },
      })
  ),
}));
const ctx = { params: Promise.resolve({ id: "media-1" }) };
beforeEach(() => {
  vi.clearAllMocks();
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
});
it("GET, HEAD and Range all authorize before opening private content", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  for (const method of ["GET", "HEAD"]) {
    const request = new NextRequest(
      "https://comic.example/api/asset-media/media-1/content",
      { method, headers: { range: "bytes=0-2" } }
    );
    const result = await (method === "HEAD" ? HEAD : GET)(request, ctx);
    expect(result.status).toBe(401);
  }
  expect(readAssetMedia).not.toHaveBeenCalled();
  expect(privateAssetImageResponse).not.toHaveBeenCalled();
});
it("denied media never reaches disk and missing IDs do not reveal files", async () => {
  vi.mocked(readAssetMedia).mockRejectedValue(
    Object.assign(new Error("不存在"), { status: 404 })
  );
  const result = await GET(
    new NextRequest("https://comic.example/api/asset-media/media-1/content"),
    ctx
  );
  expect(result.status).toBe(404);
  expect(readAssetMedia).toHaveBeenCalledWith("owner", "media-1");
  expect(privateAssetImageResponse).not.toHaveBeenCalled();
});
it("serves the exact authorized object hash with private caching", async () => {
  vi.mocked(readAssetMedia).mockResolvedValue({
    objectKey: "private-key",
    contentHash: "hash",
    mimeType: "image/png",
  } as never);
  const req = new NextRequest(
    "https://comic.example/api/asset-media/media-1/content",
    { headers: { range: "bytes=0-2" } }
  );
  const response = await GET(req, ctx);
  expect(privateAssetImageResponse).toHaveBeenCalledWith(
    "owner",
    "private-key",
    "hash",
    req,
    "image/png"
  );
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});
it("disabling new asset work keeps historical content readable to its owner", async () => {
  process.env.UNIFIED_ASSETS_ENABLED = "false";
  vi.mocked(readAssetMedia).mockResolvedValue({
    objectKey: "private-key",
    contentHash: "hash",
    mimeType: "image/png",
  } as never);
  expect(
    (
      await GET(
        new NextRequest(
          "https://comic.example/api/asset-media/media-1/content"
        ),
        ctx
      )
    ).status
  ).toBe(200);
  vi.mocked(auth).mockResolvedValue(null as never);
  expect(
    (
      await HEAD(
        new NextRequest(
          "https://comic.example/api/asset-media/media-1/content",
          { method: "HEAD" }
        ),
        ctx
      )
    ).status
  ).toBe(401);
});
