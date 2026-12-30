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
it.each(["空答复", "格式错误"])(
  "%s纠正失败后先探测再换备用，原话始终保留作者角色",
  async (reason) => {
    const invalid = reason === "空答复" ? " " : "{";
    chat
      .mockClear()
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce("OK")
      .mockResolvedValueOnce('{"reply":"有效答复"}');
    await expect(
      directorText("reply", model, messages, (raw) => JSON.parse(raw).reply, {
        userId: "owner",
      })
    ).resolves.toBe("有效答复");
    expect(chat.mock.calls.map(([, config]) => config.model)).toEqual([
      "main",
      "main",
      "other",
      "other",
    ]);
    expect(JSON.stringify(chat.mock.calls[2])).not.toContain("未公开的故事");
    for (const index of [1, 3]) {
      const [system, author] = chat.mock.calls[index][0];
      expect(system.content).not.toContain("未公开的故事");
      expect(author).toEqual(messages[0]);
    }
  }
);
it("备用探测 502 后不发送故事，剩余时间不足不重试", async () => {
  chat.mockClear();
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
