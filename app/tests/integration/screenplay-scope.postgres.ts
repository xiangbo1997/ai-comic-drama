import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/short-video/hash";
import {
  defaultWritingSettings,
  nextWritingStep,
} from "@/lib/screenplay/contracts";
import type {
  WritingArtifactKind,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  computeWritingDependencies,
  readWritingWorkspace,
  pauseWritingWorkspace,
  resumeWritingWorkspace,
  startWritingJob,
  writingJson,
} from "@/services/screenplay/store";
import {
  claimWritingJob,
  commitWritingResult,
  runOneWritingJob,
} from "@/services/screenplay/worker";
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({
    model: "local-test",
    apiKey: "never-sent",
  })),
}));
vi.mock("@/services/screenplay/generation", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/services/screenplay/generation")
  >()),
  generateWritingArtifact: vi.fn(async () => {
    throw new Error("本测试不得调用模型");
  }),
}));
let owner = "";
beforeAll(async () => {
  process.env.SCREENPLAY_WRITING_ENABLED = "true";
  owner = `writing-scope-${randomUUID()}`;
  await prisma.user.create({
    data: { id: owner, email: `${owner}@example.test` },
  });
});
afterAll(async () => prisma.$disconnect());
async function saveArtifact(
  workspaceId: string,
  kind: WritingArtifactKind,
  unitKey: string,
  content: Record<string, unknown> = {}
) {
  const snapshot = await readWritingWorkspace(owner, workspaceId);
  const dependenciesHash = computeWritingDependencies(snapshot, kind, unitKey);
  const artifact = await prisma.writingArtifact.create({
    data: { workspaceId, kind, unitKey, version: 1 },
  });
  const text = `${kind}:${unitKey}`;
  const revision = await prisma.writingRevision.create({
    data: {
      artifactId: artifact.id,
      number: 1,
      content: writingJson(content),
      text,
      contentHash: stableHash({ content, text }),
      dependenciesHash,
      inputManifest: {},
      source: "fixture",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { currentRevisionId: revision.id },
  });
  await prisma.writingReview.create({
    data: {
      revisionId: revision.id,
      contentHash: revision.contentHash,
      dependenciesHash,
      status: "pass",
      report: { status: "pass", issues: [], dimensions: [], readManifest: [] },
    },
  });
  return { artifact, revision };
}
async function fixture() {
  const workspace = await prisma.writingWorkspace.create({
    data: {
      userId: owner,
      operationId: randomUUID(),
      title: "仅续写第二集",
      settings: writingJson({
        ...defaultWritingSettings(),
        requirements: "母亲重开老号",
        configId: "local",
        modelId: "local-test",
        specification: {
          medium: "short_drama",
          episodeCount: 3,
          targetEpisodeSeconds: 90,
        },
      }),
    },
  });
  const units = [1, 2, 3].map((order) => ({
    key: `e${order}`,
    order,
    title: `第${order}集`,
    summary: `第${order}集完整因果`,
    unitType: "episode" as const,
    parentKey: null,
  }));
  await prisma.writingUnit.createMany({
    data: units.map((u) => ({ ...u, workspaceId: workspace.id })),
  });
  await saveArtifact(workspace.id, "skeleton", "global", { characters: [] });
  const plan = await saveArtifact(workspace.id, "plan", "global", { units });
  await saveArtifact(workspace.id, "outline", "e2");
  await saveArtifact(workspace.id, "beats", "e2");
  const scope = { planRevisionId: plan.revision.id, unitKeys: ["e2"] };
  return { workspace, plan, scope };
}
async function queueSecond(
  f: Awaited<ReturnType<typeof fixture>>,
  budgetLimit = 10
) {
  const snapshot = await readWritingWorkspace(owner, f.workspace.id);
  return startWritingJob(owner, f.workspace.id, {
    action: "script",
    artifactKind: "script",
    unitKey: "e2",
    expectedVersion: snapshot.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit,
    scope: f.scope,
  });
}
async function finishCurrent(snapshot: WritingSnapshot) {
  const job = await claimWritingJob(owner);
  expect(job?.id).toBe(snapshot.activeJob?.id);
  const current = await readWritingWorkspace(owner, snapshot.id);
  const target = current.artifacts.find(
    (a) => a.kind === job!.artifactKind && a.unitKey === job!.unitKey
  );
  return commitWritingResult(
    job!.id,
    job!.leaseToken!,
    job!.fence,
    job!.action === "review"
      ? {
          text: target!.text,
          content: target!.content,
          review: {
            contentHash: target!.contentHash,
            dependenciesHash: target!.dependenciesHash,
            status: "pass",
            dimensions: [],
            issues: [],
            readManifest: [
              {
                id: target!.revisionId,
                hash: target!.contentHash,
                scope: "full",
              },
            ],
            model: "local-test",
            summary: "固定数据库测试凭证",
            createdAt: new Date().toISOString(),
          },
        }
      : { text: "第二集正文", content: { title: "第二集" } }
  );
}
it("真实DB：范围只写e2、继承审核e2，完成不假称全剧完成或调final_review", async () => {
  const f = await fixture();
  const snapshot = await readWritingWorkspace(owner, f.workspace.id);
  expect(nextWritingStep(snapshot, f.scope)).toMatchObject({
    action: "script",
    unitKey: "e2",
  });
  const queued = await queueSecond(f);
  expect(queued.runScope).toEqual(f.scope);
  const scripted = await finishCurrent(queued);
  expect(scripted?.activeJob).toMatchObject({
    action: "review",
    unitKey: "e2",
  });
  const completed = await finishCurrent(scripted!);
  expect(completed).toMatchObject({
    status: "scope_completed",
    activeJob: null,
    runScope: f.scope,
  });
  const jobs = await prisma.writingJob.findMany({
    where: { workspaceId: f.workspace.id },
  });
  expect(jobs.map((j) => j.unitKey)).toEqual(["e2", "e2"]);
  expect(jobs.some((j) => j.action === "final_review")).toBe(false);
  expect(
    completed?.artifacts.some((a) => a.kind === "script" && a.unitKey === "e1")
  ).toBe(false);
});
it("真实DB：预算停止后resume保留范围，不回头写e1或扩大e3", async () => {
  const f = await fixture();
  const queued = await queueSecond(f, 1);
  // 仅模拟一次真实提交已占用预算；本测试不调用模型。
  await prisma.writingWorkspace.update({
    where: { id: f.workspace.id },
    data: { budgetUsed: 1 },
  });
  const stopped = await finishCurrent(queued);
  expect(stopped).toMatchObject({
    status: "needs_review",
    activeJob: null,
    runScope: f.scope,
  });
  const resumed = await resumeWritingWorkspace(owner, f.workspace.id, {
    expectedVersion: stopped!.version,
    budgetLimit: 3,
  });
  expect(resumed.activeJob).toMatchObject({ action: "review", unitKey: "e2" });
  expect(resumed.runScope).toEqual(f.scope);
  const done = await finishCurrent(resumed);
  expect(done?.status).toBe("scope_completed");
  const again = await resumeWritingWorkspace(owner, f.workspace.id, {
    expectedVersion: done!.version,
  });
  expect(again).toMatchObject({ status: "scope_completed", activeJob: null });
});
it("真实DB：范围绑定当前规划版本，拒绝外来/重复/乱序单元与范围外任务", async () => {
  const f = await fixture();
  const base = {
    action: "script" as const,
    artifactKind: "script" as const,
    unitKey: "e2",
    expectedVersion: 1,
    auto: true,
  };
  for (const scope of [
    { ...f.scope, unitKeys: ["foreign"] },
    { ...f.scope, unitKeys: ["e2", "e2"] },
    { ...f.scope, unitKeys: ["e3", "e2"] },
    { ...f.scope, unitKeys: [] },
    { ...f.scope, planRevisionId: "old-plan" },
  ]) {
    await expect(
      startWritingJob(owner, f.workspace.id, {
        ...base,
        idempotencyKey: randomUUID(),
        scope,
      })
    ).rejects.toThrow();
  }
  await expect(
    startWritingJob(owner, f.workspace.id, {
      ...base,
      unitKey: "e1",
      idempotencyKey: randomUUID(),
      scope: f.scope,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingJob.count({ where: { workspaceId: f.workspace.id } })
  ).toBe(0);
});
it("真实DB：规划更版后旧范围resume拒绝；显式全剧入口清空scope且hash区分范围", async () => {
  const f = await fixture();
  const queued = await queueSecond(f, 1);
  await prisma.writingWorkspace.update({
    where: { id: f.workspace.id },
    data: { budgetUsed: 1 },
  });
  const stopped = await finishCurrent(queued);
  const newRevision = await prisma.writingRevision.create({
    data: {
      artifactId: f.plan.artifact.id,
      number: 2,
      text: f.plan.revision.text,
      content: writingJson(f.plan.revision.content),
      contentHash: f.plan.revision.contentHash,
      dependenciesHash: f.plan.revision.dependenciesHash,
      inputManifest: {},
      source: "human",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: f.plan.artifact.id },
    data: { currentRevisionId: newRevision.id },
  });
  await expect(
    resumeWritingWorkspace(owner, f.workspace.id, {
      expectedVersion: stopped!.version,
      budgetLimit: 20,
    })
  ).rejects.toMatchObject({ status: 409 });
  const current = await readWritingWorkspace(owner, f.workspace.id);
  const cleared = await startWritingJob(owner, f.workspace.id, {
    action: "review",
    artifactKind: "plan",
    unitKey: "global",
    expectedVersion: current.version,
    idempotencyKey: randomUUID(),
    auto: true,
    budgetLimit: 20,
    scope: null,
  });
  expect(cleared.runScope).toBeNull();
  const stored = await prisma.writingJob.findUniqueOrThrow({
    where: { id: cleared.activeJob!.id },
  });
  expect((stored.snapshot as { scope: unknown }).scope).toBeNull();
});

it("真实DB：暂停恢复仍沿用授权范围，同幂等key不同scope拒绝", async () => {
  const f = await fixture();
  const input = {
    action: "script" as const,
    artifactKind: "script" as const,
    unitKey: "e2",
    expectedVersion: 1,
    idempotencyKey: randomUUID(),
    auto: true,
    scope: f.scope,
  };
  const queued = await startWritingJob(owner, f.workspace.id, input);
  await expect(
    startWritingJob(owner, f.workspace.id, {
      ...input,
      scope: { ...f.scope, unitKeys: ["e2", "e3"] },
    })
  ).rejects.toMatchObject({ status: 409 });
  const paused = await pauseWritingWorkspace(owner, f.workspace.id);
  expect(paused.runScope).toEqual(f.scope);
  const resumed = await resumeWritingWorkspace(owner, f.workspace.id, {
    expectedVersion: paused.version,
  });
  expect(resumed.activeJob).toMatchObject({ action: "script", unitKey: "e2" });
  expect(resumed.runScope).toEqual(f.scope);
  expect(resumed.activeJob?.id).not.toBe(queued.activeJob?.id);
  await pauseWritingWorkspace(owner, f.workspace.id);
});
it("真实DB：范围任务不能伪装单元key生成全局规划", async () => {
  const f = await fixture();
  await expect(
    startWritingJob(owner, f.workspace.id, {
      action: "plan",
      artifactKind: "plan",
      unitKey: "e2",
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      auto: true,
      scope: f.scope,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingJob.count({ where: { workspaceId: f.workspace.id } })
  ).toBe(0);
});
it("真实DB：领取后发现规划更版，提交前拒绝scope且不占budget/不发模型", async () => {
  const f = await fixture();
  // 避免前一用例留下的全剧队列影响当前用户领取。
  await prisma.writingJob.updateMany({
    where: { userId: owner, status: "QUEUED" },
    data: { status: "CANCELLED", stopRequestedAt: new Date() },
  });
  const queued = await queueSecond(f);
  const replacement = await prisma.writingRevision.create({
    data: {
      artifactId: f.plan.artifact.id,
      number: 2,
      text: f.plan.revision.text,
      content: writingJson(f.plan.revision.content),
      contentHash: f.plan.revision.contentHash,
      dependenciesHash: f.plan.revision.dependenciesHash,
      inputManifest: {},
      source: "human",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: f.plan.artifact.id },
    data: { currentRevisionId: replacement.id },
  });
  expect(await runOneWritingJob(owner)).toBe(true);
  const stopped = await readWritingWorkspace(owner, f.workspace.id);
  expect(stopped).toMatchObject({
    status: "failed",
    budgetUsed: 0,
    runScope: f.scope,
  });
  expect(
    await prisma.writingAttempt.count({
      where: { jobId: queued.activeJob!.id },
    })
  ).toBe(0);
  const { generateWritingArtifact } =
    await import("@/services/screenplay/generation");
  expect(generateWritingArtifact).not.toHaveBeenCalled();
});

it("真实DB：局部暂停后手动单元审稿不丢原授权，resume不得扩成全剧", async () => {
  const f = await fixture();
  await queueSecond(f);
  const paused = await pauseWritingWorkspace(owner, f.workspace.id);
  const manual = await startWritingJob(owner, f.workspace.id, {
    action: "review",
    artifactKind: "outline",
    unitKey: "e2",
    expectedVersion: paused.version,
    idempotencyKey: randomUUID(),
    auto: false,
  });
  expect(manual.runScope).toEqual(f.scope);
  // 历史面板仅保留最近30条任务，授权查询仍须找到更早的自动范围。
  const manualJob = await prisma.writingJob.findUniqueOrThrow({
    where: { id: manual.activeJob!.id },
  });
  await prisma.writingJob.createMany({
    data: Array.from({ length: 35 }, (_, index) => ({
      workspaceId: f.workspace.id,
      userId: owner,
      idempotencyKey: randomUUID(),
      inputHash: `manual-${index}`,
      action: "review",
      artifactKind: "outline",
      unitKey: "e2",
      status: "COMPLETED",
      baseVersion: 1,
      dependenciesHash: manualJob.dependenciesHash,
      snapshot: { auto: false, scope: null },
      runEpoch: 0,
    })),
  });
  expect((await readWritingWorkspace(owner, f.workspace.id)).runScope).toEqual(
    f.scope
  );
  // 通过暂停模拟手动步骤已停止，不触发不必要的模型调用。
  const stopped = await pauseWritingWorkspace(owner, f.workspace.id);
  const resumed = await resumeWritingWorkspace(owner, f.workspace.id, {
    expectedVersion: stopped.version,
  });
  expect(resumed.runScope).toEqual(f.scope);
  expect(resumed.activeJob).toMatchObject({ action: "script", unitKey: "e2" });
  await pauseWritingWorkspace(owner, f.workspace.id);
});

it("真实DB：单步请求不能改写自动授权范围", async () => {
  const f = await fixture();
  await expect(
    startWritingJob(owner, f.workspace.id, {
      action: "script",
      artifactKind: "script",
      unitKey: "e2",
      expectedVersion: 1,
      idempotencyKey: randomUUID(),
      auto: false,
      scope: f.scope,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingJob.count({ where: { workspaceId: f.workspace.id } })
  ).toBe(0);
});
