import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { importProducerScript } from "@/services/script-import";
import { POST } from "@/app/api/projects/[id]/script-import/route";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: vi.fn() },
    generationTask: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    shortDramaScript: { findFirst: vi.fn(), create: vi.fn() },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({ model: "mock" })),
}));
vi.mock("@/services/script-import", () => ({ importProducerScript: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { strictPerUser: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(),
}));
const post = (
  data: unknown = {
    sourceText: "林秀兰：生日快乐。",
    style: "anime",
    aspectRatio: "9:16",
    durationSec: 90,
  }
) =>
  POST(
    new NextRequest("http://localhost/api/projects/p1/script-import", {
      method: "POST",
      body: JSON.stringify(data),
    }),
    { params: Promise.resolve({ id: "p1" }) }
  );
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  vi.mocked(prisma.project.findFirst).mockResolvedValue({ id: "p1" } as never);
  vi.mocked(prisma.generationTask.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.generationTask.create).mockResolvedValue({
    id: "task1",
    status: "PROCESSING",
  } as never);
  vi.mocked(prisma.shortDramaScript.create).mockResolvedValue({
    id: "script1",
  } as never);
  vi.mocked(prisma.$transaction).mockImplementation(
    async (run) => (run as (tx: unknown) => unknown)(prisma) as never
  );
  vi.mocked(importProducerScript).mockResolvedValue({
    filmTitle: "生日",
    genre: "家庭",
    durationSec: 4,
    aspectRatio: "9:16",
    style: "anime",
    protagonist: "林秀兰",
    worldview: "林秀兰：生日快乐。",
    scenes: [],
  } as never);
});
it("分析结果和稿件同事务保存，原文纳入幂等输入", async () => {
  expect((await post()).status).toBe(200);
  await vi.waitFor(() =>
    expect(prisma.generationTask.update).toHaveBeenCalled()
  );
  expect(prisma.shortDramaScript.create).toHaveBeenCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ worldview: "林秀兰：生日快乐。" }),
    })
  );
});
it("进行中任务复用，不重复分析和建稿", async () => {
  vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
    id: "existing",
    status: "PROCESSING",
  } as never);
  expect(await (await post()).json()).toMatchObject({
    taskId: "existing",
    reused: true,
  });
  expect(importProducerScript).not.toHaveBeenCalled();
});
it("他人项目禁止分析", async () => {
  vi.mocked(prisma.project.findFirst).mockResolvedValue(null);
  expect((await post()).status).toBe(404);
  expect(importProducerScript).not.toHaveBeenCalled();
});
it("原稿结构分析失败保留失败任务，不落半份稿件", async () => {
  vi.mocked(importProducerScript).mockRejectedValue(
    new Error("原稿结尾未被解析")
  );
  await post();
  await vi.waitFor(() =>
    expect(prisma.generationTask.update).toHaveBeenCalled()
  );
  expect(prisma.shortDramaScript.create).not.toHaveBeenCalled();
  expect(
    vi.mocked(prisma.generationTask.update).mock.calls[0][0].data.status
  ).toBe("FAILED");
});
it("待审阅任务可重新审核完善，不被已完成状态永久缓存", async () => {
  vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
    id: "pending-review",
    status: "COMPLETED",
    output: {
      scriptId: "draft",
      importAnalysis: { review: { status: "needs_review" } },
    },
  } as never);
  const response = await post();
  expect(await response.json()).toMatchObject({ reused: false });
  await vi.waitFor(() => expect(importProducerScript).toHaveBeenCalledTimes(1));
});
