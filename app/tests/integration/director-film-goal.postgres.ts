import { MUSE_ACCOUNT_UNAVAILABLE } from "@/lib/muse2api-settings";
import { resumeMaking, switchAccount } from "@/lib/goal-approval";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { approvalMessage, stopSpending } from "@/lib/goal-approval";
import { readEpisodeSource } from "@/services/assets/episode-source";
import { runOneEpisodeList } from "@/services/assets/episode-worker";
import { runOneAssetJob } from "@/services/assets/worker";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  timedDirectorOptionsSchema,
  timedDocumentSchema,
} from "@/lib/timed-storyboard";
import { currentStoryboard } from "@/services/assets/episode-source";
import { episodeList, judgeEpisode } from "@/services/assets/episode-list";
import { queueAssetMainImage } from "@/services/assets/generation";
import {
  createAsset,
  readAsset,
  reviewAssetMedia,
  selectAssetMedia,
} from "@/services/assets/store";
import { openEpisodeWorkbench } from "@/services/episode-workbench";
import { exportProjectVideo } from "@/services/project-video-export";
import { prepareScreenplayStoryboard } from "@/services/screenplay/storyboard";
import { buildWritingGenerationContext } from "@/services/screenplay/store";
import { startDirection } from "@/services/storyboard/page-direction";
import { latest, save } from "@/services/storyboard/versions";
import { adoptVideoBoardResult } from "@/services/video-board-adoption";
import { directEpisodeVideo } from "@/services/creation-episode-video";
import { startGoal } from "@/services/director/goal";
import { episodeProgress } from "@/services/director/episode-next";
import { readWritingWorkspace } from "@/services/screenplay/store";
import { readOpening, submitFilm } from "@/services/director/tools/film";
import { runOneDirectorStep } from "@/services/director-run";
import { readDirectorRuns } from "@/services/director-run-store";
import { readVideoBoardWorkspace } from "@/services/video-board-store";
import {
  runOneVideoBoardGeneration,
  submitVideoBoardGeneration,
} from "@/services/video-board-generation";
import { runOneQualityReview } from "@/services/video-quality";
import { directScene, project } from "./director-goal-fixture";

const chat = vi.hoisted(() => vi.fn());
const judge = vi.hoisted(() => vi.fn());
const picture = vi.hoisted(() => vi.fn());
const film = vi.hoisted(() => vi.fn());
const watch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "test", configId: "test" }),
  getUserImageConfig: async () => ({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "gpt-image-2",
    protocol: "openai",
  }),
  getUserVideoConfig: async () => ({
    model: "minimax-h3",
    protocol: "minimax2api",
    baseUrl: "https://model.invalid",
    apiKey: "mock",
    configId: "video",
  }),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: chat,
}));
vi.mock("@/services/director/turn-goal", async (original) => ({
  ...(await original<typeof import("@/services/director/turn-goal")>()),
  judgeTurnGoal: judge,
}));
vi.mock("@/lib/url-guard", async (original) => ({
  ...(await original<typeof import("@/lib/url-guard")>()),
  safeFetch: picture,
}));
vi.mock("@/services/director-audit", async (original) => ({
  ...(await original<typeof import("@/services/director-audit")>()),
  reviewCandidate: watch,
}));
vi.mock("@/services/assets/shot-video", async (original) => ({
  ...(await original<typeof import("@/services/assets/shot-video")>()),
  generatePrivateShotVideo: film,
}));

