import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptyVideoBoardDocument,
  type VideoBoardCard,
} from "@/lib/video-board";

const mocks = vi.hoisted(() => ({
  workspace: vi.fn(),
  config: vi.fn(),
  prices: vi.fn(),
  validate: vi.fn(),
  list: vi.fn(),
  resolveModel: vi.fn(),
  continuity: vi.fn(),
}));
vi.mock("@/lib/video-board-continuity", () => ({
  continuityBlockers: mocks.continuity,
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/ai-config", () => ({ getUserVideoConfig: mocks.config }));
vi.mock("@/lib/system-config", () => ({ getVideoTierCosts: mocks.prices }));
vi.mock("@/services/assets/shot-video", () => ({
  resolveAssetVideoModel: mocks.resolveModel,
}));
vi.mock("@/services/video-board-store", () => ({
  validateVideoBoardReferences: mocks.validate,
}));
vi.mock("@/services/video-composition-manifest", () => ({
  readVideoCompositionWorkspace: mocks.workspace,
}));
vi.mock("@/services/video-board-generation", () => ({
  listVideoBoardGenerations: mocks.list,
}));

import { readVideoBoardPreflight } from "@/services/video-composition-preflight";

const shot: VideoBoardCard = {
  id: "s1",
  title: "镜头 1",
  version: 2,
  prompt: "开场",
  references: [{ id: "ref", type: "image", name: "图片", alias: "@图片" }],
  sourceSceneIds: [],
  duration: 8,
  aspectRatio: "9:16",
};
function workspace(cards: VideoBoardCard[]) {
  mocks.workspace.mockResolvedValue({
    board: { version: 4, document: { ...emptyVideoBoardDocument(), cards } },
    manifest: { manifestRevision: 5, manifestHash: "a".repeat(64) },
    timeline: { timeline: { version: 5, clips: [] } },
  });
}
const read = async () =>
  (await readVideoBoardPreflight("owner", "p1")).preflight;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.continuity.mockReturnValue(new Map());
  mocks.config.mockResolvedValue({
    protocol: "muse2api",
    model: "muse-video",
    apiKey: "SECRET",
  });
  mocks.prices.mockResolvedValue({ 5: 4, 10: 11, 15: 17 });
  mocks.validate.mockResolvedValue([]);
  mocks.list.mockResolvedValue({ groups: [] });
  workspace([shot]);
});

describe("视频画板制作预检", () => {
  it("整板检查跨卡连戏，只定位到受影响卡并保留原镜号", async () => {
    const cards = [shot, { ...shot, id: "s2", predecessorCardId: shot.id }];
    workspace(cards);
    mocks.continuity.mockReturnValue(
      new Map([["s2", ["1-4/S9 缴费单持有人冲突"]]])
    );
    const result = await read();
    expect(mocks.continuity).toHaveBeenCalledExactlyOnceWith(
      cards,
      true,
      false
    );
    expect(result).toMatchObject({
      status: "blocked",
      summary: { ready: 1 },
      blockers: [
        {
          code: "CONTINUITY_INVALID",
          shotId: "s2",
          message: expect.stringContaining("1-4/S9"),
          action: expect.stringContaining("前一段"),
        },
      ],
    });
  });
  it("按试点卡片预检时不把未选镜头的阻断带入本轮", async () => {
    const cards = [shot, { ...shot, id: "s2" }];
    workspace(cards);
    mocks.continuity.mockReturnValue(new Map([["s2", ["1-1/S2 连戏待确认"]]]));
    const result = (
      await readVideoBoardPreflight("owner", "p1", { cardIds: ["s1"] })
    ).preflight;
    // 连戏按整板顺序核对，只有选中镜头的阻断计入本轮。
    expect(mocks.continuity).toHaveBeenCalledExactlyOnceWith(
      cards,
      true,
      false
    );
    expect(mocks.validate).toHaveBeenCalledWith(
      "owner",
      "p1",
      expect.objectContaining({ cards: [shot] }),
      {},
      false
    );
    expect(result.summary.shots).toBe(1);
    expect(result.status).toBe("ready");
  });
  it("以同一清单为准，普通参考图无需强制设置起画图，按单镜时长与候选数量估算", async () => {
    workspace([shot, { ...shot, id: "s2", duration: 5, candidateCount: 3 }]);
    const result = await read();
    expect(result).toMatchObject({
      manifestRevision: 5,
      manifestHash: "a".repeat(64),
      status: "ready",
      blockers: [],
      summary: { ready: 2, estimatedCredits: 23 },
      estimatedCreditsByShot: { s1: 11, s2: 12 },
    });
    expect(mocks.config).toHaveBeenCalledTimes(1);
    expect(mocks.prices).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("模型限制按当前通道判定，缺少模型时不把未知费用算为零", async () => {
    workspace([shot, { ...shot, id: "s2", videoConfigId: "missing" }]);
    mocks.config.mockImplementation(async (_userId, id) =>
      id ? null : { protocol: "minimax2api", model: "minimax-h3-max" }
    );
    const result = await read();
    expect(result.summary.estimatedCredits).toBeNull();
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          shotId: "s1",
          code: "MODEL_INPUT_INVALID",
          message: expect.stringContaining("开场画面"),
        }),
        expect.objectContaining({ shotId: "s2", code: "MODEL_MISSING" }),
      ])
    );
    expect(mocks.config).toHaveBeenCalledWith("owner", "missing", {
      db: {},
      exact: true,
    });
  });
  it("同一候选组中排队和未知任务并存时，优先让用户核对原任务", async () => {
    mocks.list.mockResolvedValue({
      groups: [
        {
          cardId: "s1",
          cardVersion: 2,
          status: "COMPLETED",
          results: [{ status: "COMPLETED" }],
        },
        {
          cardId: "s1",
          cardVersion: 1,
          status: "PROCESSING",
          results: [{ status: "WAITING" }, { status: "UNKNOWN" }],
        },
      ],
    });
    expect(await read()).toMatchObject({
      status: "unknown",
      summary: { unknown: 1, ready: 0 },
    });
  });
  it("内部查询异常不回显密钥或数据库细节", async () => {
    mocks.config.mockRejectedValue(new Error("SECRET: db error"));
    mocks.validate.mockRejectedValue(new Error("SECRET: asset failure"));
    const result = await read();
    expect(result.status).toBe("blocked");
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });

  it.each([
    ["QUEUED", "PROCESSING", 2, "processing"],
    ["COMPLETED", "COMPLETED", 2, "ready"],
    ["COMPLETED", "COMPLETED", 1, "stale"],
    ["FAILED", "FAILED", 2, "blocked"],
    ["FAILED", "FAILED", 1, "ready"],
  ] as const)(
    "按候选 %s 和组 %s 的版本 %d 恢复状态",
    async (candidate, status, cardVersion, expected) => {
      mocks.list.mockResolvedValue({
        groups: [
          {
            cardId: "s1",
            status,
            cardVersion,
            results: [{ status: candidate }],
          },
        ],
      });
      expect((await read()).status).toBe(expected);
    }
  );

  it("即梦允许普通参考图，拒绝同一张图作为起画图", async () => {
    mocks.config.mockResolvedValue({
      protocol: "jimeng-cli",
      model: "seedance2.0_fast_vision",
    });
    workspace([shot, { ...shot, id: "s2", startImageReferenceId: "ref" }]);
    const result = await read();
    expect(result.summary.ready).toBe(1);
    expect(result.blockers).toEqual([
      expect.objectContaining({ shotId: "s2", code: "MODEL_INPUT_INVALID" }),
    ]);
  });

  it("丢失引用的提示词与来源校验去重，错误只归属对应镜头", async () => {
    workspace([
      { ...shot, prompt: "@雨伞" },
      { ...shot, id: "s2" },
    ]);
    mocks.validate.mockResolvedValue([
      { cardId: "s1", message: "@雨伞 尚未选择具体素材" },
    ]);
    const result = await read();
    expect(result.summary.ready).toBe(1);
    expect(result.blockers).toEqual([
      expect.objectContaining({ shotId: "s1", code: "REFERENCE_INVALID" }),
    ]);
  });

  it("供应商适配器拒绝配置时保留处理提示，报价未知时不允许提交", async () => {
    mocks.resolveModel.mockImplementationOnce(() => {
      throw Object.assign(new Error("请切换通道"), { status: 409 });
    });
    expect((await read()).blockers).toEqual([
      expect.objectContaining({
        message: expect.stringContaining("请切换通道"),
      }),
    ]);
    mocks.prices.mockResolvedValue({});
    expect((await read()).blockers).toEqual([
      expect.objectContaining({ code: "ESTIMATE_UNAVAILABLE" }),
    ]);
  });

  it("空画板提示新建或导入，不查询模型和价格", async () => {
    workspace([]);
    expect(await read()).toMatchObject({
      status: "blocked",
      blockers: [{ code: "EMPTY_BOARD" }],
    });
    expect(mocks.config).not.toHaveBeenCalled();
    expect(mocks.prices).not.toHaveBeenCalled();
  });
});
