import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { TimeoutAbortError } from "@/services/ai/abort";
import {
  readScreenplayResearch,
  startScreenplayResearch,
} from "@/services/screenplay/research-task";
import { researchScreenplay } from "@/services/screenplay/research";

vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({ model: "test" })),
}));
vi.mock("@/services/drama-market-research", () => ({
  getUserDramaSearchConfig: vi.fn(async () => undefined),
}));
vi.mock("@/services/screenplay/research", () => ({
  researchScreenplay: vi.fn(),
}));

const owner = randomUUID();
const operation = randomUUID();
afterAll(async () => {
  await prisma.generationTask.deleteMany({
    where: { input: { path: ["userId"], equals: owner } },
  });
  await prisma.$disconnect();
});

it("deduplicates the same search, limits reads to its owner and recovers the result", async () => {
  const input = {
    keywords: "餐馆",
    requirements: "一个家庭重开餐馆",
    platforms: ["douyin" as const],
  };
  const report = {
    keywords: input.keywords,
    platforms: [],
    directions: [
      {
        title: "开门",
        premise: "重开餐馆",
        opening: "关门",
        progression: "试营业",
        rationale: "有可见的家庭选择",
        sourceIds: [],
      },
    ],
  };
  vi.mocked(researchScreenplay).mockResolvedValue(report);
  const starts = await Promise.all([
    startScreenplayResearch(owner, operation, input),
    startScreenplayResearch(owner, operation, input),
  ]);
  expect(starts.filter(Boolean)).toHaveLength(1);
  await expect(readScreenplayResearch(owner, operation)).resolves.toEqual({
    status: "processing",
  });
  await expect(readScreenplayResearch(randomUUID(), operation)).rejects.toThrow(
    "未找到搜索任务"
  );
  await starts.find(Boolean)!();
  expect(researchScreenplay).toHaveBeenCalledTimes(1);
  await expect(readScreenplayResearch(owner, operation)).resolves.toEqual({
    status: "completed",
    report,
  });
});

it("keeps an in-flight search visible beyond five minutes and identifies a model timeout", async () => {
  const operationId = randomUUID();
  const run = await startScreenplayResearch(owner, operationId, {
    keywords: "餐馆",
    requirements: "一个家庭重开餐馆",
    platforms: ["douyin"],
  });
  await prisma.generationTask.update({
    where: { id: `screenplay-research-${stableHash([owner, operationId])}` },
    data: { startedAt: new Date(Date.now() - 6 * 60_000) },
  });
  await expect(readScreenplayResearch(owner, operationId)).resolves.toEqual({
    status: "processing",
  });
  vi.mocked(researchScreenplay).mockRejectedValueOnce(
    new TimeoutAbortError("fixture timeout")
  );
  await run!();
  await expect(readScreenplayResearch(owner, operationId)).resolves.toEqual({
    status: "failed",
    error: "文字模型响应超时，请稍后重新搜索。已填写的故事需求会保留。",
  });
});

it("同一操作号不能读取另一组搜索条件的结果", async () => {
  const op = randomUUID();
  const input = {
    keywords: "家庭",
    requirements: "",
    platforms: ["douyin" as const],
  };
  await startScreenplayResearch(owner, op, input);
  await expect(
    startScreenplayResearch(owner, op, { ...input, keywords: "都市" })
  ).rejects.toThrow("选题条件已变化");
});
