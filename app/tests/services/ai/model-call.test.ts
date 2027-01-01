import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import { visionChat } from "@/services/ai/vision-chat";
import {
  noteModelCallContext,
  withModelCallContext,
} from "@/services/ai/model-call";
import type { AIServiceConfig } from "@/types";

const m = vi.hoisted(() => ({
  fetch: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("@/lib/url-guard", () => ({ safeFetch: m.fetch }));
vi.mock("@/lib/prisma", () => ({
  prisma: { modelCall: { create: m.create, update: m.update } },
}));
vi.mock("@/lib/logger", () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: m.warn,
    error: vi.fn(),
  }),
}));

const SECRET = "老太太把红袋塞进米缸";
const messages = [
  { role: "system" as const, content: "规则" },
  { role: "user" as const, content: SECRET },
];
const config = (
  protocol: AIServiceConfig["protocol"] = "openai"
): AIServiceConfig => ({
  protocol,
  apiKey: "private-key-123456",
  baseUrl: "https://llm.example.test/v1",
  model: "writer",
  configId: "config-1",
  configOwnerId: "author-1",
});
type Row = Record<string, unknown> & { id: string };
/** 按编号合并两次写入，等价于数据库里的一行。 */
async function rows(count: number) {
  await vi.waitFor(() =>
    expect(
      new Set(m.update.mock.calls.map(([{ where }]) => where.id)).size
    ).toBe(count)
  );
  return m.create.mock.calls.map(([{ data }]) =>
    m.update.mock.calls
      .filter(([{ where }]) => where.id === data.id)
      .reduce((row, [{ data: next }]) => ({ ...row, ...next }), data)
  ) as Row[];
}
const sse = (frames: unknown[]) =>
  new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
const openai = (finish: string, content = SECRET) =>
  Response.json(
    {
      choices: [{ message: { content }, finish_reason: finish }],
      usage: {
        prompt_tokens: 11,
        completion_tokens: 7,
        completion_tokens_details: { reasoning_tokens: 3 },
      },
    },
    { headers: { "x-request-id": "req-1" } }
  );

beforeEach(() => {
  for (const mock of Object.values(m)) mock.mockReset();
  m.create.mockResolvedValue({});
  m.update.mockResolvedValue({});
});
afterEach(() => vi.restoreAllMocks());

