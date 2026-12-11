import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import type { AssetPlanRequest, AssetSnapshot } from "@/lib/assets/types";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import {
  adoptAsset,
  adoptAssetRevision,
  copyAsset,
  deleteAsset,
  resolveAssetAttempt,
  listProjectAssetInstances,
  assetUsage,
  bindSceneAssets,
  confirmAssetPlan,
  createAsset,
  createAssetPlan,
  createAssetState,
  createAssetVariant,
  listAssets,
  pauseAssetPlan,
  readAsset,
  readAssetInstance,
  readAssetPlan,
  readSceneAssetBindings,
  recordAssetRender,
  registerAssetMedia,
  requireAssetMedia,
  reviewAssetMedia,
  reviseAsset,
  revokeAssetReview,
  selectAssetMedia,
} from "@/services/assets/store";
let owner = "",
  other = "",
  project = "",
  scene = "";
beforeAll(async () => {
  owner = `asset-owner-${randomUUID()}`;
  other = `asset-other-${randomUUID()}`;
  await prisma.user.createMany({
    data: [
      { id: owner, email: `${owner}@test.invalid`, credits: 500 },
      { id: other, email: `${other}@test.invalid` },
    ],
  });
  project = (
    await prisma.project.create({
      data: { userId: owner, title: "资产隔离测试" },
    })
  ).id;
  scene = (
    await prisma.scene.create({
      data: { projectId: project, order: 0, description: "林秀兰拖着箱子" },
    })
  ).id;
  process.env.ASSET_PRIVATE_MEDIA_DIR = `/tmp/assets-store-${randomUUID()}`;
});
afterAll(async () => {
  await prisma.$disconnect();
});
const create = (kind: "character" | "location" | "prop" = "prop") =>
  createAsset(owner, {
    kind,
    name: "同名资产",
    definition: { description: "主参考" },
    source: { quote: "林秀兰拖着箱子" },
    operationId: randomUUID(),
  });
