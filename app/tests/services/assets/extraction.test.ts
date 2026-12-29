import { beforeEach, expect, it, vi } from "vitest";
import { extractAssetCandidates } from "@/services/assets/extraction";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { chatCompletion } from "@/services/ai";
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: vi.fn() },
    userAIConfig: { findFirst: vi.fn() },
    generationTask: {
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
  },
}));
vi.mock("@/lib/ai-config", () => ({ getUserLLMConfig: vi.fn() }));
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300_000,
}));
type Task = {
  id: string;
  projectId: string;
  input: Record<string, unknown>;
  output: unknown;
  status: string;
  startedAt: Date;
  error: string | null;
  [key: string]: unknown;
};
let tasks: Map<string, Task>;
beforeEach(() => {
  vi.clearAllMocks();
  tasks = new Map();
  let tail = Promise.resolve();
  vi.mocked(prisma.$transaction).mockImplementation((async (
    fn: (tx: typeof prisma) => Promise<unknown>
  ) => {
    const prior = tail;
    let release!: () => void;
    tail = new Promise<void>((r) => {
      release = r;
    });
    await prior;
    try {
      return await fn(prisma);
    } finally {
      release();
    }
  }) as never);
  vi.mocked(prisma.$executeRaw).mockResolvedValue(1);
  vi.mocked(prisma.generationTask.findUnique).mockImplementation(
    (async ({ where }: { where: { id: string } }) =>
      tasks.get(where.id) ?? null) as never
  );
  vi.mocked(prisma.generationTask.findUniqueOrThrow).mockImplementation(
    (async ({ where }: { where: { id: string } }) => {
      const task = tasks.get(where.id);
      if (!task) throw new Error("task missing");
      return task;
    }) as never
  );
  vi.mocked(prisma.generationTask.create).mockImplementation((async ({
    data,
  }: {
    data: Task;
  }) => {
    const row = { ...data };
    tasks.set(data.id, row);
    return row;
  }) as never);
  vi.mocked(prisma.generationTask.update).mockImplementation((async ({
    where,
    data,
  }: {
    where: { id: string };
    data: Partial<Task>;
  }) => {
    const row = { ...tasks.get(where.id)!, ...data };
    tasks.set(where.id, row);
    return row;
  }) as never);
  vi.mocked(prisma.project.findFirst).mockResolvedValue({
    id: "p",
    inputText: "林秀兰拖着行李箱走出酒店。",
    updatedAt: new Date("2026-12-04"),
    shortDramaScripts: [],
  } as never);
  vi.mocked(prisma.userAIConfig.findFirst).mockResolvedValue({
    id: "cfg",
  } as never);
  vi.mocked(getUserLLMConfig).mockResolvedValue({
    apiKey: "private",
    baseUrl: "https://text.test",
    protocol: "openai",
    model: "model",
  });
});
const input = { projectId: "p", llmConfigId: "cfg" };
const candidates = () =>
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
        description: "箱子",
        method: "describe",
        reason: "按剧情核对",
        appearances: [{ shot: "1/1", quote: "行李箱" }],
      },
      {
        kind: "location",
        name: "酒店",
        description: "地点",
        method: "describe",
        reason: "按剧情核对",
        appearances: [{ shot: "1/1", quote: "酒店" }],
      },
    ],
  });
