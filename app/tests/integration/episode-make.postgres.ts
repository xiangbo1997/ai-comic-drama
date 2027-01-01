import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { getUserImageConfig } from "@/lib/ai-config";
import { itemState, variantState } from "@/lib/assets/episode-progress";
import { prisma } from "@/lib/prisma";
import { VOICE_CATALOG } from "@/lib/voice-catalog";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  addAssetLook,
  makeAssetImage,
  quoteAssetImage,
} from "@/services/assets/asset-images";
import {
  adoptAssetImage,
  rewriteAssetLook,
} from "@/services/assets/episode-item";
import { readAsset, restoreAssetRevision } from "@/services/assets/store";
import { judgeEpisode } from "@/services/assets/episode-list";
import {
  makeEpisodeImages,
  openEpisodeItems,
  quoteEpisodeImages,
  readEpisodeAssets,
} from "@/services/assets/episode-make";
import { readEpisodeSource } from "@/services/assets/episode-source";
import { runPageAction } from "@/services/director/tools/registry";
import { importWritingScript } from "@/services/screenplay/store";

const model = vi.hoisted(() => vi.fn());
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: model,
}));
vi.mock("@/services/assets/private-media", async (original) => ({
  ...(await original<typeof import("@/services/assets/private-media")>()),
  readPrivateAssetImage: async () => ({}),
}));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "mock", protocol: "openai" }),
  getUserImageConfig: vi.fn(),
}));
beforeEach(() => {
  vi.stubEnv("UNIFIED_ASSETS_ENABLED", "true");
  model.mockReset();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

async function setup(credits = 1000) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@test.invalid", credits },
  });
  const provider = await prisma.aIProvider.create({
    data: {
      name: "test",
      slug: randomUUID(),
      category: "IMAGE",
      apiProtocol: "openai",
      baseUrl: "https://model.invalid",
      models: [],
    },
  });
  await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "mock",
      apiKeyIv: "mock",
      testStatus: "SUCCESS",
      selectedModel: "gpt-image-2",
    },
  });
  vi.mocked(getUserImageConfig).mockResolvedValue({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "gpt-image-2",
    protocol: "openai",
  });
  const { id: workspaceId } = await importWritingScript(userId, randomUUID(), {
    title: "旧围裙",
    specification: {
      ...defaultWritingSettings().specification,
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 60,
    },
    units: [
      {
        order: 1,
        title: "旧围裙",
        text: "1-1 内 日\n场景：厨房\n人物：母亲、儿子\n△母亲推开窗。\n△儿子把围裙系紧。",
      },
    ],
    notes: "母亲：六十多岁，女，头发花白，手上有旧烫伤。",
  });
  const source = await readEpisodeSource(userId, workspaceId, 1);
  const item = (kind: string, name: string, method: string) => {
    const shot = source.shots.find(({ visible }) => visible.includes(name))!;
    return {
      kind,
      name,
      method,
      reason: `${name}前后要认出是同一个。`,
      appearances: [
        {
          shot: shot.key,
          quote: shot.visible.split("\n").find((row) => row.includes(name))!,
        },
      ],
    };
  };
  model.mockResolvedValue(
    JSON.stringify({
      items: [
        item("character", "母亲", "image"),
        item("character", "儿子", "image"),
        item("prop", "围裙", "track"),
      ],
    })
  );
  await judgeEpisode(userId, source);
  return { userId, target: { workspaceId, episode: 1 } };
}
/** 代替真实出图：把任务记成完成，放进一张图。 */
async function finish(userId: string, assetId: string) {
  const plan = await prisma.libraryAssetPlan.findFirstOrThrow({
    where: { userId, assetId, status: "QUEUED" },
    orderBy: { createdAt: "desc" },
  });
  await prisma.libraryAssetPlan.update({
    where: { id: plan.id },
    data: { status: "COMPLETED" },
  });
  return prisma.libraryAssetMedia.create({
    data: {
      userId,
      variantId: plan.variantId,
      objectKey: randomUUID(),
      contentHash: randomUUID(),
      mimeType: "image/png",
      technicalStatus: "valid",
      width: 1024,
      height: 1024,
      byteSize: 1,
      source: "generated",
    },
  });
}

