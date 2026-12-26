import { describe, expect, it, vi } from "vitest";
import { TimeoutAbortError } from "@/services/ai/abort";
import type { WorkflowContext } from "@/services/agents/types";

vi.mock("@/services/ai", async () => {
  const { isTimeoutAbortError } = await import("@/services/ai/abort");
  return {
    chatCompletion: vi.fn(),
    LONG_FORM_LLM_TIMEOUT_MS: 300_000,
    isTimeoutAbortError,
  };
});

import { chatCompletion } from "@/services/ai";
import { DramaScriptAgent } from "@/services/agents/drama-script-agent";

describe("DramaScriptAgent timeout", () => {
  it("模型调用超时后直接失败，不重复提交相同长请求", async () => {
    const mockedChat = vi.mocked(chatCompletion);
    mockedChat.mockRejectedValueOnce(
      new TimeoutAbortError("LLM chatCompletion timeout (300000ms)")
    );

    const ctx = {
      config: { mode: "auto", maxImageReflectionRounds: 0, style: "anime" },
    } as WorkflowContext;
    const result = await new DramaScriptAgent().run(
      { worldview: "一个悬疑故事的世界观。" },
      ctx
    );

    expect(result).toMatchObject({
      success: false,
      attempts: 1,
      error: "LLM chatCompletion timeout (300000ms)",
    });
    expect(mockedChat).toHaveBeenCalledTimes(1);
  });
});

import { TruncatedOutputError } from "@/services/ai/errors";
import { buildDramaScriptUserPrompt } from "@/lib/prompts/agent-prompts/drama-script";

it.each([
  [undefined, 8192, 16384],
  [12000, 8192, 12000],
  [6000, 6000, 6000],
] as const)(
  "剧本截断后按模型可用上限 %s 重试完整稿，保留弹性约定",
  async (maxOutputTokens, first, next) => {
    const input = {
      worldview: "她收回钥匙。",
      secondsRange: { min: 60, max: 90 },
      durationSec: 75,
    };
    const prompt = buildDramaScriptUserPrompt(input);
    expect(prompt).toContain("单集建议 60–90 秒");
    expect(prompt).not.toContain("±20%");
    const chat = vi.mocked(chatCompletion).mockReset();
    chat.mockRejectedValueOnce(
      new TruncatedOutputError({
        finishReason: "length",
        requestedMaxTokens: first,
        partialContent: "残缺片段",
      })
    );
    chat.mockResolvedValueOnce(prompt.split("输出格式：\n")[1]);
    const ctx = {
      config: { mode: "auto", llm: { model: "test", maxOutputTokens } },
    } as WorkflowContext;
    const result = await new DramaScriptAgent().run(input, ctx);
    expect(result.success).toBe(true);
    expect(chat.mock.calls.map((c) => c[1]?.maxTokens)).toEqual([first, next]);
    const retry = chat.mock.calls[1];
    expect(retry[0]).toHaveLength(2);
    expect(retry[1]?.disableRetries).toBe(true);
    expect(JSON.stringify(retry[0])).not.toMatch(/残缺片段|LLM 输出被截断/);
    expect(JSON.stringify(retry[0])).toContain("单集建议 60–90 秒");
  }
);
it("连续截断时只重试一次，绝不解析残稿", async () => {
  const chat = vi.mocked(chatCompletion).mockReset();
  chat.mockRejectedValue(
    new TruncatedOutputError({ finishReason: "length", partialContent: "{}" })
  );
  const result = await new DramaScriptAgent().run(
    { worldview: "她收回钥匙。" },
    { config: { mode: "auto" } } as WorkflowContext
  );
  expect(result).toMatchObject({ success: false, attempts: 2 });
  expect(chat.mock.calls.map((c) => c[1]?.maxTokens)).toEqual([8192, 16384]);
});

it("网关返回更低上限后，截断也不能再超过该上限", async () => {
  const chat = vi.mocked(chatCompletion).mockReset();
  chat.mockRejectedValueOnce(
    new Error("LLM API error: 400 max_tokens must be at most 5400")
  );
  chat.mockRejectedValue(
    new TruncatedOutputError({ finishReason: "length", partialContent: "{}" })
  );
  const result = await new DramaScriptAgent().run(
    { worldview: "她收回钥匙。" },
    { config: { mode: "auto" } } as WorkflowContext
  );
  expect(result.success).toBe(false);
  expect(chat.mock.calls.map((c) => c[1]?.maxTokens)).toEqual([
    8192, 5400, 5400,
  ]);
});
