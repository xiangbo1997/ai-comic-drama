import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { importWritingScript } from "@/services/screenplay/store";
import { prepareScreenplayStoryboard } from "@/services/screenplay/storyboard";
import {
  buildTimedEpisode,
  timedDocumentSchema,
  parseTraditionalScript,
  type TimedShot,
} from "@/lib/timed-storyboard";
import {
  readEpisodeSource,
  scopeFor,
  json,
  boardSummary,
} from "@/services/assets/episode-source";
import {
  judgeEpisode,
  episodeList,
  changeList,
} from "@/services/assets/episode-list";
import { boardSaved } from "@/services/assets/episode-events";
import { runOneEpisodeList } from "@/services/assets/episode-worker";
import { directorObservation } from "@/services/director-observation";
import { planCreationAssets } from "@/services/agents/asset-extraction-agent";
import { openEpisodeWorkbench } from "@/services/episode-workbench";
import { readEpisodeSource as videoSource } from "@/services/video-board-store";
import { directEpisodeVideo } from "@/services/creation-episode-video";
import type { CreationRun } from "@/lib/creation-agent";
const session = vi.hoisted(() => ({ user: { id: "" } }));
const model = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: async () => session }));
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: model,
}));
vi.mock("@/lib/ai-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: async () => ({ model: "mock", protocol: "openai" }),
}));
beforeEach(() => {
  vi.stubEnv("UNIFIED_ASSETS_ENABLED", "true");
  vi.stubEnv("CREATION_AGENT_ENABLED", "1");
  model.mockReset();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});
const text =
  "第1集 旧围裙\n1-1 内 日\n场景：厨房\n人物：母亲、儿子\n△母亲推开窗。\n△儿子关掉水龙头。\n△母亲把围裙交给儿子。\n△儿子把围裙系紧。\n△母亲看了一眼手机。\n△门外的灯灭了。";