it("缺的一次报价，同意后建档出图，重复确认不多花；挑图后这一集就齐了", async () => {
  const { userId, target } = await setup();
  const quote = await quoteEpisodeImages(userId, target);
  expect(quote.items.map(({ name }) => name).sort()).toEqual(["儿子", "母亲"]);
  expect(quote.total).toBe(quote.price * 2);
  // 只看报价不建档、不提交。
  expect(await prisma.libraryAsset.count({ where: { userId } })).toBe(0);

  await expect(
    makeEpisodeImages(userId, target, {
      token: "0".repeat(64),
      operationId: randomUUID(),
    })
  ).rejects.toThrow("重新报价");
  const operationId = randomUUID();
  const made = await Promise.allSettled([
    makeEpisodeImages(userId, target, { token: quote.token, operationId }),
    makeEpisodeImages(userId, target, { token: quote.token, operationId }),
  ]);
  expect(made.some(({ status }) => status === "fulfilled")).toBe(true);
  expect(await prisma.libraryAsset.count({ where: { userId } })).toBe(2);
  expect(
    await prisma.libraryAssetPlan.count({
      where: { userId, status: "QUEUED" },
    })
  ).toBe(2);

  // 模型没写成外观时用小传和原文，照样能出图。
  let { list, assets } = await readEpisodeAssets(userId, target);
  const mother = assets.find(({ name }) => name === "母亲")!;
  expect(mother.revision.definition.description).toContain("头发花白");
  // 新角色自动配声音，按小传里的年纪和性别，两个人不重样。
  expect(mother.voice?.voiceName).toBe("婆婆");
  expect(new Set(assets.map(({ voice }) => voice?.voiceId)).size).toBe(2);
  expect(assets.map(itemState)).toEqual(["drawing", "drawing"]);
  await expect(quoteEpisodeImages(userId, target)).rejects.toThrow("不缺图");

  for (const asset of assets) await finish(userId, asset.id);
  const say = (name: string, input: Record<string, unknown> = {}) =>
    runPageAction(
      { userId, workspaceId: target.workspaceId, message: "" },
      { name, input },
      true
    );
  expect((await say("check_assets")).text).toContain("等你挑");
  await say("choose_asset_image", { name: "母亲" });
  await say("choose_asset_image", { name: "儿子", number: 1 });
  expect((await say("check_assets")).text).toContain("都选好了");
  ({ list, assets } = await readEpisodeAssets(userId, target));
  expect(assets.map(itemState)).toEqual(["ready", "ready"]);
  expect(list.items.filter(({ approved }) => approved)).toHaveLength(2);

  // 重画只动这一样，旧图保留。
  const redraw = await quoteEpisodeImages(userId, target, ["character:母亲"]);
  expect(redraw).toMatchObject({
    total: quote.price,
    items: [{ name: "母亲", redraw: true }],
  });
  await makeEpisodeImages(userId, target, {
    token: redraw.token,
    operationId: randomUUID(),
    only: ["character:母亲"],
  });
  expect(
    await prisma.libraryAssetPlan.count({
      where: { userId, status: "QUEUED", assetId: mother.id },
    })
  ).toBe(1);
});

it("积分不够不提交；Agent 改样子、换声音用的是同一份素材", async () => {
  const { userId, target } = await setup(0);
  const quote = await quoteEpisodeImages(userId, target);
  const input = { token: quote.token, operationId: randomUUID() };
  await expect(makeEpisodeImages(userId, target, input)).rejects.toThrow(
    "没有扣积分"
  );
  expect(await prisma.libraryAsset.count({ where: { userId } })).toBe(0);
  await prisma.user.update({ where: { id: userId }, data: { credits: 500 } });
  const again = await quoteEpisodeImages(userId, target);
  await makeEpisodeImages(userId, target, { ...input, token: again.token });

  const say = (name: string, value: Record<string, unknown>) =>
    runPageAction(
      { userId, workspaceId: target.workspaceId, message: "" },
      { name, input: value },
      true
    );
  await say("set_asset_voice", { name: "儿子", voice: "中年男声" });
  await expect(
    say("set_asset_voice", { name: "围裙", voice: "中年男声" })
  ).rejects.toThrow("还没有图");
  await expect(
    say("edit_asset", { name: "姐姐", change: "短发" })
  ).rejects.toThrow("没有“姐姐”");
  model.mockResolvedValue("六十多岁，齐耳短发，手上有旧烫伤。");
  await say("edit_asset", { name: "母亲", change: "改成短发" });
  const { assets } = await readEpisodeAssets(userId, target);
  const find = (name: string) => assets.find((asset) => asset.name === name)!;
  expect(find("儿子").voice?.voiceName).toBe("东方浩然");
  expect(find("母亲").revision).toMatchObject({
    number: 2,
    definition: { description: "六十多岁，齐耳短发，手上有旧烫伤。" },
  });
});

