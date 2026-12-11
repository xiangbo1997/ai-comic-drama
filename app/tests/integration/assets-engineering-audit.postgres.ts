import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import sharp from "sharp";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  adoptAsset,
  bindSceneAssets,
  confirmAssetPlan,
  createAsset,
  createAssetState,
  registerAssetMedia,
  reviewAssetMedia,
} from "@/services/assets/store";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import {
  createAssetScenePlan,
  projectAssetContext,
  validateAssetScenePlanPreflight,
} from "@/services/assets/scene-generation";
import {
  claimAssetJob,
  recordAssetAttemptActualSent,
} from "@/services/assets/worker";
import { persistImageResult } from "@/services/generation/image-request/persist";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { PATCH as selectLegacyAttempt } from "@/app/api/scenes/[sceneId]/attempts/route";
import { legacySceneHasFrozenAssets } from "@/services/assets/legacy-guard";
import type { AssetBindingItem, AssetPlanRequest } from "@/lib/assets/types";

vi.mock("@/services/assets/generation", () => ({
  requireAssetImageConfig: vi.fn(async () => ({
    apiKey: "audit-test-only",
    baseUrl: "https://images.invalid/v1",
    model: "gpt-image-1",
    protocol: "openai",
  })),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

beforeAll(async () => {
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  process.env.ASSET_PRIVATE_MEDIA_DIR = await mkdtemp(
    path.join(os.tmpdir(), "asset-audit-")
  );
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function fixture() {
  const suffix = randomUUID();
  const user = await prisma.user.create({
    data: { email: `asset-audit-${suffix}@example.test`, credits: 1000 },
  });
  const project = await prisma.project.create({
    data: {
      userId: user.id,
      title: "独立审核",
      inputText: "林秀兰拿着唯一汤坛。",
      scenes: {
        create: {
          order: 1,
          description: "林秀兰拿汤坛",
          imageUrl: "/current-asset-image.png",
        },
      },
    },
    include: { scenes: true },
  });
  const scene = project.scenes[0];
  const oldTask = await prisma.generationTask.create({
    data: {
      type: "IMAGE_GENERATE",
      status: "PROCESSING",
      projectId: project.id,
      sceneId: scene.id,
      input: { userId: user.id },
      startedAt: new Date(),
    },
  });
  const source = await projectAssetContext(user.id, project.id);
  const asset = await createAsset(user.id, {
    kind: "prop",
    name: "汤坛",
    definition: { material: "陶" },
    operationId: suffix,
  });
  const variant = asset.revision.variants[0];
  const png = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "brown" },
  })
    .png()
    .toBuffer();
  const media = await registerAssetMedia(user.id, {
    variantId: variant.id,
    ...(await savePrivateAssetImage(user.id, png)),
    source: "audit-fixture",
  });
  const scope = { purpose: variant.name };
  await reviewAssetMedia(user.id, asset.id, {
    mediaId: media.id,
    scope,
    status: "approved",
    viewed: true,
    note: "仅系统合同测试图",
  });
  const instance = await adoptAsset(user.id, asset.id, {
    projectId: project.id,
    revisionId: asset.currentRevisionId,
    name: "唯一汤坛",
    operationId: randomUUID(),
  });
  const state = await createAssetState(user.id, instance.id, {
    scriptRevisionId: source.sourceRevisionId,
    occurrenceId: scene.id,
    storyBranchId: "main",
    storyTime: "t1",
    data: { intact: true },
    parentStateId: null,
    operationId: randomUUID(),
  });
  const items: AssetBindingItem[] = [
    {
      instanceId: instance.id,
      revisionId: asset.currentRevisionId,
      variantId: variant.id,
      mediaId: media.id,
      contentHash: media.contentHash,
      startStateRevisionId: state.id,
      endStateRevisionId: state.id,
      required: true,
      scope,
    },
  ];
  const input = {
    expectedVersion: 0,
    scriptRevisionId: source.sourceRevisionId,
    occurrenceId: scene.id,
    storyBranchId: "main",
    storyTime: "t1",
    items,
  };
  const binding = await bindSceneAssets(user.id, scene.id, input);
  return { user, project, scene, oldTask, input, binding };
}

it("最终外发前A已切B，旧A的付费hook必须拒绝而非仅在返回时不覆盖", async () => {
  const f = await fixture();
  const plan = await createAssetScenePlan(f.user.id, f.scene.id, {
    configId: "audit-config",
    modelId: "gpt-image-1",
    expectedBindingVersion: f.binding.version,
    aspectRatio: "9:16",
  });
  const request = plan.request as AssetPlanRequest;
  await validateAssetScenePlanPreflight(f.user.id, request);
  await confirmAssetPlan(f.user.id, plan.id, {
    expectedVersion: plan.version,
    planHash: plan.planHash,
    idempotencyKey: randomUUID(),
  });
  const claimed = await claimAssetJob(f.user.id);
  expect(claimed).not.toBeNull();
  const job = await prisma.libraryAssetJob.update({
    where: { id: claimed!.id },
    data: { status: "SUBMITTING" },
  });
  const attempt = await prisma.libraryAssetAttempt.create({
    data: {
      jobId: job.id,
      number: 1,
      fence: job.fence,
      status: "SUBMITTING",
      inputHash: plan.planHash,
      configId: "audit-config",
      model: "gpt-image-1",
      submissionIntentAt: new Date(),
    },
  });
  await bindSceneAssets(f.user.id, f.scene.id, {
    ...f.input,
    expectedVersion: f.binding.version,
    storyTime: "t2",
  });
  await expect(
    recordAssetAttemptActualSent(
      attempt.id,
      job.id,
      job.leaseToken!,
      job.fence,
      request.compiled
    )
  ).rejects.toThrow();
  const after = await prisma.libraryAssetAttempt.findUniqueOrThrow({
    where: { id: attempt.id },
  });
  expect(
    (after.response as { localSubmissionAt?: unknown } | null)
      ?.localSubmissionAt
  ).toBeUndefined();
});

it("绑定前已在途的旧图片任务晚回只留候选，不覆盖冻结资产镜头", async () => {
  const f = await fixture();
  const result = { strategy: "prompt_only", attemptCount: 1 };
  const oldUrl = "https://old-task.invalid/late.png";
  const candidates = await persistImageResult({
    taskId: f.oldTask.id,
    userId: f.user.id,
    projectId: f.project.id,
    sceneId: f.scene.id,
    successes: [{ imageUrl: oldUrl, result }],
    scores: [{ vlmScore: null, vlmReason: null }],
    recommendedIdx: 0,
    imageUrl: oldUrl,
    chosenResult: result,
    actualCost: 1,
    provider: "audit",
    model: "old-image",
    iterationNote: "",
  });
  expect(
    (await prisma.scene.findUniqueOrThrow({ where: { id: f.scene.id } }))
      .imageUrl
  ).toBe(f.scene.imageUrl);
  expect(candidates).toHaveLength(1);
  expect(
    (
      await prisma.generationAttempt.findUniqueOrThrow({
        where: { id: candidates[0].attemptId },
      })
    ).isCurrent
  ).toBe(false);
});

it("旧版本切图API不能绕过冻结资产绑定", async () => {
  const f = await fixture();
  vi.mocked(auth).mockResolvedValue({ user: { id: f.user.id } } as never);
  const old = await prisma.generationAttempt.create({
    data: {
      taskId: f.oldTask.id,
      sceneId: f.scene.id,
      attemptNumber: 1,
      provider: "old",
      model: "old",
      strategy: "prompt_only",
      referenceAssetIds: [],
      outputUrl: "https://old-task.invalid/old.png",
      isCurrent: false,
    },
  });
  const response = await selectLegacyAttempt(
    new NextRequest(`https://comic.example/api/scenes/${f.scene.id}/attempts`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ attemptId: old.id }),
    }),
    { params: Promise.resolve({ sceneId: f.scene.id }) }
  );
  expect(response.status).toBe(409);
  expect(
    (await prisma.scene.findUniqueOrThrow({ where: { id: f.scene.id } }))
      .imageUrl
  ).toBe(f.scene.imageUrl);
});