it("只返回有证据三类候选，先存耐久单次意图再外发，成功响应可复用", async () => {
  vi.mocked(chatCompletion).mockImplementation(async () => {
    const receipt = [...tasks.values()][0];
    expect(receipt.status).toBe("PROCESSING");
    expect(receipt.input).toMatchObject({
      receiptState: "SUBMITTING",
      maxCalls: 1,
      usedCalls: 1,
    });
    return candidates();
  });
  const result = await extractAssetCandidates("u", input);
  expect(result.candidates).toHaveLength(1);
  expect(result.candidates[0].name).toBe("林秀兰");
  expect(result.decisions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "行李箱", selected: false }),
      expect.objectContaining({ name: "酒店", selected: false }),
    ])
  );
  expect(vi.mocked(chatCompletion).mock.calls[0][1]).toMatchObject({
    disableRetries: true,
    redactObservability: true,
  });
  expect(await extractAssetCandidates("u", input)).toEqual(result);
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect([...tasks.values()][0].status).toBe("COMPLETED");
});
it("幻觉证据剔除且警告，创作补充不冒充原文", async () => {
  vi.mocked(chatCompletion).mockResolvedValue(
    JSON.stringify({
      items: [
        {
          kind: "prop",
          name: "蛋糕",
          description: "生日蛋糕",
          method: "image",
          reason: "按剧情核对",
          appearances: [{ shot: "1/1", quote: "她提着蛋糕" }],
        },
      ],
    })
  );
  const result = await extractAssetCandidates("u", input);
  expect(result.candidates).toEqual([]);
  expect(result.warnings).toHaveLength(1);
});
it("越权项目不调用模型、不创建意图", async () => {
  vi.mocked(prisma.project.findFirst).mockResolvedValue(null);
  await expect(extractAssetCandidates("u", input)).rejects.toThrow("项目");
  expect(chatCompletion).not.toHaveBeenCalled();
  expect(prisma.generationTask.create).not.toHaveBeenCalled();
});
it("同源同配置并发刷新只调用一次，其余明确processing不重发", async () => {
  let resolve!: (r: string) => void;
  vi.mocked(chatCompletion).mockReturnValue(
    new Promise((r) => {
      resolve = r;
    })
  );
  const first = extractAssetCandidates("u", input);
  await vi.waitFor(() => expect(chatCompletion).toHaveBeenCalledTimes(1));
  await expect(extractAssetCandidates("u", input)).rejects.toMatchObject({
    status: 409,
    code: "ASSET_EXTRACTION_PROCESSING",
  });
  resolve(candidates());
  await first;
  expect(chatCompletion).toHaveBeenCalledTimes(1);
});
it("网络错误保留unknown回执，刷新仍不再次计费也不暴露异常正文", async () => {
  vi.mocked(chatCompletion).mockRejectedValue(
    new Error("private secret upstream url")
  );
  await expect(extractAssetCandidates("u", input)).rejects.toMatchObject({
    status: 409,
    code: "ASSET_EXTRACTION_UNKNOWN",
  });
  await expect(extractAssetCandidates("u", input)).rejects.toMatchObject({
    code: "ASSET_EXTRACTION_UNKNOWN",
  });
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect(JSON.stringify([...tasks.values()])).not.toContain("private secret");
  expect([...tasks.values()][0].input.receiptState).toBe("UNKNOWN");
});
it("已存原响应后解析失败不重调模型；正确来源/配置变化才创建新单次任务", async () => {
  vi.mocked(chatCompletion).mockResolvedValue("invalid-json");
  await expect(extractAssetCandidates("u", input)).rejects.toMatchObject({
    code: "ASSET_EXTRACTION_INVALID",
  });
  await expect(extractAssetCandidates("u", input)).rejects.toMatchObject({
    code: "ASSET_EXTRACTION_INVALID",
  });
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect([...tasks.values()][0].output).toMatchObject({
    rawResponse: "invalid-json",
  });
  vi.mocked(getUserLLMConfig).mockResolvedValue({
    apiKey: "private",
    baseUrl: "https://text.test",
    protocol: "openai",
    model: "new-model",
  });
  vi.mocked(chatCompletion).mockResolvedValue(candidates());
  await extractAssetCandidates("u", input);
  expect(chatCompletion).toHaveBeenCalledTimes(2);
  expect(tasks.size).toBe(2);
});
it("请求意图后进程失联过期只变unknown，不租约过期自动重发", async () => {
  vi.mocked(chatCompletion).mockRejectedValue(new Error("timeout"));
  await extractAssetCandidates("u", input).catch(() => {});
  const task = [...tasks.values()][0];
  task.status = "PROCESSING";
  task.input.receiptState = "SUBMITTING";
  task.startedAt = new Date(0);
  await expect(extractAssetCandidates("u", input)).rejects.toMatchObject({
    code: "ASSET_EXTRACTION_UNKNOWN",
  });
  expect(chatCompletion).toHaveBeenCalledTimes(1);
  expect(
    task.input.receiptState === "UNKNOWN" ||
      tasks.get(task.id)?.input.receiptState === "UNKNOWN"
  ).toBe(true);
});
