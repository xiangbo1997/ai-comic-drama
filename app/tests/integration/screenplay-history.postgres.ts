import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/short-video/hash";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  computeWritingDependencies,
  editWritingArtifact,
  snapshotWritingWorkspace,
  writingJson,
} from "@/services/screenplay/store";
import {
  readWritingHistory,
  restoreWritingRevision,
} from "@/services/screenplay/history";

let owner = "",
  other = "";
beforeAll(async () => {
  owner = `writing-history-${randomUUID()}`;
  other = `writing-history-other-${randomUUID()}`;
  await prisma.user.createMany({
    data: [owner, other].map((id) => ({ id, email: `${id}@example.test` })),
  });
});
afterAll(async () => prisma.$disconnect());

async function fixture() {
  const workspace = await prisma.writingWorkspace.create({
    data: {
      userId: owner,
      operationId: randomUUID(),
      title: "历史恢复",
      settings: writingJson({
        ...defaultWritingSettings(),
        requirements: "母亲拿回老号的钥匙",
      }),
    },
  });
  const artifact = await prisma.writingArtifact.create({
    data: {
      workspaceId: workspace.id,
      kind: "skeleton",
      unitKey: "global",
      version: 2,
      confirmed: true,
    },
  });
  const content = { title: "旧稿", characters: [] };
  const revisions = [];
  for (const [index, text] of [
    "A：我拿回钥匙。",
    "B：我把钥匙交给儿子。",
    "保留失败候选",
  ].entries()) {
    revisions.push(
      await prisma.writingRevision.create({
        data: {
          artifactId: artifact.id,
          number: index + 1,
          content,
          text,
          contentHash: stableHash({ content, text }),
          dependenciesHash: "fixture",
          inputManifest: {},
          source: "human",
          candidate: index === 2,
        },
      })
    );
  }
  await prisma.writingArtifact.update({
    where: { id: artifact.id },
    data: { currentRevisionId: revisions[1].id },
  });
  await prisma.writingReview.create({
    data: {
      revisionId: revisions[0].id,
      contentHash: revisions[0].contentHash,
      dependenciesHash: "fixture",
      status: "pass",
      report: { status: "pass", dimensions: [], issues: [], readManifest: [] },
    },
  });
  const downstream = await prisma.writingArtifact.create({
    data: {
      workspaceId: workspace.id,
      kind: "plan",
      unitKey: "global",
      version: 1,
      confirmed: true,
    },
  });
  const snapshot = await snapshotWritingWorkspace(prisma, owner, workspace.id);
  const dependenciesHash = computeWritingDependencies(
    snapshot,
    "plan",
    "global"
  );
  const downstreamRevision = await prisma.writingRevision.create({
    data: {
      artifactId: downstream.id,
      number: 1,
      text: "B版本规划",
      content: {},
      contentHash: "downstream",
      dependenciesHash,
      inputManifest: {},
      source: "fixture",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: downstream.id },
    data: { currentRevisionId: downstreamRevision.id },
  });
  await prisma.writingReview.create({
    data: {
      revisionId: downstreamRevision.id,
      contentHash: downstreamRevision.contentHash,
      dependenciesHash,
      status: "pass",
      report: { status: "pass", dimensions: [], issues: [], readManifest: [] },
    },
  });
  return { workspace, artifact, revisions, downstream };
}

it("真实DB：历史按对象降序分页，只读且返回当前/候选标记", async () => {
  const f = await fixture();
  const first = await readWritingHistory(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    limit: 2,
  });
  expect(first.revisions.map((r) => r.version)).toEqual([3, 2]);
  expect(first.revisions[0]).toMatchObject({
    candidate: true,
    isCurrent: false,
  });
  expect(first.revisions[1]).toMatchObject({
    candidate: false,
    isCurrent: true,
  });
  expect(first.nextCursor).toBe(f.revisions[1].id);
  const last = await readWritingHistory(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    cursor: first.nextCursor!,
    limit: 2,
  });
  expect(last.revisions.map((r) => r.id)).toEqual([f.revisions[0].id]);
  expect(last.revisions[0].review).toMatchObject({
    status: "pass",
    contentHash: f.revisions[0].contentHash,
  });
  expect(last.nextCursor).toBeNull();
  expect(
    (
      await prisma.writingWorkspace.findUniqueOrThrow({
        where: { id: f.workspace.id },
      })
    ).version
  ).toBe(1);
});

