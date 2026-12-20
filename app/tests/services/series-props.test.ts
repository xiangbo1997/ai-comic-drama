import { beforeEach, describe, expect, it, vi } from "vitest";
import { seriesPropReferences } from "@/services/assistant-execution/series-props";

const db = vi.hoisted(() => ({
  libraryAsset: { findMany: vi.fn() },
  libraryAssetVariant: { findMany: vi.fn() },
  libraryAssetMedia: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

function prop(id: string, name: string) {
  const asset = {
    id,
    name,
    kind: "prop",
    projectId: null,
    deletedAt: null,
    userId: "u",
    currentRevisionId: "r" + id,
  };
  const variant = {
    id: "v" + id,
    assetId: id,
    revisionId: asset.currentRevisionId,
    userId: "u",
    name: "道具主图",
    axes: {},
    role: "base",
    selectedMediaId: "m" + id,
  };
  const review = {
    userId: "u",
    status: "approved",
    contentHash: "hash" + id,
    scope: { purpose: variant.name },
    revokedAt: null,
  };
  const media = {
    id: variant.selectedMediaId,
    userId: "u",
    variantId: variant.id,
    contentHash: review.contentHash,
    technicalStatus: "valid",
    reviews: [review],
    objectKey: "private/image.png",
    url: "https://example.com/secret.png",
  };
  return { asset, variant, media, review };
}

const key = prop("1", "钥匙");
const car = prop("2", "车钥匙");
const phone = prop("3", "手机");
function load(...items: ReturnType<typeof prop>[]) {
  db.libraryAsset.findMany.mockResolvedValue(items.map((i) => i.asset));
  db.libraryAssetVariant.findMany.mockResolvedValue(
    items.map((i) => i.variant)
  );
  db.libraryAssetMedia.findMany.mockResolvedValue(items.map((i) => i.media));
}

const resolve = (visual: string) =>
  seriesPropReferences("u", ["1", "2", "3"], visual);

beforeEach(() => {
  vi.clearAllMocks();
  load(key, car, phone);
});

describe("全剧镜头道具关联", () => {
  it("按作品、本人与道具类型限制查询，只返回主图引用和名称", async () => {
    expect(await resolve("动作：举起车钥匙，车钥匙落在掌中。")).toEqual([
      {
        assetId: "2",
        revisionId: "r2",
        variantId: "v2",
        mediaId: "m2",
        contentHash: "hash2",
        name: "车钥匙",
      },
    ]);
    expect(db.libraryAsset.findMany.mock.calls[0][0].where).toMatchObject({
      id: { in: ["1", "2", "3"] },
      userId: "u",
      kind: "prop",
      projectId: null,
      deletedAt: null,
    });
    expect(db.libraryAssetVariant.findMany.mock.calls[0][0].where.userId).toBe(
      "u"
    );
    expect(db.libraryAssetMedia.findMany.mock.calls[0][0].where.userId).toBe(
      "u"
    );
  });

  it("仅跳过被长名覆盖的短名，保留独立提及", async () => {
    const refs = await resolve("车钥匙掉落，另一串钥匙也掉了。");
    expect(refs.map((r) => r.name)).toEqual(["车钥匙", "钥匙"]);
  });

  it("排除引语、对白、旁白和画外提及，保留动作", async () => {
    const refs = await resolve(
      "她说：“把车钥匙还我！”随手拿起手机。\n林宁（画外）：钥匙在哪？\n旁白：车钥匙失踪了。"
    );
    expect(refs.map((r) => r.name)).toEqual(["手机"]);
    expect(await resolve("画面：他提到钥匙。台词：你拿了手机？")).toEqual([]);
  });

  it("动作中的新道具仍能独立关联，忽略明确在画外的道具", async () => {
    const refs = await resolve("她提起车钥匙的事，拿起手机。钥匙不入镜。");
    expect(refs.map((r) => r.name)).toEqual(["手机"]);
  });

  it("读取图片时再次核实当前版本和选图", async () => {
    await resolve("拿出手机");
    expect(db.libraryAssetMedia.findMany.mock.calls[0][0].where.OR).toEqual([
      expect.objectContaining({
        id: "m3",
        variant: expect.objectContaining({
          id: "v3",
          selectedMediaId: "m3",
          revision: expect.objectContaining({
            id: "r3",
            asset: expect.objectContaining({
              id: "3",
              userId: "u",
              currentRevisionId: "r3",
            }),
          }),
        }),
      }),
    ]);
  });

  it("同名歧义和未通过的长名不降级匹配短名", async () => {
    load(key, car, prop("3", " 车钥匙 "));
    expect(await resolve("拿起车钥匙。")).toEqual([]);
    load(key, { ...car, media: { ...car.media, reviews: [] } });
    expect(await resolve("拿起车钥匙。")).toEqual([]);
  });

  it("不猜测别名、单字、占位词或英文单词中的片段", async () => {
    load(prop("1", "表"), prop("2", "道具"), prop("3", "KEY"));
    expect(await resolve("道具表里记了 keyboard。")).toEqual([]);
    expect(await resolve("拿出ＫＥＹ。")).toMatchObject([{ assetId: "3" }]);
    load(car);
    expect(await resolve("拿起钥匙。")).toEqual([]);
  });

  it("空范围和空画面不查库", async () => {
    expect(await seriesPropReferences("u", [], "拿起手机")).toEqual([]);
    expect(await resolve("   ")).toEqual([]);
    expect(db.libraryAsset.findMany).not.toHaveBeenCalled();
  });

  it.each([
    { revisionId: "old" },
    { role: "derived" },
    { axes: { intent: "character-sheet" } },
    { selectedMediaId: null },
    { selectedMediaId: "other" },
    { userId: "other" },
  ])("跳过不适用的主图 %o", async (patch) => {
    db.libraryAssetVariant.findMany.mockResolvedValue([
      { ...phone.variant, ...patch },
    ]);
    expect(await resolve("拿出手机")).toEqual([]);
  });

  it("多张主图存在歧义时拒绝绑定", async () => {
    db.libraryAssetVariant.findMany.mockResolvedValue([
      phone.variant,
      { ...phone.variant, id: "duplicate" },
    ]);
    expect(await resolve("拿出手机")).toEqual([]);
  });

  it.each([
    { variantId: "other" },
    { userId: "other" },
    { technicalStatus: "invalid" },
    { source: "creation_series_sheet" },
    { reviews: [] },
    { reviews: [{ ...phone.review, userId: "other" }] },
    { reviews: [{ ...phone.review, contentHash: "old" }] },
    { reviews: [{ ...phone.review, revokedAt: new Date() }] },
    { reviews: [{ ...phone.review, status: "rejected" }] },
    { reviews: [{ ...phone.review, scope: { purpose: "局部细节" } }] },
  ])("拒绝不匹配的媒体或审核 %o", async (patch) => {
    db.libraryAssetMedia.findMany.mockResolvedValue([
      { ...phone.media, ...patch },
    ]);
    expect(await resolve("拿出手机")).toEqual([]);
  });
});
