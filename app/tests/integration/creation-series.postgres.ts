import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import type { CreationBrief } from "@/lib/creation-agent";
import { persistCreationArtifacts } from "@/services/creation-agent-artifacts";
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
import { readAssistantReviewFingerprint } from "@/services/assistant-execution/review-fingerprint";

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
  reconcileAssistantAction: async () => ({ status: "not_started" }),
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
  for (let i = 0; i < 115; i++) {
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
