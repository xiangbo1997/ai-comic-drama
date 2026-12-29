import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { chatCompletion } from "@/services/ai";
import {
  buildTimedEpisode,
  emptyTimedDocument,
  parseTraditionalScript,
  timedDefaults,
} from "@/lib/timed-storyboard";
import { storyboardEvidence } from "@/lib/assets/storyboard-analysis";
import {
  handleStoryboardAnalysis,
  getStoryboardAnalysis,
  runOneStoryboardAnalysis,
} from "@/services/assets/storyboard-analysis";
import {
  assetJson,
  readAsset,
  readSceneAssetBindings,
  registerAssetMedia,
  reviewAssetMedia,
} from "@/services/assets/store";
import { savePrivateAssetImage } from "@/services/assets/private-media";
import { saveProjectAssetSet } from "@/services/assets/sets";
import { saveProjectStoryboard } from "@/services/video-storyboard";
import { resolveAssetVideoInput } from "@/services/assets/shot-video";
import { createAssetScenePlan } from "@/services/assets/scene-generation";
vi.mock("@/services/ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({
    model: "test-text",
    protocol: "openai",
    apiKey: "test",
    baseUrl: "https://text.invalid",
  })),
  getUserImageConfig: vi.fn(async () => ({
    model: "gpt-image-2",
    protocol: "openai",
    apiKey: "test",
    baseUrl: "https://img.invalid",
  })),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: async () => ({ COST_IMAGE_WITH_REF: 2 }),
}));
afterAll(() => prisma.$disconnect());

