import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { CHARACTER_SHEET_INTENT } from "@/lib/assets/character-sheet";
import {
  emptyTimedDocument,
  timedDefaults,
  type TimedEpisode,
  type TimedShot,
} from "@/lib/timed-storyboard";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { boardShots } from "@/services/assets/episode-evidence";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  bindEpisodeAssets,
  assertEpisodeAsset,
  episodeAssetRequests,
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
  it("整集交接的导演信息与已核对的角色图共同进入视频提示词", async () => {
    const source = episode({
      camera: "缓推",
      direction: {
        ...direction,
        characters: [{ name: "杨宁", framing: "左侧看向门口" }],
        props: [],
      },
    });
    const cards = storyboardVideoCards(
      { ...emptyTimedDocument, boards: [source] },
      { duration: 8, aspectRatio: "9:16" }
    );
    const result = await bindEpisodeAssets("u", source, cards, db());
    const linked = result.cards[0];
    expect(linked.direction?.shots[0].referenceIds).toEqual([
      linked.references[0].id,
    ]);
    const compiled = compileVideoBoardPrompt(
      linked.prompt,
      linked.references,
      linked
    );
    expect(compiled.attachments).toHaveLength(1);
    expect(compiled.submissionPrompt).toContain("镜头1：8秒；本镜参考[图1]");
    expect(compiled.submissionPrompt).toContain(
      "角色站位与视线：杨宁 左侧看向门口"
    );
    expect(compiled.submissionPrompt).toContain("运镜：缓推");
    expect(compiled.submissionPrompt).toContain("表演节拍：回头");
    expect(compiled.submissionPrompt).toContain("切点与衔接：眼神");
  });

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
  it("自动绑定不超 9 张，前卡尾帧另占一位，超出部分提示换图", async () => {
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
      visual: "特写：" + items.map(({ name }) => name).join("、"),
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
    expect(result.cards[0].references).toHaveLength(9);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings.every((w) => w.message.includes("9 张"))).toBe(true);
    const linked = await bindEpisodeAssets(
      "u",
      doc,
      [{ ...card, predecessorCardId: "prev" }],
      db(items, variants, variants.map(image))
    );
    expect(linked.cards[0].references).toHaveLength(8);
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
    expect(warnings).toEqual([]);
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

it("B-01 仅在交接证据里出现的人物按清单带到本镜，不覆盖作者手动选图", async () => {
  const source = episode({
    visual: "她接过钥匙。",
    direction: { ...direction, characters: [], props: ["钥匙"] },
  });
  const cards = storyboardVideoCards(
    { ...emptyTimedDocument, boards: [source] },
    { duration: 8, aspectRatio: "9:16" }
  );
  const item = {
    id: "character:杨宁",
    name: "杨宁",
    assetId: asset.id,
    kind: "character" as const,
    method: "image" as const,
    selected: true,
    score: 0,
    occurrences: 1,
    shots: ["1/1-1/01"],
    appearances: [],
    reason: "转身交接时需要认出她",
  };
  const bind = () =>
    bindEpisodeAssets("u", source, cards, db(), undefined, [item]);
  const linked = (await bind()).cards[0];
  expect(linked.references).toHaveLength(1);
  expect(linked.direction?.shots[0].referenceIds).toEqual([
    linked.references[0].id,
  ]);
  cards[0].direction!.shots[0].referenceIds = [];
  expect((await bind()).cards[0].direction?.shots[0].referenceIds).toEqual([]);
});

it("B-01 同段不同镜按清单逐镜绑定，已明确只跟踪的道具不因场级绑定进入核价", async () => {
  const source = episode({
    visual: "她接过钥匙。",
    direction: { ...direction, characters: [], props: ["钥匙"] },
  });
  const scene = source.scenes[0];
  scene.propAssets = [{ name: "钥匙", assetId: "key" }];
  const shots = scene.segments[0].shots;
  shots[0].endMs = 4000;
  shots.push({
    ...shots[0],
    id: "02",
    startMs: 4000,
    endMs: 8000,
    visual: "钥匙落在地上。",
  });
  const items = [
    {
      id: "character:杨宁",
      name: "杨宁",
      assetId: asset.id,
      kind: "character" as const,
      method: "image" as const,
      selected: true,
      score: 0,
      occurrences: 1,
      shots: ["1/1-1/01"],
      appearances: [],
      reason: "交接",
    },
    {
      id: "prop:钥匙",
      name: "钥匙",
      assetId: "key",
      kind: "prop" as const,
      method: "track" as const,
      selected: true,
      score: 0,
      occurrences: 2,
      shots: ["1/1-1/01", "1/1-1/02"],
      appearances: [],
      reason: "仅记录持有人",
    },
  ];
  expect(episodeAssetRequests(source, items)).toEqual([
    [{ kind: "character", name: "杨宁" }],
  ]);
  const cards = storyboardVideoCards(
    { ...emptyTimedDocument, boards: [source] },
    { duration: 8, aspectRatio: "9:16" }
  );
  const [linked] = (
    await bindEpisodeAssets("u", source, cards, db(), undefined, items)
  ).cards;
  expect(linked.direction?.shots.map((s) => s.referenceIds ?? [])).toEqual([
    [linked.references[0].id],
    [],
  ]);
});

it("B-01 空镜不会把全场人物表认成本镜出镜名单", () => {
  const source = episode({
    visual: "空镜，走廊灯亮起。",
    direction: { ...direction, characters: [], props: [] },
  });
  const [shot] = boardShots(source, "").shots;
  expect(shot.characters).toEqual([]);
});
