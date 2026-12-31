import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserImageConfig, getUserLLMConfig } from "@/lib/ai-config";
import { chatCompletion } from "@/services/ai";
import { queueAssetMainImage } from "@/services/assets/generation";
import { getStoryboardAnalysis } from "@/services/assets/storyboard-analysis";
import {
  enqueueScriptIntake,
  projectAssetScriptSource,
  readScriptIntakeTask,
  runScriptIntake,
  saveScriptIntakeAssets,
} from "@/services/assets/script-intake";
import {
  listAssetSets,
  readAssetSet,
  saveProjectAssetSet,
} from "@/services/assets/sets";
import {
  createAsset,
  listAssets,
  readAsset,
  reviseAsset,
  reviseAssetVoice,
} from "@/services/assets/store";

vi.mock("@/lib/ai-config", () => ({
  getUserImageConfig: vi.fn(),
  getUserLLMConfig: vi.fn(),
}));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
vi.mock("@/lib/system-config", () => ({
  getSystemConfigs: async () => ({
    COST_IMAGE_NORMAL: 1,
    COST_IMAGE_WITH_REF: 2,
  }),
}));

afterAll(() => prisma.$disconnect());

it("按分镜版本和集数恢复资产识别任务，兼容有证据的旧记录", async () => {
  const user = await prisma.user.create({
    data: { email: `episode-asset-scope-${randomUUID()}@test.invalid` },
  });
  const project = await prisma.project.create({
    data: { userId: user.id, title: "分集资产识别" },
  });
  const scope = `project:${project.id}`;
  const prefix = `storyboard-analysis-${randomUUID()}-`;
  await prisma.generationTask.createMany({
    data: [
      { key: "legacy", version: 1, evidence: [{ episodeId: "1" }] },
      {
        key: "whole",
        version: 2,
        episodeId: null,
        evidence: [{ episodeId: "1" }],
      },
      {
        key: "episode",
        version: 2,
        episodeId: "2",
        evidence: [{ episodeId: "2" }],
      },
    ].map(({ key, version, episodeId, evidence }) => ({
      id: prefix + key,
      type: "SCRIPT_PARSE",
      projectId: project.id,
      status: "COMPLETED",
      input: {
        userId: user.id,
        stage: "recognize",
        label: key,
        source: {
          scope,
          version,
          ...(episodeId === undefined ? {} : { episodeId }),
        },
        evidence,
      },
    })),
  });
  const lookup = (version: number, episodeId?: string) =>
    getStoryboardAnalysis(user.id, project.id, undefined, {
      scope,
      version,
      episodeId,
    });
  await expect(lookup(1, "1")).resolves.toMatchObject({
    id: prefix + "legacy",
  });
  await expect(lookup(2, "1")).resolves.toBeNull();
  await expect(lookup(2, "2")).resolves.toMatchObject({
    id: prefix + "episode",
  });
  await expect(lookup(2)).resolves.toMatchObject({ id: prefix + "whole" });
});

