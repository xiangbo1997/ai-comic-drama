import { beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserLLMConfig } from "@/lib/ai-config";
import { getUserDramaSearchConfig } from "@/services/drama-market-research";
vi.mock("@/lib/prisma", () => ({
  prisma: { userAIConfig: { findMany: vi.fn() } },
}));
vi.mock("@/lib/ai-config", () => ({ getUserLLMConfig: vi.fn() }));
const row = {
  id: "cfg",
  extraConfig: { webSearchTransport: "responses" },
  testStatus: "SUCCESS",
  lastTestedAt: new Date("2026-12-03"),
  provider: { updatedAt: new Date("2026-12-02") },
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getUserLLMConfig).mockResolvedValue({
    protocol: "openai",
    model: "configured",
  } as never);
});
it("只复用本用户已验证联网配置，不按模型名猜能力", async () => {
  vi.mocked(prisma.userAIConfig.findMany).mockResolvedValue([row] as never);
  expect((await getUserDramaSearchConfig("owner"))?.model).toBe("configured");
  expect(getUserLLMConfig).toHaveBeenCalledWith("owner", "cfg");
  expect(prisma.userAIConfig.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        userId: "owner",
        isEnabled: true,
        testStatus: "SUCCESS",
      }),
    })
  );
});
it.each([
  { ...row, extraConfig: {} },
  { ...row, lastTestedAt: null },
  { ...row, provider: { updatedAt: new Date("2026-12-04") } },
])("配置能力关闭或证明过期不得发联网请求", async (stale) => {
  vi.mocked(prisma.userAIConfig.findMany).mockResolvedValue([stale] as never);
  expect(await getUserDramaSearchConfig("owner")).toBeUndefined();
  expect(getUserLLMConfig).not.toHaveBeenCalled();
});