function state(name: string, hand: "left" | "right"): TimedShot["stateBefore"] {
  return {
    light: "日光",
    background: "厨房",
    characters: [],
    props: [
      { name: "围裙", holder: name, hand, position: "腰间", state: "展开" },
    ],
  };
}
async function setup(scriptText = text) {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@test.invalid" },
  });
  session.user.id = userId;
  const { id } = await importWritingScript(userId, randomUUID(), {
    title: "旧围裙",
    specification: {
      ...defaultWritingSettings().specification,
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 60,
    },
    units: [{ order: 1, title: "旧围裙", text: scriptText }],
  });
  const a = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: id, kind: "script" },
  });
  await prisma.writingArtifact.update({
    where: { id: a.id },
    data: { projectionStatus: "current", confirmed: true },
  });
  const revisionId = a.currentRevisionId!;
  const read = () => readEpisodeSource(userId, id, 1);
  const scope = scopeFor(revisionId);
  await prepareScreenplayStoryboard(userId, id, "episode-1", revisionId);
  const initial = await prisma.timedStoryboardRevision.findFirstOrThrow({
    where: { userId, scope },
  });
  const doc = timedDocumentSchema.parse(initial.document);
  const board = buildTimedEpisode(
    parseTraditionalScript(doc.source).episodes[0],
    doc.options,
    undefined,
    { fitDuration: false }
  );
  const frames = board.scenes.flatMap((s) =>
    s.segments.flatMap((g) => g.shots)
  );
  expect(frames.length).toBeGreaterThanOrEqual(5);
  frames[2].stateBefore = state("母亲", "left");
  frames[2].stateAfter = state("儿子", "right");
  doc.boards = [board];
  const save = async (version: number) => {
    const row = await prisma.timedStoryboardRevision.create({
      data: { userId, scope, document: json(doc), version },
    });
    await boardSaved(prisma, userId, row);
    return row;
  };
  const run = {
    id: randomUUID(),
    workflow: "screenplay",
    writingWorkspaceId: id,
    writingVersion: (
      await prisma.writingWorkspace.findUniqueOrThrow({ where: { id } })
    ).version,
    brief: { episodeCount: 1 },
    result: {
      episodes: [],
      screenplayId: id,
      storyboardId: "screenplay:" + id,
      assetIds: [],
    },
  } as unknown as CreationRun;
  return { userId, id, revisionId, read, scope, frames, doc, save, run };
}
function mockList(d: Awaited<ReturnType<typeof readEpisodeSource>>) {
  const item = (kind: string, name: string, method: string, reason: string) => {
    const frame = d.shots.find((s) => s.visible.includes(name))!;
    return {
      kind,
      name,
      method,
      reason,
      appearances: [
        {
          shot: frame.key,
          quote: frame.visible.split("\n").find((s) => s.includes(name))!,
        },
      ],
    };
  };
  model.mockResolvedValue(
    JSON.stringify({
      items: [
        item(
          "prop",
          "围裙",
          "track",
          "母亲交到儿子手里，记录交接前后的持有人和手别。"
        ),
        item("character", "母亲", "image", "交出围裙前后要认出是同一人。"),
        item("character", "儿子", "image", "接过围裙后，他替母亲接手厨房。"),
        item(
          "prop",
          "手机",
          "describe",
          "只看了一眼，不展示屏幕内容，随镜描述即可。"
        ),
      ],
    })
  );
}
it("独立分镜、导演、清单与画板共享正文和摘要，围裙交接只重算相邻镜头", async () => {
  const c = await setup();
  expect((await c.read()).source.basis).toBe("正文");
  await c.save(2);
  const d = await c.read();
  const director = () =>
    directorObservation(
      c.userId,
      c.run,
      { tool: "read_storyboard", episode: 1 },
      undefined,
      []
    );
  expect(await director()).toMatchObject(d.source);
  expect((await episodeList(c.userId, d)).source).toEqual(d.source);
  expect(boardSummary(d).shots[2].handover).toContain("母亲左手 → 儿子右手");
  const video = await openEpisodeWorkbench(c.userId, c.scope, {
    expectedVersion: 2,
    episodeId: "1",
  });
  const basis = () => videoSource(c.userId, video.projectId, prisma);
  expect((await basis())?.evidence).toMatchObject(d.source);
  c.frames[2].stateAfter = state("儿子", "left");
  await c.save(3);
  const updated = await c.read();
  expect(updated.recomputed).toEqual(
    updated.shots.slice(1, 4).map((s) => s.key)
  );
  expect(updated.source.digest).not.toBe(d.source.digest);
  expect(await director()).toMatchObject(updated.source);
  expect((await basis())?.evidence).toMatchObject(d.source);
  expect((await basis())?.changedShots).toContain("第1场第3镜");
  const { readQuality } = await import("@/services/video-quality");
  const quality = await readQuality(c.userId, video.projectId);
  expect(quality.evidence?.version).toBe(2);
  expect(quality.changedShots).toContain("第1场第3镜");
  expect((await basis())?.sourceIssue).toContain("待核对");
  expect((await episodeList(c.userId, updated)).source).toEqual(updated.source);
});
it("分镜损坏时拒绝退回正文、旧报价和跨账号访问", async () => {
  const c = await setup();
  await prisma.timedStoryboardRevision.create({
    data: { userId: c.userId, scope: c.scope, version: 2, document: {} },
  });
  await expect(c.read()).rejects.toThrow("分镜版本待核对");
  await expect(readEpisodeSource("other", c.id, 1)).rejects.toThrow();
  expect(
    (
      await directEpisodeVideo(
        c.userId,
        c.run,
        { command: "video", episode: 1 },
        randomUUID()
      )
    ).text
  ).toContain("分镜版本待核对");
  expect(model).not.toHaveBeenCalled();
});
it("同版并发、对话和资产清单共用一次判断，复判保留作者增删、主图和绑定且无图片任务", async () => {
  const c = await setup();
  const assetId = randomUUID(),
    revisionId = randomUUID(),
    mediaId = randomUUID(),
    userId = c.userId;
  await prisma.libraryAsset.create({
    data: {
      id: assetId,
      userId,
      kind: "character",
      name: "母亲",
      operationId: randomUUID(),
      currentRevisionId: revisionId,
      revisions: {
        create: {
          id: revisionId,
          number: 1,
          definition: {},
          source: { workspaceId: c.id },
          contentHash: "r",
        },
      },
    },
  });
  const v = await prisma.libraryAssetVariant.create({
    data: {
      userId,
      assetId,
      revisionId,
      role: "base",
      name: "主参考",
      selectedMediaId: mediaId,
      axes: {},
    },
  });
  await prisma.libraryAssetMedia.create({
    data: {
      userId,
      id: mediaId,
      variantId: v.id,
      objectKey: "fixture",
      contentHash: "m",
      mimeType: "image/png",
      width: 1,
      height: 1,
      byteSize: 1,
      technicalStatus: "valid",
      source: "fixture",
    },
  });
  c.doc.boards[0].scenes[0].assetIds = [assetId];
  c.run.result!.assetIds = [assetId];
  await c.save(2);
  const d = await c.read();
  mockList(d);
  await Promise.all([judgeEpisode(userId, d), judgeEpisode(userId, d)]);
  const plan = await planCreationAssets(userId, c.run, undefined, {
    action: "judge",
  });
  const result = await episodeList(userId, d);
  expect(plan.decisions).toEqual(result.items);
  expect(plan.selectedAssetIds).toEqual([assetId]);
  expect(result.items.find((i) => i.assetId === assetId)?.manual).toBeFalsy();
  expect(model).toHaveBeenCalledTimes(1);
  const { assertAssetQuote } = await import("@/services/assets/episode-plan");
  await prisma.$transaction((tx) =>
    assertAssetQuote(tx, userId, c.run, assetId, plan.sources!)
  );
  const author = await changeList(userId, c.id, 1, result.version, {
    name: "老照片",
    kind: "prop",
    method: "image",
  });
  await expect(
    prisma.$transaction((tx) =>
      assertAssetQuote(tx, userId, c.run, assetId, plan.sources!)
    )
  ).rejects.toThrow("重新核价");
  await changeList(userId, c.id, 1, author.version, {
    name: "围裙",
    kind: "prop",
    method: "describe",
  });
  c.frames[2].stateAfter = state("儿子", "left");
  await c.save(3);
  const updated = await judgeEpisode(userId, await c.read());
  expect(updated.items).toContainEqual(
    expect.objectContaining({ name: "老照片", manual: true, method: "image" })
  );
  expect(updated.items).toContainEqual(
    expect.objectContaining({ name: "围裙", manual: true, method: "describe" })
  );
  expect(updated.items).toContainEqual(
    expect.objectContaining({ name: "母亲", mediaId, assetId })
  );
  expect(model).toHaveBeenCalledTimes(2);
  expect(await prisma.libraryAssetPlan.count({ where: { userId } })).toBe(0);
  expect(
    await prisma.generationTask.count({
      where: { input: { path: ["userId"], equals: userId }, cost: { gt: 0 } },
    })
  ).toBe(0);
});
it("关闭导演的手动作业，浏览器清单待更新、文字判断、确认，刷新保持选择", async () => {
  const c = await setup();
  vi.stubEnv("CREATION_AGENT_ENABLED", "0");
  await c.save(2);
  expect(await runOneEpisodeList(c.userId)).toBe(true);
  expect(model).not.toHaveBeenCalled();
  mockList(await c.read());
  const { browserSession } = await import("./screenplay-browser");
  const { origin, browser, close } = await browserSession();
  try {
    for (const width of [1440, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 950 } });
      page.setDefaultTimeout(15000);
      await page.goto(origin + "/assets.html?workspace=" + c.id);
      if (width === 1440) {
        await page.getByText(/清单待更新/).waitFor();
        await page.getByRole("button", { name: "更新本集清单" }).click();
        await page.getByRole("button", { name: "确认本集清单" }).click();
        await page.reload();
      }
      await page.getByRole("button", { name: "清单已确认" }).waitFor();
      await page.getByText(/母亲交到儿子手里/).waitFor();
      if (process.env.SCREENSHOT_DIR)
        await page.screenshot({
          path: process.env.SCREENSHOT_DIR + "/assets-" + width + ".png",
          fullPage: true,
        });
      await page.close();
    }
  } finally {
    await close();
  }
  expect(model).toHaveBeenCalledTimes(1);
}, 90000);

