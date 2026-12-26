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
  it("将本轮明确指定的输出上限发送给所选协议", async () => {
    safeFetchMock.mockResolvedValueOnce(success(protocol));
    await chatCompletion(messages, {
      config: config(protocol),
      maxTokens: 12345,
    });
    const body = JSON.parse(safeFetchMock.mock.calls[0][1].body);
    expect(
      protocol === "gemini"
        ? body.generationConfig?.maxOutputTokens
        : body.max_tokens
    ).toBe(12345);
  });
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

it("全剧规划达到上限且没有正文时仍保留明确的截断原因", async () => {
  safeFetchMock.mockResolvedValueOnce(
    Response.json({ choices: [{ message: {}, finish_reason: "length" }] })
  );
  await expect(
    chatCompletion(messages, {
      config: config("openai"),
      disableRetries: true,
      maxTokens: 14000,
    })
  ).rejects.toMatchObject({
    name: "TruncatedOutputError",
    finishReason: "length",
    requestedMaxTokens: 14000,
    partialContent: "",
  });
  expect(safeFetchMock).toHaveBeenCalledOnce();
});

it("仅分镜请求严格结构化输出，回传请求编号，普通对话保持原协议", async () => {
  const onRequestId = vi.fn();
  const res = success("openai");
  res.headers.set("x-request-id", "req_story-42");
  safeFetchMock
    .mockResolvedValueOnce(res)
    .mockResolvedValueOnce(success("openai"));
  const schema = {
    type: "object",
    properties: {},
    required: [],
    additionalProperties: false,
  };
  await chatCompletion(messages, {
    config: config("openai"),
    jsonResponse: { schema, onRequestId },
  });
  expect(
    JSON.parse(safeFetchMock.mock.calls[0][1].body).response_format
  ).toMatchObject({
    type: "json_schema",
    json_schema: { strict: true, schema },
  });
  expect(onRequestId).toHaveBeenCalledWith("req_story-42");
  await chatCompletion(messages, { config: config("openai") });
  expect(
    JSON.parse(safeFetchMock.mock.calls[1][1].body).response_format
  ).toBeUndefined();
});

it("分镜流式进度只发长度，响应没有结束标记时不自动重试", async () => {
  const report = vi.fn(async (_chars: number) => {});
  const start = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  const frame =
    "data: " +
    JSON.stringify({ choices: [{ delta: { content: "原文私密" } }] }) +
    "\n\n";
  const stream = new ReadableStream(
    {
      pull(controller) {
        clock.mockReturnValue(start + 16000);
        controller.enqueue(new TextEncoder().encode(frame));
        controller.close();
      },
    },
    { highWaterMark: 0 }
  );
  safeFetchMock.mockResolvedValueOnce(
    new Response(stream, { headers: { "Content-Type": "text/event-stream" } })
  );
  await expect(
    chatCompletion(messages, {
      config: config("openai"),
      stream: true,
      disableRetries: true,
      jsonResponse: { objectOnly: true, onProgress: report },
    })
  ).rejects.toThrow("完成标记");
  expect(report).toHaveBeenCalledWith(4);
  expect(
    JSON.parse(safeFetchMock.mock.calls[0][1].body).response_format
  ).toEqual({ type: "json_object" });
  expect(safeFetchMock).toHaveBeenCalledOnce();
});