it("找出来以后按剧本和小传写好外观，原句另外留着", async () => {
  const { userId, target } = await setup();
  const look =
    "女，六十多岁，圆脸，头发花白，齐耳短发，穿藏蓝色旧棉袄，左手背有旧烫伤。";
  model.mockReset();
  model.mockResolvedValue(
    JSON.stringify({
      items: [
        { id: "character:母亲", look },
        { id: "character:儿子", look: "男，三十五岁左右，长脸，下巴有胡茬。" },
        { id: "character:别人", look },
      ],
    })
  );
  const { assets } = await openEpisodeItems(userId, target);
  expect(model).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(model.mock.calls[0])).toContain("旧烫伤");
  const of = (name: string) => assets.find((asset) => asset.name === name)!;
  expect(of("母亲").revision.definition.description).toBe(look);
  expect(of("母亲").revision.source).toMatchObject({
    quote: expect.stringContaining("母亲"),
  });
  // 声音跟着写好的年纪和性别走。
  expect(of("儿子").voice?.voiceName).toBeTruthy();
  expect(
    VOICE_CATALOG.find(({ id }) => id === of("儿子").voice?.voiceId)?.gender
  ).toBe("male");
});

it("换装在主图基础上做，先报价再出图；改了样子能用回去；Agent 加的和页面是同一份", async () => {
  const { userId, target } = await setup();
  const { assets } = await openEpisodeItems(userId, target);
  const { id } = assets.find(({ name }) => name === "母亲")!;
  const snap = () => readAsset(userId, id);
  const add = async (kind: "outfit" | "time", text: string) =>
    addAssetLook(userId, await snap(), {
      kind,
      text,
      operationId: randomUUID(),
    });
  await expect(add("outfit", "深蓝雨衣")).rejects.toThrow("先有主图");

  const first = await quoteAssetImage(userId, id);
  await makeAssetImage(userId, id, {
    token: first.token,
    operationId: randomUUID(),
  });
  await expect(quoteAssetImage(userId, id)).rejects.toThrow("正在出图");
  const main = await finish(userId, id);
  await expect(add("outfit", "深蓝雨衣")).rejects.toThrow("就用这张");
  await adoptAssetImage(userId, await snap(), main.id, "用这张");
  await expect(add("time", "深夜")).rejects.toThrow("不能做这种样子");

  await runPageAction(
    { userId, workspaceId: target.workspaceId, message: "" },
    {
      name: "add_asset_look",
      input: { name: "母亲", kind: "outfit", look: "深蓝雨衣，黑色胶靴" },
    },
    true
  );
  let asset = await snap();
  const look = asset.revision.variants.find(({ role }) => role !== "base")!;
  expect(look).toMatchObject({
    name: "深蓝雨衣",
    parentMediaIds: [main.id],
    axes: { axis: "造型", description: "深蓝雨衣，黑色胶靴" },
  });
  const plans = () =>
    prisma.libraryAssetPlan.count({ where: { userId, assetId: id } });
  const before = await plans();
  const quote = await quoteAssetImage(userId, id, look.id);
  expect(await plans()).toBe(before);
  await makeAssetImage(userId, id, {
    variantId: look.id,
    token: quote.token,
    operationId: randomUUID(),
  });
  const worn = await finish(userId, id);
  asset = await adoptAssetImage(userId, await snap(), worn.id, "用这张");
  expect(
    variantState(
      asset,
      asset.revision.variants.find(({ id: v }) => v === look.id)!
    )
  ).toBe("ready");

  const old = asset.currentRevisionId;
  model.mockResolvedValueOnce("女，六十多岁，齐耳短发。");
  asset = await rewriteAssetLook(userId, asset, "改成短发");
  expect(itemState(asset)).toBe("missing");
  asset = await restoreAssetRevision(userId, id, {
    revisionId: old,
    expectedVersion: asset.version,
  });
  expect(itemState(asset)).toBe("ready");
  expect(asset.revision.variants).toHaveLength(2);
});