it("漏引镜头仍按持有人配图和说明，不靠代词猜人物", async () => {
  const c = await setup();
  await c.save(2);
  const d = await c.read();
  mockList(d);
  const shot = d.shots[2];
  shot.visible = "她接过钥匙。";
  shot.characters = [];
  const result = await judgeEpisode(c.userId, d);
  expect(result.items.find((i) => i.name === "母亲")?.shots).toContain(
    shot.key
  );
  expect(result.items.find((i) => i.name === "儿子")?.shots).toContain(
    shot.key
  );
});
it("复判未返回保留旧项，局部引用不覆盖其他镜头", async () => {
  const c = await setup();
  await c.save(2);
  const d = await c.read();
  mockList(d);
  const before = (await judgeEpisode(c.userId, d)).items;
  const { reconcile } = await import("@/services/assets/episode-list");
  const a = before[0];
  expect(reconcile(before, [], a.shots).items.map((i) => i.id)).toContain(a.id);
  expect(
    reconcile(before, [{ ...a, method: "check", selected: false }], a.shots)
      .items[0].selected
  ).toBe(true);
  expect(
    reconcile(
      before,
      [{ ...a, method: "describe", selected: false, reason: "交接已删" }],
      a.shots
    ).changes
  ).toContain("去掉 · 围裙");
  const more = { shot: "other", quote: "远处的围裙" };
  expect(
    reconcile([{ ...a, appearances: [...a.appearances, more] }], [a], a.shots)
      .items[0].appearances
  ).toContainEqual(more);
});
it("无参数补图和制作副本同样读取本集清单，跟踪叠字声音不可报价", async () => {
  const c = await setup();
  await c.save(2);
  const d = await c.read();
  mockList(d);
  const list = await judgeEpisode(c.userId, d);
  expect((await planCreationAssets(c.userId, c.run)).decisions).toEqual(
    list.items
  );
  expect((await planCreationAssets(c.userId, c.run, ["foreign"])).ready).toBe(
    false
  );
});
it("引文全错流式纠正一次，仍无依据时显示失败", async () => {
  const c = await setup();
  await c.save(2);
  const d = await c.read();
  model.mockResolvedValue(
    JSON.stringify({
      items: [
        {
          kind: "prop",
          name: "围裙",
          method: "image",
          reason: "重要",
          appearances: [{ shot: d.shots[0].key, quote: "围裙飞走了" }],
        },
      ],
    })
  );
  const list = await judgeEpisode(c.userId, d);
  expect(list.status).toBe("failed");
  expect(list.error).toContain("引文");
  expect(model.mock.calls[0][1].stream).toBe(true);
  expect(model).toHaveBeenCalledTimes(2);
  expect(model.mock.calls[1][0][0].content).toContain("围裙");
});
it("失联判断可重领，迟到结果不能覆盖重试", async () => {
  const c = await setup();
  const d = await c.read();
  let finish!: (text: string) => void;
  model.mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      })
  );
  const late = judgeEpisode(c.userId, d);
  await expect.poll(() => model.mock.calls.length).toBe(1);
  await prisma.generationTask.updateMany({
    where: {
      id: { startsWith: "judgment-" },
      input: { path: ["userId"], equals: c.userId },
    },
    data: { startedAt: new Date(Date.now() - 400000) },
  });
  mockList(d);
  const latest = await judgeEpisode(c.userId, d, undefined, true);
  finish('{"items":[]}');
  await late;
  expect(latest.status).toBe("ready");
  expect((await episodeList(c.userId, d)).items).toHaveLength(4);
});

