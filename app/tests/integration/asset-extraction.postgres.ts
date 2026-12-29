import { randomUUID } from "node:crypto";
import { beforeEach, afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { chatCompletion } from "@/services/ai";
import { extractAssetCandidates } from "@/services/assets/extraction";
vi.mock("@/lib/ai-config", () => ({ getUserLLMConfig: vi.fn() }));
vi.mock("@/services/ai", async (original) => ({
  ...(await original<typeof import("@/services/ai")>()),
  chatCompletion: vi.fn(),
}));
let owner: string, projectId: string, configId: string;
const response = () =>
  JSON.stringify({
    items: [
      {
        kind: "character",
        name: "林秀兰",
        description: "人物",
        method: "image",
        reason: "按剧情核对",
        appearances: [{ shot: "1/1", quote: "林秀兰" }],
      },
      {
        kind: "prop",
        name: "行李箱",
        description: "道具",
        method: "describe",
        reason: "按剧情核对",
        appearances: [{ shot: "1/1", quote: "行李箱" }],
      },
    ],
  });
beforeEach(async () => {
  vi.clearAllMocks();
  owner = `asset-extract-${randomUUID()}`;
  await prisma.user.create({
    data: { id: owner, email: `${owner}@test.invalid` },
  });
  const provider = await prisma.aIProvider.create({
    data: {
      name: "Extraction mock",
      slug: owner,
      category: "LLM",
      apiProtocol: "openai",
      baseUrl: "https://text.invalid",
      models: [],
    },
  });
  configId = (
    await prisma.userAIConfig.create({
      data: {
        userId: owner,
        providerId: provider.id,
        apiKey: "encrypted-placeholder-not-used",
        apiKeyIv: "placeholder-not-used",
        selectedModel: "mock-text",
      },
    })
  ).id;
  projectId = (
    await prisma.project.create({
      data: {
        userId: owner,
        title: "提取幂等",
        inputText: "林秀兰拖着行李箱走出酒店。",
      },
    })
  ).id;
  vi.mocked(getUserLLMConfig).mockResolvedValue({
    apiKey: "mock-only",
    baseUrl: "https://text.invalid",
    model: "mock-text",
    protocol: "openai",
  });
});
afterAll(async () => {
  await prisma.$disconnect();
});
it("六次并发相同提取通过真实advisory锁只有一个外发，其余processing，完成后读同结果", async () => {
  let finish!: (value: string) => void;
  vi.mocked(chatCompletion).mockReturnValue(
    new Promise((r) => {
      finish = r;
    })
  );
  const first = extractAssetCandidates(owner, {
    projectId,
    llmConfigId: configId,
  });
  await vi.waitFor(() => expect(chatCompletion).toHaveBeenCalledTimes(1));
  const rest = await Promise.allSettled(
    Array.from({ length: 5 }, () =>
      extractAssetCandidates(owner, { projectId, llmConfigId: configId })
    )
  );
  expect(
    rest.every(
      (r) =>
        r.status === "rejected" &&
        r.reason.code === "ASSET_EXTRACTION_PROCESSING"
    )
  ).toBe(true);
  finish(response());
  const result = await first;
  // 行李箱只在一个动作中出现，且没有特写或需要延续的状态。
  expect(result.candidates.map((candidate) => candidate.name)).toEqual([
    "林秀兰",
  ]);
  expect(
    await extractAssetCandidates(owner, { projectId, llmConfigId: configId })
  ).toEqual(result);
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  const tasks = await prisma.generationTask.findMany({ where: { projectId } });
  expect(tasks).toHaveLength(1);
  expect(tasks[0].input).toMatchObject({
    receiptState: "COMPLETED",
    maxCalls: 1,
    usedCalls: 1,
    sourceText: "林秀兰拖着行李箱走出酒店。",
  });
  expect(tasks[0].output).toMatchObject({ rawResponse: response() });
});
it("真实DB中unknown刷新不重发，源变化生成新的单次receipt", async () => {
  vi.mocked(chatCompletion).mockRejectedValue(new Error("unknown network"));
  await expect(
    extractAssetCandidates(owner, { projectId, llmConfigId: configId })
  ).rejects.toMatchObject({ code: "ASSET_EXTRACTION_UNKNOWN" });
  await expect(
    extractAssetCandidates(owner, { projectId, llmConfigId: configId })
  ).rejects.toMatchObject({ code: "ASSET_EXTRACTION_UNKNOWN" });
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  await prisma.project.update({
    where: { id: projectId },
    data: { inputText: "林秀兰拖着行李箱，站在酒店门口。" },
  });
  vi.mocked(chatCompletion).mockResolvedValue(response());
  await extractAssetCandidates(owner, { projectId, llmConfigId: configId });
  expect(chatCompletion).toHaveBeenCalledTimes(2);
  expect(await prisma.generationTask.count({ where: { projectId } })).toBe(2);
});
