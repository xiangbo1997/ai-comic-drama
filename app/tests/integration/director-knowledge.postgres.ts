import { randomUUID } from "node:crypto";
import { afterAll, afterEach, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { createApprovedWritingWorkspace } from "../fixtures/screenplay-requirements";
import { GET, POST } from "@/app/api/assistant/knowledge/route";
import { directorContext } from "@/services/director-context";
import { orchestrate } from "@/services/director-pipeline";

const user = vi.hoisted(() => ({ id: "" }));
vi.mock("@/lib/auth", () => ({
  auth: async () => (user.id ? { user } : null),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { default: async () => ({ success: true }) },
}));
afterAll(() => prisma.$disconnect());
const created: string[] = [];
afterEach(async () => {
  await prisma.assistantThread.deleteMany({
    where: { userId: { in: created.splice(0) } },
  });
  user.id = "";
});
const url = "http://localhost/api/assistant/knowledge?";
const get = (query: string) => GET(new NextRequest(url + query));
const post = (query: string, confirmActionId: string) =>
  POST(
    new NextRequest(url + query, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ confirmActionId }),
    })
  );
it("按真实版本和归属分发单步，两次确认只生成一个写作任务", async () => {
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  expect((await get("workspaceId=abc")).status).toBe(401);
  const owner = randomUUID();
  user.id = owner;
  created.push(owner);
  await prisma.user.create({
    data: { id: owner, email: owner + "@example.test" },
  });
  const w = await createApprovedWritingWorkspace(owner, {
    operationId: randomUUID(),
    title: "双城",
    settings: {
      ...defaultWritingSettings(),
      requirements: "两个家庭重建信任与友谊",
      configId: "local",
      modelId: "local-test",
    },
  });
  const query = "workspaceId=" + w.id;
  const response = await get(query);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  const report = await response.json();
  expect(report.action).toMatchObject({
    gate: "G1",
    model: "local-test",
    version: w.version,
  });
  expect(report.knowledge).toContainEqual(
    expect.objectContaining({
      gate: "G0",
      source: "review",
      status: "active",
      revisionId: w.artifacts[0].revisionId,
    })
  );
  expect((await get(query + "&projectId=other")).status).toBe(400);
  expect((await get(query + "&" + query)).status).toBe(400);
  user.id = randomUUID();
  expect((await get(query)).status).toBe(404);
  expect((await post(query, report.action.id)).status).toBe(404);
  user.id = owner;
  expect((await post(query, "f".repeat(64))).status).toBe(409);
  expect(await prisma.writingJob.count({ where: { workspaceId: w.id } })).toBe(
    0
  );
  const results = await Promise.all([
    post(query, report.action.id),
    post(query, report.action.id),
  ]);
  expect(results.map((r) => r.status)).toContain(202);
  expect(results.every((r) => [202, 409].includes(r.status))).toBeTruthy();
  expect((await post(query, report.action.id)).status).toBe(409);
  const jobs = await prisma.writingJob.findMany({
    where: { workspaceId: w.id },
  });
  expect(jobs).toHaveLength(1);
  expect(jobs[0]).toMatchObject({
    action: "skeleton",
    baseVersion: w.version,
    status: "QUEUED",
  });
  const live = await (await get(query)).json();
  expect(live.stages[1].state).toBe("running");
  expect(live.action).toBeUndefined();
  // 此测试没有启动 worker，隔离库内将样例停在终态。
  await prisma.writingJob.update({
    where: { id: jobs[0].id },
    data: { status: "CANCELLED" },
  });
  const base = {
    scope: "workspace" as const,
    scopeId: w.id,
    title: w.title,
    message: "核对故事",
  };
  const old = orchestrate({
    ...base,
    writing: {
      ...w,
      artifacts: w.artifacts.map((a) => ({ ...a, stale: true, locked: true })),
    },
  });
  expect(old.stages[0].state).toBe("stale");
  expect(
    old.knowledge
      .filter((k) => k.source === "review")
      .every((k) => k.status === "stale")
  ).toBe(true);
  expect(old.action).toBeUndefined();
});
it("只返回所选系列的故事、记忆、镜头证据，排除供应商输入和其他项目", async () => {
  const owner = randomUUID();
  user.id = owner;
  created.push(owner);
  await prisma.user.create({
    data: { id: owner, email: owner + "@example.test" },
  });
  const series = await prisma.series.create({
    data: {
      userId: owner,
      title: "修表",
      storyBible: {
        version: 1,
        theme: "守时",
        characters: [
          { name: "老周", state: "刚回来", forbiddenChanges: "不能戴表" },
        ],
      },
    },
  });
  await prisma.assistantThread.create({
    data: {
      userId: owner,
      seriesId: series.id,
      scopeKey: "series:" + series.id,
      memoryContent: "对白：不要旁白",
      memoryVersion: 5,
    },
  });
  const project = await prisma.project.create({
    data: {
      userId: owner,
      seriesId: series.id,
      title: "老钟",
      episodeNumber: 1,
      generationParams: { secret: "never-projected" },
      scenes: {
        create: {
          order: 1,
          description: "门口",
          duration: 1,
          dialogue: "我还记得你和我之间的约定。",
        },
      },
    },
  });
  await prisma.generationTask.create({
    data: {
      type: "EXPORT",
      projectId: project.id,
      status: "COMPLETED",
      input: {},
      output: {
        videoUrl: "https://private.invalid/download?secret=never-projected",
        size: 4000,
        verification: {
          scope: "encoded_file_technical",
          technicalStatus: "passed",
          contentHash: "video-1",
          observed: {
            width: 720,
            height: 1280,
            hasAudio: true,
            durationSec: 60,
          },
        },
      },
    },
  });
  const context = await directorContext(owner, {
    seriesId: series.id,
    episode: 1,
    message: "镜头语言",
  });
  expect(context?.report.projectId).toBe(project.id);
  const text = JSON.stringify(context?.report);
  expect(context?.report.stages[12]).toMatchObject({
    state: "review",
    detail: expect.stringContaining("文件技术检查通过"),
  });
  expect(text).toContain("存在音轨");
  expect(text).toContain("守时");
  expect(text).toContain("不能戴表");
  expect(text).toContain("不要旁白");
  expect(text).toContain("第1镜");
  expect(text).not.toContain("never-projected");
  expect(
    await directorContext(owner, { seriesId: series.id, episode: 2 })
  ).toBeNull();
  expect(
    await directorContext(randomUUID(), { seriesId: series.id })
  ).toBeNull();
});
