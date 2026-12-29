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
  getUserLLMConfig: async () => ({ model: "mock" }),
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
async function setup() {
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
    units: [{ order: 1, title: "旧围裙", text }],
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
  expect((await basis())?.evidence).toMatchObject(updated.source);
  expect((await basis())?.evidence?.shots[2].handover).toContain("儿子左手");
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
  expect(model).toHaveBeenCalledTimes(1);
  const author = await changeList(userId, c.id, 1, result.version, {
    name: "老照片",
    kind: "prop",
    method: "image",
  });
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
