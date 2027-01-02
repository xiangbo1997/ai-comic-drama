import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { clipFrameUrl, findClipFrame } from "@/lib/clip-frame";
import type { VideoEditClip } from "@/lib/video-edit";
import { editPage, filmSettingsHash } from "@/services/edit-page";
import { updateVideoEditTimeline } from "@/services/video-edit";

const page = vi.hoisted(() => ({ works: [] as unknown[] }));
const exported = vi.hoisted(() => vi.fn());
vi.mock("@/services/video-page", async (original) => ({
  ...(await original<typeof import("@/services/video-page")>()),
  videoPage: async () => ({ works: page.works, others: [], edits: [] }),
}));
vi.mock("@/services/project-video-export", () => ({
  exportProjectVideo: exported,
}));
import { runPageAction } from "@/services/director/tools/registry";

afterAll(() => prisma.$disconnect());

const clip = (order: number, more?: Partial<VideoEditClip>): VideoEditClip => ({
  sceneId: `scene-${order}`,
  sourceOrder: order,
  sourceVersion: `v${order}`,
  videoUrl: `/v${order}.mp4`,
  imageUrl: null,
  audioUrl: null,
  sourceDurationMs: 8_000,
  startMs: 0,
  endMs: 8_000,
  speed: 1,
  dialogue: "锁怎么换了？",
  narration: null,
  hasEmbeddedAudio: true,
  ...more,
});

async function setup() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test" },
  });
  const { id: projectId } = await prisma.project.create({
    data: { userId, title: "借条 · 第 1 集 · 分镜 v2" },
  });
  await prisma.videoEditTimeline.create({
    data: { projectId, version: 1, clips: [clip(1), clip(2), clip(3)] },
  });
  const workspaceId = randomUUID();
  const board = { projectId, clips: 3, done: 3, cuts: 3, exported: false };
  page.works = [
    {
      id: workspaceId,
      title: "借条",
      episodes: [{ order: 1, title: "第 1 集", state: "open", board }],
    },
  ];
  const clips = async () =>
    (await prisma.videoEditTimeline.findUniqueOrThrow({ where: { projectId } }))
      .clips as VideoEditClip[];
  const order = async () =>
    (await clips()).map(({ sourceOrder }) => sourceOrder);
  const say = (
    name: string,
    input: Record<string, unknown> = {},
    message = "",
    cut?: number
  ) =>
    runPageAction(
      { userId, workspaceId, message, page: { episode: 1, cut } },
      { name, input },
      true
    );
  const params = async () =>
    (await prisma.project.findUniqueOrThrow({ where: { id: projectId } }))
      .generationParams as Record<string, never>;
  return { userId, projectId, clips, order, say, params };
}

it("一步一步剪，每一步都能撤销，也能把撤销的做回来", async () => {
  const { userId, projectId, order, clips } = await setup();
  const moved = await updateVideoEditTimeline(userId, projectId, {
    action: "place",
    sceneId: "scene-3",
    position: 1,
    expectedVersion: 1,
  });
  expect(await order()).toEqual([3, 1, 2]);
  const back = await updateVideoEditTimeline(userId, projectId, {
    action: "undo",
    token: moved.undo!,
  });
  expect(await order()).toEqual([1, 2, 3]);
  await updateVideoEditTimeline(userId, projectId, {
    action: "undo",
    token: back.undo!,
  });
  expect(await order()).toEqual([3, 1, 2]);
  // 连着改两步，能一步一步退回去。
  const first = await updateVideoEditTimeline(userId, projectId, {
    action: "place",
    sceneId: "scene-1",
    position: 3,
    expectedVersion: 4,
  });
  // 中间改过别的，旧凭据就不能再用，免得把后来的改动盖掉。
  await expect(
    updateVideoEditTimeline(userId, projectId, {
      action: "undo",
      token: moved.undo!,
    })
  ).rejects.toMatchObject({ status: 409 });
  const second = await updateVideoEditTimeline(userId, projectId, {
    action: "remove",
    sceneId: "scene-2",
    expectedVersion: 5,
  });
  await updateVideoEditTimeline(userId, projectId, {
    action: "undo",
    token: second.undo!,
  });
  expect(await order()).toEqual([3, 2, 1]);
  await updateVideoEditTimeline(userId, projectId, {
    action: "undo",
    token: first.undo!,
  });
  expect(await order()).toEqual([3, 1, 2]);
  const other = await setup();
  await expect(
    updateVideoEditTimeline(other.userId, other.projectId, {
      action: "undo",
      token: back.undo!,
    })
  ).rejects.toThrow();
  expect(await clips()).toHaveLength(3);
});