let root: string, png: Buffer, clip: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "film-goal-"));
  for (const [key, value] of Object.entries({
    SCREENPLAY_WRITING_ENABLED: "true",
    UNIFIED_ASSETS_ENABLED: "true",
    ASSET_PRIVATE_MEDIA_DIR: root,
    LOCAL_STORAGE_DIR: path.join(root, "public"),
  }))
    vi.stubEnv(key, value);
  png = await sharp({
    create: { width: 1536, height: 1024, channels: 3, background: "gray" },
  })
    .png()
    .toBuffer();
  clip = path.join(root, "clip.mp4");
  // 模拟通道返回真实可解码的短片，后面的审片和合成都走真实代码。
  await promisify(execFile)("ffmpeg", [
    ..."-v error -f lavfi -i testsrc=size=360x640:rate=24:duration=4 -f lavfi -i sine=frequency=440:duration=4".split(
      " "
    ),
    ..."-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -y".split(" "),
    clip,
  ]);
});
beforeEach(async () => {
  for (const mock of [chat, judge, picture, film, watch]) mock.mockReset();
  watch.mockResolvedValue({ status: "not_run", note: "模拟通道不看片" });
  picture.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({ data: [{ b64_json: png.toString("base64") }] }),
        { headers: { "content-type": "application/json" } }
      )
  );
  film.mockImplementation(async (input: { userId: string }) => ({
    media: await savePrivateDerivedFile(input.userId, clip, "video/mp4"),
    duration: 4,
  }));
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'goal'`;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
  await prisma.$disconnect();
});

/** 每段至少 5 秒，并带上拍摄前要核对的人物站位和光线。 */
async function filmedScene(messages: { content: string }[]) {
  const reply = JSON.parse(await directScene(messages));
  const name = reply.scenes[0].id.endsWith("-1") ? "钟表店" : "旧巷";
  const state = {
    locationId: name,
    continuityGroupId: reply.scenes[0].id,
    light: "夜间侧光",
    background: name,
    // 旧表只跟踪状态，不建档案。
    props: [
      {
        name: "旧表",
        holder: "小雪",
        hand: "right",
        position: "胸前",
        state: "停走",
      },
    ],
    characters: [
      {
        name: "小雪",
        characterId: "小雪",
        anchorId: "door",
        leftHand: "空手",
        rightHand: "旧表",
        position: "门右",
        screenSide: "right",
        pose: "站立",
        facing: "向左",
        gaze: "旧表",
      },
    ],
  };
  for (const shot of reply.scenes[0].shots) {
    shot.stateBefore = shot.stateAfter = state;
    Object.assign(shot.direction, {
      performanceMs: 5500,
      lens: "50mm",
      composition: "右前景",
    });
  }
  return JSON.stringify(reply);
}

/** 两场戏的一集，分镜和资产清单已经就绪，停在第一次报价。 */
async function ready(
  way: "goal" | "page" = "goal",
  directed: (messages: { content: string }[]) => Promise<string> = filmedScene,
  episodes = 1
) {
  const p = await project(
    episodes,
    true,
    (i) =>
      `第${i}集\n${i}-1 内 夜 钟表店\n人物：小雪\n△小雪拿起旧表。\n小雪：我再修一回。\n${i}-2 外 夜 旧巷\n人物：小雪\n△小雪把旧表贴在耳边。\n小雪：它还在走。`
  );
  const { userId } = p;
  await prisma.user.update({ where: { id: userId }, data: { credits: 1000 } });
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
  chat.mockImplementation(directed);
  if (way === "goal") {
    await startGoal(
      userId,
      await p.run(),
      { thread: p.thread },
      { through: "film" }
    );
    for (let i = 0; i <= episodes; i++) await p.tick();
  } else {
    // 剧本撰写页点“生成分镜”，再在时间分镜页点单集导演并保存。
    const [script] = p.scripts;
    await prepareScreenplayStoryboard(
      userId,
      p.workspaceId,
      script.unitKey,
      script.id
    );
    const scope = `standalone:script-${script.id}`;
    const row = (await latest(userId, scope))!;
    const document = timedDocumentSchema.parse(row.document);
    const { run } = await startDirection(userId, scope, {
      action: "direct",
      expectedVersion: row.version,
      episodeId: "1",
      settings: timedDirectorOptionsSchema.parse(document.options),
      configId: "test",
      modelId: "test",
    });
    const { board } = await run!();
    await save(userId, scope, row.version, { ...document, boards: [board] });
  }
  const listAssets = async (episode = 1) => {
    const basis = await readEpisodeSource(userId, p.workspaceId, episode);
    const shots = basis.shots.filter((s) => s.visible.includes("小雪"));
    chat.mockReset().mockResolvedValue(
      JSON.stringify({
        items: [
          {
            name: "小雪",
            kind: "character",
            method: "image",
            reason: "前后保持身份",
            appearances: [{ shot: shots[0].key, quote: "小雪" }],
          },
          ...["钟表店", "旧巷"].map((name) => ({
            name,
            kind: "location",
            method: "image",
            reason: "场景要前后一致",
            appearances: [
              {
                shot: basis.shots.find((s) => s.location?.includes(name))!.key,
                quote: name,
              },
            ],
          })),
        ],
      })
    );
    // 页面上由作者点“整理本集清单”，和后台走同一个判断入口。
    if (way === "page") await judgeEpisode(userId, basis);
    else if (episodes > 1) await runOneEpisodeList(userId);
    else while (await runOneEpisodeList(userId));
  };
  for (let i = 1; i <= episodes; i++) await listAssets(i);
  const balance = async () =>
    (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).credits;
  const last = async () => (await p.reports()).at(-1)!.receipt!;
  const say = async (message: string) => {
    const requestId = randomUUID();
    await submitCreationTurn(userId, { thread: p.thread, requestId, message });
    const turn = async () =>
      (await readCreationConversation(userId, p.thread)).turns.find(
        (t) => t.id === requestId
      );
    await expect
      .poll(async () => (await turn())?.status, { timeout: 8000 })
      .toMatch(/ready|failed/u);
    return (await turn())!.receipt!;
  };
  /** 点最新一份报价的第几个按钮。 */
  const pick = async (index = 0) => {
    const options = (await last()).suggestions!.flatMap((s) =>
      "message" in s ? [s.message] : []
    );
    return say(options[index]);
  };
  const draw = async () => {
    while (await runOneAssetJob(userId));
  };
  const deliveries = () =>
    prisma.$queryRaw<
      { id: string; projectId: string; full: boolean }[]
    >`SELECT id,"projectId",(plan->>'fullEpisode')::boolean "full" FROM "DirectorRun" WHERE "userId"=${userId} AND context->>'kind'='episode-delivery-v1' ORDER BY "createdAt"`;
  const wake = async (id: string) => {
    await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'wakeAt' WHERE id=${id}`;
    await runOneDirectorStep(id);
    return (await readDirectorRuns(userId, [id]))[0];
  };
  const record = async (projectId: string) => {
    while (await runOneVideoBoardGeneration({ projectId }));
    await runOneQualityReview();
    while (await runOneQualityReview(projectId));
  };
  /** 作者在画板逐段确认。逐镜核对表单另有测试，这里只写结论。 */
  const approve = async (projectId: string) => {
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET decision='{"approved":true}'::jsonb WHERE "projectId"=${projectId} AND decision IS NULL AND status='completed'`;
  };
  return {
    ...p,
    balance,
    last,
    say,
    draw,
    deliveries,
    wake,
    record,
    approve,
    listAssets,
    pick,
  };
}

const unpause = () =>
  prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=checkpoint-'wakeAt'`;
/** 只让后台自己跑，不替作者做任何操作，直到目标结束或停下来问。 */
async function autopilot(p: Awaited<ReturnType<typeof ready>>, rounds = 60) {
  for (let i = 0; i < rounds && (await p.checkpoint())?.goal; i++) {
    await p.tick();
    await p.draw();
    for (const { projectId } of await p.deliveries()) await p.record(projectId);
    for (const { id } of await p.deliveries()) {
      await unpause();
      const run = (await readDirectorRuns(p.userId, [id]))[0];
      if (run.active) await p.wake(id);
      if (run.status === "export") await new Promise((r) => setTimeout(r, 500));
    }
  }
}
const texts = async (p: Awaited<ReturnType<typeof ready>>) =>
  (await p.reports()).map((r) => r.receipt!.text);

it("F-60 分镜做完没有参考图，点核对参考图直接建档报价，同意后出图并把图给作者看", async () => {
  const p = await ready("page");
  const start = await p.balance();
  const notice = async () =>
    (await readCreationConversation(p.userId, p.thread)).writingNotice!;
  const step = async () => {
    const n = await notice();
    return n.production ?? n;
  };
  expect((await step()).title).toBe("第 1 集分镜已完成，下一步是参考图");
  judge.mockResolvedValueOnce({
    mode: "execute",
    scope: "other",
    doneWhen: "核对参考图并报价",
  });
  chat.mockResolvedValue(
    JSON.stringify({ intent: "video", episode: 1, confidence: 1 })
  );
  const asked = await p.say("核对第 1 集参考图并核价");
  expect(asked.text).toContain("还没有参考图，我来准备");
  expect(asked.text).not.toContain("请先在创作 Agent");
  await p.tick();
  await p.tick();
  const quote = await p.last();
  expect(quote.text).toContain("第 1 集报价");
  expect(quote.text).toContain("共 3 张");
  expect(quote.text).not.toContain("拍摄：");
  expect((await step()).title).toBe("等你确认第 1 集的花费");
  expect(await p.balance()).toBe(start);
  expect((await p.pick()).text).toContain("已批准第 1 集");
  await p.tick();
  await p.draw();
  await p.tick();
  const done = await p.last();
  expect(done.text).toContain("参考图已备齐，共 3 张");
  expect(done.episodeImages).toHaveLength(3);
  const spent = start - (await p.balance());
  expect(spent).toBeGreaterThan(0);
  expect((await p.checkpoint())?.goal).toBeUndefined();
  expect((await step()).title).toBe("第 1 集参考图已备齐");

  // 图有了以后，同一个按钮进入核图和核价，不回到原处。
  const check = await directEpisodeVideo(
    p.userId,
    await p.run(),
    { command: "video", episode: 1, previewOnly: true },
    randomUUID()
  );
  expect(check.episodeImages).toHaveLength(3);
  expect(check.pending?.episodeAssetHash).toBeTruthy();
  expect(await p.pick()).toMatchObject({
    text: expect.stringContaining("一路做到成片"),
  });
  expect((await p.checkpoint())?.goal).toMatchObject({ through: "film" });
  expect(start - (await p.balance())).toBe(spent);
  expect(film).not.toHaveBeenCalled();
}, 120_000);

it("F-34 到 F-36、F-46、F-47 不设开关，只回一句“同意”，从剧本一路做到成片", async () => {
  const p = await ready();
  const before = await p.balance();
  const offer = await p.last();
  expect(offer.text).toContain("是否同意");
  expect(offer.text).toContain("估算");
  expect(await p.paid()).toBe(0);
  // 没回答时分镜已经照常拆好。
  expect(await p.boards()).not.toHaveLength(0);
  const limit = Number(/建议上限 (\d+)/u.exec(offer.text)![1]);
  // F-35 金额或阶段不对的原话不算同意。
  for (const wrong of [
    approvalMessage(1, "all", limit + 1),
    approvalMessage(1, "images", limit),
  ])
    expect((await p.say(wrong)).text).toContain("没有批准");
  await p.tick();
  expect(await p.paid()).toBe(0);
  expect((await p.say("同意")).text).toContain(`总上限 ${limit} 积分`);
  expect(judge).not.toHaveBeenCalled();
  const asked = (await p.reports()).length;

  await autopilot(p);
  expect((await p.checkpoint())?.goal, (await p.last()).text).toBeUndefined();
  const said = (await texts(p)).slice(asked);
  // 中间一句都不问，只交片和收尾。
  expect(said, said.join("\n---\n")).toHaveLength(2);
  expect(said[0]).toContain("第 1 集成片做好了");
  expect(said[0]).toContain("含 AI 生成内容");
  expect(said[1]).toContain("已做成成片");
  expect(picture).toHaveBeenCalledTimes(3);
  expect(film).toHaveBeenCalledTimes(2);
  const [, full] = await p.deliveries();
  const [done] = await readDirectorRuns(p.userId, [full.id]);
  expect(done.film?.hash).toBeTruthy();
  expect(await readOpening(p.userId, full.projectId)).toMatchObject({
    edition: "plain",
  });
  const decisions = await prisma.$queryRaw<
    { decision: Record<string, unknown> }[]
  >`SELECT decision FROM "VideoQualityReview" WHERE "projectId"=${full.projectId}`;
  expect(decisions).toHaveLength(2);
  for (const { decision } of decisions) {
    expect(decision).toMatchObject({ approved: true, by: "director" });
    expect(decision.note).toContain("作者未逐段查看");
    expect(decision).not.toHaveProperty("reviewerId");
  }
  const spent = before - (await p.balance());
  expect(spent).toBeGreaterThan(0);
  expect(spent).toBeLessThanOrEqual(limit);
}, 240_000);

it("F-48 样片有明显问题时自动重拍一次，沿用重拍的一版，仍有疑点的交片时列出", async () => {
  const p = await ready();
  const before = await p.balance();
  await p.say("同意");
  watch.mockResolvedValue({
    status: "failed",
    note: "人物左手多了一块表",
    atMs: 0,
  });
  await autopilot(p);
  const all = await texts(p);
  expect(film, all.join("\n---\n")).toHaveBeenCalledTimes(4);
  const handed = all.find((t) => t.includes("成片做好了"))!;
  expect(handed).toContain("重拍后仍有疑点");
  expect(handed).toContain("人物左手多了一块表");
  const limit = (await p.reports())[0].receipt!.text;
  expect(before - (await p.balance())).toBeLessThanOrEqual(
    Number(/建议上限 (\d+)/u.exec(limit)![1])
  );
}, 240_000);

it("F-49 生成失败退款后自动重试一次，再失败停下，回复接着做可以再试", async () => {
  const p = await ready();
  await p.say("同意");
  const before = await p.balance();
  for (let i = 0; i < 2; i++)
    film.mockRejectedValueOnce(Error("视频通道 HTTP 400"));
  await autopilot(p, 10);
  const stop = await p.last();
  expect(stop.text).toContain("生成失败");
  expect(film).toHaveBeenCalledTimes(2);
  expect(stop.suggestions?.map((x) => x.label)).toContain("接着做");
  // 两次失败都已退款，只花了出图的钱。
  const images = before - (await p.balance());
  expect((await p.say("从停下的地方接着做")).text).toContain("接着做");
  await autopilot(p);
  expect((await p.last()).text).toContain("已做成成片");
  expect(film).toHaveBeenCalledTimes(4);
  expect(before - (await p.balance())).toBeGreaterThan(images);
}, 240_000);

it("F-65 固定的 Muse 账号不可用时不自动重试也不换号，作者点了才换", async () => {
  const p = await ready();
  await p.say("同意");
  const blocked = () =>
    film.mockRejectedValueOnce(
      Error("Muse 视频任务已结束（failed）。" + MUSE_ACCOUNT_UNAVAILABLE)
    );
  blocked();
  await autopilot(p, 10);
  const stop = await p.last();
  expect(stop.text).toContain(MUSE_ACCOUNT_UNAVAILABLE);
  expect(stop.suggestions?.map((x) => x.label)).toContain("换账号继续");
  expect(film).toHaveBeenCalledTimes(1);
  // 只说接着做，仍用原账号再试一次。
  blocked();
  await p.say(resumeMaking);
  await autopilot(p, 10);
  expect(film).toHaveBeenCalledTimes(2);
  expect(film.mock.calls[1][0].allowAccountSwitch).toBe(false);
  expect((await p.say(switchAccount)).text).toContain("换一个 Muse 账号");
  await autopilot(p);
  expect(film.mock.calls[2][0].allowAccountSwitch).toBe(true);
  // 换号只用于失败的那一段，后面的片段由网关沿用新绑定。
  expect(film.mock.calls[3][0].allowAccountSwitch).toBe(false);
  expect((await p.last()).text).toContain("已做成成片");
}, 240_000);

it("F-50 不同意就不扣积分，只做到分镜", async () => {
  const p = await ready();
  expect((await p.say("不同意")).text).toContain("不扣积分");
  for (let i = 0; i < 3; i++) await p.tick();
  expect((await p.last()).text).toContain("已经从剧本做到分镜");
  expect(await p.paid()).toBe(0);
}, 60_000);

it("F-51 两集只同意一次，都做到成片", async () => {
  const p = await ready("goal", filmedScene, 2);
  await p.say("好的，同意自动扣积分");
  const asked = (await p.reports()).length;
  await autopilot(p, 120);
  const said = (await texts(p)).slice(asked);
  expect(said, said.join("\n---\n")).toHaveLength(3);
  expect(said[0]).toContain("第 1 集成片做好了");
  expect(said[1]).toContain("第 2 集成片做好了");
  expect(said[2]).toContain("共 2 集都已做成成片");
}, 300_000);

async function askedEachStep() {
  const p = await ready();
  // 换成“每步都问”后，按阶段重新报价。
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=jsonb_set(checkpoint,'{mode}','"ask"') WHERE "userId"=${p.userId}`;
  await p.tick();
  expect((await p.last()).text).toContain("共 3 张");
  expect((await p.last()).text).not.toContain("拍摄：");
  expect((await p.pick()).text).toContain("已批准第 1 集");
  await p.tick();
  await p.draw();
  await p.tick();
  const refs = await p.last();
  expect(refs.episodeImages, refs.text).toHaveLength(3);
  expect(
    await prisma.libraryAssetReview.count({ where: { userId: p.userId } })
  ).toBe(0);
  expect((await p.pick()).text).toContain("已确认第 1 集参考图");
  await p.tick();
  const [review] = await prisma.libraryAssetReview.findMany({
    where: { userId: p.userId },
  });
  expect(review.note).toContain("作者在创作 Agent 确认");
  expect((await p.last()).text).toContain("先拍最难的一场");
  expect(await p.deliveries()).toEqual([]);
  return p;
}
it("F-37 每步都问时，出图、参考图、试拍分别批准，叫停后不再提交", async () => {
  const p = await askedEachStep();
  const balance = await p.balance();
  expect((await p.say(stopSpending)).text).toContain("已停下");
  await p.tick();
  expect(await p.deliveries()).toEqual([]);
  expect(await p.balance()).toBe(balance);
  expect((await p.checkpoint())?.goal).toBeUndefined();
}, 60_000);

it("F-41 每步都问时，样片、候选、片头和成片都等作者处理，每件只提醒一次", async () => {
  const p = await askedEachStep();
  await p.pick();
  await p.tick();
  const [sample] = await p.deliveries();
  await p.record(sample.projectId);
  expect((await p.wake(sample.id)).status).toBe("review");
  await p.tick();
  await p.tick();
  const waiting = (await p.reports()).filter((r) =>
    r.receipt?.text.includes("样片已拍好")
  );
  expect(waiting).toHaveLength(1);
  await p.approve(sample.projectId);
  expect((await p.wake(sample.id)).status).toBe("done");
  await p.tick();
  expect((await p.last()).text).toContain("其余片段拍摄");
  await p.pick();
  await p.tick();
  const [, full] = await p.deliveries();
  expect(full, JSON.stringify(await p.last())).toMatchObject({ full: true });
  await p.record(full.projectId);
  await p.approve(full.projectId);
  let state = await p.wake(full.id);
  for (let i = 0; i < 8 && state.status === "adopt"; i++)
    state = await p.wake(full.id);
  if (!state.openingProjectId) state = await p.wake(full.id);
  expect(state.openingProjectId, state.message).toBeTruthy();
  await p.tick();
  expect((await p.last()).text).toContain("片头");
  const { version } = await readOpening(p.userId, full.projectId);
  await submitFilm(p.userId, {
    action: "opening",
    projectId: full.projectId,
    version,
    opening: {
      title: "旧表",
      licenseNo: "京剧字 007",
      approvalNo: "",
      programNo: "X-01",
    },
    resume: { id: full.id, sequence: state.sequence },
  });
  await p.wake(full.id);
  await expect
    .poll(async () => (await p.wake(full.id)).film?.hash, {
      timeout: 90_000,
      interval: 1000,
    })
    .toBeTruthy();
  await p.tick();
  expect((await p.last()).text).toContain("请观看成片");
  const done = (await readDirectorRuns(p.userId, [full.id]))[0];
  await submitFilm(p.userId, {
    action: "decision",
    id: full.id,
    sequence: done.sequence,
    targetId: done.film!.id,
    hash: done.film!.hash,
    approve: true,
    acceptRisk: true,
  });
  await p.tick();
  expect((await p.last()).text).toContain("已做成成片");
  expect((await p.checkpoint())?.goal).toBeUndefined();
}, 240_000);

it("F-38 花费会超过上限时不提交，给出含已用金额的新报价", async () => {
  const p = await ready();
  await p.tick();
  await p.pick(1);
  await p.tick();
  await p.draw();
  // 出图后视频调价，剩余额度不够。
  await prisma.$executeRaw`UPDATE "DirectorRun" SET checkpoint=jsonb_set(checkpoint,ARRAY['goal','budget'],(SELECT jsonb_object_agg(key,3) FROM jsonb_each(checkpoint->'goal'->'budget'))) WHERE "userId"=${p.userId} AND checkpoint->'goal' ? 'budget'`;
  await p.tick();
  expect(await p.deliveries()).toEqual([]);
  expect((await p.last()).text).toContain("已用");
  await p.pick();
  await p.tick();
  expect(await p.deliveries()).toHaveLength(1);
}, 60_000);

it("F-39 失败的图只重做一次，再失败就停，已成功的图保留", async () => {
  const p = await ready();
  await p.tick();
  await p.pick();
  picture.mockImplementationOnce(
    async () => new Response("{}", { status: 400 })
  );
  await p.tick();
  await p.draw();
  expect(picture).toHaveBeenCalledTimes(3);
  picture.mockImplementation(async () => new Response("{}", { status: 400 }));
  await p.tick();
  await p.draw();
  expect(picture).toHaveBeenCalledTimes(4);
  await p.tick();
  expect((await p.last()).text).toContain("连续两次没有生成可用的图");
  expect((await p.checkpoint())?.goal).toBeUndefined();
  await p.tick();
  await p.draw();
  expect(picture).toHaveBeenCalledTimes(4);
  expect(
    await prisma.libraryAssetMedia.count({ where: { userId: p.userId } })
  ).toBe(2);
}, 60_000);

it("F-40 出图结果不明时不重试，指向资产回执", async () => {
  const p = await ready();
  await p.tick();
  await p.pick();
  await p.tick();
  picture.mockRejectedValueOnce(new Error("socket hang up"));
  await p.draw();
  const calls = picture.mock.calls.length;
  await p.tick();
  const stop = await p.last();
  expect(stop.text).toContain("结果没有返回");
  expect(stop.suggestions).toContainEqual({
    label: "去看出图结果",
    href: "/assets",
  });
  await p.tick();
  await p.draw();
  expect(picture).toHaveBeenCalledTimes(calls);
}, 60_000);

it("F-43 分镜没写持物手时自己补一次，原版保留，再继续试拍", async () => {
  const p = await ready("goal", async (messages) => {
    const reply = JSON.parse(await filmedScene(messages));
    for (const shot of reply.scenes[0].shots)
      for (const state of [shot.stateBefore, shot.stateAfter])
        for (const actor of state.characters) {
          delete actor.leftHand;
          delete actor.rightHand;
        }
    return JSON.stringify(reply);
  });
  const { length } = await p.boards();
  await p.tick();
  await p.pick();
  await p.tick();
  await p.draw();
  chat.mockReset().mockResolvedValue("{}");
  await p.tick();
  expect((await p.last()).text).toContain("我已按原稿补齐");
  expect(await p.boards()).toHaveLength(length + 1);
  await p.tick();
  await p.listAssets();
  await p.tick();
  expect(await p.deliveries(), JSON.stringify(await p.last())).toHaveLength(1);
}, 90_000);

it("F-42 出图后换手到页面自己拍，确认完由目标接着合成，走的是同一套画板、审片和合成", async () => {
  const p = await ready();
  await p.tick();
  await p.pick();
  await p.tick();
  await p.draw();
  // 作者先打开画板自己提交，没有经过 Agent。
  const run = await p.run();
  const offer = await directEpisodeVideo(
    p.userId,
    run,
    { command: "video", episode: 1 },
    randomUUID()
  );
  const quote = await directEpisodeVideo(
    p.userId,
    run,
    offer.pending!,
    randomUUID()
  );
  const { projectId } = quote.episodeBoard!;
  const board = await readVideoBoardWorkspace(p.userId, projectId);
  const before = await p.balance();
  await submitVideoBoardGeneration(p.userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: board.version,
    cardIds: board.document.cards.map((c) => c.id),
  });
  const paid = before - (await p.balance());
  // 两场各一段，页面手动拍和 Agent 给样片的报价单价一致。
  expect(paid).toBe(2 * Number(/最多 (\d+) 积分/u.exec(quote.text)![1]));
  await p.tick();
  expect(await p.deliveries()).toEqual([]);
  expect((await p.last()).text).toContain("沿用你在画板拍的片段");
  await p.record(projectId);
  await p.approve(projectId);
  await p.tick();
  // 同意过自动继续，没选过版本时按普通视频做片头，不再停下来问。
  expect(await readOpening(p.userId, projectId)).toMatchObject({
    edition: "plain",
  });
  await p.tick();
  const timeline = await prisma.videoEditTimeline.findUniqueOrThrow({
    where: { projectId },
  });
  expect((timeline.clips as unknown[]).length).toBe(
    board.document.cards.length
  );
  await expect
    .poll(
      async () =>
        (
          await prisma.generationTask.findFirst({
            where: { projectId, type: "EXPORT" },
          })
        )?.status,
      { timeout: 90_000, interval: 500 }
    )
    .toBe("COMPLETED");
  await p.tick();
  expect((await p.last()).text).toContain("已做成成片");
  expect(before - (await p.balance())).toBe(paid);

  // 自己在页面上做完的一集，Agent 也认（文档 F0.12）。
  const progress = async () =>
    (
      await episodeProgress(
        p.userId,
        await readWritingWorkspace(p.userId, run.writingWorkspaceId!)
      )
    )[0];
  expect(await progress()).toMatchObject({
    stage: "done",
    href: `/video-edit/${projectId}?view=film`,
    video: "/video-generation/" + projectId,
    film: { url: expect.any(String), changed: false },
  });
  await prisma.videoEditTimeline.update({
    where: { projectId },
    data: { version: { increment: 1 } },
  });
  expect((await progress()).film?.changed).toBe(true);
  // 还有片段没拍时导出的一份不算成片。
  await prisma.videoEditTimeline.update({
    where: { projectId },
    data: { clips: [] },
  });
  await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='FAILED' WHERE id=(
    SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
    WHERE g."projectId"=${projectId} LIMIT 1)`;
  expect(await progress()).toMatchObject({ stage: "shooting" });
}, 240_000);