it("真实DB：历史读取拒绝跨用户、跨对象cursor和已删除工作区", async () => {
  const f = await fixture(),
    another = await fixture();
  await expect(
    readWritingHistory(other, f.workspace.id, { artifactId: f.artifact.id })
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    readWritingHistory(owner, f.workspace.id, {
      artifactId: another.artifact.id,
    })
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    readWritingHistory(owner, f.workspace.id, {
      artifactId: f.artifact.id,
      cursor: another.revisions[0].id,
    })
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    readWritingHistory(owner, f.workspace.id, {
      artifactId: f.artifact.id,
      limit: 21,
    })
  ).rejects.toThrow();
  await prisma.writingWorkspace.update({
    where: { id: f.workspace.id },
    data: { deletedAt: new Date() },
  });
  await expect(
    readWritingHistory(owner, f.workspace.id, { artifactId: f.artifact.id })
  ).rejects.toMatchObject({ status: 404 });
});

it("真实DB：A-B-A恢复创建新人工稿，锁定/投影待解析/旧审核不能复活，下游过时", async () => {
  const f = await fixture();
  const before = await prisma.writingRevision.findMany({
    where: { artifactId: f.artifact.id },
    orderBy: { number: "asc" },
  });
  const restored = await restoreWritingRevision(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    revisionId: f.revisions[0].id,
    expectedVersion: 1,
  });
  const current = restored.artifacts.find((a) => a.id === f.artifact.id)!;
  expect(current).toMatchObject({
    text: f.revisions[0].text,
    contentHash: f.revisions[0].contentHash,
    locked: true,
    confirmed: false,
    projectionStatus: "stale",
    review: null,
  });
  expect(current.revisionId).not.toBe(f.revisions[0].id);
  expect(restored).toMatchObject({
    version: 2,
    status: "paused",
    activeJob: null,
  });
  const after = await prisma.writingRevision.findMany({
    where: { artifactId: f.artifact.id },
    orderBy: { number: "asc" },
  });
  expect(after.slice(0, 3)).toEqual(before);
  expect(after[3]).toMatchObject({
    number: 4,
    source: "human",
    candidate: false,
    inputManifest: { restoredFromRevisionId: f.revisions[0].id },
  });
  expect(
    await prisma.writingReview.count({ where: { revisionId: after[3].id } })
  ).toBe(0);
  expect(
    restored.artifacts.find((a) => a.id === f.downstream.id)
  ).toMatchObject({
    stale: true,
    confirmed: false,
    review: { status: "stale" },
  });
  const history = await readWritingHistory(owner, f.workspace.id, {
    artifactId: f.artifact.id,
  });
  expect(history.revisions[0]).toMatchObject({
    restoredFromRevisionId: f.revisions[0].id,
    version: 4,
  });
});