it("逐剧保存解析结果，只排队一次，并持久化可复用的套装快照", async () => {
  const id = randomUUID();
  const user = await prisma.user.create({
    data: { email: `project-assets-${id}@test.invalid`, credits: 100 },
  });
  const other = await prisma.user.create({
    data: { email: `other-project-assets-${id}@test.invalid` },
  });
  const [project, second] = await Promise.all(
    ["老字号", "另一部剧"].map((title) =>
      prisma.project.create({ data: { userId: user.id, title } })
    )
  );
  const source = {
    kind: "upload" as const,
    filename: "老字号.txt",
    text: "林秀兰拿着铜钥匙回到老店后厨。特写铜钥匙。老店后厨再次入镜。",
  };
  const configs = await Promise.all(
    (["LLM", "IMAGE"] as const).map(async (category) => {
      const provider = await prisma.aIProvider.create({
        data: {
          name: category,
          slug: `${id}-${category}`,
          category,
          apiProtocol: "openai",
          baseUrl: "https://model.invalid",
          models: [],
        },
      });
      return prisma.userAIConfig.create({
        data: {
          userId: user.id,
          providerId: provider.id,
          apiKey: "mock",
          apiKeyIv: "mock",
          testStatus: "SUCCESS",
          selectedModel: category === "IMAGE" ? "gpt-image-2" : "text-test",
        },
      });
    })
  );
  vi.mocked(getUserLLMConfig).mockResolvedValue({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "text-test",
    protocol: "openai",
  });
  vi.mocked(getUserImageConfig).mockResolvedValue({
    apiKey: "mock",
    baseUrl: "https://model.invalid",
    model: "gpt-image-2",
    protocol: "openai",
  });
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      items: [
        {
          kind: "prop",
          name: "铜钥匙",
          description: "有氧化斑点",
          method: "image",
          reason: "按剧情核对",
          appearances: [{ shot: "1/1", quote: "铜钥匙" }],
        },
        {
          kind: "location",
          name: "老店后厨",
          description: "旧式厨房",
          method: "image",
          reason: "按剧情核对",
          appearances: [{ shot: "1/1", quote: "老店后厨" }],
        },
      ],
    })
  );
  const intake = await enqueueScriptIntake(user.id, {
    source,
    llmConfigId: configs[0].id,
    workspaceProjectId: project.id,
  });
  await expect(
    enqueueScriptIntake(user.id, {
      source,
      llmConfigId: configs[0].id,
      workspaceProjectId: second.id,
    })
  ).resolves.not.toMatchObject({ id: intake.id });
  await runScriptIntake(user.id, intake.id);
  const finished = await readScriptIntakeTask(user.id, intake.id);
  expect(finished.result?.candidates).toHaveLength(2);
  await saveScriptIntakeAssets(user.id, {
    taskId: intake.id,
    items: finished.result!.candidates.map((candidate) => ({
      candidateId: candidate.id,
      action: "create",
      name: candidate.name,
      description: candidate.quote,
    })),
  });
  expect(await projectAssetScriptSource(user.id, project.id)).toBe(source.text);
  const scope = { projectId: project.id, projectWorkspace: true };
  const { items } = await listAssets(user.id, scope);
  expect(items).toHaveLength(2);
  expect(await listAssets(user.id)).toMatchObject({ total: 0 });
  expect(
    await listAssets(user.id, { ...scope, projectId: second.id })
  ).toMatchObject({ total: 0 });
  await expect(listAssets(other.id, scope)).rejects.toMatchObject({
    status: 404,
  });
  const prop = items.find(({ kind }) => kind === "prop")!;
  const operationId = randomUUID();
  const queued = await Promise.all(
    [operationId, operationId, randomUUID()].map((key) =>
      queueAssetMainImage(user.id, prop.id, {
        expectedVersion: prop.version,
        operationId: key,
      })
    )
  );
  expect(new Set(queued.map((plan) => plan.id)).size).toBe(1);
  expect(queued[0]).toMatchObject({
    status: "QUEUED",
    request: { count: 1, aspectRatio: "1:1" },
  });
  const scene = items.find(({ kind }) => kind === "location")!;
  expect(
    await queueAssetMainImage(user.id, scene.id, {
      expectedVersion: scene.version,
      operationId: randomUUID(),
    })
  ).toMatchObject({ request: { aspectRatio: "9:16", framing: "全景" } });
  const setInput = { name: "老字号第一季", operationId: randomUUID() };
  await expect(
    saveProjectAssetSet(user.id, project.id, setInput)
  ).rejects.toThrow("生成或上传参考图");
  const current = await readAsset(user.id, prop.id);
  const variant = current.revision.variants[0];
  const media = await prisma.libraryAssetMedia.create({
    data: {
      userId: user.id,
      variantId: variant.id,
      objectKey: "test-object",
      contentHash: "a".repeat(64),
      mimeType: "image/png",
      width: 64,
      height: 64,
      byteSize: 1024,
      technicalStatus: "valid",
      source: "generated",
    },
  });
  const [saved, retried] = await Promise.all([
    saveProjectAssetSet(user.id, project.id, setInput),
    saveProjectAssetSet(user.id, project.id, setInput),
  ]);
  expect(saved).toEqual(retried);
  expect(saved.members).toHaveLength(2);
  expect(saved.members.find(({ kind }) => kind === "prop")).toMatchObject({
    revisionId: prop.currentRevisionId,
    images: [{ mediaId: media.id, contentHash: media.contentHash }],
  });
  await reviseAsset(user.id, prop.id, {
    expectedVersion: current.version,
    name: "另一把钥匙",
    definition: { description: "新的设定" },
  });
  expect(await readAssetSet(user.id, saved.id)).toEqual(saved);
  expect(await listAssetSets(user.id)).toHaveLength(1);
  await expect(readAssetSet(other.id, saved.id)).rejects.toMatchObject({
    status: 404,
  });
});