it("跳过未完成的集并保留已有清单，人物表以外的屏幕和字幕是画面证据", async () => {
  const c = await setup();
  const d = await c.read();
  mockList(d);
  await judgeEpisode(c.userId, d);
  const unit = await prisma.writingUnit.findFirstOrThrow({
    where: { workspaceId: c.id },
  });
  await prisma.writingUnit.create({
    data: { ...unit, id: randomUUID(), order: 2, key: "episode-2" },
  });
  const plan = await planCreationAssets(c.userId, c.run);
  expect(plan.summary).toContain("已跳过第2集");
  expect(plan.decisions.length).toBe(4);
  const { scriptShots } = await import("@/services/assets/episode-evidence");
  const frames = scriptShots(
    1,
    "人物：母亲、女儿\n手机屏幕：转账失败\n字幕：三年后\n女儿：回家。"
  );
  expect(frames.slice(1).map((s) => s.visible)).toEqual([
    "手机屏幕：转账失败",
    "字幕：三年后",
    "",
  ]);
});

async function editFixture() {
  const c = await setup(
    text +
      "\n1-2 内 夜\n场景：门厅\n人物：母亲\n△母亲回头。\n△她拉开抽屉。\n△她盯着钥匙。\n△她合上抽屉。"
  );
  for (const g of c.doc.boards[0].scenes[1].segments)
    for (const shot of g.shots) shot.locked = true;
  await c.save(2);
  const { proposeShots, resolveShots } =
    await import("@/services/storyboard/shot-edit");
  const frames = c.doc.boards[0].scenes[1].segments.flatMap((g) => g.shots);
  const select = frames.slice(2, 4).map((s) => s.id);
  const proposal = (ids = select) =>
    proposeShots({
      userId: c.userId,
      workspaceId: c.id,
      episode: 1,
      message: "她先看钥匙再抬头",
      requestId: randomUUID(),
      selection: { version: 2, ids },
    });
  const suggest = (ids: string[]) =>
    model.mockResolvedValue(
      JSON.stringify({
        shots: ids.map((id) => ({
          id,
          visual: "她先看钥匙再抬头",
          shotSize: "特写",
        })),
        neighbors: [],
      })
    );
  return { ...c, select, suggest, proposal, resolveShots };
}
it("第2场第3镜修改只返回该镜候选，锁定镜逐镜取舍后可追加退回，不产生媒体任务", async () => {
  const c = await editFixture();
  c.suggest(c.select);
  const card = (await c.proposal()).shotEdit!;
  expect(card.status).toBe("candidate");
  expect((await c.read()).source.version).toBe(2);
  const video = await openEpisodeWorkbench(c.userId, c.scope, {
    expectedVersion: 2,
    episodeId: "1",
  });
  const accepted = await c.resolveShots(c.userId, {
    action: "choose",
    jobId: card.jobId,
    accept: [0],
  });
  const after = await c.read();
  expect(after.source.version).toBe(3);
  const old = await videoSource(c.userId, video.projectId, prisma);
  expect(old?.unchangedCardIds?.length).toBeGreaterThan(0);
  expect(old?.unchangedCardIds?.length).toBeLessThan(old!.segments!.length);
  expect(after.recomputed.length).toBeLessThanOrEqual(3);
  const all = (d: typeof c.doc) =>
    d.boards[0].scenes.flatMap((s) => s.segments.flatMap((g) => g.shots));
  const original = all(c.doc);
  expect(all(after.document!)).toEqual(
    original.map((s) =>
      s.id === c.select[0]
        ? { ...s, visual: "她先看钥匙再抬头", shotSize: "特写" }
        : s
    )
  );
  expect(accepted.impacts.length).toBeGreaterThan(0);
  await c.resolveShots(c.userId, { action: "undo", jobId: card.jobId });
  expect(all((await c.read()).document!)).toEqual(original);
  expect(
    await prisma.timedStoryboardRevision.count({ where: { scope: c.scope } })
  ).toBe(4);
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: c.userId } })
  ).toBe(0);
});
it("旧分镜选区和模型越界写入均被拒绝，旧候选不覆盖作者另存", async () => {
  const c = await editFixture();
  c.suggest(c.select);
  await expect(c.proposal([c.select[0]])).rejects.toThrow();
  const card = (await c.proposal()).shotEdit!;
  c.frames[0].visual = "作者另存";
  await c.save(3);
  await expect(c.proposal()).rejects.toThrow("重新选择");
  await expect(
    c.resolveShots(c.userId, {
      jobId: card.jobId,
      action: "choose",
      accept: [1],
    })
  ).rejects.toThrow("重新选择");
});