it("真实DB：并发恢复仅一个CAS提交；旧版本重试不能新增稿件", async () => {
  const f = await fixture();
  const input = {
    artifactId: f.artifact.id,
    revisionId: f.revisions[0].id,
    expectedVersion: 1,
  };
  const results = await Promise.allSettled([
    restoreWritingRevision(owner, f.workspace.id, input),
    restoreWritingRevision(owner, f.workspace.id, input),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.find((r) => r.status === "rejected")).toMatchObject({
    reason: { status: 409 },
  });
  expect(
    await prisma.writingRevision.count({ where: { artifactId: f.artifact.id } })
  ).toBe(4);
});

it("真实DB：候选不能借恢复绕过采用校验，外来版本与跨用户恢复不写入", async () => {
  const f = await fixture(),
    another = await fixture();
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: f.artifact.id,
      revisionId: f.revisions[2].id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: f.artifact.id,
      revisionId: another.revisions[0].id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    restoreWritingRevision(other, f.workspace.id, {
      artifactId: f.artifact.id,
      revisionId: f.revisions[0].id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 404 });
  expect(
    await prisma.writingRevision.count({ where: { artifactId: f.artifact.id } })
  ).toBe(3);
});

it("真实DB：恢复停止旧排队与在途任务，晚结果只留候选", async () => {
  const f = await fixture();
  const snapshot = await snapshotWritingWorkspace(
    prisma,
    owner,
    f.workspace.id
  );
  const base = {
    workspaceId: f.workspace.id,
    userId: owner,
    inputHash: "test",
    action: "skeleton",
    artifactKind: "skeleton",
    unitKey: "global",
    baseVersion: 1,
    targetRevisionId: f.revisions[1].id,
    dependenciesHash: computeWritingDependencies(
      snapshot,
      "skeleton",
      "global"
    ),
    snapshot: {},
    runEpoch: 1,
  };
  const queued = await prisma.writingJob.create({
    data: { ...base, idempotencyKey: randomUUID() },
  });
  const active = await prisma.writingJob.create({
    data: {
      ...base,
      idempotencyKey: randomUUID(),
      status: "PROCESSING",
      fence: 1,
      leaseToken: randomUUID(),
    },
  });
  await prisma.writingWorkspace.update({
    where: { id: f.workspace.id },
    data: { activeJobId: active.id, status: "running" },
  });
  const restored = await restoreWritingRevision(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    revisionId: f.revisions[0].id,
    expectedVersion: 1,
  });
  expect(
    (await prisma.writingJob.findUniqueOrThrow({ where: { id: queued.id } }))
      .status
  ).toBe("CANCELLED");
  expect(
    (await prisma.writingJob.findUniqueOrThrow({ where: { id: active.id } }))
      .stopRequestedAt
  ).not.toBeNull();
  const { commitWritingResult } = await import("@/services/screenplay/worker");
  const late = await commitWritingResult(
    active.id,
    active.leaseToken!,
    active.fence,
    { content: {}, text: "迟到的旧模型稿" }
  );
  expect(late?.artifacts.find((a) => a.id === f.artifact.id)?.revisionId).toBe(
    restored.artifacts.find((a) => a.id === f.artifact.id)?.revisionId
  );
  expect(
    late?.artifacts.find((a) => a.id === f.artifact.id)?.candidate?.text
  ).toBe("迟到的旧模型稿");
});

it("真实DB：历史规划外的正文仍可读，不可直接恢复成隐形当前稿", async () => {
  const f = await fixture();
  await prisma.writingRevision.updateMany({
    where: { artifactId: f.downstream.id },
    data: { content: { units: [{ key: "ep-1" }] } },
  });
  const archived = await prisma.writingArtifact.create({
    data: { workspaceId: f.workspace.id, kind: "script", unitKey: "ep-99" },
  });
  const revision = await prisma.writingRevision.create({
    data: {
      artifactId: archived.id,
      number: 1,
      text: "旧规划第99集",
      content: {},
      contentHash: "old",
      dependenciesHash: "old",
      inputManifest: {},
      source: "human",
    },
  });
  await prisma.writingArtifact.update({
    where: { id: archived.id },
    data: { currentRevisionId: revision.id },
  });
  expect(
    (
      await readWritingHistory(owner, f.workspace.id, {
        artifactId: archived.id,
      })
    ).revisions[0].id
  ).toBe(revision.id);
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: archived.id,
      revisionId: revision.id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingRevision.count({ where: { artifactId: archived.id } })
  ).toBe(1);
});

it("真实DB：候选正式采用后可在人改之后从历史恢复，未采用稿仍不能绕过", async () => {
  const f = await fixture();
  const snapshot = await snapshotWritingWorkspace(
    prisma,
    owner,
    f.workspace.id
  );
  await prisma.writingRevision.update({
    where: { id: f.revisions[2].id },
    data: {
      dependenciesHash: computeWritingDependencies(
        snapshot,
        "skeleton",
        "global"
      ),
    },
  });
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: f.artifact.id,
      revisionId: f.revisions[2].id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  const candidateBefore = await prisma.writingRevision.findUniqueOrThrow({
    where: { id: f.revisions[2].id },
  });
  const applied = await editWritingArtifact(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    expectedVersion: 1,
    applyCandidateRevisionId: f.revisions[2].id,
  });
  const candidateAfter = await prisma.writingRevision.findUniqueOrThrow({
    where: { id: f.revisions[2].id },
  });
  const { candidate: beforeFlag, ...originalPayload } = candidateBefore;
  const { candidate: afterFlag, ...adoptedPayload } = candidateAfter;
  expect(beforeFlag).toBe(true);
  expect(afterFlag).toBe(false);
  expect(adoptedPayload).toEqual(originalPayload);
  expect(
    (
      await prisma.writingRevision.findUniqueOrThrow({
        where: { id: f.revisions[2].id },
      })
    ).candidate
  ).toBe(false);
  const edited = await editWritingArtifact(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    expectedVersion: applied.version,
    text: "又改过的人稿",
  });
  const restored = await restoreWritingRevision(owner, f.workspace.id, {
    artifactId: f.artifact.id,
    revisionId: f.revisions[2].id,
    expectedVersion: edited.version,
  });
  expect(restored.artifacts.find((a) => a.id === f.artifact.id)).toMatchObject({
    text: f.revisions[2].text,
    locked: true,
    projectionStatus: "stale",
    review: null,
  });
  expect(
    restored.artifacts.find((a) => a.id === f.artifact.id)?.revisionId
  ).not.toBe(f.revisions[2].id);
});

