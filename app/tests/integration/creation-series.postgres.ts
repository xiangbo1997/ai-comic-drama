import { seedJudgment } from "./episode-judgment";
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import type { CreationBrief } from "@/lib/creation-agent";
import { controlScreenplaySeries } from "@/services/screenplay/series";
import {
  persistCreationArtifacts,
  persistCreationAssets,
} from "@/services/creation-agent-artifacts";
import {
  readCreationConversation,
  submitCreationTurn,
} from "@/services/creation-conversation";
import {
  stepSeries,
  readSeriesReceipt,
  performSeriesCommand,
} from "@/services/creation-series";
import { readCreationRun } from "@/services/creation-agent";
import { runAssistantExecution } from "@/services/assistant-execution/runner";
import {
  seriesImageReferences,
  seriesVideoInputs,
} from "@/services/assistant-execution/series-continuity";
import {
  readAssistantExecution,
  mutateExecution,
} from "@/services/assistant-execution/store";
import { readAssistantReviewFingerprint } from "@/services/assistant-execution/review-fingerprint";

const { reconcile } = vi.hoisted(() => ({ reconcile: vi.fn() }));

vi.mock("@/services/creation-video-audit", () => ({
  auditSeriesVideo: async () => ({
    duration: 10,
    hasAudio: true,
    warnings: [],
    issues: [],
  }),
}));
vi.mock("@/services/creation-series-cast", () => ({
  seriesCastPlan: async () => [],
}));
vi.mock("@/services/assistant-execution/worker", () => ({
  wakeAssistantExecutionWorker: vi.fn(),
}));
vi.mock("@/services/assistant-execution/tools", () => ({
  describeAssistantCapabilities: async ({
    projectId,
  }: {
    projectId: string;
  }) => {
    const { prisma } = await import("@/lib/prisma");
    const scenes = await prisma.scene.findMany({ where: { projectId } });
    return {
      canInspect: true,
      canRepair: true,
      imageReady: true,
      videoReady: true,
      videoProtocol: "muse2api",
      imageMaxCost: 1,
      locationCost: 1,
      configFingerprint: "fixture",
      models: { video: "muse-video", image: "fixture", llm: "fixture" },
      warnings: [],
      videoCosts: Object.fromEntries(scenes.map((s) => [s.id, 2])),
    };
  },
  executeAssistantAction: async ({
    kind,
    userId,
    projectId,
    targetId,
  }: {
    kind: string;
    userId: string;
    projectId: string;
    targetId?: string;
  }) => {
    if (kind === "inspect")
      return {
        actualCost: 0,
        artifact: {
          reviewFingerprint: await readAssistantReviewFingerprint(
            userId,
            projectId
          ),
        },
      };
    if (kind === "image" || kind === "video")
      await prisma.scene.update({
        where: { id: targetId },
        data:
          kind === "image"
            ? { imageUrl: "/fixture.png", imageStatus: "COMPLETED" }
            : { videoUrl: "/fixture.mp4", videoStatus: "COMPLETED" },
      });
    return { actualCost: 0 };
  },
  reconcileAssistantAction: reconcile,
}));
vi.mock("@/services/project-video-export", () => ({
  exportProjectVideo: async (
    userId: string,
    projectId: string,
    _body: unknown,
    operationId: string
  ) => {
    const scenes = await prisma.scene.findMany({
      where: { projectId, project: { userId } },
    });
    expect(scenes.every((s) => s.videoUrl)).toBe(true);
    const task = await prisma.generationTask.create({
      data: {
        projectId,
        type: "EXPORT",
        status: "COMPLETED",
        input: { operationId },
        output: { videoUrl: "/uploads/" + projectId + ".mp4" },
      },
    });
    return Response.json({ taskId: task.id });
  },
}));
afterAll(() => prisma.$disconnect());
async function fixture(count: number) {
  const owner = await prisma.user.create({
    data: { email: randomUUID() + "@example.test", credits: 90000 },
  });
  const brief: CreationBrief = {
    title: "渡口",
    requirements: "最后一班船已经离岸，母亲在岸边等女儿回家。",
    audience: "都市",
    style: "电影写实",
    aspectRatio: "9:16",
    seconds: 30,
    episodeCount: count,
  };
  const row = await prisma.generationTask.create({
    data: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      input: {
        kind: "creation_agent",
        userId: owner.id,
        brief,
        configId: "config",
        modelId: "model",
      },
    },
  });
  const result = await prisma.$transaction((tx) =>
    persistCreationArtifacts(tx, owner.id, row.id, brief, {
      episodes: Array.from({ length: count }, (_, i) => ({
        title: "渡口" + (i + 1),
        shots: Array.from({ length: 3 }, (_, j) => ({
          heading: i + 1 + "-" + (j + 1) + " 外 日 码头",
          location: "码头",
          description: "阿青挥手。",
          speaker: "阿青",
          dialogue: "等等我！",
          duration: 10,
          cameraMovement: "跟拍",
          characters: ["阿青"],
        })),
      })),
      assets: [{ kind: "character", name: "阿青", description: "白色外套" }],
    })
  );
  await prisma.generationTask.update({
    where: { id: row.id },
    data: { output: { status: "ready", brief, result } },
  });
  const run = (await readCreationRun(owner.id, row.id))!;
  for (let i = 1; i <= count; i++)
    await seedJudgment(owner.id, result.screenplayId!, i, [
      ["character", "阿青", "image"],
    ]);
  return { user: owner.id, run };
}
async function until(id: string, user: string, runId: string, status: string) {
  for (let i = 0; i < 120; i++) {
    const receipt = await readSeriesReceipt(user, runId);
    if (receipt?.series?.status === status) return receipt;
    if (
      receipt?.series?.status === "blocked" ||
      receipt?.series?.status === "failed"
    )
      throw Error(receipt.text + JSON.stringify(receipt.series.episodes));
    await stepSeries(id);
  }
  throw Error("全剧任务未到达" + status);
}
it("全剧10集从对话确认到10份独立成片，重放、刷新、无越权", async () => {
  const { user, run } = await fixture(10);
  const message = {
    thread: run.id,
    requestId: randomUUID(),
    message: "按照整个流程生成全部都10集视频",
    control: "production" as const,
  };
  await submitCreationTurn(user, message);
  await expect
    .poll(
      async () =>
        (await readCreationConversation(user, run.id)).series?.series?.total
    )
    .toBe(10);
  const id = (await readSeriesReceipt(user, run.id))!.series!.id;
  await Promise.all([stepSeries(id), stepSeries(id)]);
  const plan = await until(id, user, run.id, "awaiting_confirmation");
  expect(plan.series!.episodes).toHaveLength(10);
  expect(await readSeriesReceipt("stranger", run.id)).toBeUndefined();
  expect(
    await prisma.generationTask.count({
      where: {
        projectId: { in: run.result!.episodes.map((e) => e.projectId) },
      },
    })
  ).toBe(0);
  const approve = {
    thread: run.id,
    message: "确认全剧制作",
    seriesId: id,
    requestId: randomUUID(),
  };
  await submitCreationTurn(user, approve);
  await submitCreationTurn(user, approve);
  await expect
    .poll(async () => (await readSeriesReceipt(user, run.id))?.series?.status)
    .toBe("running");
  for (let i = 0; i < 500; i++) {
    const row = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
    });
    const data = row.output as unknown as {
      status: string;
      episodes: { executionId?: string }[];
    };
    if (data.status !== "running") break;
    for (const ep of data.episodes)
      if (ep.executionId) {
        const task = await prisma.generationTask.findUniqueOrThrow({
          where: { id: ep.executionId },
        });
        if ((task.output as { status: string }).status === "running")
          await runAssistantExecution(task.id);
      }
    await stepSeries(id);
  }
  const complete = await until(id, user, run.id, "completed");
  expect(complete.series?.completed).toBe(10);
  expect(complete.series!.credits).toBe(plan.series!.credits);
  for (const episode of complete.series!.episodes)
    expect(episode).toMatchObject({
      stage: "delivery",
      sceneCount: 3,
      checked: 3,
      retries: 0,
      spent: 0,
      reserved: 0,
    });
  expect(new Set(complete.series!.episodes.map((e) => e.download)).size).toBe(
    10
  );
  expect(
    (await readCreationConversation(user, run.id)).nodes.filter(
      (n) => n.type === "export"
    )
  ).toHaveLength(10);
  expect(
    (
      await performSeriesCommand(user, run, {
        command: "series",
        seriesAction: "plan",
      })
    ).series?.id
  ).toBe(id);
  expect(
    await prisma.generationTask.count({
      where: {
        type: "EXPORT",
        projectId: { in: run.result!.episodes.map((e) => e.projectId) },
      },
    })
  ).toBe(10);
}, 90000);
it("集数不符、旧确认、停止和正文变化均不能下单", async () => {
  const { user, run } = await fixture(2);
  expect(
    (
      await performSeriesCommand(user, run, {
        command: "series",
        seriesAction: "plan",
        seriesCount: 10,
      })
    ).series
  ).toBeUndefined();
  const plan = await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "plan",
  });
  const id = plan.series!.id;
  await until(id, user, run.id, "awaiting_confirmation");
  await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "confirm",
    seriesId: "old",
  });
  expect((await readSeriesReceipt(user, run.id))?.series?.status).toBe(
    "awaiting_confirmation"
  );
  await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "stop",
  });
  await until(id, user, run.id, "stopped");
  const retry = await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "resume",
  });
  expect(retry.series?.id).not.toEqual(id);
  const second = retry.series!.id;
  await until(second, user, run.id, "awaiting_confirmation");
  for (const seriesAction of ["stop", "resume"] as const) {
    const stale = await performSeriesCommand(user, run, {
      command: "series",
      seriesAction,
      seriesId: id,
    });
    expect(stale.text).toContain("全剧计划已更新");
    expect((await readSeriesReceipt(user, run.id))?.series).toMatchObject({
      id: second,
      status: "awaiting_confirmation",
    });
  }
  await prisma.project.update({
    where: { id: run.result!.episodes[0].projectId },
    data: { inputText: "已变更" },
  });
  await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "confirm",
    seriesId: second,
  });
  await until(second, user, run.id, "blocked");
  expect(
    await prisma.generationTask.count({
      where: {
        projectId: { in: run.result!.episodes.map((e) => e.projectId) },
        type: "EXPORT",
      },
    })
  ).toBe(0);
});

