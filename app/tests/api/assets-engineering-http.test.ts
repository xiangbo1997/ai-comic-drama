import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import {
  GET as mediaContent,
  HEAD as mediaHead,
} from "@/app/api/asset-media/[id]/content/route";
import { GET as renderContent } from "@/app/api/asset-renders/[id]/content/route";
import { readAssetMedia } from "@/services/assets/store";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(() => ({})),
}));
vi.mock("@/services/assets/store", () => ({ readAssetMedia: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    libraryAssetRender: {
      findFirst: vi.fn(async () => ({
        outputKey: "private",
        outputHash: "hash",
        scope: { mimeType: "image/png" },
      })),
    },
  },
}));
vi.mock("@/services/assets/private-media", () => ({
  privateAssetImageResponse: vi.fn(
    async () =>
      new Response("image", {
        headers: { "Cache-Control": "private, no-store" },
      })
  ),
}));
vi.mock("@/services/assets/derived-media", () => ({
  privateDerivedAssetResponse: vi.fn(),
}));
beforeEach(() => {
  vi.clearAllMocks();
  process.env.UNIFIED_ASSETS_ENABLED = "false";
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  vi.mocked(readAssetMedia).mockResolvedValue({
    objectKey: "private",
    contentHash: "hash",
    mimeType: "image/png",
  } as never);
});
it("关闭资产新建功能后已保存媒体和Render仍可按owner读取/HEAD", async () => {
  const req = new NextRequest(
    "https://comic.example/api/asset-media/m1/content"
  );
  expect(
    (await mediaContent(req, { params: Promise.resolve({ id: "m1" }) })).status
  ).toBe(200);
  expect(
    (
      await mediaHead(new NextRequest(req.url, { method: "HEAD" }), {
        params: Promise.resolve({ id: "m1" }),
      })
    ).status
  ).toBe(200);
  expect(
    (
      await renderContent(
        new NextRequest("https://comic.example/api/asset-renders/r1/content"),
        { params: Promise.resolve({ id: "r1" }) }
      )
    ).status
  ).toBe(200);
});
it("历史读取豁免功能flag仍不能绕过会话授权", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  expect(
    (
      await mediaContent(
        new NextRequest("https://comic.example/api/asset-media/m1/content"),
        { params: Promise.resolve({ id: "m1" }) }
      )
    ).status
  ).toBe(401);
  expect(readAssetMedia).not.toHaveBeenCalled();
});
