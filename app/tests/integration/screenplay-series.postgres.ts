import { ScreenplaySeriesActionZ } from "@/lib/screenplay/series";
import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { readCreationRun } from "@/services/creation-agent";
import {
  readSeriesReceipt,
  performSeriesCommand,
  stepSeries,
} from "@/services/creation-series";
import {
  assertSeriesSource,
  prepareSeriesSource,
} from "@/services/creation-series-source";
import {
  computeWritingDependencies,
  snapshotWritingWorkspace,
  writingJson,
} from "@/services/screenplay/store";
import {
  controlScreenplaySeries,
  readScreenplaySeries,
} from "@/services/screenplay/series";

afterAll(() => prisma.$disconnect());
async function fixture() {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@example.test", credits: 500 },
  });
  const { id } = await prisma.writingWorkspace.create({
    data: {
      userId,
      operationId: randomUUID(),
      title: "厨房里的钥匙",
      settings: writingJson({
        ...defaultWritingSettings(),
        specification: {
          medium: "short_drama",
          episodeCount: 2,
          targetEpisodeSeconds: 30,
        },
      }),
    },
  });
  const ids: string[] = [];
  for (const order of [1, 2]) {
    const unitKey = "episode-" + order;
    await prisma.writingUnit.create({
      data: {
        workspaceId: id,
        key: unitKey,
        order,
        unitType: "episode",
        title: "钥匙",
        summary: "",
      },
    });
    const artifact = await prisma.writingArtifact.create({
      data: {
        workspaceId: id,
        kind: "script",
        unitKey,
        version: 1,
        confirmed: true,
      },
    });
    ids.push(artifact.id);
    const text =
      order +
      "-1 内 日 厨房\n人物：林秀兰\n△ 林秀兰推开门，放下门钥匙。\n林秀兰：今天终于有空了。";
    const content = { title: "钥匙", estimatedSeconds: 30 };
    const contentHash = stableHash({ content, text });
    const revision = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: 1,
        text,
        content,
        contentHash,
        dependenciesHash: "deps",
        source: "human",
        inputManifest: {},
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: revision.id },
    });
    const snapshot = await snapshotWritingWorkspace(prisma, userId, id);
    const dependenciesHash = computeWritingDependencies(
      snapshot,
      "script",
      unitKey
    );
    await prisma.writingRevision.update({
      where: { id: revision.id },
      data: { dependenciesHash },
    });
    await prisma.writingReview.create({
      data: {
        revisionId: revision.id,
        contentHash,
        dependenciesHash,
        status: "pass",
        report: {
          status: "pass",
          dimensions: [],
          issues: [],
          readManifest: [{ id: revision.id, hash: contentHash, scope: "full" }],
        },
      },
    });
  }
  return { id, userId, ids };
}

const plan = { action: "plan", expectedVersion: 1 } as const;
it("无对话交接只读、锁定、跨用户和后续集失败都不会创建部分制作任务", async () => {
  const { id, userId, ids } = await fixture();
  await expect(readScreenplaySeries(userId, id)).resolves.toMatchObject({
    episodeCount: 2,
    runId: undefined,
  });
  await expect(readScreenplaySeries("other", id)).rejects.toMatchObject({
    status: 404,
  });
  await expect(
    controlScreenplaySeries("other", id, plan)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    controlScreenplaySeries(userId, id, { ...plan, expectedVersion: 2 })
  ).rejects.toMatchObject({ status: 409 });
  await prisma.writingArtifact.update({
    where: { id: ids[1] },
    data: { confirmed: false },
  });
  await expect(controlScreenplaySeries(userId, id, plan)).rejects.toThrow(
    "第 2 集"
  );
  await prisma.writingArtifact.update({
    where: { id: ids[1] },
    data: { confirmed: true, locked: true },
  });
  await expect(controlScreenplaySeries(userId, id, plan)).rejects.toThrow(
    "锁定"
  );
  expect(
    await prisma.writingHandoff.count({ where: { workspaceId: id } })
  ).toBe(0);
  expect(await prisma.project.count({ where: { userId } })).toBe(0);
  expect(
    await prisma.generationTask.count({
      where: { input: { path: ["userId"], equals: userId } },
    })
  ).toBe(0);
});