it.each([true, false])(
  "停止全剧只联动本次安排的剧本写作，管理写作 %s",
  async (managesScript) => {
    const { user, run } = await fixture(1);
    const task = await prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        input: { kind: "creation_agent", userId: user, brief: run.brief },
        output: { status: "writing", brief: run.brief },
      },
    });
    const writing = (await readCreationRun(user, task.id))!;
    const plan = await performSeriesCommand(
      user,
      writing,
      { command: "series", seriesAction: "plan" },
      managesScript
    );
    expect(plan.series?.status).toBe("waiting_script");
    expect(plan.series?.episodes[0].stage).toBe("script");
    const id = plan.series!.id;
    await performSeriesCommand(user, writing, {
      command: "series",
      seriesAction: "stop",
      seriesId: id,
    });
    await until(id, user, writing.id, "stopped");
    expect((await readCreationRun(user, writing.id))?.status).toBe(
      managesScript ? "stopped" : "writing"
    );
    // 此处模拟的在写任务不能被其他用例的全局恢复扫描拾取。
    await prisma.generationTask.delete({ where: { id: task.id } });
  }
);

async function startEpisode() {
  const { user, run } = await fixture(1);
  const series = await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "plan",
  });
  const id = series.series!.id;
  const plan = await until(id, user, run.id, "awaiting_confirmation");
  await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "confirm",
    seriesId: id,
  });
  await stepSeries(id);
  await stepSeries(id);
  const parent = await prisma.generationTask.findUniqueOrThrow({
    where: { id },
  });
  const executionId = (
    parent.output as unknown as { episodes: { executionId: string }[] }
  ).episodes[0].executionId;
  const child = await readAssistantExecution(user, executionId);
  expect(child.status).toBe("running");
  return { user, run, id, child, plan };
}