it("版本化保存角色声音、保留参考图并固定每个入库版本的声音", async () => {
  const user = await prisma.user.create({
    data: { email: `project-asset-voice-${randomUUID()}@test.invalid` },
  });
  const other = await prisma.user.create({
    data: { email: `project-asset-voice-other-${randomUUID()}@test.invalid` },
  });
  const project = await prisma.project.create({
    data: { title: "音色连贯性", userId: user.id },
  });
  const oldVoice = "zh_female_tianmeixiaoyuan_moon_bigtts";
  const newVoice = "zh_female_kailangjiejie_moon_bigtts";
  const asset = await createAsset(user.id, {
    projectId: project.id,
    kind: "character",
    name: "林秀兰",
    operationId: randomUUID(),
    definition: {
      description: "旧式礼服",
      voiceId: oldVoice,
      voiceProvider: "volcano",
      voiceName: "温柔女声",
    },
  });
  const media = await prisma.libraryAssetMedia.create({
    data: {
      userId: user.id,
      variantId: asset.revision.variants[0].id,
      objectKey: "test-object",
      contentHash: "a".repeat(64),
      mimeType: "image/png",
      width: 96,
      height: 170,
      byteSize: 1024,
      technicalStatus: "valid",
      source: "generated",
    },
  });
  const before = await saveProjectAssetSet(user.id, project.id, {
    name: "初版",
    operationId: randomUUID(),
  });
  const input = {
    expectedVersion: asset.version,
    voiceId: newVoice,
    voiceDirection: "平稳",
  };
  await expect(
    reviseAssetVoice(other.id, asset.id, input)
  ).rejects.toMatchObject({ status: 404 });
  const updated = await reviseAssetVoice(user.id, asset.id, input);
  expect(updated).toMatchObject({
    currentRevisionId: asset.currentRevisionId,
    version: asset.version + 1,
    voice: { voiceId: newVoice, voiceName: "开朗姐姐", voiceDirection: "平稳" },
    revision: {
      variants: [
        { id: asset.revision.variants[0].id, media: [{ id: media.id }] },
      ],
    },
  });
  await expect(
    reviseAssetVoice(user.id, asset.id, input)
  ).resolves.toMatchObject({ version: updated.version });
  await expect(
    reviseAssetVoice(user.id, asset.id, { ...input, voiceDirection: "改变" })
  ).rejects.toMatchObject({ status: 409 });
  expect(
    (await readAssetSet(user.id, before.id)).members[0].definition.voiceId
  ).toBe(oldVoice);
  const after = await saveProjectAssetSet(user.id, project.id, {
    name: "更新音色",
    operationId: randomUUID(),
  });
  expect(after.members[0]).toMatchObject({
    revisionId: before.members[0].revisionId,
    images: before.members[0].images,
    definition: { voiceId: newVoice, voiceDirection: "平稳" },
  });
});
