import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { buildStoryboardSourceBasis } from "@/lib/storyboard-coverage";
const m = vi.hoisted(() => ({
  read: vi.fn(),
  cost: vi.fn(),
  generate: vi.fn(),
  charge: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: "owner" } }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { shortDramaScript: { findFirst: m.read } },
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { imageGeneration: async () => ({ success: true }) },
  rateLimitHeaders: vi.fn(),
}));
vi.mock("@/lib/system-config", () => ({ getSystemConfig: m.cost }));
vi.mock("@/lib/ai-config", () => ({ getUserImageConfig: vi.fn() }));
vi.mock("@/lib/credits", () => ({
  chargeCredits: m.charge,
  InsufficientCreditsError: class extends Error {},
}));
vi.mock("@/services/drama-script", () => ({ generateGridImage: m.generate }));
import { POST } from "@/app/api/projects/[id]/drama-script/[scriptId]/grid-image/route";
const doc = { scenes: [{ index: 1, title: "交接", dialogue: null }] };
const table = {
  sourceBasis: buildStoryboardSourceBasis(doc),
  cells: [{ index: 1, sourceSceneIndex: 1, dialogue: null }],
};
beforeEach(() => vi.clearAllMocks());
describe("付费九宫格只消费对应当前稿件的概览", () => {
  it.each([
    { ...table, sourceBasis: "旧来源" },
    { ...table, sourceBasis: undefined },
    { ...table, cells: [{ index: 1, sourceSceneIndex: 999 }] },
  ])("过期、未知或悬空来源在计费/生成前停止", async (storyboard) => {
    m.read.mockResolvedValue({ scriptDoc: doc, storyboard });
    const response = await POST(
      new NextRequest(
        "http://localhost/api/projects/p/drama-script/s/grid-image",
        { method: "POST", body: "{}" }
      ),
      { params: Promise.resolve({ id: "p", scriptId: "s" }) }
    );
    expect(response.status).toBe(409);
    expect(m.cost).not.toHaveBeenCalled();
    expect(m.generate).not.toHaveBeenCalled();
    expect(m.charge).not.toHaveBeenCalled();
  });
});
