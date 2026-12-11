import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import {
  assetJson,
  adoptAsset,
  bindSceneAssets,
  createAsset,
  createAssetState,
  registerAssetMedia,
  reviewAssetMedia,
  confirmAssetPlan,
} from "@/services/assets/store";
import {
  createAssetScenePlan,
  executeAssetScenePlan,
  projectAssetContext,
  validateAssetScenePlanPreflight,
} from "@/services/assets/scene-generation";
import {
  savePrivateAssetImage,
  readPrivateAssetImage,
} from "@/services/assets/private-media";
import { submitAssetImageRequest } from "@/services/assets/generation-provider";
import type { AssetBindingItem, AssetPlanRequest } from "@/lib/assets/types";

const config = {
  apiKey: "unit-test-only",
  baseUrl: "https://image.example/v1",
  protocol: "openai" as const,
  model: "gpt-image-1",
};
vi.mock("@/services/assets/generation", () => ({
  requireAssetImageConfig: vi.fn(async () => ({
    apiKey: "unit-test-only",
    baseUrl: "https://image.example/v1",
    protocol: "openai",
    model: "gpt-image-1",
  })),
}));
vi.mock("@/services/assets/generation-provider", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/services/assets/generation-provider")
  >()),
  submitAssetImageRequest: vi.fn(),
}));