it("未选定妆的一次性角色随起画图出镜，视频及核验不索要角色卡", async () => {
  const { user, child, plan } = await startEpisode();
  const projectId = child.projectId;
  expect(plan.series!.episodes[0].shots?.map((shot) => shot.source)).toEqual([
    "still",
    "still",
    "still",
  ]);
  const sceneId = child.plan.sceneIds[0];
  const locationKey = "码头";
  await prisma.scene.update({
    where: { id: sceneId },
    data: { locationKey, imageUrl: "/still.png" },
  });
  await prisma.projectLocation.upsert({
    where: { projectId_locationKey: { projectId, locationKey } },
    create: { projectId, locationKey, imageUrl: "/room.png" },
    update: { imageUrl: "/room.png" },
  });
  const input = {
    userId: user,
    projectId,
    runId: child.id,
    operationKey: "test",
    kind: "video" as const,
    options: {},
    maxCost: 0,
  };
  const context = await seriesImageReferences(input, sceneId);
  expect(context.trusted).toBe(true);
  expect(context.names).toEqual(["阿青"]);
  expect(context.cardNames).toEqual([]);
  expect(context.prompt).toContain("阿青");
  const video = await seriesVideoInputs(input, sceneId, "still");
  expect(video.first).toBe("/still.png");
  expect(video.images).toEqual(["/room.png"]);
  expect(video.labels).toContain("阿青");
});

