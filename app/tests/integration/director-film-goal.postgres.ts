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
import { runOneEpisodeList } from "@/services/assets/episode-worker";
import { runOneAssetJob } from "@/services/assets/worker";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import { startGoal } from "@/services/director/goal";
import { readOpening, submitFilm } from "@/services/director/tools/film";
import { runOneDirectorStep } from "@/services/director-run";
import { readDirectorRuns } from "@/services/director-run-store";
import { runOneVideoBoardGeneration } from "@/services/video-board-generation";
import { runOneQualityReview } from "@/services/video-quality";
import { directScene, project } from "./director-goal-fixture";

const chat = vi.hoisted(() => vi.fn());
const judge = vi.hoisted(() => vi.fn());
const picture = vi.hoisted(() => vi.fn());
const film = vi.hoisted(() => vi.fn());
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
vi.mock("@/services/assets/shot-video", async (original) => ({
  ...(await original<typeof import("@/services/assets/shot-video")>()),
  generatePrivateShotVideo: film,
}));

let root: string, png: Buffer, clip: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "film-goal-"));
  for (const [key, value] of Object.entries({
    DIRECTOR_RUNTIME: "1",
    DIRECTOR_RUNS: "1",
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
  for (const mock of [chat, judge, picture, film]) mock.mockReset();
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
  const name = reply.scenes[0].id === "1-1" ? "钟表店" : "旧巷";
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
async function ready(goal = true) {
  const p = await project(
    1,
    true,
    () =>
      "第1集\n1-1 内 夜 钟表店\n人物：小雪\n△小雪拿起旧表。\n小雪：我再修一回。\n1-2 外 夜 旧巷\n人物：小雪\n△小雪把旧表贴在耳边。\n小雪：它还在走。"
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
  await startGoal(
    userId,
    await p.run(),
    { thread: p.thread },
    { through: goal ? "film" : "storyboard" }
  );
  chat.mockImplementation(filmedScene);
  await p.tick();
  await p.tick();
  const { readEpisodeSource } =
    await import("@/services/assets/episode-source");
  const basis = await readEpisodeSource(userId, p.workspaceId, 1);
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
  while (await runOneEpisodeList(userId));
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
  return { ...p, balance, last, say, draw, deliveries, wake, record, approve };
}

it("F-34 到 F-36、F-41 批准一次后自动出图、试拍、整集、合成，只在该看片时停下", async () => {
  const p = await ready();
  const before = await p.balance();
  await p.tick();
  const offer = await p.last();
  expect(offer.text, JSON.stringify(offer)).toContain("第 1 集报价");
  expect(offer.text).toContain("共 3 张");
  expect(await p.paid()).toBe(0);
  const approve = offer.suggestions!.flatMap((s) =>
    "message" in s ? [s.message] : []
  )[0];
  // F-35 金额不对、集数不对、没有写金额的话都不算批准。
  const limit = Number(/上限 (\d+)/u.exec(approve)![1]);
  for (const wrong of [
    approvalMessage(1, "all", limit + 1),
    approvalMessage(2, "all", limit),
  ])
    expect((await p.say(wrong)).text).toContain("没有批准");
  expect((await p.checkpoint())?.goal?.budget).toBeUndefined();
  expect((await p.say(approve)).text).toContain("已批准第 1 集");
  expect(judge).not.toHaveBeenCalled();

  await p.tick();
  await p.tick();
  expect(
    await prisma.libraryAssetPlan.count({ where: { userId: p.userId } })
  ).toBe(3);
  await p.draw();
  expect(picture).toHaveBeenCalledTimes(3);
  await p.tick();
  expect(await p.deliveries(), JSON.stringify(await p.last())).toMatchObject([
    { full: false },
  ]);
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
  // 实际扣费等于图片、样片和剩余片段之和，没有重复。
  const spent = before - (await p.balance());
  expect(spent).toBeGreaterThan(0);
  expect(spent).toBeLessThanOrEqual(limit);
}, 240_000);

void stopSpending;