let userId: string, projectId: string, sceneId: string, rootDir: string;
let sourceRevisionId: string;
let items: AssetBindingItem[];
let image: Buffer;
beforeAll(async () => {
  process.env.UNIFIED_ASSETS_ENABLED = "true";
  rootDir = await mkdtemp(path.join(os.tmpdir(), "asset-scene-"));
  process.env.ASSET_PRIVATE_MEDIA_DIR = rootDir;
  const user = await prisma.user.create({
    data: { email: `asset-scene-${Date.now()}@example.test`, credits: 1000 },
  });
  userId = user.id;
  const project = await prisma.project.create({
    data: {
      userId,
      title: "资产连续性",
      inputText: "林秀兰在宴会厅签协议，拖箱离开。",
      scenes: {
        create: { order: 1, description: "林秀兰拖行李箱站在宴会厅门口" },
      },
    },
    include: { scenes: true },
  });
  projectId = project.id;
  sceneId = project.scenes[0].id;
  sourceRevisionId = (await projectAssetContext(userId, projectId))
    .sourceRevisionId;
  const bytes = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  image = await sharp({
    create: { width: 64, height: 64, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  items = [];
  for (const kind of ["character", "location", "prop"] as const) {
    const a = await createAsset(userId, {
      kind,
      name: kind,
      definition: { description: kind },
      source: {},
      operationId: `create-${kind}`,
    });
    const v = a.revision.variants[0];
    const media = await registerAssetMedia(userId, {
      variantId: v.id,
      ...(await savePrivateAssetImage(userId, bytes)),
      source: "test-fixture",
    });
    const scope = { purpose: v.name };
    await reviewAssetMedia(userId, a.id, {
      mediaId: media.id,
      scope,
      status: "approved",
      note: "已实际查看测试图，仅验证系统合同",
      viewed: true,
    });
    const instance = await adoptAsset(userId, a.id, {
      projectId,
      revisionId: a.currentRevisionId,
      name: kind,
      operationId: `adopt-${kind}`,
    });
    const state = await createAssetState(userId, instance.id, {
      scriptRevisionId: sourceRevisionId,
      occurrenceId: sceneId,
      storyBranchId: "main",
      storyTime: "庆功宴后",
      data: { condition: "intact" },
      operationId: `state-${kind}`,
      parentStateId: null,
    });
    items.push({
      instanceId: instance.id,
      revisionId: a.currentRevisionId,
      variantId: v.id,
      mediaId: media.id,
      contentHash: media.contentHash,
      required: true,
      scope,
      startStateRevisionId: state.id,
      endStateRevisionId: state.id,
    });
  }
  await bindSceneAssets(userId, sceneId, {
    expectedVersion: 0,
    scriptRevisionId: sourceRevisionId,
    occurrenceId: sceneId,
    storyBranchId: "main",
    storyTime: "庆功宴后",
    items,
  });
});
beforeEach(() => {
  vi.clearAllMocks();
});
afterAll(async () => {
  await rm(rootDir, { recursive: true, force: true });
  await prisma.$disconnect();
});

async function planAndSavedAttempt() {
  const pointer = await prisma.libraryShotPointer.findUniqueOrThrow({
    where: { sceneId },
  });
  const preview = await createAssetScenePlan(userId, sceneId, {
    configId: "test-config",
    modelId: config.model,
    expectedBindingVersion: pointer.version,
    aspectRatio: "9:16",
  });
  await confirmAssetPlan(userId, preview.id, {
    expectedVersion: preview.version,
    planHash: preview.planHash,
    idempotencyKey: `confirm-${preview.id}`,
  });
  const plan = await prisma.libraryAssetPlan.findUniqueOrThrow({
    where: { id: preview.id },
  });
  const rawJob = await prisma.libraryAssetJob.findFirstOrThrow({
    where: { planId: preview.id },
  });
  const job = await prisma.libraryAssetJob.update({
    where: { id: rawJob.id },
    data: { status: "SUBMITTING", leaseToken: "lease", fence: 1 },
  });
  const request = plan.request as unknown as AssetPlanRequest;
  const attempt = await prisma.libraryAssetAttempt.create({
    data: {
      jobId: job.id,
      number: 1,
      status: "RESPONSE_SAVED",
      fence: job.fence,
      inputHash: preview.planHash,
      configId: "test-config",
      model: config.model,
      submissionIntentAt: new Date(),
      responseSavedAt: new Date(),
      response: assetJson({
        output: `data:image/png;base64,${image.toString("base64")}`,
        receipt: { actualSent: request.compiled, accepted: null },
      }),
    },
  });
  return { job, plan, attempt, config };
}
it("compiles all three frozen asset kinds and exact state identities without paid calls", async () => {
  const pointer = await prisma.libraryShotPointer.findUniqueOrThrow({
    where: { sceneId },
  });
  const preview = await createAssetScenePlan(userId, sceneId, {
    configId: "test-config",
    modelId: config.model,
    expectedBindingVersion: pointer.version,
    aspectRatio: "9:16",
  });
  expect(preview.request.compiled.map((r) => r.role)).toEqual([
    "character",
    "location",
    "prop",
  ]);
  expect(preview.request.prompt).toContain("startState");
  expect(preview.request.target).toBe("scene");
  expect(submitAssetImageRequest).not.toHaveBeenCalled();
});
it("recovers already returned output into immutable private render without another image call", async () => {
  const input = await planAndSavedAttempt();
  const result = await executeAssetScenePlan(input);
  expect(submitAssetImageRequest).not.toHaveBeenCalled();
  expect(
    await readPrivateAssetImage(
      userId,
      result.media.objectKey,
      result.media.contentHash
    )
  ).toEqual(image);
  const render = await prisma.libraryAssetRender.findUniqueOrThrow({
    where: { id: result.renderRevisionId },
  });
  expect(
    (render.inputManifest as { actualSent: unknown[] }).actualSent
  ).toHaveLength(3);
  expect(
    (await prisma.scene.findUniqueOrThrow({ where: { id: sceneId } })).imageUrl
  ).toBe(`/api/asset-renders/${render.id}/content`);
});
it("archives late A output while B binding keeps the current scene pointer", async () => {
  const input = await planAndSavedAttempt();
  const pointer = await prisma.libraryShotPointer.findUniqueOrThrow({
    where: { sceneId },
  });
  const prior = await prisma.scene.findUniqueOrThrow({
    where: { id: sceneId },
  });
  const b = await bindSceneAssets(userId, sceneId, {
    expectedVersion: pointer.version,
    scriptRevisionId: sourceRevisionId,
    occurrenceId: sceneId,
    storyBranchId: "main",
    storyTime: "新绑定",
    items,
  });
  const result = await executeAssetScenePlan(input);
  expect(submitAssetImageRequest).not.toHaveBeenCalled();
  expect(
    (
      await prisma.libraryAssetRender.findUniqueOrThrow({
        where: { id: result.renderRevisionId },
      })
    ).bindingId
  ).not.toBe(b.id);
  const current = await prisma.libraryShotPointer.findUniqueOrThrow({
    where: { sceneId },
  });
  expect(current.currentBindingId).toBe(b.id);
  expect(current.currentRenderId).not.toBe(result.renderRevisionId);
  expect(
    (await prisma.scene.findUniqueOrThrow({ where: { id: sceneId } })).imageUrl
  ).toBe(prior.imageUrl);
});
it("changed source blocks a new paid submit while saved historical results remain recoverable", async () => {
  const input = await planAndSavedAttempt();
  await prisma.scene.update({
    where: { id: sceneId },
    data: { description: "人工作品修改，保留新版" },
  });
  await expect(
    validateAssetScenePlanPreflight(
      userId,
      input.plan.request as unknown as AssetPlanRequest
    )
  ).rejects.toThrow("更新");
  const result = await executeAssetScenePlan(input);
  expect(submitAssetImageRequest).not.toHaveBeenCalled();
  expect(result.renderRevisionId).toBeTruthy();
  expect(
    (await prisma.scene.findUniqueOrThrow({ where: { id: sceneId } }))
      .description
  ).toContain("人工作品修改");
});
