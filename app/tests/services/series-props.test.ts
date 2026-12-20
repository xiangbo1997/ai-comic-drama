import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  planSeriesProps,
  missingSeriesPropImages,
  missingSeriesPropReferences,
  seriesPropReferences,
} from "@/services/assistant-execution/series-props";

const db = vi.hoisted(() => ({
  libraryAsset: { findMany: vi.fn() },
  libraryAssetVariant: { findMany: vi.fn() },
  libraryAssetMedia: { findMany: vi.fn() },
  scene: { findMany: vi.fn() },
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
  it("逐镜只报告命中的关键道具缺图，不把未入镜或背景陈设算作阻断", async () => {
    const ledger = prop("4", "账本");
    const cup = prop("5", "纸杯");
    load(key, ledger, cup);
    db.libraryAssetMedia.findMany.mockResolvedValue([
      { ...ledger.media, reviews: [] },
      cup.media,
    ]);
    await expect(
      missingSeriesPropReferences(
        "u",
        ["1", "4", "5"],
        "她翻开账本核对记录，背景纸杯虚化。",
        ["4"],
        "近景"
      )
    ).resolves.toEqual([{ id: "4", name: "账本" }]);
    await expect(
      missingSeriesPropReferences(
        "u",
        ["1", "4", "5"],
        "背景纸杯虚化，钥匙不入镜。",
        ["4"],
        "中景"
      )
    ).resolves.toEqual([]);
  });

  it("计划只提示没有当前已审图的道具，刷新后重新按生成用途核对", async () => {
    const revoked = prop("4", "欠条");
    load(key, revoked);
    db.libraryAssetMedia.findMany.mockResolvedValue([
      key.media,
      { ...revoked.media, reviews: [] },
    ]);
    expect(await missingSeriesPropImages("u", ["1", "4"])).toEqual([
      { id: "4", name: "欠条" },
    ]);
    load(key, revoked);
    expect(await missingSeriesPropImages("u", ["1", "4"])).toEqual([]);
  });
  it("复现物件与剧情证据才进入全剧计划，普通物件及仅在对白出现的物件不占位", async () => {
    load(key, car, phone, prop("4", "回单"), prop("5", "纸杯"));
    db.scene.findMany.mockResolvedValue([
      { description: "车钥匙落在地上，手机放在桌面，背景摆着纸杯。" },
      {
        description: "她捡起车钥匙，将手机放进包里。",
        actionBeat: "递交回单。",
      },
      { description: "她说：“钥匙在桌上。”" },
    ]);
    const ids = ["1", "2", "3", "4", "5"];
    const priority = await planSeriesProps("u", ["p1", "p2"], ids);
    expect(priority).toEqual(["4", "2"]);
    expect(db.scene.findMany.mock.calls[0][0].where).toEqual({
      projectId: { in: ["p1", "p2"] },
      project: { userId: "u" },
    });
    expect(
      (
        await seriesPropReferences(
          "u",
          ids,
          "她拿着手机、纸杯和车钥匙。",
          priority
        )
      ).map((p) => p.name)
    ).toEqual(["车钥匙"]);
    expect(
      (
        await seriesPropReferences(
          "u",
          ids,
          "回单放在桌上，车钥匙特写。",
          priority
        )
      ).map((p) => p.name)
    ).toEqual(["车钥匙", "回单"]);
    expect(
      (await seriesPropReferences("u", ids, "特写：钥匙。")).map((p) => p.name)
    ).toEqual(["钥匙"]);
    expect(
      await seriesPropReferences("u", ids, "她拿起手机。", priority)
    ).toEqual([]);
  });
  it("特写按导演焦点取证，本镜优先焦点且不给背景纸杯分配参考图", async () => {
    const ids = ["1", "2", "3", "4"];
    const visual =
      "车钥匙挂在墙上，手机亮起，背景纸杯虚化。\n机位 平视。焦点 手机。";
    load(key, car, phone, prop("4", "纸杯"));
    db.scene.findMany.mockResolvedValue([
      { projectId: "p", shotType: "大特写", description: visual },
    ]);
    await expect(planSeriesProps("u", ["p"], ids)).resolves.toEqual(["3"]);
    expect(db.scene.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ shotType: true, projectId: true }),
        orderBy: { order: "asc" },
      })
    );
    const refs = await seriesPropReferences(
      "u",
      ids,
      visual,
      ["2", "4", "3"],
      "大特写"
    );
    expect(refs.map(({ assetId }) => assetId)).toEqual(["3", "2"]);
    expect(
      (
        await seriesPropReferences("u", ids, "手机特写，背景纸杯。", ["4", "3"])
      ).map(({ assetId }) => assetId)
    ).toEqual(["3"]);
  });

  it("同镜续拍不虚增普通道具次数，跨集和改过动作的镜头另计", async () => {
    const first = {
      projectId: "p1",
      description: "她放下车钥匙，车钥匙落地。",
      shotType: "中景",
    };
    const continuation = {
      ...first,
      description: "【同镜续拍】" + first.description,
    };
    const plan = () => planSeriesProps("u", ["p1", "p2"], ["1", "2", "3"]);
    db.scene.findMany.mockResolvedValue([first, continuation, continuation]);
    await expect(plan()).resolves.toEqual([]);
    db.scene.findMany.mockResolvedValue([
      first,
      { ...continuation, projectId: "p2" },
    ]);
    await expect(plan()).resolves.toEqual(["2"]);
    db.scene.findMany.mockResolvedValue([
      first,
      { ...continuation, actionBeat: "她拿回车钥匙。" },
    ]);
    await expect(plan()).resolves.toEqual(["2"]);
  });

  it("只给长名的特写不会提升同镜普通短名，屏显文字中的物件也不算出镜", async () => {
    const plan = () => planSeriesProps("u", ["p"], ["1", "2", "3"]);
    db.scene.findMany.mockResolvedValue([
      { projectId: "p", description: "车钥匙特写，钥匙落地。" },
    ]);
    await expect(plan()).resolves.toEqual(["2"]);
    db.scene.findMany.mockResolvedValue([
      { projectId: "p", description: "手机显示「车钥匙已送达」。" },
    ]);
    await expect(plan()).resolves.toEqual(["3"]);
    db.scene.findMany.mockResolvedValue([
      {
        projectId: "p",
        description:
          "手机的文字区域保持正视、清晰、无遮挡、无反光，保留无字底板供后期叠加。",
      },
    ]);
    await expect(plan()).resolves.toEqual(["3"]);
  });

  it("同集只递放的物件与电子单据不建图，纸质签认和跨集复用分别按证据保留", async () => {
    const props = ["复诊单", "回款凭证", "证件袋", "入院回单", "移交单"].map(
      (name, i) => prop(String(i), name)
    );
    load(...props);
    db.scene.findMany.mockResolvedValue([
      { projectId: "p1", description: "她把复诊单放好，回款凭证夹在手机边。" },
      {
        projectId: "p1",
        description: "他递给妹妹复诊单，把入院回单夹在文件里。",
      },
      {
        projectId: "p2",
        description: "他打开手机上的回款凭证，特写手捏着证件袋。",
      },
      { projectId: "p2", description: "她签署移交单，收回入院回单。" },
    ]);
    expect(
      await planSeriesProps(
        "u",
        ["p1", "p2"],
        props.map(({ asset }) => asset.id)
      )
    ).toEqual(["4", "3"]);
  });

  it("同一外观别称收敛后能逐镜命中，不因库中备选颜色或时间码漏掉道具", async () => {
    const plain = prop("plain", "记事本"),
      black = prop("black", "黑记事本"),
      variant = prop("variant", "黑色记事本");
    const ids = ["plain", "black", "variant"];
    load(plain, black, variant);
    db.scene.findMany.mockResolvedValue([
      { projectId: "a", description: "早上 07:40。记事本仍留在桌上。" },
      { projectId: "b", description: "黑记事本翻到最后一页。" },
    ]);
    const priority = await planSeriesProps("u", ["a", "b"], ids);
    expect(priority).toEqual(["black"]);
    for (const visual of ["07:40。她把记事本交给女儿。", "他抚摸黑记事本。"]) {
      const refs = await seriesPropReferences("u", ids, visual, priority);
      expect(refs.map(({ assetId }) => assetId)).toEqual(["black"]);
    }
    expect(
      await seriesPropReferences("u", ids, "桌上摆着白记事本。", priority)
    ).toEqual([]);
  });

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