it("分镜侧栏选镜和创作页口述镜号进入同一会话和同一逐镜候选服务", async () => {
  const c = await editFixture();
  const { submitCreationTurn, readCreationConversation, runCreationTurn } =
    await import("@/services/creation-conversation");
  const { scriptThread } = await import("@/services/director/script-thread");
  const message = "第2场第3镜改成特写，她先看钥匙再抬头";
  const editor = {
    workspaceId: c.id,
    episode: 1,
    dirty: false,
    dirtyScenes: [],
    revisionId: c.revisionId,
    board: { ids: c.select.slice(0, 1), version: 2 },
  };
  model.mockImplementation(async (messages) => {
    const system = messages[0].content;
    if (system.includes("登记本条"))
      return JSON.stringify({
        mode: "execute",
        scope: "other",
        doneWhen: "逐镜候选",
        boardEdit: { scene: 2, shot: 3 },
      });
    const data = JSON.parse(messages[1].content);
    if (data.selected)
      return JSON.stringify({
        shots: [
          { id: c.select[0], visual: "她先看钥匙再抬头", shotSize: "特写" },
        ],
      });
    throw Error("意外调用");
  });
  const firstRequest = randomUUID(),
    secondRequest = randomUUID();
  const first = await submitCreationTurn(c.userId, {
    thread: "new",
    message,
    requestId: firstRequest,
    editor,
  });
  await runCreationTurn(first.id);
  const bound = await scriptThread(c.userId, c.id);
  const read = () =>
    readCreationConversation(c.userId, bound!.thread, bound!.sessionId);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt)
    .toBeDefined();
  const proposal = (await read()).turns.at(-1)?.receipt;
  expect(proposal?.shotEdit?.changes.length, proposal?.text).toBe(1);
  const second = await submitCreationTurn(c.userId, {
    ...bound!,
    message,
    requestId: secondRequest,
  });
  await runCreationTurn(second.id);
  await expect
    .poll(async () => (await read()).turns.at(-1)?.receipt)
    .toBeDefined();
  const result = (await read()).turns;
  expect(result.map((t) => t.id)).toEqual([firstRequest, secondRequest]);
  expect(result.at(-1)?.receipt?.shotEdit?.changes).toEqual(
    proposal!.shotEdit!.changes
  );
  expect((await c.read()).source.version).toBe(2);
});