it("一句“拍成片”就记下目标，没提成片的话不记", async () => {
  const p = await project(1);
  const ask = async (message: string) => {
    judge.mockResolvedValueOnce({
      mode: "execute",
      scope: "writing",
      through: "film",
      doneWhen: "做到成片",
    });
    const requestId = randomUUID();
    await submitCreationTurn(p.userId, {
      thread: p.thread,
      requestId,
      message,
    });
    const turn = async () =>
      (await readCreationConversation(p.userId, p.thread)).turns.find(
        (t) => t.id === requestId
      );
    await expect
      .poll(async () => (await turn())?.status, { timeout: 8000 })
      .toMatch(/ready|failed/u);
    return (await turn())!.receipt!.text;
  };
  expect(await ask("剧本可以了，一路做到成片")).toContain("同意前不扣积分");
  expect((await p.checkpoint())?.goal).toMatchObject({ through: "film" });
});

/** 一集做完后的样子，去掉各自的编号和时间。 */
async function outcome(
  p: Awaited<ReturnType<typeof ready>>,
  projectId: string
) {
  const { document } = await readVideoBoardWorkspace(p.userId, projectId);
  const timeline = await prisma.videoEditTimeline.findUniqueOrThrow({
    where: { projectId },
  });
  const [{ results }] = await prisma.$queryRaw<
    { results: number }[]
  >`SELECT count(*)::int results FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" r ON r."groupId"=g.id WHERE g."projectId"=${projectId}`;
  // 两部作品各有自己的档案编号，比较时换成名称。
  const names = await prisma.libraryAsset.findMany({
    where: { userId: p.userId },
    select: { id: true, name: true },
  });
  const plain = <T>(value: T): T =>
    JSON.parse(
      names.reduce(
        (text, { id, name }) => text.replaceAll(id, name),
        JSON.stringify(value)
      )
    );
  return plain({
    cards: document.cards.map((c) => ({
      title: c.title,
      prompt: c.prompt,
      duration: c.duration,
      aspectRatio: c.aspectRatio,
      references: c.references.map((r) => [r.name, r.purpose]),
      shots: c.direction?.shots.map(
        ({ referenceIds, continuityPlan, ...shot }) => ({
          ...shot,
          cast: continuityPlan?.cast.map((x) => x.name),
          references: referenceIds?.map(
            (id) => c.references.find((r) => r.id === id)?.name
          ),
        })
      ),
    })),
    clips: (timeline.clips as { start?: number; duration?: number }[]).map(
      (c) => [c.start, c.duration]
    ),
    results,
    spent: 1000 - (await p.balance()),
  });
}
const opening = {
  title: "旧表",
  licenseNo: "京剧字 007",
  approvalNo: "",
  programNo: "X-01",
};

