import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { chatCompletion } from "@/services/ai";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import { applyStoryCard } from "@/lib/screenplay/story-card";
import { questionForAuthor } from "@/lib/screenplay/desk";
import type { WritingReview, WritingSnapshot } from "@/lib/screenplay/types";
import { openInAgent } from "@/services/director/script-thread";
import { preflightWritingGeneration } from "@/services/screenplay/generation";
import {
  buildWritingGenerationContext,
  createWritingWorkspace,
  deleteWritingWorkspace,
  editWritingArtifact,
  listWritingWorkspaces,
  pauseWritingWorkspace,
  readWritingWorkspace,
  startWritingFromStory,
  updateWritingWorkspace,
} from "@/services/screenplay/store";
import {
  readStoryCards,
  startStoryCards,
} from "@/services/screenplay/story-card";
import {
  claimWritingJob,
  commitWritingResult,
} from "@/services/screenplay/worker";

vi.mock("@/lib/ai-config", async (original) => ({
  ...(await original<typeof import("@/lib/ai-config")>()),
  getUserLLMConfig: vi.fn(async () => ({ model: "local", apiKey: "unused" })),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));

const owner = `desk-${randomUUID()}`;
const other = `desk-other-${randomUUID()}`;
const card = {
  protagonist: "沈桂兰，借钱给儿子买房的母亲",
  goal: "拿回养老钱",
  obstacle: "儿子只肯付一个月租金",
  ending: "",
};
const settings = (ending = "") =>
  applyStoryCard(
    {
      ...defaultWritingSettings("short_drama"),
      configId: "local",
      modelId: "local",
      aspectRatio: "16:9",
      specification: {
        medium: "short_drama",
        episodeCount: 1,
        targetEpisodeSeconds: 120,
      },
    },
    "母亲要回养老钱",
    { ...card, ending }
  );
const idea = (state: WritingSnapshot) =>
  state.artifacts.find(({ kind }) => kind === "idea")!;
const skeleton = (state: WritingSnapshot) =>
  state.artifacts.find(({ kind }) => kind === "skeleton");
// 每个用例从空队列开始，不接手上一个用例排着的任务。
beforeEach(() =>
  prisma.writingJob.updateMany({
    where: { userId: owner },
    data: { status: "CANCELLED" },
  })
);
const create = (ending?: string) =>
  createWritingWorkspace(owner, {
    title: "房本",
    settings: settings(ending),
    operationId: randomUUID(),
  });
const start = (state: WritingSnapshot) =>
  startWritingFromStory(owner, state.id, {
    expectedVersion: state.version,
    revisionId: idea(state).revisionId,
  });
async function writeSkeleton() {
  const job = (await claimWritingJob(owner))!;
  return (await commitWritingResult(job.id, job.leaseToken!, job.fence, {
    content: {
      title: "房本",
      ending: "她签下自己的租约",
      endingOptions: ["她签下自己的租约", "儿子还清欠款"],
    },
    text: "沈桂兰搬进出租屋。",
  }))!;
}

beforeAll(async () => {
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  process.env.CREATION_AGENT_ENABLED = "true";
  await prisma.user.createMany({
    data: [owner, other].map((id) => ({ id, email: `${id}@example.test` })),
  });
});
afterAll(() => prisma.$disconnect());

it("点开始就写故事结构，不先打分；写完自动检查", async () => {
  let state = await create();
  const before = state;
  state = await start(state);
  expect(state.activeJob).toMatchObject({
    action: "skeleton",
    directorContinuation: true,
  });
  // 作者确认不能记成模型审核通过。
  expect(idea(state).review).toBeNull();
  const revision = await prisma.writingRevision.findUniqueOrThrow({
    where: { id: idea(state).revisionId },
  });
  expect(revision.inputManifest).toMatchObject({
    requirementsConfirmedBy: "author",
  });
  // 重复点击不会多排一个任务。
  await expect(start(before)).rejects.toThrow();
  expect(
    await prisma.writingJob.count({ where: { workspaceId: state.id } })
  ).toBe(1);
  // 没有模型审核的故事也能通过真实的写作前检查，并要求只按一个结局写。
  const context = await buildWritingGenerationContext(
    prisma,
    owner,
    state.id,
    "skeleton",
    "skeleton",
    "global"
  );
  expect(() => preflightWritingGeneration(context)).not.toThrow();
  state = await writeSkeleton();
  expect(state.activeJob).toMatchObject({
    action: "review",
    artifactKind: "skeleton",
  });
});

it("正文没写时换结局，故事结构重写，旧稿还在历史里", async () => {
  let state = await start(await create());
  state = await writeSkeleton();
  const old = skeleton(state)!.revisionId;
  await pauseWritingWorkspace(owner, state.id);
  state = await readWritingWorkspace(owner, state.id);
  state = await updateWritingWorkspace(owner, state.id, {
    settings: settings("儿子还清欠款"),
    expectedVersion: state.version,
  });
  state = await start(state);
  expect(state.activeJob).toMatchObject({ action: "skeleton" });
  expect(skeleton(state)?.revisionId ?? "").toBe("");
  expect(await prisma.writingRevision.count({ where: { id: old } })).toBe(1);
});

it("没改故事，继续写不丢故事结构", async () => {
  let state = await start(await create("团圆"));
  state = await writeSkeleton();
  const old = skeleton(state)!.revisionId;
  await pauseWritingWorkspace(owner, state.id);
  state = await start(await readWritingWorkspace(owner, state.id));
  expect(skeleton(state)!.revisionId).toBe(old);
  expect(state.activeJob).toMatchObject({ action: "review" });
});

it("作者改过的故事结构锁着，换故事也不清掉", async () => {
  let state = await start(await create("团圆"));
  state = await writeSkeleton();
  await pauseWritingWorkspace(owner, state.id);
  state = await readWritingWorkspace(owner, state.id);
  state = await editWritingArtifact(owner, state.id, {
    artifactId: skeleton(state)!.id,
    expectedVersion: state.version,
    text: "沈桂兰自己写的故事。",
  });
  state = await updateWritingWorkspace(owner, state.id, {
    settings: settings("儿子还清欠款"),
    expectedVersion: state.version,
  });
  state = await start(state);
  expect(skeleton(state)!.text).toBe("沈桂兰自己写的故事。");
  expect(skeleton(state)!.locked).toBe(true);
  expect(["review", "parse"]).toContain(state.activeJob?.action);
});

it("写作中不能删；暂停后能删，只从列表里隐藏", async () => {
  const state = await start(await create());
  const job = (await claimWritingJob(owner))!;
  await prisma.writingJob.update({
    where: { id: job.id },
    data: { status: "SUBMITTING" },
  });
  await expect(deleteWritingWorkspace(owner, state.id)).rejects.toThrow("暂停");
  await expect(deleteWritingWorkspace(other, state.id)).rejects.toThrow();
  await prisma.writingJob.update({
    where: { id: job.id },
    data: { status: "FAILED" },
  });
  await deleteWritingWorkspace(owner, state.id);
  expect(
    (await listWritingWorkspaces(owner)).some(({ id }) => id === state.id)
  ).toBe(false);
  await expect(readWritingWorkspace(owner, state.id)).rejects.toThrow();
  expect(
    await prisma.writingRevision.count({
      where: { artifact: { workspaceId: state.id } },
    })
  ).toBeGreaterThan(0);
});

it("去 Agent 创作打开同一份剧本，重复点是同一个会话", async () => {
  let state = await create("团圆");
  state = await startWritingFromStory(owner, state.id, {
    expectedVersion: state.version,
    revisionId: idea(state).revisionId,
  });
  await deleteJobs(state.id);
  const [first, second] = await Promise.all([
    openInAgent(owner, state.id),
    openInAgent(owner, state.id),
  ]);
  expect(first).toEqual(second);
  expect(first.href).toMatch(/^\/creation-agent\?project=.+/);
  await expect(openInAgent(other, state.id)).rejects.toThrow();
  const task = await prisma.generationTask.findFirstOrThrow({
    where: { input: { path: ["userId"], equals: owner }, type: "SCRIPT_PARSE" },
    orderBy: { createdAt: "desc" },
  });
  expect(JSON.stringify(task.input)).toContain("16:9");
});
const deleteJobs = (workspaceId: string) =>
  prisma.writingJob.updateMany({
    where: { workspaceId },
    data: { status: "CANCELLED" },
  });

it("故事卡任务落库，重复提交只调用一次，失败写清原因", async () => {
  const input = {
    idea: "家庭伦理",
    extra: "",
    episodeCount: 1,
    seconds: 120,
    configId: "",
    modelId: "",
    seen: [],
  };
  const full = { title: "房本", ...card, ending: "团圆" };
  vi.mocked(chatCompletion).mockResolvedValueOnce(
    JSON.stringify({ kind: "directions", cards: [full, full, full] })
  );
  const operation = randomUUID();
  const run = await startStoryCards(owner, operation, input);
  expect(await readStoryCards(owner, operation)).toEqual({
    status: "processing",
  });
  expect(await startStoryCards(owner, operation, input)).toBeNull();
  await run!();
  expect(await readStoryCards(owner, operation)).toMatchObject({
    status: "completed",
    result: { kind: "directions" },
  });
  await expect(readStoryCards(other, operation)).rejects.toThrow();
  const broken = randomUUID();
  vi.mocked(chatCompletion).mockResolvedValueOnce('{"kind":"card","cards":[]}');
  await (await startStoryCards(owner, broken, input))!();
  expect(await readStoryCards(owner, broken)).toMatchObject({
    status: "failed",
    error: expect.stringContaining("再试一次"),
  });
});

it("以前单独审过、证据不足的规划：继续写会重查；查过仍要作者点头时只问一个问题，同意后重写", async () => {
  let state = await create("团圆");
  state = await start(state);
  state = await writeSkeleton();
  const review = async (
    status: "pass" | "unknown",
    issues: WritingReview["issues"] = []
  ) => {
    const job = (await claimWritingJob(owner))!;
    const target = state.artifacts.find(
      ({ revisionId }) => revisionId === job.targetRevisionId
    )!;
    return (await commitWritingResult(job.id, job.leaseToken!, job.fence, {
      content: target.content,
      text: target.text,
      review: {
        status,
        summary: "",
        dimensions: [],
        issues,
        contentHash: target.contentHash,
        dependenciesHash: target.dependenciesHash,
        readManifest: [],
        model: "local",
        createdAt: new Date().toISOString(),
      },
    }))!;
  };
  state = await review("pass");
  expect(state.activeJob?.action).toBe("plan");
  const plan = (await claimWritingJob(owner))!;
  state = (await commitWritingResult(plan.id, plan.leaseToken!, plan.fence, {
    content: { title: "房本" },
    text: "第1集 她被赶出门。",
  }))!;
  // 改成以前逐步点出来的审核：没有交给导演。
  await prisma.$executeRaw`UPDATE "WritingJob" SET snapshot = snapshot - 'directorContinuation' WHERE "workspaceId" = ${state.id}`;
  const issue = {
    severity: "warning" as const,
    status: "INSUFFICIENT_EVIDENCE" as const,
    repair: "author" as const,
    location: "第1集",
    message: "没写清谁有钥匙",
    evidence: "",
    proposedChange: "让儿子交出钥匙",
  };
  state = await review("unknown", [issue]);
  expect(state.activeJob).toBeNull();
  expect(questionForAuthor(state)).toBeUndefined();
  state = await start(state);
  expect(state.activeJob).toMatchObject({
    action: "review",
    artifactKind: "plan",
    directorContinuation: true,
  });
  state = await review("unknown", [issue]);
  expect(questionForAuthor(state)?.issue.message).toBe("没写清谁有钥匙");
  await expect(start(state)).rejects.toThrow("没写清谁有钥匙");
  state = await startWritingFromStory(owner, state.id, {
    expectedVersion: state.version,
    revisionId: idea(state).revisionId,
    acceptAdvice: true,
  });
  expect(state.activeJob).toMatchObject({
    action: "plan",
    directorContinuation: true,
  });
  const job = await prisma.writingJob.findUniqueOrThrow({
    where: { id: state.activeJob!.id },
  });
  expect(job.snapshot).toMatchObject({
    directorGuidance: { advice: "没写清谁有钥匙 让儿子交出钥匙" },
  });
});
