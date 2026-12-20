import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import {
  timedDefaults,
  type TimedEpisode,
  type TimedShot,
} from "@/lib/timed-storyboard";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  bindEpisodeAssets,
  assertEpisodeAsset,
} from "@/services/episode-assets";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
const requireMedia = vi.hoisted(() => vi.fn());
vi.mock("@/services/assets/store", () => ({ requireAssetMedia: requireMedia }));
const direction = {
  intent: "交代道具",
  focus: "桌面",
  framingReason: "核对",
  cameraPosition: "左侧",
  axisSide: "A",
  performance: "回头",
  cut: "眼神",
  role: "detail",
  performanceMs: 800,
  pauseMs: 0,
} as const;

const asset = {
  id: "x",
  userId: "u",
  name: "杨宁",
  kind: "character",
  projectId: null,
  deletedAt: null,
  currentRevisionId: "r",
};
const base = {
  id: "v",
  assetId: "x",
  userId: "u",
  name: "定妆主图",
  revisionId: "r",
  role: "base",
  axes: {},
  selectedMediaId: "m",
  parentMediaIds: [],
};
const sheet = {
  ...base,
  id: "s",
  name: "四栏图",
  role: "derived",
  axes: { intent: CHARACTER_SHEET_INTENT },
  selectedMediaId: "p",
  parentMediaIds: ["m"],
};
function image(v: { selectedMediaId: string; id: string; name: string }) {
  return {
    id: v.selectedMediaId,
    userId: "u",
    variantId: v.id,
    contentHash: "hash",
    technicalStatus: "valid",
    reviews: [
      {
        userId: "u",
        contentHash: "hash",
        status: "approved",
        scope: { purpose: v.name },
        revokedAt: null,
      },
    ],
  };
}
function db(
  assets: unknown[] = [asset],
  variants: unknown[] = [base, sheet],
  media: unknown[] = [image(base), image(sheet)]
) {
  return {
    libraryAsset: { findMany: vi.fn(async () => assets) },
    libraryAssetVariant: { findMany: vi.fn(async () => variants) },
    libraryAssetMedia: { findMany: vi.fn(async () => media) },
  } as unknown as Prisma.TransactionClient;
}
const card: VideoBoardCard = {
  id: "c",
  title: "第1段",
  prompt: "杨宁：你怎么知道？",
  duration: 8,
  aspectRatio: "9:16",
  references: [],
  sourceSceneIds: [],
};
function episode(shot: Partial<TimedShot> = {}): TimedEpisode {
  return {
    episodeId: "1",
    title: "试镜",
    durationMs: 8000,
    options: timedDefaults,
    warnings: [],
    scenes: [
      {
        id: "1-1",
        location: "",
        characters: ["杨宁", "王易"],
        props: [],
        anchor: "",
        opening: "",
        segments: [
          {
            id: "a",
            startMs: 0,
            endMs: 8000,
            shots: [
              {
                id: "01",
                startMs: 0,
                endMs: 8000,
                visual: "杨宁回头",
                shotSize: "近景",
                camera: "",
                lighting: "",
                ...shot,
              },
            ],
          },
        ],
      },
    ],
  };
}
describe("整集制作素材", () => {
  it("只绑定实际入镜人物及有效四栏图，保留原稿并按个人库查询", async () => {
    const tx = db();
    const doc = episode({
      speaker: "王易（画外）",
      direction: {
        ...direction,
        characters: [{ name: "杨宁", framing: "左" }],
        props: [],
      },
    });
    const {
      cards: [next],
      warnings,
    } = await bindEpisodeAssets("u", doc, [card], tx);
    expect(tx.libraryAsset.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "u", projectId: null, deletedAt: null },
      })
    );
    expect(warnings).toEqual([]);
    expect(next.prompt).toBe(card.prompt);
    expect(next.references).toMatchObject([
      {
        type: "image",
        manual: true,
        mediaId: "p",
        variantId: "s",
        revisionId: "r",
        imageLayout: CHARACTER_SHEET_INTENT,
      },
    ]);
    expect(
      compileVideoBoardPrompt(next.prompt, next.references).submissionPrompt
    ).toContain("四栏");
    expect(card.references).toEqual([]);
  });
  it("同名、无审图和两张已审四栏图均须人工核对", async () => {
    const other = { ...sheet, id: "s2", selectedMediaId: "p2" };
    for (const tx of [
      db([asset, { ...asset, id: "y" }]),
      db([asset], [base, sheet], [image(sheet)]),
      db(
        [asset],
        [base, sheet, other],
        [image(base), image(sheet), image(other)]
      ),
    ]) {
      const result = await bindEpisodeAssets("u", episode(), [card], tx);
      expect(result.cards[0].references).toHaveLength(0);
      expect(result.warnings).toContainEqual(
        expect.objectContaining({
          cardId: "c",
          kind: "character",
          name: "杨宁",
        })
      );
    }
  });
  it("旧主图派生的四栏不能跟随新主图，未出镜的人物不入卡", async () => {
    const result = await bindEpisodeAssets(
      "u",
      episode(),
      [card],
      db([asset], [base, { ...sheet, parentMediaIds: ["旧图"] }])
    );
    expect(result.cards[0].references).toMatchObject([{ mediaId: "m" }]);
    expect(result.warnings).toEqual([]);
  });
  it("多张图超出 Muse 容量仍保留引用并明示", async () => {
    const items = Array.from({ length: 11 }, (_, i) => ({
      ...asset,
      id: "a" + i,
      currentRevisionId: "rev" + i,
      name: "笔" + i,
      kind: "prop",
    }));
    const variants = items.map((x, i) => ({
      ...base,
      id: "v" + i,
      assetId: x.id,
      revisionId: x.currentRevisionId,
      selectedMediaId: "m" + i,
    }));
    const doc = episode({
      direction: {
        ...direction,
        characters: [],
        props: items.map((x) => x.name),
      },
    });
    const result = await bindEpisodeAssets(
      "u",
      doc,
      [card],
      db(items, variants, variants.map(image))
    );
    expect(result.cards[0].references).toHaveLength(11);
    expect(result.warnings.some((w) => w.message.includes("10"))).toBe(true);
  });
  it("本地稿按当前片段动作和对白匹配，地点近似与画外发声不自动绑定", async () => {
    const doc = episode({
      visual: "只见杯子。",
      speaker: "王易（电话）",
      dialogue: "开门。",
    });
    doc.scenes[0].location = "茶馆入口";
    doc.scenes[0].props = ["杯子", "雨伞"];
    const loc = { ...asset, kind: "location", name: "茶馆" };
    const { cards, warnings } = await bindEpisodeAssets(
      "u",
      doc,
      [card],
      db([loc])
    );
    expect(cards[0].references).toEqual([]);
    expect(warnings.map((w) => w.name)).toEqual(["茶馆入口", "杯子"]);
    await expect(bindEpisodeAssets("u", doc, [], db())).rejects.toMatchObject({
      status: 409,
    });
  });

  it("提交前核对四栏图所据主图，换装后拒绝沿用旧图", async () => {
    const { resolveVideoBoardImage } =
      await import("@/services/video-board-media");
    const {
      cards: [next],
    } = await bindEpisodeAssets("u", episode(), [card], db());
    const media = {
      ...image(sheet),
      variant: { ...sheet, revision: { assetId: "x", id: "r", asset } },
    };
    requireMedia.mockImplementation(async (_user: string, id: string) =>
      id === base.selectedMediaId ? image(base) : media
    );
    const findFirst = vi.fn().mockResolvedValue(base);
    const tx = {
      libraryAssetVariant: { findFirst },
    } as unknown as Prisma.TransactionClient;
    const resolve = () =>
      resolveVideoBoardImage(
        "u",
        "video-generation-episode-test",
        next.references[0],
        tx
      );
    await expect(resolve()).resolves.toMatchObject({
      id: sheet.selectedMediaId,
    });
    findFirst.mockResolvedValue({ ...base, selectedMediaId: "other" });
    await expect(resolve()).rejects.toMatchObject({ status: 409 });
  });

  it("主创作直接保存的四栏角色主图只能作为外观参考", async () => {
    const entry = { ...image(base), source: "creation_series_sheet" };
    const {
      cards: [bound],
    } = await bindEpisodeAssets(
      "u",
      episode(),
      [card],
      db([asset], [base], [entry])
    );
    const ref = bound.references[0];
    expect(ref.imageLayout).toBe(CHARACTER_SHEET_INTENT);
    const media = {
      ...entry,
      variant: { ...base, revision: { assetId: "x", id: "r", asset } },
    };
    const input = { media, ref, userId: "u", start: false };
    expect(() => assertEpisodeAsset(input)).not.toThrow();
    expect(() => assertEpisodeAsset({ ...input, start: true })).toThrow(
      "四栏图"
    );
    expect(() =>
      assertEpisodeAsset({ ...input, ref: { ...ref, imageLayout: undefined } })
    ).toThrow();
  });
  it("服务端拒绝冒用、撤审及起画四栏", async () => {
    const {
      cards: [next],
    } = await bindEpisodeAssets("u", episode(), [card], db());
    const media = {
      ...image(sheet),
      variant: { ...sheet, revision: { assetId: "x", id: "r", asset } },
    };
    const input = { media, ref: next.references[0], userId: "u", start: false };
    expect(() => assertEpisodeAsset(input)).not.toThrow();
    for (const bad of [
      { ...input, start: true },
      { ...input, userId: "other" },
      { ...input, ref: { ...input.ref, imageLayout: undefined } },
      { ...input, media: { ...media, reviews: [] } },
      { ...input, media: { ...media, contentHash: "changed" } },
      {
        ...input,
        media: {
          ...media,
          reviews: media.reviews.map((r) => ({ ...r, userId: "other" })),
        },
      },
      {
        ...input,
        media: {
          ...media,
          variant: { ...media.variant, selectedMediaId: "changed" },
        },
      },
      {
        ...input,
        media: {
          ...media,
          variant: {
            ...media.variant,
            revision: {
              ...media.variant.revision,
              asset: { ...asset, projectId: "other" },
            },
          },
        },
      },
    ])
      expect(() => assertEpisodeAsset(bad)).toThrow();
  });
});