it("F-42 同一部作品分别由 Agent 和页面从剧本做到合成，画板、候选、时间线和扣费一致", async () => {
  const agent = await ready();
  await agent.tick();
  await agent.pick();
  await agent.tick();
  await agent.draw();
  await agent.tick();
  const [sample] = await agent.deliveries();
  await agent.record(sample.projectId);
  await agent.approve(sample.projectId);
  await agent.wake(sample.id);
  await agent.wake(sample.id);
  await agent.tick();
  const [, full] = await agent.deliveries();
  await agent.record(full.projectId);
  await agent.approve(full.projectId);
  let state = await agent.wake(full.id);
  for (let i = 0; i < 9 && !state.openingProjectId; i++)
    state = await agent.wake(full.id);
  const byAgent = await outcome(agent, full.projectId);

  // 页面：逐个按钮，全程不经过对话和目标。
  const page = await ready("page");
  const { userId, workspaceId } = page;
  const [script] = page.scripts;
  const list = await episodeList(
    userId,
    await readEpisodeSource(userId, workspaceId, 1)
  );
  const run = await page.run();
  for (const item of list.items.filter((i) => i.method === "image")) {
    const { id } = await createAsset(userId, {
      kind: item.kind as "character",
      name: item.name,
      operationId: randomUUID(),
      definition: { description: item.reason },
      source: { kind: "manual", runId: run.id, workspaceId, episode: 1 },
    });
    await queueAssetMainImage(userId, id, {
      expectedVersion: (await readAsset(userId, id)).version,
      operationId: randomUUID(),
    });
  }
  await page.draw();
  for (const { id } of await prisma.libraryAsset.findMany({
    where: { userId },
  })) {
    const asset = await readAsset(userId, id);
    const [base] = asset.revision.variants;
    await selectAssetMedia(userId, id, {
      variantId: base.id,
      mediaId: base.media[0].id,
      expectedSelectionVersion: base.selectionVersion,
    });
    await reviewAssetMedia(userId, id, {
      mediaId: base.media[0].id,
      scope: { purpose: base.name },
      status: "approved",
      viewed: true,
      note: "页面确认",
    });
  }
  const current = (await currentStoryboard(
    prisma,
    userId,
    script.id,
    workspaceId,
    1,
    script.unitKey
  ))!;
  const { projectId } = await openEpisodeWorkbench(userId, current.row.scope, {
    expectedVersion: current.row.version,
    episodeId: "1",
  });
  const board = await readVideoBoardWorkspace(userId, projectId);
  await submitVideoBoardGeneration(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: board.version,
    cardIds: board.document.cards.map((c) => c.id),
  });
  await page.record(projectId);
  await page.approve(projectId);
  let version = 0;
  for (const card of board.document.cards) {
    const [chosen] = await prisma.$queryRaw<
      { id: string; reviewId: string }[]
    >`SELECT r.id, q.id "reviewId" FROM "VideoBoardCandidate" r JOIN "VideoBoardGeneration" g ON g.id=r."groupId" JOIN "VideoQualityReview" q ON q."targetId"=r.id WHERE g."projectId"=${projectId} AND g."cardId"=${card.id}`;
    const timeline = await adoptVideoBoardResult(userId, projectId, {
      operationId: randomUUID(),
      resultId: chosen.id,
      reviewId: chosen.reviewId,
      expectedTimelineVersion: version,
    });
    if ("conflict" in timeline) throw Error("时间线冲突");
    version = timeline.version;
  }
  const byPage = await outcome(page, projectId);
  expect(byPage).toEqual(byAgent);
  expect(byAgent.cards.flatMap((c) => c.references).length).toBeGreaterThan(2);
  expect(byAgent.clips).toHaveLength(2);
  expect(byAgent.results).toBe(2);
  expect(byAgent.spent).toBeGreaterThan(0);
  expect(await page.deliveries()).toEqual([]);

  // 片头和合成也是同一个入口。
  const { version: openingVersion } = await readOpening(userId, projectId);
  await submitFilm(userId, {
    action: "opening",
    projectId,
    version: openingVersion,
    opening,
  });
  const exported = await exportProjectVideo(
    userId,
    projectId,
    async () => ({ videoEditVersion: version, videoEditScope: "full" }),
    randomUUID()
  );
  expect(exported.status, await exported.clone().text()).toBeLessThan(300);
}, 240_000);

