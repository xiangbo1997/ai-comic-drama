import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ find: vi.fn(), issue: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { userAIConfig: { findFirst: m.find } },
}));
vi.mock("@/lib/encryption", () => ({
  decrypt: () => {
    throw new Error("OAuth has no API key to decrypt");
  },
  decryptExtraConfig: (v: unknown) => v,
}));
vi.mock("@/lib/url-guard", () => ({ assertSafeUrl: vi.fn() }));
vi.mock("@/lib/jimeng-cli-settings", () => ({ jimengCliAccessIssue: m.issue }));
import { getUserVideoConfig } from "@/lib/ai-config";
const row = {
  userId: "owner",
  apiProtocol: "jimeng-cli",
  authType: "OAUTH",
  apiKey: "encrypted-empty",
  apiKeyIv: "iv",
  selectedModel: "seedance2.0_fast_vision",
  provider: { slug: "jimeng-cli", apiProtocol: "jimeng-cli", baseUrl: null },
};
beforeEach(() => {
  vi.clearAllMocks();
  m.find.mockResolvedValue(row);
  m.issue.mockImplementation((id) =>
    id === "owner" ? null : "当前账号未授权"
  );
});
it("carries the actual configuration owner into provider execution", async () => {
  expect(await getUserVideoConfig("owner")).toMatchObject({
    configOwnerId: "owner",
    protocol: "jimeng-cli",
    authType: "OAUTH",
    apiKey: "",
  });
});
it("rejects a CLI configuration returned for a different requesting website user", async () => {
  await expect(getUserVideoConfig("other")).rejects.toThrow("当前账号未授权");
});
it("applies ownership checks to exact configuration selection too", async () => {
  await expect(
    getUserVideoConfig("other", "config", {
      exact: true,
      db: { userAIConfig: { findFirst: m.find } } as never,
    })
  ).rejects.toThrow("当前账号未授权");
});
