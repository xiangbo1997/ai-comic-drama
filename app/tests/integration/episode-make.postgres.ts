import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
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
import {
  runPageAction,
  runPageActions,
} from "@/services/director/tools/registry";
import { REPORT_KIND } from "@/services/director/script-handoff";
import { deliverTakes } from "@/services/director/take-watch";
import { clipText } from "@/lib/clip-prompt";
import { readReviewRequest, shootConsent } from "@/lib/clip-quote";
import type { CreationReceipt } from "@/lib/creation-conversation";
import {
  buildTimedEpisode,
  storyboardSource,
  timedDocumentSchema,
} from "@/lib/timed-storyboard";
import { shootAgreed } from "@/services/director/tools/video-page";
import { prepareScreenplayStoryboard } from "@/services/screenplay/storyboard";
import {
  importWritingScript,
  readWritingWorkspace,
} from "@/services/screenplay/store";
import { latest, save } from "@/services/storyboard/versions";
import { readVideoBoardWorkspace } from "@/services/video-board-store";
import { videoPage } from "@/services/video-page";

const model = vi.hoisted(() => vi.fn());
const vision = vi.hoisted(() => vi.fn());
vi.mock("@/services/ai/vision-chat", async (original) => ({
  ...(await original<typeof import("@/services/ai/vision-chat")>()),
  visionChat: vision,
}));
vi.mock("@/services/assets/derived-media", async (original) => ({
  ...(await original<typeof import("@/services/assets/derived-media")>()),
  privateDerivedFilePath: async () => ({ file: clipFile, size: 1 }),
}));
const clipFile = join(tmpdir(), `take-${randomUUID()}.mp4`);
beforeAll(() => {
  execFileSync(
    "ffmpeg",
    `-v error -f lavfi -i testsrc=size=90x160:rate=10:duration=2 -pix_fmt yuv420p -y ${clipFile}`.split(
      " "
    )
  );
});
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
  getUserVideoConfig: async () => ({
    configId: "video",
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "muse-video",
    protocol: "muse2api",
  }),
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
  const judge = async () => {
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
  };
  await judge();
  return { userId, target: { workspaceId, episode: 1 }, judge };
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