it.each(["internal", "boards"] as const)(
  "%s 分镜确认后，镜头请求收到同一接班表的起止状态",
  async (mode) => {
    const key = randomUUID();
    process.env.ASSET_PRIVATE_MEDIA_DIR = await mkdtemp(
      join(tmpdir(), "storyboard-analysis-")
    );
    const user = await prisma.user.create({
      data: { email: `analysis-${key}@test.invalid`, credits: 100 },
    });
    const other = await prisma.user.create({
      data: { email: `analysis-other-${key}@test.invalid` },
    });
    const origin = await prisma.project.create({
      data: { userId: user.id, title: "资产工作区" },
    });
    const video = await prisma.project.create({
      data: { userId: user.id, title: "成片" },
    });
    const provider = await prisma.aIProvider.create({
      data: {
        slug: `llm-${key}`,
        name: "验收模型",
        category: "LLM",
        models: [],
      },
    });
    const imageProvider = await prisma.aIProvider.create({
      data: {
        slug: `image-${key}`,
        name: "验收图像",
        category: "IMAGE",
        models: [],
      },
    });
    const config = await prisma.userAIConfig.create({
      data: {
        userId: user.id,
        providerId: provider.id,
        apiKey: "fixture",
        apiKeyIv: "fixture",
        testStatus: "SUCCESS",
      },
    });
    const imageConfig = await prisma.userAIConfig.create({
      data: {
        userId: user.id,
        providerId: imageProvider.id,
        apiKey: "fixture",
        apiKeyIv: "fixture",
        testStatus: "SUCCESS",
      },
    });
    const paper = "服务费用接班表";
    const sourceText = `第1集\n1-1 周家\n人物：吴敏。道具：${paper}、普通笔。\n△吴敏穿灰外套摊开${paper}。\n△吴敏换红礼服签认${paper}。`;
    const board = buildTimedEpisode(
      parseTraditionalScript(sourceText).episodes[0],
      timedDefaults,
      undefined,
      { fitDuration: false }
    );
    const doc = { ...emptyTimedDocument, boards: [board], source: sourceText };
    const scope = `project:${origin.id}`;
    await prisma.timedStoryboardRevision.create({
      data: { userId: user.id, scope, version: 1, document: assetJson(doc) },
    });
    const [s15, s18] = storyboardEvidence([board]);
    const model = {
      configId: config.id,
      modelId: "test-text",
      builtin: true,
      personal: [] as { id: string; version: number }[],
    };
    const submitted = {
      action: "recognize" as const,
      projectId: origin.id,
      source:
        mode === "internal"
          ? { kind: "internal" as const, scope, version: 1 }
          : { kind: "boards" as const, label: "上传分镜", boards: [board] },
      ...model,
      operationId: randomUUID(),
    };
    const queued = await handleStoryboardAnalysis(user.id, submitted);
    expect(queued.status).toBe("PENDING");
    expect((await handleStoryboardAnalysis(user.id, submitted)).id).toBe(
      queued.id
    );
    await expect(
      getStoryboardAnalysis(other.id, origin.id, queued.id)
    ).rejects.toMatchObject({ status: 404 });
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({
        assets: [
          {
            kind: "prop",
            name: paper,
            description: "照护接班表格",
            priority: "P0",
            method: "image",
            reason: "需保持版式",
            appearances: [s15, s18].map((ref) => ({
              shot: ref.key,
              quote: paper,
            })),
          },
          {
            kind: "character",
            name: "吴敏",
            description: "两套服装",
            priority: "P1",
            method: "image",
            reason: "换装出场",
            appearances: [{ shot: s15.key, quote: "吴敏" }],
            jimeng: {
              identity: "吴敏的同一外貌",
              outfits: [
                {
                  name: "日常",
                  description: "灰外套",
                  shot: s15.key,
                  quote: "穿灰外套",
                },
                {
                  name: "礼服",
                  description: "红礼服",
                  shot: s18.key,
                  quote: "换红礼服",
                },
              ],
            },
          },
        ],
      })
    );
    expect(await runOneStoryboardAnalysis()).toBe(true);
    const recognized = await getStoryboardAnalysis(
      user.id,
      origin.id,
      queued.id
    );
    expect(recognized?.assets).toHaveLength(2);
    const saved = await handleStoryboardAnalysis(user.id, {
      action: "save-assets",
      id: queued.id,
      selection: [
        {
          key: recognized!.assets![0].key,
          name: paper,
          aspectRatio: "1:1",
          displayText: "已核对的表头",
        },
      ],
    });
    const assetId = saved.saved![0].id;
    const stateTask = await handleStoryboardAnalysis(user.id, {
      action: "states",
      parentId: queued.id,
      ...model,
      operationId: randomUUID(),
    });
    vi.mocked(chatCompletion).mockResolvedValueOnce(
      JSON.stringify({
        states: [
          { assetId, shot: s15.key, quote: paper, start: "收起", end: "空表" },
          {
            assetId,
            shot: s18.key,
            quote: paper,
            start: "空表",
            end: "已签认",
          },
        ],
      })
    );
    expect(await runOneStoryboardAnalysis()).toBe(true);
    const analyzed = await getStoryboardAnalysis(
      user.id,
      origin.id,
      stateTask.id
    );
    expect(analyzed?.states).toHaveLength(2);
    const parent = await getStoryboardAnalysis(
      user.id,
      origin.id,
      analyzed?.parentId
    );
    expect(parent?.saved?.[0].displayText).toBe("已核对的表头");
    expect(parent?.assets?.[1].jimeng?.outfits).toEqual([
      { name: "日常", description: "灰外套" },
      { name: "礼服", description: "红礼服" },
    ]);
    await handleStoryboardAnalysis(user.id, {
      action: "confirm-states",
      id: stateTask.id,
      states: analyzed!.states!,
    });

    const asset = await readAsset(user.id, assetId);
    const variant = asset.revision.variants[0];
    const image = await savePrivateAssetImage(
      user.id,
      await sharp({
        create: { width: 64, height: 64, channels: 3, background: "white" },
      })
        .png()
        .toBuffer()
    );
    const media = await registerAssetMedia(user.id, {
      ...image,
      variantId: variant.id,
      source: "test-fixture",
    });
    await reviewAssetMedia(user.id, assetId, {
      mediaId: media.id,
      scope: { purpose: variant.name },
      status: "approved",
      viewed: true,
      note: "验收参考图",
    });
    const set = await saveProjectAssetSet(user.id, origin.id, {
      name: "接班表套装",
      operationId: key,
    });
    expect(set.members[0].storyboardStates).toHaveLength(2);
    await saveProjectStoryboard(user.id, video.id, {
      action: "import",
      source:
        mode === "internal"
          ? { kind: "internal", scope, version: 1 }
          : { kind: "file", document: doc },
    });
    const matched = await saveProjectStoryboard(user.id, video.id, {
      action: "match",
      assetSetId: set.id,
    });
    for (const [index, shot] of matched.shots.entries()) {
      const binding = (await readSceneAssetBindings(user.id, shot.sceneId))
        .binding!;
      expect(binding.items).toHaveLength(1);
      expect(binding.items[0].startStateRevisionId).not.toBe(
        binding.items[0].endStateRevisionId
      );
      const plan = await createAssetScenePlan(user.id, shot.sceneId, {
        configId: imageConfig.id,
        modelId: "gpt-image-2",
        expectedBindingVersion: binding.version,
        aspectRatio: "9:16",
      });
      expect(plan.request.planned[0].assetId).toBe(assetId);
      expect(plan.request.prompt).toContain(index === 0 ? "收起" : "已签认");
      const render = await prisma.libraryAssetRender.create({
        data: {
          userId: user.id,
          sceneId: shot.sceneId,
          bindingId: binding.id,
          kind: "image",
          inputManifest: {},
          inputHash: image.contentHash,
          outputKey: image.objectKey,
          outputHash: image.contentHash,
          scope: { mimeType: "image/png" },
        },
      });
      const imageUrl = `/api/asset-renders/${render.id}/content`;
      await prisma.libraryShotPointer.update({
        where: { sceneId: shot.sceneId },
        data: { currentRenderId: render.id },
      });
      await prisma.scene.update({
        where: { id: shot.sceneId },
        data: { imageUrl, imageStatus: "COMPLETED" },
      });
      const motion = await resolveAssetVideoInput(
        user.id,
        video.id,
        shot.sceneId,
        imageUrl
      );
      expect(motion.statePrompt).toContain(
        index === 0 ? "入镜 收起；出镜 空表" : "入镜 空表；出镜 已签认"
      );
    }
  }
);
