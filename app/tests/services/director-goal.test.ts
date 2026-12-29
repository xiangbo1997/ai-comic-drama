import { it, expect, vi } from "vitest";
import { judgeTurnGoal } from "@/services/director/turn-goal";
import { TruncatedOutputError } from "@/services/ai/errors";
import { directorLoop, LoopBlocked } from "@/services/director-loop";
const chat = vi.hoisted(() => vi.fn());
vi.mock("@/services/ai", () => ({
  chatCompletion: chat,
  LONG_FORM_LLM_TIMEOUT_MS: 300000,
}));
const call = () =>
  judgeTurnGoal({ model: "mock" } as never, { message: "讨论剧情" });
it("登记允许 episode:null，格式不对仅重试一次", async () => {
  chat.mockResolvedValueOnce("invalid").mockResolvedValueOnce(
    JSON.stringify({
      mode: "discuss",
      scope: "other",
      episode: null,
      doneWhen: "讨论",
      optional: null,
    })
  );
  expect(await call()).toMatchObject({ mode: "discuss" });
  expect(chat).toHaveBeenCalledTimes(2);
});
it.each([
  new Error("timeout"),
  new TruncatedOutputError({ finishReason: "length", partialContent: "{" }),
])("登记超时或截断时无写权限，区别于主动反问 %s", async (error) => {
  chat.mockClear().mockRejectedValueOnce(error).mockRejectedValueOnce(error);
  expect(await call()).toMatchObject({ mode: "unavailable" });
  expect(chat).toHaveBeenCalledTimes(2);
});
it("循环达到总段数后停止，即使观察一直变化", async () => {
  await expect(
    directorLoop(
      async () => '{"tool":"read_script","episode":2}',
      async () => Date.now(),
      vi.fn(),
      Date.now,
      undefined,
      undefined,
      { observations: [], stalled: 0, segments: 8 }
    )
  ).rejects.toBeInstanceOf(LoopBlocked);
});
it("场次标题前的人物表不占场次，沿用正文真实编号", async () => {
  const { screenplayScenes } = await import("@/lib/screenplay/scenes");
  const text =
    "《旧表》\n人物：姐妹\n场1-3 日内·店里\r\n△起身。\n1—7 内 夜 店外\n△离开。";
  const scenes = screenplayScenes(text);
  expect(scenes.map((s) => s.scene)).toEqual([3, 7]);
  expect(scenes.map((s) => s.text).join("")).toBe(
    text.slice(text.indexOf("场1"))
  );
});