const req = (): AssetPlanRequest => ({
  configId: "test-config",
  modelId: "test-model",
  count: 2,
  aspectRatio: "1:1",
  prompt: "测试主参考",
  capability: {
    supportsReference: false,
    maxReferences: 0,
    model: "test-model",
    provider: "local",
    version: "1",
  },
  planned: [],
  compiled: [],
  compilerVersion: "assets-v1",
});
async function image(a: AssetSnapshot) {
  const bytes = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const m = await savePrivateAssetImage(owner, bytes);
  return registerAssetMedia(owner, a.id, {
    ...m,
    variantId: a.revision.variants[0].id,
    expectedVersion: a.version,
    operationId: randomUUID(),
    source: "upload",
  });
}
it("真实DB：同操作创建幂等，不同输入或跨owner拒绝", async () => {
  const operationId = randomUUID(),
    input = {
      kind: "prop" as const,
      name: "箱子",
      definition: { description: "红箱" },
      operationId,
    };
  const [a, b] = await Promise.all([
    createAsset(owner, input),
    createAsset(owner, input),
  ]);
  expect(a.id).toBe(b.id);
  await expect(
    createAsset(owner, { ...input, name: "另一物件" })
  ).rejects.toThrow(/操作标识/);
  await expect(readAsset(other, a.id)).rejects.toThrow(/不存在/);
});
it("真实DB：三类真实候选结构完整，同名不合并", async () => {
  const ids = [];
  for (const kind of ["character", "location", "prop"] as const) {
    const a = await create(kind);
    ids.push(a.id);
    expect(a.kind).toBe(kind);
    expect(a.revision.variants[0].media).toEqual([]);
  }
  expect(new Set(ids).size).toBe(3);
  expect(
    (await listAssets(owner, { kind: "location", q: "同名" })).items.every(
      (a) => a.kind === "location"
    )
  ).toBe(true);
});
it("真实DB：双标签CAS仅一人修订成功且历史保留", async () => {
  const a = await create();
  const result = await Promise.allSettled([
    reviseAsset(owner, a.id, {
      expectedVersion: 1,
      name: a.name,
      definition: { color: "blue" },
    }),
    reviseAsset(owner, a.id, {
      expectedVersion: 1,
      name: a.name,
      definition: { color: "green" },
    }),
  ]);
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const updated = await readAsset(owner, a.id);
  expect(updated.revisions).toHaveLength(2);
  expect(updated.revisions.some((r) => r.id === a.currentRevisionId)).toBe(
    true
  );
});
it("真实DB：仅改名不重建美术版本", async () => {
  const a = await create();
  const b = await reviseAsset(owner, a.id, {
    expectedVersion: a.version,
    name: "新名字",
    definition: a.revision.definition,
    source: a.revision.source,
  });
  expect(b.currentRevisionId).toBe(a.currentRevisionId);
  expect(b.version).toBe(2);
});
it("真实DB：上传幂等、媒体内容相同允许不同候选并保留归属", async () => {
  const a = await create();
  const m = await image(a);
  const duplicate = await registerAssetMedia(owner, {
    variantId: m.variantId,
    objectKey: m.objectKey,
    contentHash: m.contentHash,
    mimeType: m.mimeType,
    width: m.width,
    height: m.height,
    byteSize: m.byteSize,
    source: "generated",
  });
  expect(duplicate.id).not.toBe(m.id);
  await expect(requireAssetMedia(other, m.id)).rejects.toThrow(/不存在/);
});
it("真实DB：选定与审核分离，scope、hash和撤销影响可用资格", async () => {
  const a = await create();
  const m = await image(a);
  const selected = await selectAssetMedia(owner, a.id, {
    variantId: m.variantId,
    mediaId: m.id,
    expectedSelectionVersion: 0,
  });
  expect(selected.revision.variants[0].selectedMediaId).toBe(m.id);
  await expect(
    requireAssetMedia(owner, m.id, { purpose: "reference", view: "back" })
  ).rejects.toThrow(/审核/);
  const reviewed = await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    scope: { purpose: "reference", view: "back" },
    status: "approved",
    note: "实际检查背面",
    viewed: true,
  });
  await expect(
    requireAssetMedia(owner, m.id, { purpose: "reference", view: "front" })
  ).rejects.toThrow(/审核/);
  expect(
    (
      await requireAssetMedia(owner, m.id, {
        purpose: "reference",
        view: "back",
      })
    ).id
  ).toBe(m.id);
  expect(reviewed.revision.variants[0].media[0].reviews[0].aiStatus).toBe(
    "unknown"
  );
  await revokeAssetReview(
    owner,
    a.id,
    reviewed.revision.variants[0].media[0].reviews[0].id
  );
  await expect(
    requireAssetMedia(owner, m.id, { purpose: "reference", view: "back" })
  ).rejects.toThrow(/审核/);
});
it("真实DB：主图选择CAS与新设定不得选旧候选", async () => {
  const a = await create();
  const m = await image(a);
  await selectAssetMedia(owner, a.id, {
    variantId: m.variantId,
    mediaId: m.id,
    expectedSelectionVersion: 0,
  });
  await expect(
    selectAssetMedia(owner, a.id, {
      variantId: m.variantId,
      mediaId: m.id,
      expectedSelectionVersion: 0,
    })
  ).rejects.toThrow(/新版本/);
  await reviseAsset(owner, a.id, {
    expectedVersion: a.version,
    name: a.name,
    definition: { color: "pink" },
  });
  await expect(
    selectAssetMedia(owner, a.id, {
      variantId: m.variantId,
      mediaId: m.id,
      expectedSelectionVersion: 1,
    })
  ).rejects.toThrow(/当前/);
});
it("真实DB：变体固定父图，不修改原设定", async () => {
  const a = await create();
  const m = await image(a);
  await selectAssetMedia(owner, a.id, {
    variantId: m.variantId,
    mediaId: m.id,
    expectedSelectionVersion: 0,
  });
  await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    status: "approved",
    scope: { purpose: "主参考" },
    note: "确认基础主锚",
    viewed: true,
  });
  const b = await createAssetVariant(owner, a.id, {
    expectedVersion: a.version,
    revisionId: a.currentRevisionId,
    name: "破损",
    axes: { condition: "broken" },
    parentMediaIds: [m.id],
  });
  expect(b.revision.variants).toHaveLength(2);
  expect(b.revision.variants[1].parentMediaIds).toEqual([m.id]);
  expect(b.currentRevisionId).toBe(a.currentRevisionId);
});
it("真实DB：同款两实例和闪回不可变状态独立，不覆盖持有人", async () => {
  const a = await create();
  const i = await adoptAsset(owner, a.id, {
    projectId: project,
    revisionId: a.currentRevisionId,
    name: "原件",
    operationId: randomUUID(),
  });
  const j = await adoptAsset(owner, a.id, {
    projectId: project,
    revisionId: a.currentRevisionId,
    name: "另一只",
    operationId: randomUUID(),
  });
  expect(i.id).not.toBe(j.id);
  const base = {
    scriptRevisionId: "script1",
    storyBranchId: "main",
    operationId: randomUUID(),
  };
  const intact = await createAssetState(owner, i.id, {
    ...base,
    occurrenceId: "one",
    storyTime: "1",
    data: { condition: "intact" },
  });
  const broken = await createAssetState(owner, i.id, {
    ...base,
    operationId: randomUUID(),
    occurrenceId: "ten",
    storyTime: "10",
    data: { condition: "broken" },
    parentStateId: intact.id,
  });
  const flashback = await createAssetState(owner, i.id, {
    ...base,
    operationId: randomUUID(),
    occurrenceId: "flashback",
    storyTime: "1",
    data: { condition: "intact" },
  });
  const snapshot = await readAssetInstance(owner, i.id);
  expect(snapshot.states.find((s) => s.id === broken.id)?.data.condition).toBe(
    "broken"
  );
  expect(flashback.data.condition).toBe("intact");
  await expect(readAssetInstance(other, i.id)).rejects.toThrow(/不存在/);
});
it("真实DB：生成计划确认幂等、同key改计划拒绝、重复confirm不重复job", async () => {
  const a = await create();
  const p = await createAssetPlan(owner, a.id, {
    variantId: a.revision.variants[0].id,
    expectedVersion: a.version,
    request: req(),
  });
  const key = randomUUID(),
    input = { expectedVersion: 1, planHash: p.planHash, idempotencyKey: key };
  const [x, y] = await Promise.all([
    confirmAssetPlan(owner, p.id, input),
    confirmAssetPlan(owner, p.id, input),
  ]);
  expect(x.jobs).toHaveLength(2);
  expect(y.jobs.map((j) => j.id)).toEqual(x.jobs.map((j) => j.id));
  const q = await createAssetPlan(owner, a.id, {
    variantId: a.revision.variants[0].id,
    expectedVersion: a.version,
    request: req(),
  });
  await expect(
    confirmAssetPlan(owner, q.id, { ...input, planHash: q.planHash })
  ).rejects.toThrow(/不同计划/);
});
it("真实DB：新设定使旧计划不能确认、暂停不重新排队", async () => {
  const a = await create();
  const p = await createAssetPlan(owner, a.id, {
    variantId: a.revision.variants[0].id,
    expectedVersion: a.version,
    request: req(),
  });
  await reviseAsset(owner, a.id, {
    expectedVersion: 1,
    name: a.name,
    definition: { changed: true },
  });
  await expect(
    confirmAssetPlan(owner, p.id, {
      expectedVersion: 1,
      planHash: p.planHash,
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow(/已变更/);
  const b = await create(),
    q = await createAssetPlan(owner, b.id, {
      variantId: b.revision.variants[0].id,
      expectedVersion: b.version,
      request: req(),
    });
  await confirmAssetPlan(owner, q.id, {
    expectedVersion: 1,
    planHash: q.planHash,
    idempotencyKey: randomUUID(),
  });
  const paused = await pauseAssetPlan(owner, q.id);
  expect(paused.status).toBe("PAUSED");
  expect(paused.jobs.every((j) => j.status === "CANCELLED")).toBe(true);
  expect(paused.runEpoch).toBe(1);
  await expect(readAssetPlan(other, q.id)).rejects.toThrow(/不存在/);
});
it("真实DB：冻结绑定保留旧图、新版本不覆盖历史产物", async () => {
  const a = await create();
  const m = await image(a);
  await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    status: "approved",
    scope: { purpose: "reference" },
    note: "已查看",
    viewed: true,
  });
  const i = await adoptAsset(owner, a.id, {
    projectId: project,
    revisionId: a.currentRevisionId,
    name: "原件",
    operationId: randomUUID(),
  });
  const s = await createAssetState(owner, i.id, {
    scriptRevisionId: "script1",
    occurrenceId: "one",
    storyBranchId: "main",
    storyTime: "1",
    data: { condition: "intact" },
    operationId: randomUUID(),
  });
  const b = await bindSceneAssets(owner, scene, {
    expectedVersion: 0,
    scriptRevisionId: "script1",
    occurrenceId: "one",
    storyBranchId: "main",
    storyTime: "1",
    items: [
      {
        instanceId: i.id,
        revisionId: i.revisionId,
        variantId: m.variantId,
        mediaId: m.id,
        contentHash: m.contentHash,
        startStateRevisionId: s.id,
        endStateRevisionId: s.id,
        required: true,
        scope: { purpose: "reference" },
      },
    ],
  });
  const render = await recordAssetRender(owner, {
    sceneId: scene,
    bindingId: b.id,
    kind: "image",
    inputManifest: { binding: b.id },
    inputHash: assetHash(b),
    outputKey: m.objectKey,
    outputHash: m.contentHash,
    scope: { purpose: "reference" },
  });
  await reviseAsset(owner, a.id, {
    expectedVersion: 1,
    name: a.name,
    definition: { changed: true },
  });
  expect(
    (await readSceneAssetBindings(owner, scene)).binding?.items[0].mediaId
  ).toBe(m.id);
  expect((await assetUsage(owner, a.id)).renders[0].id).toBe(render.id);
  await expect(
    bindSceneAssets(owner, scene, {
      expectedVersion: 1,
      scriptRevisionId: "wrong-script",
      occurrenceId: "one",
      storyBranchId: "main",
      storyTime: "1",
      items: b.items,
    })
  ).rejects.toThrow(/脚本版本/);
});

it("真实DB：显式采用新版保留同一实例，旧镜头仍可用旧版本计划", async () => {
  const binding = (await readSceneAssetBindings(owner, scene)).binding!;
  const first = binding.items[0];
  const inst = await readAssetInstance(owner, first.instanceId);
  const asset = await readAsset(owner, inst.assetId);
  const adopted = await adoptAssetRevision(owner, inst.id, {
    revisionId: asset.currentRevisionId,
    expectedVersion: 1,
    operationId: randomUUID(),
  });
  expect(adopted.id).toBe(inst.id);
  expect(adopted.revisionId).toBe(asset.currentRevisionId);
  const rebound = await bindSceneAssets(owner, scene, {
    expectedVersion: 1,
    scriptRevisionId: binding.scriptRevisionId,
    occurrenceId: binding.occurrenceId,
    storyBranchId: binding.storyBranchId,
    storyTime: binding.storyTime,
    items: binding.items,
  });
  const plan = await createAssetPlan(owner, asset.id, {
    variantId: first.variantId,
    expectedVersion: asset.version,
    request: {
      ...req(),
      target: "scene",
      sceneId: scene,
      bindingId: rebound.id,
    },
  });
  expect(plan.variantId).toBe(first.variantId);
  await expect(
    createAssetPlan(owner, asset.id, {
      variantId: first.variantId,
      expectedVersion: asset.version,
      request: {
        ...req(),
        target: "scene",
        sceneId: scene,
        bindingId: "wrong",
      },
    })
  ).rejects.toThrow(/冻结绑定/);
  const clone = await copyAsset(owner, asset.id, {
    name: "复制独立身份",
    operationId: randomUUID(),
  });
  expect(clone.id).not.toBe(asset.id);
  expect(clone.revision.source.copyOfAssetId).toBe(asset.id);
});
it("真实DB：采用与状态跨作品越权被拒", async () => {
  const a = await create();
  const otherProject = await prisma.project.create({
    data: { title: "另一用户", userId: other },
  });
  await expect(
    adoptAsset(owner, a.id, {
      projectId: otherProject.id,
      revisionId: a.currentRevisionId,
      name: "侵入",
      operationId: randomUUID(),
    })
  ).rejects.toThrow(/不存在/);
  const i = await adoptAsset(owner, a.id, {
    projectId: project,
    revisionId: a.currentRevisionId,
    name: "原件",
    operationId: randomUUID(),
  });
  await expect(
    createAssetState(other, i.id, {
      scriptRevisionId: "s",
      occurrenceId: "o",
      storyBranchId: "b",
      storyTime: "1",
      data: {},
      operationId: randomUUID(),
    })
  ).rejects.toThrow(/不存在/);
});
it("真实DB：积分预检不足不能排队或创建job", async () => {
  const a = await create();
  const p = await createAssetPlan(owner, a.id, {
    variantId: a.revision.variants[0].id,
    expectedVersion: a.version,
    request: { ...req(), maxCredits: 10000 },
  });
  await expect(
    confirmAssetPlan(owner, p.id, {
      expectedVersion: 1,
      planHash: p.planHash,
      idempotencyKey: randomUUID(),
    })
  ).rejects.toMatchObject({ status: 402 });
  expect((await readAssetPlan(owner, p.id)).jobs).toHaveLength(0);
});
it("真实DB：错误脚本分支或道具持有人类型不能绑入镜头", async () => {
  const a = await create(),
    m = await image(a);
  await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    status: "approved",
    scope: { purpose: "reference" },
    note: "已查看",
    viewed: true,
  });
  const i = await adoptAsset(owner, a.id, {
      projectId: project,
      revisionId: a.currentRevisionId,
      name: "箱一",
      operationId: randomUUID(),
    }),
    j = await adoptAsset(owner, a.id, {
      projectId: project,
      revisionId: a.currentRevisionId,
      name: "箱二",
      operationId: randomUUID(),
    });
  const state = (instanceId: string) =>
    createAssetState(owner, instanceId, {
      scriptRevisionId: "script2",
      occurrenceId: "o",
      storyBranchId: "main",
      storyTime: "1",
      data: {},
      operationId: randomUUID(),
    });
  const si = await state(i.id),
    sj = await state(j.id);
  const items = [
    {
      instanceId: i.id,
      revisionId: i.revisionId,
      variantId: m.variantId,
      mediaId: m.id,
      contentHash: m.contentHash,
      startStateRevisionId: si.id,
      endStateRevisionId: si.id,
      required: true,
      scope: { purpose: "reference" },
      relation: {
        type: "held_by" as const,
        targetInstanceId: j.id,
        placement: "left hand",
      },
    },
    {
      instanceId: j.id,
      revisionId: j.revisionId,
      variantId: m.variantId,
      mediaId: m.id,
      contentHash: m.contentHash,
      startStateRevisionId: sj.id,
      endStateRevisionId: sj.id,
      required: true,
      scope: { purpose: "reference" },
    },
  ];
  await expect(
    bindSceneAssets(owner, scene, {
      expectedVersion: 2,
      scriptRevisionId: "script2",
      occurrenceId: "o",
      storyBranchId: "main",
      storyTime: "1",
      items,
    })
  ).rejects.toThrow(/目标类型/);
  await expect(
    bindSceneAssets(owner, scene, {
      expectedVersion: 2,
      scriptRevisionId: "script2",
      occurrenceId: "o",
      storyBranchId: "flashback",
      storyTime: "1",
      items: items.map(({ relation: _relation, ...rest }) => rest),
    })
  ).rejects.toThrow(/叙事分支/);
});

