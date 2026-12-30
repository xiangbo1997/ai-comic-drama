import { it, expect, vi } from "vitest";
import { directorText } from "@/services/director/text-call";
import type { AIServiceConfig } from "@/types";

const chat = vi.hoisted(() => vi.fn());
vi.mock("@/services/ai", () => ({
  chatCompletion: chat,
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: { userAIConfig: { findFirst: async () => ({ id: "backup" }) } },
}));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => ({ model: "other", configId: "backup" }),
}));
const model = { model: "main", configId: "main" } as AIServiceConfig;
const messages = [{ role: "user" as const, content: "未公开的故事" }];
it("备用探测 502 后不发送故事，剩余时间不足不重试", async () => {
  chat.mockRejectedValueOnce(Error("502")).mockRejectedValueOnce(Error("502"));
  await expect(
    directorText("reply", model, messages, (x) => x, {
      userId: "owner",
      deadline: Date.now() + 2800,
    })
  ).rejects.toMatchObject({ reason: "provider" });
  expect(chat).toHaveBeenCalledTimes(2);
  expect(chat.mock.calls[0][1].timeoutMs).toBeLessThan(2800);
  expect(JSON.stringify(chat.mock.calls[1])).not.toContain("未公开的故事");
  await expect(
    directorText("reply", model, messages, (x) => x, {
      userId: "owner",
      deadline: Date.now() - 1,
    })
  ).rejects.toMatchObject({ reason: "timeout" });
  expect(chat).toHaveBeenCalledTimes(2);
});
