import { beforeEach, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { getUserDramaSearchConfig } from "@/services/drama-market-research";
import { decrypt } from "@/lib/encryption";

vi.mock("@/lib/prisma", () => ({
  prisma: { userSearchConfig: { findUnique: vi.fn() } },
}));
vi.mock("@/lib/encryption", () => ({ decrypt: vi.fn(() => "search-only") }));
const row = {
  userId: "owner",
  baseUrl: "https://gateway.example/v1",
  apiKey: "encrypted",
  apiKeyIv: "iv",
  model: "research",
  reasoningEffort: "low",
  isEnabled: true,
  testStatus: "SUCCESS",
  lastTestedAt: new Date("2026-12-30T11:00:00Z"),
  updatedAt: new Date("2026-12-30T11:00:00Z"),
};
beforeEach(() => vi.clearAllMocks());
it("只读取本人的独立搜索密钥、模型和推理强度", async () => {
  vi.mocked(prisma.userSearchConfig.findUnique).mockResolvedValue(row as never);
  const config = await getUserDramaSearchConfig("owner");
  expect(config).toEqual({
    configOwnerId: "owner",
    model: "research",
    apiKey: "search-only",
    baseUrl: row.baseUrl,
    authType: "API_KEY",
    protocol: "openai",
    extraConfig: {
      webSearchTransport: "responses",
      webSearchReasoningEffort: "low",
    },
  });
  expect(prisma.userSearchConfig.findUnique).toHaveBeenCalledWith({
    where: { userId: "owner" },
  });
});
it.each([
  null,
  { ...row, isEnabled: false },
  { ...row, testStatus: "FAILED" },
  { ...row, testStatus: "PENDING" },
  { ...row, lastTestedAt: null },
  { ...row, updatedAt: new Date("2026-12-30T11:00:01Z") },
])("未配置、已停用、未通过或改过的搜索模型不解密也不回退", async (record) => {
  vi.mocked(prisma.userSearchConfig.findUnique).mockResolvedValue(
    record as never
  );
  expect(await getUserDramaSearchConfig("owner")).toBeUndefined();
  expect(decrypt).not.toHaveBeenCalled();
});
