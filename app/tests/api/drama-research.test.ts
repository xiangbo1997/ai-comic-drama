import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { researchDramaMarket } from "@/services/drama-market-research";
import { POST } from "@/app/api/projects/[id]/drama-research/route";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: vi.fn() },
    generationTask: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
    $executeRaw: vi.fn(),
  },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: vi.fn(async () => ({ model: "writer" })),
}));
vi.mock("@/services/drama-market-research", () => ({
  researchDramaMarket: vi.fn(),
  dramaResearchDate: () => "2026-12-03",
  getUserDramaSearchConfig: vi.fn(async () => ({ model: "configured-search" })),
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { strictPerUser: vi.fn(async () => ({ success: true })) },
  rateLimitHeaders: vi.fn(),
}));
const post = (
  body: unknown = { worldview: "母亲重开老店", genre: "家庭", style: "anime" }
) =>
  POST(
    new NextRequest("http://localhost/api/projects/p1/drama-research", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "p1" }) }
  );
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  vi.mocked(prisma.project.findFirst).mockResolvedValue({ id: "p1" } as never);
  vi.mocked(prisma.generationTask.findFirst).mockResolvedValue(null);
  vi.mocked(prisma.generationTask.create).mockResolvedValue({
    id: "r1",
    status: "PROCESSING",
  } as never);
  vi.mocked(prisma.$transaction).mockImplementation(
    async (run) => (run as (tx: unknown) => unknown)(prisma) as never
  );
  vi.mocked(researchDramaMarket).mockResolvedValue({
    ranking: { status: "AUTH_REQUIRED" },
    analysis: { status: "PARTIAL" },
  } as never);
});
describe("剧查查研究任务", () => {
  it("真实调用共用搜索配置，任务完成不把401改成成功榜单", async () => {
    expect((await post()).status).toBe(200);
    await vi.waitFor(() =>
      expect(prisma.generationTask.update).toHaveBeenCalled()
    );
    expect(researchDramaMarket).toHaveBeenCalledWith(
      expect.objectContaining({ worldview: "母亲重开老店" }),
      { model: "writer" },
      { model: "configured-search" }
    );
    expect(
      vi.mocked(prisma.generationTask.update).mock.calls[0][0].data.output
    ).toMatchObject({
      ranking: { status: "AUTH_REQUIRED" },
      analysis: { status: "PARTIAL" },
    });
  });
  it("重复相同研究复用进行中任务，不额外模型调用", async () => {
    vi.mocked(prisma.generationTask.findFirst).mockResolvedValue({
      id: "running",
      status: "PROCESSING",
    } as never);
    expect(await (await post()).json()).toMatchObject({
      taskId: "running",
      reused: true,
    });
    expect(researchDramaMarket).not.toHaveBeenCalled();
    expect(prisma.generationTask.create).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
  });
  it.each(["anonymous", "other-project"])(
    "%s不能发起研究或写任务",
    async (mode) => {
      if (mode === "anonymous")
        vi.mocked(auth).mockResolvedValue(null as never);
      else vi.mocked(prisma.project.findFirst).mockResolvedValue(null);
      expect((await post()).status).toBe(mode === "anonymous" ? 401 : 404);
      expect(researchDramaMarket).not.toHaveBeenCalled();
      expect(prisma.generationTask.create).not.toHaveBeenCalled();
    }
  );
  it("研究失败标记FAILED，不伪造成无来源的通过报告", async () => {
    vi.mocked(researchDramaMarket).mockRejectedValue(
      new Error("mock upstream")
    );
    await post();
    await vi.waitFor(() =>
      expect(prisma.generationTask.update).toHaveBeenCalled()
    );
    expect(
      vi.mocked(prisma.generationTask.update).mock.calls[0][0].data
    ).toMatchObject({ status: "FAILED" });
  });
});
