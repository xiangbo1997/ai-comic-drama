import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { GET, POST } from "@/app/api/assets/route";
import {
  GET as detail,
  PATCH,
  POST as command,
} from "@/app/api/assets/[...path]/route";
import * as store from "@/services/assets/store";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(() => ({})),
}));
vi.mock("@/services/assets/store", () => ({
  listAssets: vi.fn(async () => ({ items: [], total: 0 })),
  createAsset: vi.fn(async () => ({ id: "asset-1" })),
  readAsset: vi.fn(async () => ({ id: "asset-1" })),
  reviseAsset: vi.fn(),
  createAssetVariant: vi.fn(),
  selectAssetMedia: vi.fn(),
  reviewAssetMedia: vi.fn(),
  adoptAsset: vi.fn(),
  assetUsage: vi.fn(),
  registerAssetMedia: vi.fn(),
  readAssetMedia: vi.fn(),
  revokeAssetReview: vi.fn(),
  copyAsset: vi.fn(),
}));
vi.mock("@/services/assets/generation", () => ({
  createAssetGenerationPlan: vi.fn(),
}));
vi.mock("@/services/assets/extraction", () => ({
  extractAssetCandidates: vi.fn(),
}));
vi.mock("@/services/assets/private-media", () => ({
  savePrivateAssetImage: vi.fn(),
}));

const req = (
  url = "/api/assets",
  body?: unknown,
  method = body ? "POST" : "GET"
) =>
  new NextRequest("https://comic.example" + url, {
    method,
    ...(body
      ? {
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
const ctx = (...path: string[]) => ({ params: Promise.resolve({ path }) });
beforeEach(() => {
  vi.clearAllMocks();
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
});
it("lists only session-owned assets with bounded valid type filters", async () => {
  expect(
    (await GET(req("/api/assets?type=prop&q=箱子&page=1&pageSize=30"))).status
  ).toBe(200);
  expect(store.listAssets).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({ kind: "prop", q: "箱子" })
  );
  expect((await GET(req("/api/assets?type=bad"))).status).toBe(400);
});
it("creates each asset kind as text without triggering image calls", async () => {
  for (const kind of ["character", "location", "prop"]) {
    expect(
      (
        await POST(
          req(undefined, {
            kind,
            name: "测试",
            definition: { description: "设定" },
            operationId: kind,
          })
        )
      ).status
    ).toBe(201);
  }
  expect(store.createAsset).toHaveBeenCalledTimes(3);
  expect(store.createAsset).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({ kind: "prop" })
  );
});
it("rejects forged ownership or approval and requires explicit revision edits", async () => {
  expect(
    (
      await POST(
        req(undefined, {
          kind: "prop",
          name: "箱子",
          definition: {},
          operationId: "x",
          userId: "victim",
        })
      )
    ).status
  ).toBe(400);
  expect(
    (
      await PATCH(
        req(
          "/api/assets/a1",
          { name: "新名", definition: {}, approved: true },
          "PATCH"
        ),
        ctx("a1")
      )
    ).status
  ).toBe(400);
  expect(store.reviseAsset).not.toHaveBeenCalled();
});
it("selection cannot forge review and actual human review requires viewed evidence", async () => {
  expect(
    (
      await command(
        req("/api/assets/a1/select-media", {
          variantId: "v",
          mediaId: "m",
          expectedSelectionVersion: 0,
        }),
        ctx("a1", "select-media")
      )
    ).status
  ).toBe(200);
  expect(store.selectAssetMedia).toHaveBeenCalledWith("owner", "a1", {
    variantId: "v",
    mediaId: "m",
    expectedSelectionVersion: 0,
  });
  expect(store.reviewAssetMedia).not.toHaveBeenCalled();
  expect(
    (
      await command(
        req("/api/assets/a1/reviews", {
          mediaId: "m",
          scope: { purpose: "主参考" },
          status: "approved",
          note: "合适",
        }),
        ctx("a1", "reviews")
      )
    ).status
  ).toBe(400);
});
it("detail auth precedes storage lookup and unknown routes do not fall through", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  expect((await detail(req("/api/assets/a1"), ctx("a1"))).status).toBe(401);
  expect(store.readAsset).not.toHaveBeenCalled();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  expect(
    (
      await command(
        req("/api/assets/a1/delete-everything", {}),
        ctx("a1", "delete-everything")
      )
    ).status
  ).toBe(404);
});
it("review revocation is a mutation and never runs through GET", async () => {
  expect(
    (
      await detail(
        req("/api/assets/a1/reviews/r1/revoke"),
        ctx("a1", "reviews", "r1", "revoke")
      )
    ).status
  ).toBe(404);
  expect(store.revokeAssetReview).not.toHaveBeenCalled();
  expect(
    (
      await command(
        req("/api/assets/a1/reviews/r1/revoke", {}),
        ctx("a1", "reviews", "r1", "revoke")
      )
    ).status
  ).toBe(200);
  expect(store.revokeAssetReview).toHaveBeenCalledWith("owner", "a1", "r1");
});
it("generation requests cannot forge server price or reference capability", async () => {
  const response = await command(
    req("/api/assets/a1/generation-plans", {
      variantId: "v",
      expectedVersion: 1,
      configId: "c",
      modelId: "m",
      count: 1,
      capability: { maxReferences: 100 },
      maxCredits: 0,
    }),
    ctx("a1", "generation-plans")
  );
  expect(response.status).toBe(400);
});
