import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import {
  createAsset,
  adoptAsset,
  bindSceneAssets,
  createAssetState,
  createAssetVariant,
  registerAssetMedia,
  reviewAssetMedia,
  selectAssetMedia,
} from "@/services/assets/store";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { createAssetGenerationPlan } from "@/services/assets/generation";
import type { AssetBindingItem, AssetSnapshot } from "@/lib/assets/types";

vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: vi.fn(async () => ({
    apiKey: "test-not-real",
    baseUrl: "https://never-called.example/v1",
    model: "gpt-image-1",
    protocol: "openai",
  })),
}));
let userId: string, projectId: string, configId: string, directory: string;
let firstSceneId: string, secondSceneId: string;
let characterA: AssetSnapshot, characterB: AssetSnapshot;
let items: AssetBindingItem[];
beforeAll(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "assets-quality-"));
  process.env.ASSET_PRIVATE_MEDIA_DIR = directory;
  const user = await prisma.user.create({
    data: { email: `asset-quality-${Date.now()}@example.test`, credits: 1000 },
  });
  userId = user.id;
  const project = await prisma.project.create({
    data: {
      userId,
      title: "独立质量冲突回归",
      scenes: {
        create: [
          { order: 1, description: "钥匙在甲手中" },
          { order: 2, description: "同一时刻钥匙在乙手中" },
        ],
      },
    },
    include: { scenes: { orderBy: { order: "asc" } } },
  });
  projectId = project.id;
  firstSceneId = project.scenes[0].id;
  secondSceneId = project.scenes[1].id;
  const provider = await prisma.aIProvider.create({
    data: {
      name: "不外发测试配置",
      slug: `asset-quality-${Date.now()}`,
      category: "IMAGE",
      models: [],
      isCustom: true,
      userId,
    },
  });
  const config = await prisma.userAIConfig.create({
    data: {
      userId,
      providerId: provider.id,
      apiKey: "test-placeholder",
      apiKeyIv: "test-placeholder",
      selectedModel: "gpt-image-1",
    },
  });
  configId = config.id;
  const bytes = await sharp({
    create: { width: 32, height: 32, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const metadata = await savePrivateAssetImage(userId, bytes);
  items = [];
  for (const [kind, name] of [
    ["character", "甲"],
    ["character", "乙"],
    ["prop", "唯一钥匙"],
  ] as const) {
    const asset = await createAsset(userId, {
      kind,
      name,
      definition: { description: name },
      operationId: `create-${name}`,
    });
    const v = asset.revision.variants[0];
    const media = await registerAssetMedia(userId, {
      variantId: v.id,
      ...metadata,
      source: "technical-test-fixture",
    });
    await selectAssetMedia(userId, asset.id, {
      variantId: v.id,
      mediaId: media.id,
      expectedSelectionVersion: 0,
    });
    await reviewAssetMedia(userId, asset.id, {
      mediaId: media.id,
      scope: { purpose: v.name },
      status: "approved",
      note: "色块仅用于技术合同测试，不代表视觉质量",
      viewed: true,
    });
    const instance = await adoptAsset(userId, asset.id, {
      projectId,
      revisionId: asset.currentRevisionId,
      name,
      operationId: `adopt-${name}`,
    });
    const state = await createAssetState(userId, instance.id, {
      scriptRevisionId: "quality-source",
      occurrenceId: firstSceneId,
      storyBranchId: "main",
      storyTime: "same-time",
      data: { condition: "intact" },
      operationId: `state-${name}`,
    });
    items.push({
      instanceId: instance.id,
      revisionId: asset.currentRevisionId,
      variantId: v.id,
      mediaId: media.id,
      contentHash: media.contentHash,
      startStateRevisionId: state.id,
      endStateRevisionId: state.id,
      required: true,
      scope: { purpose: v.name },
    });
    if (name === "甲") characterA = asset;
    if (name === "乙")
      characterB = {
        ...asset,
        revision: {
          ...asset.revision,
          variants: [{ ...v, selectedMediaId: media.id }],
        },
      };
  }
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
  await prisma.$disconnect();
});
it("独立复核：同叙事时刻同一唯一道具不能无交接绑定两位持有人", async () => {
  const withHolder = (holder: string) =>
    items.map((i, n) =>
      n === 2
        ? {
            ...i,
            relation: {
              type: "held_by" as const,
              targetInstanceId: holder,
              placement: "左手",
            },
          }
        : i
    );
  await bindSceneAssets(userId, firstSceneId, {
    expectedVersion: 0,
    scriptRevisionId: "quality-source",
    occurrenceId: firstSceneId,
    storyBranchId: "main",
    storyTime: "same-time",
    items: withHolder(items[0].instanceId),
  });
  await expect(
    bindSceneAssets(userId, secondSceneId, {
      expectedVersion: 0,
      scriptRevisionId: "quality-source",
      occurrenceId: secondSceneId,
      storyBranchId: "main",
      storyTime: "same-time",
      items: withHolder(items[1].instanceId),
    })
  ).rejects.toThrow();
});
it("独立复核：人物A的造型派生不能只用人物B主锚登记为A", async () => {
  // 创建阶段或计费计划阶段都可提前拒绝；不能要求必须先落下一个错误身份的变体。
  await expect(
    (async () => {
      const next = await createAssetVariant(userId, characterA.id, {
        expectedVersion: characterA.version,
        revisionId: characterA.currentRevisionId,
        name: "甲的雨衣",
        axes: { outfit: "蓝雨衣" },
        parentMediaIds: [characterB.revision.variants[0].selectedMediaId!],
      });
      const derived = next.revision.variants.find(
        (v) => v.name === "甲的雨衣"
      )!;
      return createAssetGenerationPlan(userId, characterA.id, {
        variantId: derived.id,
        expectedVersion: next.version,
        configId,
        modelId: "gpt-image-1",
        count: 1,
        aspectRatio: "1:1",
      });
    })()
  ).rejects.toThrow(/本资产|主锚/);
});

it("独立复核：并发保存同一时刻双持有人只有一项能成功", async () => {
  const first = await prisma.libraryShotPointer.findUniqueOrThrow({
    where: { sceneId: firstSceneId },
  });
  const second = await prisma.libraryShotPointer.findUnique({
    where: { sceneId: secondSceneId },
  });
  const requests = [firstSceneId, secondSceneId].map((sceneId, index) =>
    bindSceneAssets(userId, sceneId, {
      expectedVersion: index ? (second?.version ?? 0) : first.version,
      scriptRevisionId: "quality-source",
      occurrenceId: sceneId,
      storyBranchId: "main",
      storyTime: "concurrent-time",
      items: items.map((item, n) =>
        n === 2
          ? {
              ...item,
              relation: {
                type: "held_by" as const,
                targetInstanceId: items[index].instanceId,
                placement: "左手",
              },
            }
          : item
      ),
    })
  );
  const results = await Promise.allSettled(requests);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
});

it("独立复核：不同叙事分支可引用同一实物的较早状态", async () => {
  const scene = await prisma.scene.create({
    data: { projectId, order: 3, description: "回忆中钥匙属于乙" },
  });
  const flashbackItems: AssetBindingItem[] = [];
  for (const item of items) {
    const state = await createAssetState(userId, item.instanceId, {
      scriptRevisionId: "quality-source",
      occurrenceId: scene.id,
      storyBranchId: "flashback",
      storyTime: "concurrent-time",
      data: { condition: "三年前完好" },
      operationId: `flashback-${item.instanceId}`,
    });
    flashbackItems.push({
      ...item,
      startStateRevisionId: state.id,
      endStateRevisionId: state.id,
    });
  }
  flashbackItems[2].relation = {
    type: "held_by",
    targetInstanceId: items[1].instanceId,
    placement: "左手",
  };
  const result = await bindSceneAssets(userId, scene.id, {
    expectedVersion: 0,
    scriptRevisionId: "quality-source",
    occurrenceId: scene.id,
    storyBranchId: "flashback",
    storyTime: "concurrent-time",
    items: flashbackItems,
  });
  expect(result.storyBranchId).toBe("flashback");
  expect(result.items[2].relation?.targetInstanceId).toBe(items[1].instanceId);
});
