import { it, expect, vi } from "vitest";
import {
  directorText,
  DirectorTextError,
  textFailureReceipt,
} from "@/services/director/text-call";
import { chatCompletion } from "@/services/ai";
vi.mock("@/services/ai", () => ({
  chatCompletion: vi.fn(),
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/ai-config", () => ({}));
const run = (parse: (s: string) => string) =>
  directorText(
    "reply",
    { model: "test", protocol: "openai" } as Parameters<typeof directorText>[1],
    [{ role: "system", content: "回答" }],
    parse
  );
it("空答复与内容检查各自纠正一次，明确失败原因", async () => {
  const chat = vi.mocked(chatCompletion);
  chat.mockResolvedValueOnce(" ").mockResolvedValueOnce("已恢复");
  await expect(run((s) => s)).resolves.toBe("已恢复");
  expect(chat).toHaveBeenCalledTimes(2);
  chat.mockClear().mockResolvedValue("不可用");
  await expect(
    run(() => {
      throw new DirectorTextError("content");
    })
  ).rejects.toMatchObject({ reason: "content" });
  expect(chat).toHaveBeenCalledTimes(2);
  expect(textFailureReceipt(new DirectorTextError("content")).text).toContain(
    "内容检查"
  );
  expect(textFailureReceipt(new DirectorTextError("empty")).text).toContain(
    "空答复"
  );
});

const judge = () =>
  directorText(
    "goal",
    { model: "test", protocol: "openai" } as Parameters<typeof directorText>[1],
    [{ role: "system", content: "判断" }],
    (raw) => {
      try {
        return JSON.parse(raw) as { mode: string };
      } catch {
        throw new DirectorTextError("invalid_json");
      }
    }
  );
it("A-193 判断两次都不是 JSON，第三次只整理格式，不重新判断", async () => {
  const chat = vi.mocked(chatCompletion);
  chat
    .mockReset()
    .mockResolvedValueOnce("要执行")
    .mockResolvedValueOnce("作者要写两集，执行")
    .mockResolvedValueOnce('{"mode":"execute"}');
  await expect(judge()).resolves.toEqual({ mode: "execute" });
  expect(chat).toHaveBeenCalledTimes(3);
  expect(chat.mock.calls[2][0]).toContainEqual({
    role: "assistant",
    content: "作者要写两集，执行",
  });
});
it("整理以后仍读不出来就停下，不再多调", async () => {
  const chat = vi.mocked(chatCompletion);
  chat.mockReset().mockResolvedValue("还是一句话");
  await expect(judge()).rejects.toMatchObject({ reason: "invalid_json" });
  expect(chat).toHaveBeenCalledTimes(3);
});