it("在对话里剪：掐头去尾、改字幕、换位置，去掉前先问", async () => {
  const { say, clips, order } = await setup();
  expect((await say("check_edit")).text).toContain("3 段，一共 24 秒");
  const cut = await say("edit_clip", { cutEnd: 2, speed: 1.5 }, "", 2);
  expect(cut.text).toContain("第 2 段改好了：结尾掐掉 2 秒，放 1.5 倍");
  expect(cut.text).toContain("4.0 秒");
  expect((await clips())[1]).toMatchObject({ endMs: 6_000, speed: 1.5 });
  // 没提到的保持原样。
  await say("edit_clip", { clip: 2, subtitle: "谁换的锁？", moveTo: 1 });
  expect((await clips())[0]).toMatchObject({
    endMs: 6_000,
    speed: 1.5,
    subtitleText: "谁换的锁？",
  });
  await expect(say("edit_clip", { clip: 1, cutStart: 7 })).rejects.toThrow(
    "掐这么多"
  );
  await expect(say("edit_clip", { clip: 9, cutEnd: 1 })).rejects.toThrow(
    "一共 3 段"
  );

  const ask = await say("edit_clip", { clip: 1, remove: true }, "去掉第一段");
  expect(ask.text).toContain("要从剪辑里去掉第 1 段吗");
  expect(await order()).toEqual([2, 1, 3]);
  const agree = ask.suggestions![0] as { message: string };
  await say("edit_clip", { clip: 1, remove: true }, agree.message);
  expect(await order()).toEqual([1, 3]);
});

it("在对话里改声音和样子，只动说到的那几项", async () => {
  const { say, params, clips } = await setup();
  await expect(say("edit_style", { musicVolume: "lower" })).rejects.toThrow(
    "还没有配乐"
  );
  expect(
    (await say("edit_style", { music: "sad", musicVolume: 20 })).text
  ).toContain("悲伤");
  const first = await params();
  expect(first.backgroundMusic).toMatchObject({ enabled: true, volume: 0.2 });
  await say("edit_style", { music: "sad", subtitleSize: "large" });
  const second = await params();
  // 同一种感觉再说一次，换一首，音量不变。
  expect(second.backgroundMusic).toMatchObject({ volume: 0.2 });
  expect((second.backgroundMusic as { url: string }).url).not.toBe(
    (first.backgroundMusic as { url: string }).url
  );
  expect(second.subtitleStyle).toMatchObject({ fontSize: 30 });
  await say("edit_style", { opening: "on", grade: "cold-steel" });
  expect(await params()).toMatchObject({
    titleCards: { title: true, end: false },
    colorGrade: { enabled: true, lutId: "cold-steel" },
    subtitleStyle: { fontSize: 30 },
  });
  await say("edit_style", { transition: "fadeblack" });
  expect((await clips())[0].outgoingTransition).toMatchObject({
    transition: { type: "fadeblack", duration: 0.3 },
  });
});

it("导出前先检查，有问题先说，改过以后旧成片不算最新", async () => {
  const { userId, projectId, say } = await setup();
  exported.mockResolvedValue(NextResponse.json({ taskId: "t1" }));
  await say("edit_clip", {
    clip: 1,
    subtitle: "这一句特别特别长".repeat(20),
  });
  const held = await say("export_film");
  expect(held.text).toContain("先没有导出");
  expect(held.text).toContain("字幕太长");
  expect(exported).not.toHaveBeenCalled();
  expect((await say("export_film", { anyway: true })).text).toContain(
    "开始合成了"
  );
  await say("edit_clip", { clip: 1, subtitle: "短一点" });
  expect((await say("export_film", { quality: "720p" })).text).toContain(
    "720p"
  );
  const body = await exported.mock.calls[1][2]();
  expect(body).toMatchObject({
    quality: "720p",
    videoEditScope: "timeline",
    videoEditVersion: 3,
  });
  const { generationParams } = await prisma.project.findUniqueOrThrow({
    where: { id: projectId },
  });
  await prisma.generationTask.create({
    data: {
      projectId,
      type: "EXPORT",
      status: "COMPLETED",
      cost: 0,
      input: {
        videoEdit: true,
        videoEditVersion: 3,
        settingsHash: filmSettingsHash(generationParams),
        quality: "720p",
      },
      output: { progress: 100, videoUrl: "/film.mp4" },
    },
  });
  expect((await editPage(userId, projectId)).exports[0]).toMatchObject({
    current: true,
    videoUrl: "/film.mp4",
  });
  expect((await say("check_edit")).text).toContain("成片做好了");
  await say("edit_style", { ending: "on" });
  expect((await editPage(userId, projectId)).exports[0].current).toBe(false);
});