it("F-44 前一集录入过真实留存时，写下一集带上最近一次，写前一集不带", async () => {
  const p = await project(2);
  const { id } = await prisma.project.create({
    data: {
      title: "第1集",
      userId: p.userId,
      generationParams: {
        performanceReviews: [
          {
            id: "r",
            baseVersion: "v",
            biggestDrop: null,
            points: [
              { second: 0, percent: 100 },
              { second: 3, percent: 60 },
            ],
            createdAt: "2026-12-01",
            recommendation: "旧建议",
          },
          {
            id: "s",
            baseVersion: "v",
            points: [
              { second: 0, percent: 100 },
              { second: 3, percent: 60 },
            ],
            sharePercent: 1.5,
            createdAt: "2026-12-09",
            recommendation: "建议只改开场第一句",
            completedPercent: 21,
            biggestDrop: { from: 0, to: 3, loss: 40 },
          },
        ],
      },
    },
  });
  const receipt = JSON.stringify({ scriptRevisionId: p.scripts[0].id });
  await prisma.$executeRaw`INSERT INTO "VideoBoard" (id,"projectId","userId",version,document) VALUES (${id},${id},${p.userId},1,'{}'::jsonb)`;
  await prisma.$executeRaw`INSERT INTO "VideoBoardOperation" ("boardId","userId",action,"operationId","requestHash",receipt) VALUES (${id},${p.userId},'timed-import',${randomUUID()},'test',${receipt}::jsonb)`;
  const context = (unit: string) =>
    buildWritingGenerationContext(
      prisma,
      p.userId,
      p.workspaceId,
      "script",
      "script",
      unit
    );
  expect((await context("e2")).audienceFeedback).toEqual([
    {
      episode: 1,
      recommendation: "建议只改开场第一句",
      completedPercent: 21,
      sharePercent: 1.5,
      biggestDrop: { from: 0, to: 3, loss: 40 },
    },
  ]);
  expect((await context("e1")).audienceFeedback).toBeUndefined();
});

it("F-45 新的多集作品说“制作全剧”时交给目标逐集推进，不再另建连载任务", async () => {
  const p = await project(2);
  judge.mockResolvedValueOnce({
    mode: "execute",
    scope: "other",
    doneWhen: "全剧制作",
  });
  chat.mockResolvedValueOnce(
    JSON.stringify({ intent: "production", confidence: 1 })
  );
  const requestId = randomUUID();
  await submitCreationTurn(p.userId, {
    thread: p.thread,
    requestId,
    message: "开始制作全剧",
  });
  const turn = async () =>
    (await readCreationConversation(p.userId, p.thread)).turns.find(
      (t) => t.id === requestId
    );
  await expect
    .poll(async () => (await turn())?.status, { timeout: 8000 })
    .toMatch(/ready|failed/u);
  expect((await turn())!.receipt!.text).toContain("同意前不扣积分");
  expect((await p.checkpoint())?.goal).toMatchObject({ through: "film" });
  expect((await turn())!.receipt!.series).toBeUndefined();
});