it("在对话里拍视频：查缺图、换衣服、去掉一样、改秒数，报价同意后才提交一次", async () => {
  const { userId, target, judge } = await setup();
  const { workspaceId } = target;
  const run = (
    name: string,
    input: Record<string, unknown> = {},
    page?: { episode?: number; clip?: number }
  ) =>
    runPageAction(
      { userId, workspaceId, message: "", page },
      { name, input },
      true
    );
  await expect(run("check_video")).rejects.toThrow("还没拆分镜");

  const draft = await readWritingWorkspace(userId, workspaceId);
  const { revisionId } = draft.artifacts.find(({ kind }) => kind === "script")!;
  await prepareScreenplayStoryboard(
    userId,
    workspaceId,
    draft.units[0].key,
    revisionId!
  );
  const scope = `standalone:script-${revisionId}`;
  const document = timedDocumentSchema.parse(
    (await latest(userId, scope))!.document
  );
  await save(userId, scope, 1, {
    ...document,
    boards: [
      buildTimedEpisode(
        storyboardSource(document).episodes[0],
        document.options
      ),
    ],
  });
  const progress = await run("check_video");
  expect(progress.text).toContain("拍好 0 段");
  expect(progress.text).toContain("“母亲”");
  const projectId = (await videoPage(userId)).works[0].episodes[0].board!
    .projectId;
  const cards = async () =>
    (await readVideoBoardWorkspace(userId, projectId)).document.cards;
  const refs = async () =>
    (await cards())[0].references
      .filter(({ type }) => type === "image")
      .map(({ name, purpose }) => `${name}:${purpose}`);

  // 图做好以后，再加一身雨衣。
  await judge();
  const quote = await quoteEpisodeImages(userId, target);
  await makeEpisodeImages(userId, target, {
    token: quote.token,
    operationId: randomUUID(),
  });
  const { assets } = await readEpisodeAssets(userId, target);
  for (const asset of assets) {
    await finish(userId, asset.id);
    await run("choose_asset_image", { name: asset.name });
  }
  await run("add_asset_look", {
    name: "母亲",
    kind: "outfit",
    look: "深蓝雨衣",
  });
  const snap = async () =>
    (await readEpisodeAssets(userId, target)).assets.find(
      ({ name }) => name === "母亲"
    )!;
  const mother = await snap();
  const look = (await snap()).revision.variants.find(
    ({ role }) => role !== "base"
  )!;
  const lookQuote = await quoteAssetImage(userId, mother.id, look.id);
  await makeAssetImage(userId, mother.id, {
    variantId: look.id,
    token: lookQuote.token,
    operationId: randomUUID(),
  });
  const rain = await finish(userId, mother.id);
  await adoptAssetImage(userId, await snap(), rain.id, "用这张");

  expect(
    (await run("use_clip_asset", { clip: 1, name: "母亲", look: "婚纱" })).text
  ).toContain("深蓝雨衣");
  const swapped = await run(
    "use_clip_asset",
    { name: "母亲", look: "雨衣" },
    { episode: 1, clip: 1 }
  );
  expect(swapped.text).toContain("深蓝雨衣");
  expect(await refs()).toContain("母亲:深蓝雨衣");
  await run("drop_clip_asset", { clip: 1, name: "儿子" });
  expect((await refs()).join()).not.toContain("儿子");
  expect((await cards())[0].unusedAssets).toEqual([
    { kind: "character", name: "儿子" },
  ]);
  // 去掉的不会在下一次打开时又被补回来。
  await run("clip_settings", { every: true, seconds: 8, takes: 1 });
  expect((await refs()).join()).not.toContain("儿子");
  expect((await cards()).every(({ duration }) => duration === 8)).toBe(true);

  // 站位和镜头也在对话里改，改的就是导演台里那一份。
  const placed = await run("stage_clip", {
    clip: 1,
    shot: 1,
    who: "母亲",
    move: "closer",
    face: "镜头",
  });
  expect(placed.text).toContain("母亲");
  expect(placed.suggestions![0]).toMatchObject({
    href: expect.stringContaining("tool=stage"),
  });
  const filmed = await run("stage_camera", {
    clip: 1,
    shot: 1,
    subject: "母亲",
    size: "近景",
    move: "push",
  });
  expect(filmed.suggestions![0]).toMatchObject({
    href: expect.stringContaining("tool=shoot"),
  });
  const [set] = await cards();
  expect(set.stage!.shots[0].move).toBe("push");
  expect(set.direction!.shots[0].size).toContain("近景");
  await expect(
    run("stage_clip", { clip: 1, shot: 1, who: "没有这个人", move: "left" })
  ).rejects.toThrow("没有这个人");
  await expect(run("stage_camera", { clip: 1 })).rejects.toThrow("怎么改");

  // 一句话搭场景：第一次格式不对会再问一次，做不到的说出来。
  const wealth = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits;
  const coins = await wealth();
  model.mockResolvedValueOnce("好的，我来摆").mockResolvedValueOnce(
    JSON.stringify({
      props: [{ do: "add", name: "桌子", shape: "table", x: "center" }],
      people: [{ do: "place", who: "母亲", x: "left", pose: "sit", on: null }],
      cameras: [],
      missing: ["灯光暗一点"],
    })
  );
  const scene = await run("stage_scene", {
    clip: 1,
    words: "桌子在中间，母亲坐左边，灯光暗一点",
  });
  expect(scene.text).toContain("摆好了");
  expect(scene.text).toContain("没做到的：灯光暗一点");
  const [built] = await cards();
  expect(built.stage!.props.map(({ name }) => name)).toEqual(
    expect.arrayContaining(["桌子", "椅子"])
  );
  model.mockResolvedValue("听不懂");
  await expect(run("stage_scene", { clip: 1, words: "随便" })).rejects.toThrow(
    "什么都没改"
  );
  model.mockReset();

  // 开拍前检查衔接，再改好。
  const clean = await run("check_cuts", {});
  expect(clean.undone).toBeUndefined();
  expect(clean.text).toMatch(/没查出|接不上/u);
  const mended = await run("fix_cuts", {});
  expect(mended.text).toMatch(/不用改|改好了|要你来定/u);
  expect(await wealth()).toBe(coins);

  const before = (
    await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  ).credits;
  const offer = await run("shoot_clips", { clips: [1] });
  expect(offer.text).toContain("还没有提交");
  const agree = offer.suggestions!.find(({ label }) =>
    label.startsWith("同意")
  ) as { label: string; message: string };
  const credits = Number(/花 (\d+) 积分/u.exec(agree.label)![1]);
  expect(agree.message).toBe(shootConsent(1, [1], credits));
  const balance = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits;
  expect(await balance()).toBe(before);

  const context = { userId, workspaceId, message: agree.message };
  const lower = await shootAgreed(
    context,
    { credits: credits - 1, episode: 1, clips: [1] },
    randomUUID()
  );
  expect(lower.text).toContain("价钱变了");
  expect(await balance()).toBe(before);
  const operationId = randomUUID();
  const conversation = { thread: "t", sessionId: "s", runId: "r" };
  const started = await shootAgreed(
    { ...context, conversation },
    { credits, episode: 1, clips: [1] },
    operationId
  );
  expect(started.text).toContain("开拍了");
  expect(started.text).toContain("拍好我会看一遍");
  expect(await balance()).toBe(before - credits);
  const again = await shootAgreed(
    context,
    { credits, episode: 1, clips: [1] },
    randomUUID()
  );
  expect(again.text).toContain("没有重复提交");
  expect(await balance()).toBe(before - credits);

  // 拍完、检查完以后，导演自己看一遍，回到对话里说一次。
  const reports = () =>
    prisma.generationTask.findMany({
      where: {
        AND: [
          { input: { path: ["kind"], equals: REPORT_KIND } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
    });
  await deliverTakes();
  expect(await reports()).toHaveLength(0);
  const [take] = await prisma.$queryRaw<{ id: string }[]>`
    UPDATE "VideoBoardCandidate" c SET status='COMPLETED',"outputKey"='take.mp4',"contentHash"='hash',"mimeType"='video/mp4',duration=8
    FROM "VideoBoardGeneration" g WHERE g.id=c."groupId" AND g."projectId"=${projectId} RETURNING c.id`;
  // 还没自动检查完，再等等。
  await deliverTakes();
  expect(await reports()).toHaveLength(0);
  const report = { duration: 2, issues: [], metrics: {} };
  await prisma.$executeRaw`INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status,report)
    VALUES (${randomUUID()},${userId},${projectId},'candidate',${take.id},${randomUUID()},'input','hash','completed',${JSON.stringify(report)}::jsonb)`;
  vision.mockResolvedValue(
    JSON.stringify({
      verdict: "rewrite",
      good: "光线好看",
      problem: "碗没端起来",
      atMs: 900,
      change: "把端碗改成先端起碗再转身",
    })
  );
  await deliverTakes();
  await deliverTakes();
  const [said, ...more] = await reports();
  expect(more).toHaveLength(0);
  expect(said.input).toMatchObject({ thread: "t", sessionId: "s" });
  const { runId, receipt } = said.output as unknown as {
    runId: string;
    receipt: CreationReceipt;
  };
  expect(runId).toBe("r");
  expect(receipt.text).toContain("碗没端起来");
  expect(receipt.text).toContain(`一共 ${credits} 积分，还没有提交`);
  const notes = receipt.suggestions![0] as { message: string };
  expect(readReviewRequest(notes.message)).toEqual({
    apply: true,
    episode: 1,
    clips: [1],
  });
  // 同一条只看一次。
  const looks = vision.mock.calls.length;
  expect((await run("review_clips", { clips: [1] })).text).toContain(
    "碗没端起来"
  );
  expect(vision).toHaveBeenCalledTimes(looks);

  // 按建议改好文字再报价，不扣积分；再点一次不重复改。
  const wrote = (await cards())[0].prompt;
  const rewrite = (from: string, to: string) => {
    model.mockImplementationOnce(async ([, { content }]) =>
      JSON.parse(content).拍摄说明.replace(from, to)
    );
    model.mockResolvedValueOnce('{"done":true,"problem":null}');
  };
  const [line] = clipText(wrote)
    .text.split("\n")
    .filter((text) => /[一-龥]{4}$/u.test(text.replace(/。$/u, "")))
    .slice(-1);
  rewrite(line, `${line}先端起碗再转身。`);
  const applied = await run("apply_review", { clips: [1] });
  expect(applied.text).toContain("按建议改好了");
  expect(applied.text).toContain("还没有提交");
  expect((await cards())[0].prompt).toContain("先端起碗再转身");
  const calls = model.mock.calls.length;
  expect((await run("apply_review", { clips: [1] })).text).toContain(
    "已经改过"
  );
  expect(model).toHaveBeenCalledTimes(calls);

  // 一句话做几件事：改文字、改秒数、报价，报价只算刚改的那一段。
  rewrite("先端起碗再转身", "先放下碗再转身");
  const chain = await runPageActions(
    { userId, workspaceId, message: "" },
    [
      {
        name: "edit_clip_text",
        input: { episode: 1, clip: 1, change: "改成先放下碗再转身" },
        say: "第一段改成先放下碗再转身",
      },
      { name: "clip_settings", input: { seconds: 6 }, say: "拍 6 秒" },
      { name: "shoot_clips", input: {}, say: "报个价" },
    ],
    true
  );
  expect(chain.text).toContain("3 步都做好了");
  expect(chain.text).toContain("拍 1 段");
  expect((await cards())[0].duration).toBe(6);
  // 停在做不成的那一步，前面的留着，后面的不做。
  const halted = await runPageActions(
    { userId, workspaceId, message: "" },
    [
      { name: "clip_settings", input: { clip: 1, seconds: 7 }, say: "拍 7 秒" },
      {
        name: "use_clip_asset",
        input: { clip: 1, name: "母亲", look: "婚纱" },
        say: "让母亲穿婚纱",
      },
      { name: "shoot_clips", input: {}, say: "报个价" },
    ],
    true
  );
  expect(halted.text).toContain("停在第 2 步");
  expect(halted.suggestions!.at(-1)).toMatchObject({
    message: "接着做：让母亲穿婚纱；报个价",
  });
  expect((await cards())[0].duration).toBe(7);
  expect(await balance()).toBe(before - credits);

  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" c SET status='FAILED',charged=false FROM "VideoBoardGeneration" g WHERE g.id=c."groupId" AND g."projectId"=${projectId}`;
  expect((await run("use_takes")).text).toContain("都已经放进剪辑");
  expect(
    (await run("open_video_tool", { clip: 1, tool: "voices" })).suggestions
  ).toEqual([{ label: "打开", href: expect.stringContaining("tool=voices") }]);
});