it("回滚关闭新功能后，旧writer仍不能覆盖已有资产绑定", async () => {
  const f = await fixture();
  process.env.UNIFIED_ASSETS_ENABLED = "false";
  try {
    const result = { strategy: "prompt_only", attemptCount: 1 };
    const oldUrl = "https://old-task.invalid/rollback-late.png";
    await persistImageResult({
      taskId: f.oldTask.id,
      userId: f.user.id,
      projectId: f.project.id,
      sceneId: f.scene.id,
      successes: [{ imageUrl: oldUrl, result }],
      scores: [{ vlmScore: null, vlmReason: null }],
      recommendedIdx: 0,
      imageUrl: oldUrl,
      chosenResult: result,
      actualCost: 1,
      provider: "audit",
      model: "old-image",
      iterationNote: "",
    });
    expect(
      (await prisma.scene.findUniqueOrThrow({ where: { id: f.scene.id } }))
        .imageUrl
    ).toBe(f.scene.imageUrl);
  } finally {
    process.env.UNIFIED_ASSETS_ENABLED = "true";
  }
});

it("旧schema未安装资产表时先探测，事务保持可用且不触发缺表查询", async () => {
  process.env.UNIFIED_ASSETS_ENABLED = "false";
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL search_path = pg_catalog`;
      const delegate = vi.spyOn(tx.libraryShotPointer, "findFirst");
      try {
        expect(
          await legacySceneHasFrozenAssets("no-owner", "no-scene", tx)
        ).toBe(false);
        expect(delegate).not.toHaveBeenCalled();
        const rows = await tx.$queryRaw<
          Array<{ result: number }>
        >`SELECT 1 AS result`;
        expect(rows[0].result).toBe(1);
      } finally {
        delegate.mockRestore();
      }
    });
  } finally {
    process.env.UNIFIED_ASSETS_ENABLED = "true";
  }
});
