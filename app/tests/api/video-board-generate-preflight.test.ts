import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  emptyVideoBoardDocument,
  type VideoBoardCard,
} from "@/lib/video-board";
import { assetHash } from "@/lib/assets/contracts";

const mocks = vi.hoisted(() => ({
  board: vi.fn(),
  config: vi.fn(),
  prices: vi.fn(),
  charge: vi.fn(),
  query: vi.fn(),
  execute: vi.fn(),
  validate: vi.fn(),
  active: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: "owner", status: "ACTIVE" } }),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: {
    default: async () => ({ success: true }),
    videoGeneration: async () => ({ success: true }),
  },
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: mocks.query,
    $transaction: (work: (db: unknown) => unknown) =>
      work({ $queryRaw: mocks.active, $executeRaw: mocks.execute }),
  },
}));
vi.mock("@/lib/ai-config", () => ({ getUserVideoConfig: mocks.config }));
vi.mock("@/lib/system-config", () => ({ getVideoTierCosts: mocks.prices }));
vi.mock("@/lib/credits", () => ({
  chargeCredits: mocks.charge,
  refundCredits: vi.fn(),
}));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: async () => ({ safe: true }),
}));
vi.mock("@/services/assets/shot-video", () => ({
  resolveAssetVideoModel: vi.fn(),
  generatePrivateShotVideo: vi.fn(),
}));
vi.mock("@/services/video-board-store", () => ({
  requireVideoBoardProject: vi.fn(),
  lockVideoBoard: vi.fn(),
  readVideoBoardRow: mocks.board,
  validateVideoBoardReferences: mocks.validate,
  readEpisodeSource: vi.fn(),
}));
vi.mock("@/services/video-board-media", () => ({
  resolveVideoBoardImage: vi.fn(),
}));

import { POST } from "@/app/api/projects/[id]/video-board/generate/route";

const card: VideoBoardCard = {
  id: "s1",
  title: "开场",
  prompt: "雨夜",
  duration: 8,
  aspectRatio: "9:16",
  sourceSceneIds: [],
  references: [{ id: "img", type: "image", name: "图", alias: "@图片" }],
};
const request = { operationId: "first", expectedVersion: 4, cardIds: ["s1"] };
function post(body = request) {
  return POST(
    new NextRequest("http://localhost/api/projects/p1/video-board/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "p1" }) }
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.board.mockResolvedValue({
    version: 4,
    document: {
      ...emptyVideoBoardDocument(),
      cards: [card, { ...card, id: "s2", references: [] }],
    },
  });
  mocks.query.mockResolvedValue([]);
  mocks.active.mockResolvedValue([]);
  mocks.config.mockResolvedValue({ protocol: "muse2api", model: "muse-video" });
  mocks.prices.mockResolvedValue({ 5: 5, 10: 10, 15: 15 });
});

describe("生成提交预检", () => {
  it("旧分镜缺少执行依据仍可读取，选中时在写任务和扣费前拦截", async () => {
    const legacy = {
      ...card,
      id: "legacy",
      title: "缴费单",
      shotSources: [
        {
          episodeId: "1",
          sceneId: "1-4",
          segmentId: "G2",
          shotId: "1-4/S9",
          startMs: 0,
          endMs: 8000,
        },
      ],
    };
    mocks.board.mockResolvedValue({
      version: 4,
      document: { ...emptyVideoBoardDocument(), cards: [card, legacy] },
    });
    const blocked = await post({ ...request, cardIds: ["s1", "legacy"] });
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error).toContain("缴费单");
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
    expect((await post()).status).toBe(202);
    expect(mocks.charge).toHaveBeenCalledTimes(1);
  });
  it("只核对选中镜头，其他镜头缺图时仍允许当前普通参考图生成", async () => {
    const response = await post();
    expect(response.status).toBe(202);
    expect(mocks.config).toHaveBeenCalledTimes(1);
    expect(mocks.charge).toHaveBeenCalledTimes(1);
    expect(mocks.charge).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ amount: 10 })
    );
  });
  it("幂等回放在读取当前画板和模型前完成", async () => {
    mocks.query.mockResolvedValueOnce([{ requestHash: assetHash(request) }]);
    expect((await post()).status).toBe(202);
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.board).not.toHaveBeenCalled();
    expect(mocks.charge).not.toHaveBeenCalled();
  });
  it.each([
    ["version", "保存"],
    ["material", "人物或场景的图"],
    ["model", "视频模型"],
    ["price", "算不出"],
    ["unknown", "查询原任务"],
    ["active", "执行中"],
  ])("阻止 %s 并给出处理方式，提交前不扣费或写入", async (reason, message) => {
    const body = { ...request };
    if (reason === "version") body.expectedVersion = 3;
    if (reason === "material") body.cardIds = ["s1", "s2"];
    if (reason === "model") mocks.config.mockResolvedValue(null);
    if (reason === "price") mocks.prices.mockRejectedValue(new Error("db"));
    if (reason === "unknown" || reason === "active")
      mocks.active.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          cardId: "s1",
          status: reason === "unknown" ? "UNKNOWN" : "PROCESSING",
        },
      ]);
    const response = await post(body);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: expect.stringContaining(message),
    });
    expect(mocks.charge).not.toHaveBeenCalled();
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
