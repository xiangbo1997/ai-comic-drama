import { randomUUID } from "node:crypto";
import { beforeAll, afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  computeWritingDependencies,
  snapshotWritingWorkspace,
} from "@/services/screenplay/store";
import { handoffWritingUnit } from "@/services/screenplay/handoff";
import {
  applyWritingToProject,
  readProjectWritingEntry,
} from "@/services/screenplay/project-entry";
let owner = "",
  other = "";
beforeAll(async () => {
  owner = (
    await prisma.user.create({
      data: { email: `writing-handoff-${randomUUID()}@example.test` },
    })
  ).id;
  other = (
    await prisma.user.create({
      data: { email: `writing-other-${randomUUID()}@example.test` },
    })
  ).id;
});
afterAll(async () => prisma.$disconnect());
async function fixture() {
  const settings = {
    ...defaultWritingSettings(),
    requirements: "母亲拿回厨房钥匙",
    specification: {
      medium: "short_drama" as const,
      episodeCount: 2,
      targetEpisodeSeconds: 90,
    },
  };
  const workspace = await prisma.writingWorkspace.create({
    data: {
      userId: owner,
      operationId: randomUUID(),
      title: "交接隔离验证",
      settings,
    },
  });
  await prisma.writingUnit.create({
    data: {
      workspaceId: workspace.id,
      key: "e1",
      order: 1,
      title: "钥匙",
      unitType: "episode",
      summary: "母亲拿回钥匙",
    },
  });
  const skeleton = await prisma.writingArtifact.create({
    data: {
      workspaceId: workspace.id,
      kind: "skeleton",
      unitKey: "global",
      version: 1,
    },
  });
  const skeletonRevision = await prisma.writingRevision.create({
    data: {
      artifactId: skeleton.id,
      number: 1,
      content: {
        characters: [
          { id: "mother", name: "林秀兰", description: "经营老店的母亲" },
        ],
      },
      text: "角色：林秀兰",
      contentHash: "skeletonhash",
      dependenciesHash: "deps",
      inputManifest: {},
      source: "fixture",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: skeleton.id },
    data: { currentRevisionId: skeletonRevision.id },
  });
  const artifact = await prisma.writingArtifact.create({
    data: {
      workspaceId: workspace.id,
      kind: "script",
      unitKey: "e1",
      version: 1,
      confirmed: true,
    },
  });
  const text =
    "第一集\n1-1 内 日 厨房\n人物：林秀兰\n道具：钥匙\n△林秀兰拿起钥匙，推开厨房门。\n林秀兰：店里的事，从今天起我来管。";
  const content = { title: "钥匙", estimatedSeconds: 25 };
  const hash = stableHash({ content, text });
  const revision = await prisma.writingRevision.create({
    data: {
      artifactId: artifact.id,
      number: 1,
      text,
      content,
      contentHash: hash,
      dependenciesHash: "deps",
      inputManifest: {},
      source: "fixture",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { currentRevisionId: revision.id },
  });
  const dynamicSnapshot = await snapshotWritingWorkspace(
    prisma,
    owner,
    workspace.id
  );
  const dependenciesHash = computeWritingDependencies(
    dynamicSnapshot,
    "script",
    "e1"
  );
  await prisma.writingRevision.update({
    where: { id: revision.id },
    data: { dependenciesHash },
  });
  await prisma.writingReview.create({
    data: {
      revisionId: revision.id,
      contentHash: hash,
      dependenciesHash,
      status: "pass",
      report: {
        status: "pass",
        issues: [],
        dimensions: [],
        readManifest: [{ id: revision.id, hash, scope: "full" }],
      },
    },
  });
  return { workspace, artifact, revision };
}
it("confirmed script updates only its linked project input and version", async () => {
  const f = await fixture();
  const params = {
    timedStoryboardDraft: { version: 3 },
    writingSource: {
      workspaceId: f.workspace.id,
      unitKey: "e1",
      revisionId: "old",
    },
  };
  const project = await prisma.project.create({
    data: {
      userId: owner,
      title: "视频项目",
      inputText: "已有分镜输入",
      generationParams: params,
    },
  });
  const input = {
    projectId: project.id,
    unitKey: "e1",
    revisionId: f.revision.id,
    expectedVersion: 1,
  };
  expect(await readProjectWritingEntry(owner, project.id)).toMatchObject({
    workspaceId: f.workspace.id,
    unitKey: "e1",
  });
  expect(await readProjectWritingEntry(other, project.id)).toBeNull();
  await expect(
    applyWritingToProject(owner, f.workspace.id, {
      ...input,
      revisionId: "old",
    })
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    applyWritingToProject(owner, f.workspace.id, input)
  ).resolves.toEqual({ url: `/storyboards?project=${project.id}` });
  const saved = await prisma.project.findUniqueOrThrow({
    where: { id: project.id },
  });
  expect(saved.inputText).toBe(f.revision.text);
  expect(saved.generationParams).toMatchObject({
    ...params,
    writingSource: { ...params.writingSource, revisionId: f.revision.id },
    writingProduction: {
      source: { unitKey: "e1", revisionId: f.revision.id },
      review: { text: "pass", production: "awaiting_verification" },
      assets: {
        characters: ["林秀兰"],
        props: ["钥匙"],
        status: "awaiting_binding",
      },
    },
  });
});
it("same-source concurrent handoff commits one project, producer checkpoint and lineage receipt", async () => {
  const f = await fixture();
  const input = {
    unitKey: "e1",
    revisionId: f.revision.id,
    expectedVersion: 1,
  };
  const [a, b] = await Promise.all([
    handoffWritingUnit(owner, f.workspace.id, input),
    handoffWritingUnit(owner, f.workspace.id, input),
  ]);
  expect(a.projectId).toBe(b.projectId);
  expect(a.producerRunId).toBe(b.producerRunId);
  expect(
    await prisma.writingHandoff.count({
      where: { workspaceId: f.workspace.id },
    })
  ).toBe(1);
  const project = await prisma.project.findUniqueOrThrow({
    where: { id: a.projectId! },
  });
  expect(project.inputText).toBe(f.revision.text);
  expect(project.episodeNumber).toBe(1);
  const task = await prisma.generationTask.findUniqueOrThrow({
    where: { id: a.producerRunId },
  });
  expect((task.output as { completedSteps: string[] }).completedSteps).toEqual([
    "worldview",
    "project",
  ]);
  expect(await prisma.scene.count({ where: { projectId: a.projectId! } })).toBe(
    0
  );
});
it("cross-user handoff rejects; stale review and unconfirmed text cannot create projects", async () => {
  const f = await fixture();
  const input = {
    unitKey: "e1",
    revisionId: f.revision.id,
    expectedVersion: 1,
  };
  await expect(
    handoffWritingUnit(other, f.workspace.id, input)
  ).rejects.toMatchObject({ status: 404 });
  await prisma.writingArtifact.update({
    where: { id: f.artifact.id },
    data: { confirmed: false },
  });
  await expect(
    handoffWritingUnit(owner, f.workspace.id, input)
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingHandoff.count({
      where: { workspaceId: f.workspace.id },
    })
  ).toBe(0);
});
it("same character name in unrelated works never merges production identity", async () => {
  const a = await fixture(),
    b = await fixture();
  const x = await handoffWritingUnit(owner, a.workspace.id, {
    unitKey: "e1",
    revisionId: a.revision.id,
    expectedVersion: 1,
  });
  const y = await handoffWritingUnit(owner, b.workspace.id, {
    unitKey: "e1",
    revisionId: b.revision.id,
    expectedVersion: 1,
  });
  const cx = await prisma.projectCharacter.findMany({
      where: { projectId: x.projectId! },
    }),
    cy = await prisma.projectCharacter.findMany({
      where: { projectId: y.projectId! },
    });
  expect(cx).toHaveLength(1);
  expect(cy).toHaveLength(1);
  expect(cx[0].characterId).not.toBe(cy[0].characterId);
});

it("handoff rechecks live upstream dependencies even when persisted stale is false", async () => {
  const f = await fixture();
  const skeleton = await prisma.writingArtifact.findFirstOrThrow({
    where: { workspaceId: f.workspace.id, kind: "skeleton" },
  });
  const replacement = await prisma.writingRevision.create({
    data: {
      artifactId: skeleton.id,
      number: 2,
      text: "林秀兰的新故事设定",
      content: { characters: [] },
      contentHash: "new-skeleton-hash",
      dependenciesHash: "deps",
      inputManifest: {},
      source: "ai",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: skeleton.id },
    data: { currentRevisionId: replacement.id },
  });
  expect(
    (
      await prisma.writingArtifact.findUniqueOrThrow({
        where: { id: f.artifact.id },
      })
    ).stale
  ).toBe(false);
  await expect(
    handoffWritingUnit(owner, f.workspace.id, {
      unitKey: "e1",
      revisionId: f.revision.id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingHandoff.count({
      where: { workspaceId: f.workspace.id },
    })
  ).toBe(0);
});
it("handoff rejects reviews whose actual reading manifest no longer exists", async () => {
  const f = await fixture();
  await prisma.writingReview.updateMany({
    where: { revisionId: f.revision.id },
    data: {
      report: {
        status: "pass",
        issues: [],
        dimensions: [],
        readManifest: [
          { id: "deleted-revision", hash: "missing", scope: "full" },
        ],
      },
    },
  });
  await expect(
    handoffWritingUnit(owner, f.workspace.id, {
      unitKey: "e1",
      revisionId: f.revision.id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingHandoff.count({
      where: { workspaceId: f.workspace.id },
    })
  ).toBe(0);
});