it("全剧停止请求已保存时，即使子任务先抢到执行权也不能领新动作", async () => {
  const { user, run, id, child } = await startEpisode();
  await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "stop",
    seriesId: id,
  });
  await runAssistantExecution(child.id);
  const stopped = await readAssistantExecution(user, child.id);
  expect(stopped.steps.every((step) => step.status === "pending")).toBe(true);
  await until(id, user, run.id, "stopped");
  expect((await readAssistantExecution(user, child.id)).status).toBe("stopped");
});

it("回执未知时不重发，原任务成功后沿用原计划和已授权额度继续", async () => {
  const { user, run, id, child } = await startEpisode();
  const taskId = randomUUID();
  await mutateExecution(child.id, user, (state) => {
    state.status = "paused";
    state.requiresAttention = true;
    state.steps[0].status = "unknown";
    state.steps[0].taskId = taskId;
    state.budget.reserved = state.steps[0].maxCredits;
  });
  await stepSeries(id);
  const waiting = await readSeriesReceipt(user, run.id);
  expect(waiting?.series?.episodes[0].detail).toContain("不重复提交");
  reconcile.mockResolvedValueOnce({
    status: "completed",
    result: { actualCost: 0, taskId },
  });
  await runAssistantExecution(child.id, true);
  await stepSeries(id);
  const resumed = await readAssistantExecution(user, child.id);
  expect(resumed.status).toBe("running");
  expect(resumed.steps[0]).toMatchObject({ status: "completed", taskId });
  expect(resumed.steps[1].status).toBe("pending");
  expect(resumed.budget).toEqual(child.budget);
  expect(
    (await readSeriesReceipt(user, run.id))?.series?.episodes[0].retries
  ).toBe(0);
});

it.each([false, true])(
  "只给明确失败、无部分产物的原任务安排重试，含部分结果 %s",
  async (partial) => {
    const { user, run, id, child } = await startEpisode();
    const step = child.steps[0];
    const task = await prisma.generationTask.create({
      data: {
        type: "IMAGE_GENERATE",
        status: "FAILED",
        projectId: child.projectId,
        input: {
          userId: user,
          executionRunId: child.id,
          operationKey: "assistant:" + child.id + ":" + step.id,
        },
        output: partial ? { partialSegments: [{ url: "/test.mp4" }] } : {},
      },
    });
    await mutateExecution(child.id, user, (state) => {
      state.status = "paused";
      state.requiresAttention = true;
      state.steps[0].status = "failed";
      state.steps[0].taskId = task.id;
    });
    await stepSeries(id);
    const pending = await readSeriesReceipt(user, run.id);
    expect(pending?.series?.episodes[0].retries).toBe(partial ? 0 : 1);
    expect((await readAssistantExecution(user, child.id)).steps[0].status).toBe(
      "failed"
    );
    if (partial) {
      expect(pending?.series?.status).toBe("blocked");
      return;
    }
    const parent = await prisma.generationTask.findUniqueOrThrow({
      where: { id },
    });
    const state = parent.output as unknown as {
      episodes: { retryAt: number }[];
    };
    state.episodes[0].retryAt = Date.now() - 1000;
    await prisma.generationTask.update({
      where: { id },
      data: { output: state },
    });
    await stepSeries(id);
    const resumed = await readAssistantExecution(user, child.id);
    expect(resumed.status).toBe("running");
    expect(resumed.steps[0]).toMatchObject({
      status: "pending",
      id: step.id + ":retry1",
    });
    expect(resumed.steps[0].taskId).toBeUndefined();
    expect(resumed.budget).toEqual(child.budget);
  }
);