it("已采用的镜头再次另存，退回先展示将丢的改动，确认后保留未选镜", async () => {
  const c = await editFixture();
  c.suggest(c.select);
  const jobId = (await c.proposal()).shotEdit!.jobId;
  await c.resolveShots(c.userId, { action: "choose", accept: [0], jobId });
  c.frames[0].visual = "第一场保留";
  const target = c.doc.boards[0].scenes[1].segments.flatMap((s) => s.shots)[2];
  const original = target.visual;
  target.visual = "作者另外改动";
  await c.save(4);
  const check = await c.resolveShots(c.userId, { action: "undo", jobId });
  expect(check.preview?.changes[0].before.visual).toBe("作者另外改动");
  expect((await c.read()).source.version).toBe(4);
  await c.resolveShots(c.userId, {
    action: "undo",
    jobId,
    preview: check.preview!.token,
  });
  const current = (await c.read()).document!.boards[0];
  expect(current.scenes[1].segments.flatMap((s) => s.shots)[2].visual).toBe(
    original
  );
  expect(current.scenes[0].segments[0].shots[0].visual).toBe("第一场保留");
});

function invalidJudgment(shot: string) {
  return JSON.stringify({
    items: [
      {
        kind: "prop",
        name: "围裙",
        method: "image",
        reason: "参与交接",
        appearances: [{ shot, quote: "围裙飞走了" }],
      },
    ],
  });
}

it("B-06 首次引文全错，按镜头原句纠正后才接受新清单", async () => {
  const c = await setup();
  await c.save(2);
  const d = await c.read();
  model.mockResolvedValueOnce(invalidJudgment(d.shots[0].key));
  mockList(d);
  const list = await judgeEpisode(c.userId, d);
  expect(model).toHaveBeenCalledTimes(2);
  expect(list.status).toBe("ready");
  expect(list.items).toHaveLength(4);
  expect(list.rejected).toBe(0);
});

