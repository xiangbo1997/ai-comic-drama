import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  project: vi.fn(),
  video: vi.fn(),
  start: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: m.project },
    user: { findUnique: async () => ({ credits: 100 }) },
  },
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimiters: { strict: async () => ({ success: true }) },
  rateLimitHeaders: () => ({}),
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "text" }),
  getUserImageConfig: async () => ({ model: "image" }),
  getUserVideoConfig: m.video,
  getUserTTSConfig: async () => ({ model: "tts" }),
}));
vi.mock("@/services/agents/workflow-engine", () => ({
  startWorkflow: m.start,
}));
import { POST } from "@/app/api/workflow/route";
beforeEach(() => {
  vi.clearAllMocks();
  m.start.mockResolvedValue("run");
  m.video.mockResolvedValue({ model: "video" });
});
describe("workflow动态漫画入口", () => {
  it("motion不读取视频配置，仍启用图片与配音", async () => {
    m.project.mockResolvedValue({
      id: "p",
      generationParams: { renderStrategy: "motion" },
    });
    m.video.mockRejectedValue(new Error("视频未配置"));
    const result = await POST(
      new NextRequest("http://local/api/workflow", {
        method: "POST",
        body: JSON.stringify({
          projectId: "p",
          text: "用于动态漫画的完整测试剧本内容",
        }),
      })
    );
    expect(result.status).toBe(201);
    expect(m.video).not.toHaveBeenCalled();
    expect(m.start.mock.calls[0][3]).toMatchObject({
      image: { model: "image" },
      tts: { model: "tts" },
      generationParams: { renderStrategy: "motion" },
    });
    expect(m.start.mock.calls[0][3].video).toBeUndefined();
  });
  it.each([undefined, "full", "hybrid"])(
    "旧策略 %s 继续读取视频配置",
    async (renderStrategy) => {
      m.project.mockResolvedValue({
        id: "p",
        generationParams: { renderStrategy },
      });
      expect(
        (
          await POST(
            new NextRequest("http://local/api/workflow", {
              method: "POST",
              body: JSON.stringify({
                projectId: "p",
                text: "用于视频漫画的完整测试剧本内容",
              }),
            })
          )
        ).status
      ).toBe(201);
      expect(m.video).toHaveBeenCalledOnce();
      expect(m.start.mock.calls[0][3].video.model).toBe("video");
    }
  );
});