describe("每次文字模型调用都留记录", () => {
  it("A-171 三种协议正常返回，记下模型、上限、结束原因和用量", async () => {
    m.fetch
      .mockResolvedValueOnce(openai("stop"))
      .mockResolvedValueOnce(
        Response.json({
          content: [{ text: SECRET }],
          stop_reason: "end_turn",
          usage: { input_tokens: 11, output_tokens: 7 },
        })
      )
      .mockResolvedValueOnce(
        Response.json({
          candidates: [
            { content: { parts: [{ text: SECRET }] }, finishReason: "STOP" },
          ],
          usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 7 },
        })
      );
    for (const protocol of ["openai", "claude", "gemini"] as const)
      await chatCompletion(messages, {
        config: config(protocol),
        maxTokens: 900,
        timeoutMs: 5000,
        purpose: "test",
      });
    const saved = await rows(3);
    expect(saved.map((r) => r.finishReason)).toEqual([
      "stop",
      "end_turn",
      "STOP",
    ]);
    for (const row of saved)
      expect(row).toMatchObject({
        purpose: "test",
        status: "OK",
        model: "writer",
        configId: "config-1",
        userId: "author-1",
        maxTokens: 900,
        timeoutMs: 5000,
        inputChars: 2 + SECRET.length,
        outputChars: SECRET.length,
        inputTokens: 11,
        outputTokens: 7,
        durationMs: expect.any(Number),
      });
    expect(saved[0]).toMatchObject({ reasoningTokens: 3, requestId: "req-1" });
  });

  it("A-172 截断时留下上限和已收到的字数，流式和看图也一样", async () => {
    m.fetch
      .mockResolvedValueOnce(openai("length", "半稿"))
      .mockResolvedValueOnce(
        sse([
          { choices: [{ delta: { content: "半" } }] },
          { choices: [{ delta: { content: "稿" }, finish_reason: "length" }] },
        ])
      );
    for (const stream of [false, true])
      await expect(
        chatCompletion(messages, { config: config(), maxTokens: 50, stream })
      ).rejects.toThrow("截断");
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      openai("length", "半稿")
    );
    await visionChat({
      system: "看",
      text: "图",
      images: [],
      config: config(),
    });
    for (const row of await rows(3))
      expect(row).toMatchObject({
        status: "TRUNCATED",
        finishReason: "length",
        outputChars: 2,
      });
  });

  it("流式返回读取结束标记后已收到的用量，没有就留空", async () => {
    const end = {
      choices: [{ delta: { content: "好" }, finish_reason: "stop" }],
    };
    m.fetch
      .mockResolvedValueOnce(
        sse([end, { choices: [], usage: { completion_tokens: 9 } }])
      )
      .mockResolvedValueOnce(sse([end]));
    for (let i = 0; i < 2; i++)
      expect(
        await chatCompletion(messages, { config: config(), stream: true })
      ).toBe("好");
    expect((await rows(2)).map((r) => r.outputTokens)).toEqual([9, undefined]);
    // 不为拿用量改请求参数。
    expect(m.fetch.mock.calls[0][1].body).not.toContain("stream_options");
  });

  it("A-173 超时、HTTP 错误、断线和格式不对分开记，原错误照常抛出", async () => {
    const call = (timeoutMs = 5000, stream = false) =>
      chatCompletion(messages, {
        config: config(),
        timeoutMs,
        stream,
        disableRetries: true,
      });
    m.fetch.mockImplementationOnce(async (_url, { signal }) => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"choices":[{"delta":{"content":"三个字"}}]}\n\n'
            )
          );
          signal.addEventListener("abort", () =>
            controller.error(new DOMException("aborted", "AbortError"))
          );
        },
      });
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
    });
    await expect(call(60, true)).rejects.toThrow("LLM chatCompletion timeout");
    m.fetch.mockResolvedValueOnce(new Response("bad model", { status: 400 }));
    await expect(call()).rejects.toThrow("LLM API error: 400 bad model");
    m.fetch.mockRejectedValueOnce(
      new TypeError("fetch failed", { cause: { code: "ECONNRESET" } })
    );
    await expect(call()).rejects.toThrow("fetch failed");
    m.fetch.mockResolvedValueOnce(Response.json({ choices: [] }));
    await expect(call()).rejects.toThrow();
    expect(
      (await rows(4)).map((r) => [r.status, r.errorCode, r.outputChars])
    ).toEqual([
      ["TIMEOUT", "TIMEOUT", 3],
      ["FAILED", "HTTP_400", undefined],
      ["FAILED", "ECONNRESET", undefined],
      ["FAILED", "INVALID_RESPONSE", undefined],
    ]);
  });

  it("A-174 报错里的密钥已替换，最多 300 字", async () => {
    m.fetch.mockResolvedValueOnce(
      new Response(
        "private-key-123456 Bearer abcdef sk-abcdefghijkl ?key=zzz \u0000" +
          "长".repeat(500),
        { status: 401 }
      )
    );
    await expect(
      chatCompletion(messages, { config: config(), disableRetries: true })
    ).rejects.toThrow();
    const [row] = await rows(1);
    expect(row).toMatchObject({ httpStatus: 401, errorCode: "HTTP_401" });
    expect(row.errorDetail).toHaveLength(300);
    expect(row.errorDetail).not.toMatch(/private-key|abcdef|zzz|\u0000/u);
  });

  it("A-175 写不进数据库时调用照常返回，日志留同样的信息", async () => {
    m.create.mockRejectedValue(
      Object.assign(new Error("no table " + SECRET), { code: "P2021" })
    );
    m.fetch.mockResolvedValueOnce(openai("stop"));
    expect(
      await chatCompletion(messages, { config: config(), purpose: "test" })
    ).toBe(SECRET);
    await vi.waitFor(() => expect(m.warn).toHaveBeenCalled());
    expect(m.warn.mock.calls[0][1]).toMatchObject({
      reason: "P2021",
      purpose: "test",
      status: "OK",
    });
    expect(JSON.stringify(m.warn.mock.calls)).not.toContain(SECRET);
  });

  it("A-176 提示词和回复不进入记录，没通过核对时补记原因", async () => {
    m.fetch.mockResolvedValueOnce(openai("stop"));
    await chatCompletion(messages, {
      config: config(),
      onRecord: (reject) => reject("PLAN:shots.0"),
    });
    await vi.waitFor(() => expect(m.update).toHaveBeenCalledTimes(2));
    const [row] = await rows(1);
    expect(row).toMatchObject({ status: "OK", rejected: "PLAN:shots.0" });
    expect(JSON.stringify(row)).not.toContain(SECRET);
  });

  it("A-178 同时进行的任务各记各的，中途补上的作品只影响自己", async () => {
    m.fetch.mockImplementation(async () => openai("stop"));
    const turn = (taskId: string, workspaceId: string) =>
      withModelCallContext({ taskKind: "conversation", taskId }, async () => {
        await chatCompletion(messages, { config: config() });
        noteModelCallContext({ workspaceId });
        await chatCompletion(messages, { config: config() });
      });
    await Promise.all([turn("a", "work-a"), turn("b", "work-b")]);
    await chatCompletion(messages, { config: config() });
    const saved = (await rows(5)).map((r) => [r.taskId, r.workspaceId].join());
    expect(saved.sort()).toEqual(
      [",", "a,", "a,work-a", "b,", "b,work-b"].sort()
    );
  });
});