it("真实DB：软删不删除历史，已采用资产不能误删", async () => {
  const a = await create();
  await expect(deleteAsset(other, a.id, 1)).rejects.toThrow(/不存在/);
  await deleteAsset(owner, a.id, 1);
  await expect(readAsset(owner, a.id)).rejects.toThrow(/不存在/);
  expect(
    await prisma.libraryAssetRevision.count({ where: { assetId: a.id } })
  ).toBe(1);
  const b = await create();
  await adoptAsset(owner, b.id, {
    projectId: project,
    revisionId: b.currentRevisionId,
    name: "保留",
    operationId: randomUUID(),
  });
  await expect(deleteAsset(owner, b.id, 1)).rejects.toThrow(/保留历史/);
});
it("真实DB：作品采用和状态创建重放幂等，冲突输入拒绝", async () => {
  const a = await create();
  const input = {
    projectId: project,
    revisionId: a.currentRevisionId,
    name: "唯一箱",
    operationId: randomUUID(),
  };
  const i = await adoptAsset(owner, a.id, input);
  expect((await adoptAsset(owner, a.id, input)).id).toBe(i.id);
  await expect(
    adoptAsset(owner, a.id, { ...input, name: "另一物件" })
  ).rejects.toThrow(/不同输入/);
  await expect(
    adoptAsset(owner, a.id, {
      ...input,
      operationId: randomUUID(),
      revisionId: "none",
    })
  ).rejects.toThrow(/不存在/);
  const si = {
    scriptRevisionId: "s",
    occurrenceId: "o",
    storyBranchId: "main",
    storyTime: "1",
    data: { condition: "intact" },
    operationId: randomUUID(),
  };
  const s = await createAssetState(owner, i.id, si);
  expect((await createAssetState(owner, i.id, si)).id).toBe(s.id);
  await expect(
    createAssetState(owner, i.id, { ...si, data: { condition: "broken" } })
  ).rejects.toThrow(/不同输入/);
  await expect(
    createAssetState(owner, i.id, {
      ...si,
      operationId: randomUUID(),
      parentStateId: "missing",
    })
  ).rejects.toThrow(/不存在/);
  await expect(
    createAssetState(owner, i.id, {
      ...si,
      operationId: randomUUID(),
      parentStateId: s.id,
      storyBranchId: "other",
    })
  ).rejects.toThrow(/分支来源/);
  expect(
    (await listProjectAssetInstances(owner, project)).some((x) => x.id === i.id)
  ).toBe(true);
  expect(
    (
      await listAssets(owner, {
        projectId: project,
        query: "同名",
        page: 1,
        pageSize: 2,
      })
    ).items.length
  ).toBeLessThanOrEqual(2);
});
it("真实DB：上传终结和attempt媒体回执幂等，外部key与错误数据拒绝", async () => {
  const a = await create(),
    m = await image(a);
  const data = {
    variantId: m.variantId,
    objectKey: m.objectKey,
    contentHash: m.contentHash,
    mimeType: m.mimeType,
    width: m.width,
    height: m.height,
    byteSize: m.byteSize,
    source: "generated",
    attemptId: randomUUID(),
  };
  const first = await registerAssetMedia(owner, data);
  expect((await registerAssetMedia(owner, data)).id).toBe(first.id);
  await expect(
    registerAssetMedia(owner, { ...data, contentHash: "f".repeat(64) })
  ).rejects.toThrow(/回执与媒体/);
  await expect(registerAssetMedia(other, data)).rejects.toThrow(/不存在/);
  for (const patch of [
    { contentHash: "bad" },
    { byteSize: 0 },
    { width: 0 },
    { height: 0 },
    { objectKey: "../../outside" },
  ])
    await expect(
      registerAssetMedia(owner, { ...data, ...patch, attemptId: undefined })
    ).rejects.toThrow(/不合法/);
  const op = randomUUID(),
    upload = {
      ...data,
      attemptId: undefined,
      expectedVersion: 1,
      operationId: op,
    };
  const u = await registerAssetMedia(owner, a.id, upload);
  expect((await registerAssetMedia(owner, a.id, upload)).id).toBe(u.id);
  await expect(
    registerAssetMedia(owner, a.id, { ...upload, contentHash: "a".repeat(64) })
  ).rejects.toThrow(/不同内容/);
});
it("真实DB：拒绝审核撤销原scope批准，不伤其他scope；坏文件不能人审绕过", async () => {
  const a = await create(),
    m = await image(a);
  for (const view of ["front", "back"])
    await reviewAssetMedia(owner, a.id, {
      mediaId: m.id,
      status: "approved",
      scope: { purpose: "reference", view },
      note: "实际检查",
      viewed: true,
    });
  await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    status: "rejected",
    scope: { purpose: "reference", view: "front" },
    note: "正面有错",
    viewed: true,
  });
  await expect(
    requireAssetMedia(owner, m.id, { purpose: "reference", view: "front" })
  ).rejects.toThrow(/审核/);
  expect(
    (
      await requireAssetMedia(owner, m.id, {
        purpose: "reference",
        view: "back",
      })
    ).id
  ).toBe(m.id);
  await prisma.libraryAssetMedia.update({
    where: { id: m.id },
    data: { technicalStatus: "invalid" },
  });
  await expect(
    reviewAssetMedia(owner, a.id, {
      mediaId: m.id,
      status: "approved",
      scope: { purpose: "reference" },
      note: "不该通过",
      viewed: true,
    })
  ).rejects.toThrow(/损坏/);
  await expect(
    selectAssetMedia(owner, a.id, {
      variantId: m.variantId,
      mediaId: m.id,
      expectedSelectionVersion: 0,
    })
  ).rejects.toThrow(/技术检查/);
});
it("真实DB：未知调用核对不重发、不抹可能费用，不允许越权核对", async () => {
  const a = await create(),
    p = await createAssetPlan(owner, a.id, {
      variantId: a.revision.variants[0].id,
      expectedVersion: 1,
      request: req(),
    });
  const confirmed = await confirmAssetPlan(owner, p.id, {
    expectedVersion: 1,
    planHash: p.planHash,
    idempotencyKey: randomUUID(),
  });
  const attempt = await prisma.libraryAssetAttempt.create({
    data: {
      jobId: confirmed.jobs[0].id,
      number: 1,
      status: "UNKNOWN",
      fence: 1,
      inputHash: p.planHash,
      configId: "test",
      model: "test",
      submissionIntentAt: new Date(),
    },
  });
  await prisma.libraryAssetPlan.update({
    where: { id: p.id },
    data: { usedCalls: 1, status: "UNKNOWN" },
  });
  expect(
    (
      await resolveAssetAttempt(owner, attempt.id, {
        outcome: "keep_unknown",
        note: "供应商暂不可查询",
      })
    ).retryAutomatically
  ).toBe(false);
  await expect(
    resolveAssetAttempt(other, attempt.id, {
      outcome: "confirmed_failed",
      note: "恶意",
    })
  ).rejects.toThrow(/不存在/);
  await resolveAssetAttempt(owner, attempt.id, {
    outcome: "confirmed_failed",
    note: "已核对无输出",
  });
  expect(
    (
      await prisma.libraryAssetAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      })
    ).status
  ).toBe("CONFIRMED_FAILED");
  expect((await readAssetPlan(owner, p.id)).usedCalls).toBe(1);
  expect((await readAssetPlan(owner, p.id)).jobs).toHaveLength(2);
  await expect(
    resolveAssetAttempt(owner, attempt.id, {
      outcome: "confirmed_failed",
      note: "重复",
    })
  ).rejects.toThrow(/仅未知/);
});
it("真实DB：已完成计划pause幂等、错误plan引用或计数禁止", async () => {
  const a = await create();
  const input = {
    variantId: a.revision.variants[0].id,
    expectedVersion: 1,
    request: req(),
  };
  await expect(
    createAssetPlan(owner, a.id, { ...input, request: { ...req(), count: 0 } })
  ).rejects.toThrow(/候选数量/);
  await expect(
    createAssetPlan(owner, a.id, { ...input, maxCalls: 1 })
  ).rejects.toThrow(/预算/);
  await expect(
    createAssetPlan(owner, a.id, { ...input, maxCalls: 21 })
  ).rejects.toThrow(/预算/);
  await expect(createAssetPlan(other, a.id, input)).rejects.toThrow(/不存在/);
  const p = await createAssetPlan(owner, a.id, input);
  await expect(
    confirmAssetPlan(owner, p.id, {
      expectedVersion: 1,
      planHash: "a".repeat(64),
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow(/计划内容/);
  await confirmAssetPlan(owner, p.id, {
    expectedVersion: 1,
    planHash: p.planHash,
    idempotencyKey: randomUUID(),
  });
  await expect(
    confirmAssetPlan(owner, p.id, {
      expectedVersion: 2,
      planHash: p.planHash,
      idempotencyKey: randomUUID(),
    })
  ).rejects.toThrow(/已确认/);
  await prisma.libraryAssetPlan.update({
    where: { id: p.id },
    data: { status: "COMPLETED" },
  });
  expect((await pauseAssetPlan(owner, p.id)).status).toBe("COMPLETED");
  await expect(pauseAssetPlan(other, p.id)).rejects.toThrow(/不存在/);
});
it("审核回归：派生不能仅依赖别人的主图，空axes不能绕过本资产锚审核", async () => {
  const a = await create(),
    b = await create(),
    ma = await image(a),
    mb = await image(b);
  const input = {
    expectedVersion: a.version,
    revisionId: a.currentRevisionId,
    name: "派生",
    axes: {},
    parentMediaIds: [] as string[],
  };
  expect(a.revision.variants[0].role).toBe("base");
  await selectAssetMedia(owner, b.id, {
    variantId: mb.variantId,
    mediaId: mb.id,
    expectedSelectionVersion: 0,
  });
  await reviewAssetMedia(owner, b.id, {
    mediaId: mb.id,
    status: "approved",
    scope: { purpose: "主参考" },
    note: "已检查B主图",
    viewed: true,
  });
  await expect(
    createAssetVariant(owner, a.id, { ...input, parentMediaIds: [mb.id] })
  ).rejects.toThrow(/本资产/);
  await expect(createAssetVariant(owner, a.id, input)).rejects.toThrow(
    /本资产/
  );
  await selectAssetMedia(owner, a.id, {
    variantId: ma.variantId,
    mediaId: ma.id,
    expectedSelectionVersion: 0,
  });
  await expect(
    createAssetVariant(owner, a.id, { ...input, parentMediaIds: [ma.id] })
  ).rejects.toThrow(/审核/);
  await reviewAssetMedia(owner, a.id, {
    mediaId: ma.id,
    status: "approved",
    scope: { purpose: "主参考" },
    note: "已检查A主图",
    viewed: true,
  });
  const result = await createAssetVariant(owner, a.id, {
    ...input,
    parentMediaIds: [ma.id, mb.id],
  });
  expect(result.revision.variants[1].role).toBe("derived");
  expect(result.revision.variants[1].parentMediaIds).toEqual([ma.id, mb.id]);
});
it("审核回归：相同叙事时刻的唯一道具归属互斥，双镜并发只允许一个持有人", async () => {
  const source = `source-${randomUUID()}`,
    time = "same-time";
  const assets = await Promise.all([
    create("prop"),
    create("character"),
    create("character"),
  ]);
  const records: Array<{
    a: AssetSnapshot;
    m: Awaited<ReturnType<typeof image>>;
    i: Awaited<ReturnType<typeof adoptAsset>>;
    s: Awaited<ReturnType<typeof createAssetState>>;
  }> = [];
  for (const a of assets) {
    const m = await image(a);
    await reviewAssetMedia(owner, a.id, {
      mediaId: m.id,
      status: "approved",
      scope: { purpose: "reference" },
      note: "测试持有关系",
      viewed: true,
    });
    const i = await adoptAsset(owner, a.id, {
      projectId: project,
      revisionId: a.currentRevisionId,
      name: a.kind,
      operationId: randomUUID(),
    });
    const s = await createAssetState(owner, i.id, {
      scriptRevisionId: source,
      occurrenceId: "o",
      storyBranchId: "main",
      storyTime: time,
      data: {},
      operationId: randomUUID(),
    });
    records.push({ a, m, i, s });
  }
  const makeItem = (r: (typeof records)[number]) => ({
    instanceId: r.i.id,
    revisionId: r.i.revisionId,
    variantId: r.m.variantId,
    mediaId: r.m.id,
    contentHash: r.m.contentHash,
    startStateRevisionId: r.s.id,
    endStateRevisionId: r.s.id,
    required: true,
    scope: { purpose: "reference" },
  });
  const scenes = await Promise.all([
    prisma.scene.create({
      data: { projectId: project, order: 100, description: "归属一" },
    }),
    prisma.scene.create({
      data: { projectId: project, order: 101, description: "归属二" },
    }),
  ]);
  const input = (holder: number) => ({
    expectedVersion: 0,
    scriptRevisionId: source,
    occurrenceId: `o-${holder}`,
    storyBranchId: "main",
    storyTime: time,
    items: [
      {
        ...makeItem(records[0]),
        relation: {
          type: "held_by" as const,
          targetInstanceId: records[holder].i.id,
          placement: "left hand",
        },
      },
      makeItem(records[holder]),
    ],
  });
  const outcomes = await Promise.allSettled([
    bindSceneAssets(owner, scenes[0].id, input(1)),
    bindSceneAssets(owner, scenes[1].id, input(2)),
  ]);
  expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const rejected = outcomes.find(
    (r) => r.status === "rejected"
  ) as PromiseRejectedResult;
  expect(rejected.reason.message).toMatch(/同一叙事时刻/);
  const winner = outcomes[0].status === "fulfilled" ? 0 : 1;
  const sameHolder = winner === 0 ? 1 : 2;
  await expect(
    bindSceneAssets(owner, scenes[1 - winner].id, input(sameHolder))
  ).resolves.toMatchObject({ version: 1 });
  const next = { ...input(1), expectedVersion: 1, storyTime: "later-time" };
  await expect(
    bindSceneAssets(owner, scenes[winner].id, next)
  ).resolves.toMatchObject({ version: 2 });
});
it("审核回归：使用影响沿多父产物依赖闭包包含非首镜导出且owner隔离", async () => {
  const a = await create(),
    m = await image(a);
  await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    status: "approved",
    scope: { purpose: "reference" },
    note: "来源",
    viewed: true,
  });
  const i = await adoptAsset(owner, a.id, {
    projectId: project,
    revisionId: a.currentRevisionId,
    name: "闭包物件",
    operationId: randomUUID(),
  });
  const s = await createAssetState(owner, i.id, {
    scriptRevisionId: "closure",
    occurrenceId: "one",
    storyBranchId: "main",
    storyTime: "one",
    data: {},
    operationId: randomUUID(),
  });
  const sceneA = await prisma.scene.create({
      data: { projectId: project, order: 200, description: "非首来源" },
    }),
    sceneB = await prisma.scene.create({
      data: { projectId: project, order: 201, description: "导出首镜" },
    });
  const binding = await bindSceneAssets(owner, sceneA.id, {
    expectedVersion: 0,
    scriptRevisionId: "closure",
    occurrenceId: "one",
    storyBranchId: "main",
    storyTime: "one",
    items: [
      {
        instanceId: i.id,
        revisionId: i.revisionId,
        variantId: m.variantId,
        mediaId: m.id,
        contentHash: m.contentHash,
        startStateRevisionId: s.id,
        endStateRevisionId: s.id,
        required: true,
        scope: { purpose: "reference" },
      },
    ],
  });
  const unrelated = await bindSceneAssets(owner, sceneB.id, {
    expectedVersion: 0,
    scriptRevisionId: "closure",
    occurrenceId: "two",
    storyBranchId: "main",
    storyTime: "two",
    items: [],
  });
  const base = {
    inputManifest: { fixture: true },
    inputHash: assetHash("fixture"),
    outputKey: m.objectKey,
    outputHash: m.contentHash,
    scope: { purpose: "fixture" },
  };
  const source = await recordAssetRender(owner, {
    ...base,
    sceneId: sceneA.id,
    bindingId: binding.id,
    kind: "image",
  });
  const exportRender = await recordAssetRender(owner, {
    ...base,
    sceneId: sceneB.id,
    bindingId: unrelated.id,
    kind: "export",
    parentRenderIds: ["another-first-parent", source.id],
  });
  const cover = await recordAssetRender(owner, {
    ...base,
    sceneId: sceneB.id,
    bindingId: unrelated.id,
    kind: "cover",
    parentRenderIds: [exportRender.id],
  });
  const foreign = await prisma.libraryAssetRender.create({
    data: {
      ...base,
      userId: other,
      sceneId: sceneB.id,
      bindingId: unrelated.id,
      kind: "export",
      parentRenderIds: [source.id],
    },
  });
  const usage = await assetUsage(owner, a.id);
  expect(usage.renders.map((r) => r.id)).toEqual(
    expect.arrayContaining([source.id, exportRender.id, cover.id])
  );
  expect(usage.renders.map((r) => r.id)).not.toContain(foreign.id);
});

it("专项道具变体校验必要字段、类型与主图版本", async () => {
  const a = await create("prop");
  const m = await image(a);
  const base = {
    variantId: m.variantId,
    mediaId: m.id,
    expectedSelectionVersion: 0,
  };
  await selectAssetMedia(owner, a.id, base);
  await reviewAssetMedia(owner, a.id, {
    mediaId: m.id,
    status: "approved",
    scope: { purpose: "主参考" },
    note: "已审基础道具图",
    viewed: true,
  });
  const input = {
    expectedVersion: a.version,
    revisionId: a.currentRevisionId,
    name: "右手握住钥匙",
    parentMediaIds: [m.id],
    operationId: randomUUID(),
  };
  await expect(
    createAssetVariant(owner, a.id, {
      ...input,
      axes: {
        intent: "location-camera",
        axis: "机位",
        camera: "反打",
        landmarks: "门",
      },
    })
  ).rejects.toThrow("必填设定");
  await expect(
    createAssetVariant(owner, a.id, {
      ...input,
      axes: { intent: "prop-hold", axis: "持握尺度", hand: "右手" },
    })
  ).rejects.toThrow("必填设定");
  const axes = {
    intent: "prop-hold",
    axis: "持握尺度",
    hand: "右手",
    contact: "握钥匙柄",
    scale: "半个手掌",
  };
  const derived = await createAssetVariant(owner, a.id, { ...input, axes });
  const retried = await createAssetVariant(owner, a.id, { ...input, axes });
  expect(retried.createdVariantId).toBe(derived.createdVariantId);
  expect(
    derived.revision.variants.find(
      (variant) => variant.id === derived.createdVariantId
    )?.axes
  ).toEqual(axes);
});