it("仅替换当前待确认清单，重复重提取、旧确认和开拍后的重提取均无效", async () => {
  const { user, run } = await fixture(1);
  const start = await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "plan",
  });
  const id = start.series!.id;
  const old = await until(id, user, run.id, "awaiting_confirmation");
  const extract = (seriesId: string) =>
    performSeriesCommand(user, run, {
      command: "series",
      seriesAction: "reextract",
      seriesId,
    });
  const attempts = await Promise.all([extract(id), extract(id)]);
  const replaced = attempts.flatMap((r) => (r.series ? [r.series] : []));
  expect(replaced).toHaveLength(1);
  expect(replaced[0]).toMatchObject({ status: "planning", reextracting: true });
  const nextId = replaced[0].id;
  expect(nextId).not.toBe(id);
  const next = await until(nextId, user, run.id, "awaiting_confirmation");
  expect(next.series?.credits).toBe(old.series?.credits);
  expect(next.series?.episodes[0].projectId).toBe(
    old.series?.episodes[0].projectId
  );
  expect(
    (await performSeriesCommand(user, run, old.pending!)).series
  ).toBeUndefined();
  expect(
    (await performSeriesCommand(user, run, next.pending!)).series?.status
  ).toBe("running");
  expect((await extract(nextId)).series).toBeUndefined();
  expect((await readSeriesReceipt(user, run.id))?.series?.status).toBe(
    "running"
  );
  await performSeriesCommand(user, run, {
    command: "series",
    seriesAction: "stop",
    seriesId: nextId,
  });
  await stepSeries(nextId);
});

async function emptyCanvas() {
  const { user, run } = await fixture(1);
  const result = {
    ...run.result!,
    episodes: [],
    storyboardId: "screenplay:" + run.result!.screenplayId,
  };
  const assetIds = result.assetIds!;
  expect(assetIds.length).toBeGreaterThan(0);
  await prisma.generationTask.update({
    where: { id: run.id },
    data: {
      output: {
        workflow: "screenplay",
        status: "ready",
        brief: run.brief,
        writingWorkspaceId: result.screenplayId,
        result,
      },
    },
  });
  const current = (await readCreationRun(user, run.id))!;
  const series = async (status: string) =>
    prisma.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        input: { kind: "creation_series_run", runId: run.id, userId: user },
        output: { status, episodes: [] },
      },
    });
  const live = () =>
    prisma.libraryAsset.count({
      where: { userId: user, id: { in: assetIds }, deletedAt: null },
    });
  return { user, current, assetIds, series, live };
}

it("空制作计划不建任务、不清理画布，旧零集任务也不能假完成", async () => {
  const { user, current, assetIds, series, live } = await emptyCanvas();
  const plan = await performSeriesCommand(user, current, {
    command: "series",
    seriesAction: "plan",
  });
  expect(plan.series).toBeUndefined();
  expect(plan.text).toContain("尚未交接");
  const workspace = await prisma.writingWorkspace.findUniqueOrThrow({
    where: { id: current.writingWorkspaceId },
    select: { id: true, version: true },
  });
  await expect(
    controlScreenplaySeries(user, workspace.id, {
      action: "plan",
      expectedVersion: workspace.version,
    })
  ).rejects.toThrow("尚未交接");
  expect(await readSeriesReceipt(user, current.id)).toBeUndefined();
  const old = await series("planning");
  await stepSeries(old.id);
  const persisted = await prisma.generationTask.findUniqueOrThrow({
    where: { id: old.id },
  });
  expect(persisted.output).toMatchObject({ status: "blocked", episodes: [] });
  expect(persisted.output).not.toHaveProperty("assetDecisions");
  expect(await live()).toBe(assetIds.length);
  expect((await readSeriesReceipt(user, current.id))?.series?.status).toBe(
    "blocked"
  );
  expect(
    (
      await performSeriesCommand(user, current, {
        command: "series",
        seriesAction: "resume",
        seriesId: old.id,
      })
    ).series
  ).toBeUndefined();
});