it("真实DB：恢复前集使远处后续正文失效，没有正式稿的对象不可恢复", async () => {
  const f = await fixture();
  const scripts: Array<{ artifact: { id: string }; revision: { id: string } }> =
    [];
  for (const order of [1, 2, 5]) {
    await prisma.writingUnit.create({
      data: {
        workspaceId: f.workspace.id,
        key: `ep-${order}`,
        order,
        unitType: "episode",
        title: `第${order}集`,
        summary: "老号重开",
      },
    });
    const artifact = await prisma.writingArtifact.create({
      data: {
        workspaceId: f.workspace.id,
        kind: "script",
        unitKey: `ep-${order}`,
        version: 1,
        confirmed: true,
      },
    });
    const revision = await prisma.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: 1,
        text: `第${order}集正文`,
        content: {},
        contentHash: `script-${order}`,
        dependenciesHash: "fixture",
        inputManifest: {},
        source: "human",
      },
    });
    await prisma.writingArtifact.update({
      where: { id: artifact.id },
      data: { currentRevisionId: revision.id },
    });
    scripts.push({ artifact, revision });
  }
  const empty = await prisma.writingArtifact.create({
    data: { workspaceId: f.workspace.id, kind: "outline", unitKey: "ep-1" },
  });
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: empty.id,
      revisionId: scripts[0].revision.id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 404 });
  const restored = await restoreWritingRevision(owner, f.workspace.id, {
    artifactId: scripts[0].artifact.id,
    revisionId: scripts[0].revision.id,
    expectedVersion: 1,
  });
  expect(
    restored.artifacts.find((a) => a.id === scripts[0].artifact.id)
      ?.projectionStatus
  ).toBe("stale");
  for (const script of scripts.slice(1)) {
    expect(
      await prisma.writingArtifact.findUniqueOrThrow({
        where: { id: script.artifact.id },
      })
    ).toMatchObject({ stale: true, confirmed: false });
  }
});

it("真实DB：恢复全局规划不能混入与当前集数/体裁不兼容的旧范围", async () => {
  const f = await fixture();
  await prisma.writingWorkspace.update({
    where: { id: f.workspace.id },
    data: {
      settings: writingJson({
        ...defaultWritingSettings(),
        requirements: "重开老号",
        specification: {
          medium: "short_drama",
          episodeCount: 2,
          targetEpisodeSeconds: 90,
        },
      }),
    },
  });
  const incompatible = await prisma.writingRevision.create({
    data: {
      artifactId: f.downstream.id,
      number: 2,
      text: "历史三集大纲",
      content: {
        units: [1, 2, 3].map((order) => ({
          key: `e${order}`,
          order,
          unitType: "episode",
        })),
      },
      contentHash: "old-three",
      dependenciesHash: "old",
      inputManifest: {},
      source: "human",
    },
  });
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: f.downstream.id,
      revisionId: incompatible.id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  const wrongType = await prisma.writingRevision.create({
    data: {
      artifactId: f.downstream.id,
      number: 3,
      text: "历史电影规划",
      content: {
        units: [1, 2].map((order) => ({
          key: `scene${order}`,
          order,
          unitType: "scene",
        })),
      },
      contentHash: "old-film",
      dependenciesHash: "old",
      inputManifest: {},
      source: "human",
    },
  });
  await expect(
    restoreWritingRevision(owner, f.workspace.id, {
      artifactId: f.downstream.id,
      revisionId: wrongType.id,
      expectedVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    await prisma.writingRevision.count({
      where: { artifactId: f.downstream.id },
    })
  ).toBe(3);
});