it("并发计划复用同一交接，界面和主 Agent 共享停止、继续、来源校验及预算授权", async () => {
  const { id, userId, ids } = await fixture();
  const [a, b] = await Promise.all([
    controlScreenplaySeries(userId, id, plan),
    controlScreenplaySeries(userId, id, plan),
  ]);
  expect(a.receipt?.series?.id).toBeTruthy();
  expect(a.receipt?.series?.id).toBe(b.receipt?.series?.id);
  expect(a.runId).toBe(b.runId);
  expect(
    await prisma.writingHandoff.count({ where: { workspaceId: id } })
  ).toBe(2);
  expect(
    await prisma.character.count({ where: { userId, name: "林秀兰" } })
  ).toBe(1);
  const run = (await readCreationRun(userId, a.runId!))!;
  expect(run.result?.episodes).toHaveLength(2);
  const source = await prepareSeriesSource(userId, run, 1);
  expect(source.projectId).not.toBe(run.result!.episodes[0].projectId);
  await assertSeriesSource(userId, run, 1, source.projectId, source.revisionId);
  await prisma.writingArtifact.update({
    where: { id: ids[0] },
    data: { confirmed: false },
  });
  await expect(
    assertSeriesSource(userId, run, 1, source.projectId, source.revisionId)
  ).rejects.toThrow("确认");
  await prisma.writingArtifact.update({
    where: { id: ids[0] },
    data: { confirmed: true },
  });
  const seriesId = a.receipt!.series!.id;
  await performSeriesCommand(userId, run, {
    command: "series",
    seriesAction: "stop",
    seriesId,
  });
  expect((await readScreenplaySeries(userId, id)).receipt?.series?.status).toBe(
    "stopping"
  );
  await stepSeries(seriesId);
  expect((await readScreenplaySeries(userId, id)).receipt?.series?.status).toBe(
    "stopped"
  );
  const resumed = await controlScreenplaySeries(userId, id, {
    action: "resume",
    seriesId,
    expectedVersion: 1,
  });
  const latest = resumed.receipt!.series!.id;
  expect(latest).not.toBe(seriesId);
  await expect(
    controlScreenplaySeries(userId, id, { action: "stop", seriesId })
  ).rejects.toMatchObject({ status: 409 });
  await prisma.generationTask.update({
    where: { id: latest },
    data: {
      output: {
        status: "awaiting_confirmation",
        episodes: [
          { episode: 1, status: "待制作", credits: 19 },
          { episode: 2, status: "待制作", credits: 12 },
        ],
      },
    },
  });
  await expect(
    controlScreenplaySeries(userId, id, {
      action: "confirm",
      seriesId: latest,
      budget: 30,
    })
  ).rejects.toThrow("上限");
  await controlScreenplaySeries(userId, id, {
    action: "confirm",
    seriesId: latest,
    budget: 31,
  });
  expect((await readSeriesReceipt(userId, run.id))?.series?.status).toBe(
    "running"
  );
  await controlScreenplaySeries(userId, id, {
    action: "stop",
    seriesId: latest,
  });
  expect((await readSeriesReceipt(userId, run.id))?.series?.status).toBe(
    "stopping"
  );
  expect(
    await prisma.writingHandoff.count({ where: { workspaceId: id } })
  ).toBe(2);
});

it("直接接口拒绝缺少计划编号和积分上限的授权、额外项目编号与负值", () => {
  for (const value of [
    { action: "confirm" },
    { action: "confirm", seriesId: "a" },
    { action: "confirm", seriesId: "a", budget: -1 },
    { ...plan, projectId: "other" },
  ])
    expect(ScreenplaySeriesActionZ.safeParse(value).success).toBe(false);
});

it("从创作任务打开的剧本沿用原会话与计划，不再交接副本", async () => {
  const { id, userId } = await fixture();
  const runId = randomUUID();
  await prisma.writingWorkspace.update({
    where: { id },
    data: { operationId: "creation:" + runId },
  });
  await prisma.generationTask.create({
    data: {
      id: runId,
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_agent",
        userId,
        conversationThread: "new-shared",
      },
      output: {
        status: "ready",
        writingWorkspaceId: id,
        result: {
          screenplayId: id,
          storyboardId: "standalone:" + runId,
          episodes: [{ projectId: "first" }, { projectId: "second" }],
        },
      },
    },
  });
  const first = await controlScreenplaySeries(userId, id, plan);
  expect(first).toMatchObject({ runId, thread: "new-shared" });
  const run = (await readCreationRun(userId, runId))!;
  const second = await performSeriesCommand(userId, run, {
    command: "series",
    seriesAction: "plan",
  });
  expect(second.series?.id).toBe(first.receipt?.series?.id);
  expect(
    await prisma.writingHandoff.count({ where: { workspaceId: id } })
  ).toBe(0);
});