it("片头和封面用的画面只认剪辑里还在的片段", () => {
  const clips = [clip(1, { startMs: 1_000, endMs: 3_000 })];
  const first = clipFrameUrl(clips[0], "first")!;
  expect(findClipFrame(first, clips)).toMatchObject({ atMs: 1_300 });
  expect(findClipFrame(first, [clip(2)])).toBeUndefined();
});

it("对话里报播放数据，记到那一集，没给数字时只看以前的", async () => {
  const { say, params } = await setup();
  expect((await say("record_performance")).text).toContain("还没填过");
  const saved = await say("record_performance", {
    completedPercent: 32,
    points: [
      { second: 3, percent: 80 },
      { second: 15, percent: 41 },
    ],
  });
  expect(saved.text).toContain("看完比例 32%");
  expect(saved.text).toContain("最大掉点在前 15 秒");
  expect((await params()).performanceReviews).toHaveLength(1);
  expect((await say("record_performance", { episode: 1 })).text).toContain(
    "最近一次：看完比例 32%"
  );
  expect((await params()).performanceReviews).toHaveLength(1);
});

it("说声音就加音效，像的有几个先问，花字和音效都去得掉", async () => {
  const { say, params } = await setup();
  const many = await say("edit_clip", { clip: 1, sound: "玻璃" });
  expect(many.text).toContain("要哪一个");
  expect(many.suggestions!.length).toBeGreaterThan(1);
  const name = many.suggestions![0].label;
  const one = await say("edit_clip", {
    clip: 1,
    sound: name,
    soundAt: 2,
    bigWords: true,
  });
  expect(one.text).toContain(`第 2 秒加上“${name}”`);
  expect(one.text).toContain("台词做成花字");
  expect(await params()).toMatchObject({
    sfx: [{ sceneId: "scene-1", offsetSec: 2 }],
    emphasis: ["scene-1"],
  });
  await say("edit_clip", { clip: 1, sound: name, soundAt: 4 });
  await expect(
    say("edit_clip", { clip: 1, sound: name, soundAt: 5 })
  ).rejects.toThrow("已经有 2 个音效");
  await expect(
    say("edit_clip", { clip: 1, sound: name, soundAt: 9 })
  ).rejects.toThrow("只有 8.0 秒");
  expect((await say("edit_clip", { clip: 1, sound: "恐龙叫" })).text).toContain(
    "没有“恐龙叫”"
  );
  await say("edit_clip", { clip: 1, sound: "none", bigWords: false });
  expect((await params()).sfx ?? []).toEqual([]);
  expect((await params()).emphasis ?? []).toEqual([]);
});

it("导出能说不要声音、换格式", async () => {
  const { say } = await setup();
  exported.mockResolvedValue(NextResponse.json({ taskId: "t2" }));
  const answer = await say("export_film", { audio: false, format: "webm" });
  expect(answer.text).toContain("WebM 格式，不带声音");
  expect(await exported.mock.calls.at(-1)![2]()).toMatchObject({
    includeAudio: false,
    format: "webm",
  });
});

it("说模型名字就换默认模型，说不清先问，没配置的不换", async () => {
  const { userId, say } = await setup();
  const provider = (slug: string, name: string) =>
    prisma.aIProvider.create({
      data: {
        slug: `${slug}-${randomUUID()}`,
        name,
        category: "VIDEO",
        baseUrl: "https://example.test",
        apiProtocol: "openai",
        models: [],
      },
    });
  const own = async (slug: string, name: string, isDefault: boolean) =>
    prisma.userAIConfig.create({
      data: {
        userId,
        providerId: (await provider(slug, name)).id,
        apiKey: "x",
        apiKeyIv: "x",
        selectedModel: `${slug}-1`,
        testStatus: "SUCCESS",
        isEnabled: true,
        isDefault,
      },
    });
  const first = await own("kling", "可灵", true);
  const second = await own("muse", "Muse", false);
  const defaults = async () =>
    (
      await prisma.userAIConfig.findMany({
        where: { userId, isDefault: true },
        select: { id: true },
      })
    ).map(({ id }) => id);
  expect((await say("choose_model", { kind: "video" })).text).toContain(
    "现在默认用 可灵"
  );
  expect(
    (await say("choose_model", { kind: "video", model: "Luma" })).text
  ).toContain("没有换");
  expect(await defaults()).toEqual([first.id]);
  expect(
    (await say("choose_model", { kind: "video", model: "muse" })).text
  ).toContain("换成 Muse");
  expect(await defaults()).toEqual([second.id]);
  expect((await say("choose_model", { kind: "image" })).text).toContain(
    "还没有测试通过的出图模型"
  );
});