it("创作 Agent 只恢复同一空计划误清理的原档案，错误批次、错账号、重放不得改动", async () => {
  const { user, current, assetIds, series, live } = await emptyCanvas();
  const old = await series("planning");
  const deletedAt = new Date();
  await prisma.libraryAsset.updateMany({
    where: { id: { in: assetIds }, userId: user },
    data: { deletedAt, version: { increment: 1 } },
  });
  await prisma.generationTask.update({
    where: { id: old.id },
    data: {
      output: {
        status: "completed",
        episodes: [],
        selectedAssetIds: [],
        assetDecisions: assetIds.map((assetId) => ({
          assetId,
          selected: false,
          occurrences: 0,
          shots: [],
        })),
      },
    },
  });
  const restore = (account: string, at = deletedAt) =>
    performSeriesCommand(account, current, {
      command: "series",
      seriesAction: "restore_assets",
      seriesId: old.id,
      deletedAt: at,
    });
  await expect(restore(randomUUID())).rejects.toThrow();
  await expect(
    restore(user, new Date(deletedAt.getTime() - 1))
  ).rejects.toThrow();
  expect(await live()).toBe(0);
  const saved = await restore(user);
  expect(saved.text).toContain("已恢复");
  expect(await live()).toBe(assetIds.length);
  expect((await readSeriesReceipt(user, current.id))?.series?.status).toBe(
    "blocked"
  );
  await expect(restore(user)).rejects.toThrow();
  expect(
    await prisma.libraryAsset.count({
      where: { id: { in: assetIds }, userId: user, version: 3 },
    })
  ).toBe(assetIds.length);
});

it("正常成片核价只筛选出镜引用，略过的档案保留原版本", async () => {
  const { user, run } = await fixture(1);
  const other = await prisma.$transaction((tx) =>
    persistCreationAssets(tx, user, run.id, [
      { kind: "prop", name: "台灯", description: "未出场的台灯" },
    ])
  );
  const id = [...other.values()][0];
  const result = { ...run.result!, assetIds: [...run.result!.assetIds!, id] };
  await prisma.generationTask.update({
    where: { id: run.id },
    data: { output: { status: "ready", brief: run.brief, result } },
  });
  const plan = await performSeriesCommand(
    user,
    { ...run, result },
    { command: "series", seriesAction: "plan" }
  );
  const quote = await until(
    plan.series!.id,
    user,
    run.id,
    "awaiting_confirmation"
  );
  expect(quote.series?.assetDecisions).toContainEqual(
    expect.objectContaining({ name: "阿青", selected: true })
  );
  expect(quote.series?.assetDecisions?.some((d) => d.assetId === id)).toBe(
    false
  );
  expect(await prisma.libraryAsset.findUnique({ where: { id } })).toMatchObject(
    { version: 1, deletedAt: null }
  );
});

it("关闭创作 Agent 后，手动全剧制作仍能从排期推进到完成", async () => {
  vi.stubEnv("CREATION_AGENT_ENABLED", "0");
  const { user, run } = await fixture(2);
  const scheduled = await performSeriesCommand(
    user,
    run,
    { command: "series", seriesAction: "plan" },
    false
  );
  const plan = await until(
    scheduled.series!.id,
    user,
    run.id,
    "awaiting_confirmation"
  );
  const approved = await performSeriesCommand(
    user,
    run,
    {
      command: "series",
      seriesAction: "confirm",
      seriesId: plan.series!.id,
      budget: plan.series!.credits,
    },
    false
  );
  expect(approved.series?.status).toBe("running");
  for (let i = 0; i < 115; i++) {
    const row = await prisma.generationTask.findUniqueOrThrow({
      where: { id: plan.series!.id },
    });
    const data = row.output as unknown as {
      status: string;
      episodes: { executionId?: string }[];
    };
    if (data.status !== "running") break;
    for (const episode of data.episodes)
      if (episode.executionId) {
        const task = await prisma.generationTask.findUniqueOrThrow({
          where: { id: episode.executionId },
        });
        if ((task.output as { status: string }).status === "running")
          await runAssistantExecution(task.id);
      }
    await stepSeries(plan.series!.id);
  }
  const complete = await until(plan.series!.id, user, run.id, "completed");
  expect(complete.series?.completed).toBe(2);
  expect(
    complete.series?.episodes.every((episode) => episode.stage === "delivery")
  ).toBe(true);
  vi.unstubAllEnvs();
});