it("B-07 引文全错再返回空数组不能当作已纠正，保留旧版，导演可重试", async () => {
  const c = await setup();
  await c.save(2);
  const before = await c.read();
  mockList(before);
  const original = await judgeEpisode(c.userId, before);
  c.frames[0].visual = "母亲推窗看了一眼门外。";
  await c.save(3);
  const next = await c.read();
  model
    .mockResolvedValueOnce(invalidJudgment(next.shots[0].key))
    .mockResolvedValueOnce('{"items":[]}');
  const failed = await judgeEpisode(c.userId, next);
  expect(failed.status).toBe("failed");
  expect(failed.error).toContain("引文");
  expect((await episodeList(c.userId, before)).items).toEqual(original.items);
  expect((await planCreationAssets(c.userId, c.run)).ready).toBe(false);
  expect(model).toHaveBeenCalledTimes(3);
  mockList(next);
  const retried = await planCreationAssets(c.userId, c.run, undefined, {
    action: "judge",
  });
  expect(retried.ready).toBe(true);
  expect(model).toHaveBeenCalledTimes(4);
});

it("B-08 早期判断缺少开始时间，按更新时间超时重领，只有新回执可以写入", async () => {
  const c = await setup();
  const d = await c.read();
  const { episodeFamily, episodeKey } =
    await import("@/services/assets/episode-source");
  const family = episodeFamily(c.userId, c.id, 1);
  const id = "judgment-" + episodeKey(family, d.source);
  await prisma.generationTask.create({
    data: {
      id,
      type: "SCRIPT_PARSE",
      status: "PROCESSING",
      input: { ticket: "old", userId: c.userId, family },
      startedAt: null,
      updatedAt: new Date(Date.now() - 400000),
    },
  });
  expect((await episodeList(c.userId, d)).status).toBe("failed");
  mockList(d);
  await Promise.all([
    judgeEpisode(c.userId, d, undefined, true),
    judgeEpisode(c.userId, d, undefined, true),
  ]);
  expect(model).toHaveBeenCalledTimes(1);
  expect((await episodeList(c.userId, d)).status).toBe("ready");
});

it("B-04、B-05 全部补图先判当前稿，跟踪、叠字、声音均不交给图片生成", async () => {
  const c = await setup();
  const d = await c.read();
  const { createAsset } = await import("@/services/assets/store");
  const { performCreationCommand } =
    await import("@/services/creation-conversation-production");
  const rows = [
    ["围裙", "track", "prop"],
    ["手机", "overlay", "prop"],
    ["母亲", "voice", "character"],
  ] as const;
  for (const [name, , kind] of rows) {
    await createAsset(c.userId, {
      kind,
      name,
      definition: { description: name + "的设定" },
      source: { kind: "creation_agent", runId: c.run.id },
      operationId: randomUUID(),
    });
  }
  model.mockResolvedValue(
    JSON.stringify({
      items: rows.map(([name, method, kind]) => ({
        kind,
        name,
        method,
        reason: "仅记录连续性",
        appearances: [
          {
            shot: d.shots.find((s) => s.visible.includes(name))!.key,
            quote: name,
          },
        ],
      })),
    })
  );
  expect((await planCreationAssets(c.userId, c.run)).ready).toBe(false);
  expect(model).not.toHaveBeenCalled();
  const receipt = await performCreationCommand(
    c.userId,
    c.run,
    { command: "assets", allSharedAssets: true },
    randomUUID()
  );
  expect(model).toHaveBeenCalledTimes(1);
  const list = await planCreationAssets(c.userId, c.run);
  expect(list.ready).toBe(true);
  expect(list.decisions.filter((i) => i.selected && i.assetId)).toHaveLength(3);
  expect(list.selectedAssetIds).toEqual([]);
  expect(receipt.pending).toBeUndefined();
  expect(receipt.text).toContain("没有匹配");
  const replay = await performCreationCommand(
    c.userId,
    c.run,
    {
      command: "assets",
      assetDecisionIds: list.decisions.map((item) => item.assetId!),
    },
    randomUUID()
  );
  expect(replay.pending).toBeUndefined();
  expect(replay.text).toContain("没有匹配");
  expect(model).toHaveBeenCalledTimes(1);
  expect(
    await prisma.libraryAssetJob.count({ where: { userId: c.userId } })
  ).toBe(0);
});
