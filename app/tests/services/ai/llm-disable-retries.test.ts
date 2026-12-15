import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import type { AIServiceConfig, LLMOptions } from "@/types";

const { safeFetchMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn() }));
vi.mock("@/lib/url-guard", () => ({ safeFetch: safeFetchMock }));
vi.mock("@/lib/observability/langfuse", () => ({
  observeLLM: (_context: unknown, run: () => Promise<unknown>) => run(),
}));

const messages = [
  { role: "system" as const, content: "独立审核脚本" },
  { role: "user" as const, content: "待审脚本资料" },
];
const protocols = ["openai", "claude", "gemini"] as const;
const config = (protocol: AIServiceConfig["protocol"]): AIServiceConfig => ({
  protocol,
  apiKey: "test-key",
  baseUrl: "https://llm.example.test/v1",
  model: "review-model",
});
const success = (protocol: (typeof protocols)[number]) =>
  Response.json(
    protocol === "openai"
      ? {
          choices: [
            { message: { content: "reviewed" }, finish_reason: "stop" },
          ],
        }
      : protocol === "claude"
        ? { content: [{ text: "reviewed" }], stop_reason: "end_turn" }
        : {
            candidates: [
              {
                content: { parts: [{ text: "reviewed" }] },
                finishReason: "STOP",
              },
            ],
          }
  );

beforeEach(() => {
  safeFetchMock.mockReset();
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe.each(protocols)("%s LLM禁重试从门面透传到实际传输层", (protocol) => {
  it("disableRetries=true时503只提交一次", async () => {
    safeFetchMock.mockImplementation(
      async () =>
        new Response("gateway unavailable", {
          status: 503,
          headers: { "retry-after": "0" },
        })
    );
    const options = { config: config(protocol), disableRetries: true };
    await expect(chatCompletion(messages, options)).rejects.toThrow("503");
    expect(safeFetchMock).toHaveBeenCalledOnce();
  });

  it("disableRetries=true时ECONNRESET只提交一次", async () => {
    safeFetchMock.mockRejectedValue(
      Object.assign(new Error("socket reset after submit"), {
        code: "ECONNRESET",
      })
    );
    const options = { config: config(protocol), disableRetries: true };
    await expect(chatCompletion(messages, options)).rejects.toThrow(
      "socket reset"
    );
    expect(safeFetchMock).toHaveBeenCalledOnce();
  });

  it.each([undefined, false])(
    "未禁重试=%s时保留原503重试行为",
    async (disableRetries) => {
      safeFetchMock
        .mockResolvedValueOnce(
          new Response("gateway unavailable", {
            status: 503,
            headers: { "retry-after": "0" },
          })
        )
        .mockResolvedValueOnce(success(protocol));
      const options: LLMOptions & { disableRetries?: boolean } = {
        config: config(protocol),
        ...(disableRetries === undefined ? {} : { disableRetries }),
      };
      await expect(chatCompletion(messages, options)).resolves.toBe("reviewed");
      expect(safeFetchMock).toHaveBeenCalledTimes(2);
    }
  );
});

it("环境配置回退路径同样遵守disableRetries", async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  vi.stubEnv("DEEPSEEK_BASE_URL", "https://llm.example.test");
  safeFetchMock.mockImplementation(
    async () => new Response("gateway", { status: 503 })
  );
  const options = { disableRetries: true };
  await expect(chatCompletion(messages, options)).rejects.toThrow("503");
  expect(safeFetchMock).toHaveBeenCalledOnce();
});

function streamResponse(...frames: string[]) {
  const bytes = new TextEncoder().encode(frames.join(""));
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let offset = 0; offset < bytes.length; offset += 7)
          controller.enqueue(bytes.slice(offset, offset + 7));
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream; charset=utf-8" } }
  );
}

it("流式响应跨字节和帧边界拼接，忽略推理内容", async () => {
  safeFetchMock.mockResolvedValueOnce(
    streamResponse(
      ": keep-alive\r\n\r\n",
      'data: {"choices":[{"delta":{"reasoning_content":"内部推理"}}]}\r\n\r\n',
      'data: {"choices":[{"delta":{"content":"新"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"面馆"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n"
    )
  );
  const options = {
    config: config("openai"),
    stream: true,
    disableRetries: true,
  };
  await expect(chatCompletion(messages, options)).resolves.toBe("新面馆");
  const [, init] = safeFetchMock.mock.calls[0];
  expect(JSON.parse(init.body).stream).toBe(true);
  expect(safeFetchMock).toHaveBeenCalledOnce();
});

it.each([
  ["", "未收到完成标记"],
  ['data: {"error":{"message":"private failure"}}\n\n', "流式响应返回错误"],
  ['data: {"choices":[{"finish_reason":"length"}]}\n\n', "截断"],
])("流式结果异常时不采用半截稿或重复提交", async (ending, error) => {
  safeFetchMock.mockResolvedValueOnce(
    streamResponse(
      'data: {"choices":[{"delta":{"content":"片段"}}]}\n\n',
      ending
    )
  );
  const options = {
    config: config("openai"),
    stream: true,
    disableRetries: true,
  };
  await expect(chatCompletion(messages, options)).rejects.toThrow(error);
  expect(safeFetchMock).toHaveBeenCalledOnce();
});
