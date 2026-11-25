import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIServiceConfig } from "@/types";
const mocks = vi.hoisted(() => ({ config: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/ai-config", () => ({ getUserTTSConfig: mocks.config }));
vi.mock("@/lib/url-guard", () => ({ safeFetch: mocks.fetch }));
import { assertTtsReady } from "@/services/short-video/tts-preflight";
const config: AIServiceConfig = {
  protocol: "grok",
  model: "grok-voice-latest",
  baseUrl: "https://tts.example.test/v1/",
  apiKey: "preflight-test-key",
};
beforeEach(() => {
  mocks.config.mockReset().mockResolvedValue({ ...config });
  mocks.fetch.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe("新语音任务的只读能力预检", () => {
  it.each([
    { data: [{ id: "grok-voice-latest" }] },
    { models: ["grok-voice-latest"] },
  ])("Grok精确匹配可继续，只发一次GET且有10秒期限：%j", async (body) => {
    const signal = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(signal);
    mocks.fetch.mockResolvedValue(Response.json(body));
    await expect(assertTtsReady("owner", "tts-id")).resolves.toBeUndefined();
    expect(mocks.config).toHaveBeenCalledExactlyOnceWith("owner", "tts-id");
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(
      "https://tts.example.test/v1/models",
      {
        method: "GET",
        headers: { Authorization: "Bearer preflight-test-key" },
        signal,
      }
    );
    expect(timeout).toHaveBeenCalledExactlyOnceWith(10_000);
  });
  it("只列Console前缀时阻止，不改配置、不自动改名、不合成", async () => {
    const selected = { ...config };
    mocks.config.mockResolvedValue(selected);
    mocks.fetch.mockResolvedValue(
      Response.json({ data: [{ id: "Console/grok-voice-latest" }] })
    );
    const error = await assertTtsReady("owner", "tts-id").catch((e) => e);
    expect(error).toMatchObject({ status: 409, code: "TTS_MODEL_UNAVAILABLE" });
    expect(error.message).toContain("Console/grok-voice-latest");
    expect(error.message).toContain("不会自动替换");
    expect(selected).toEqual(config);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it("没有匹配模型就明确阻止，不能以列表HTTP200冒充模型可用", async () => {
    mocks.fetch.mockResolvedValue(Response.json({ data: [] }));
    await expect(assertTtsReady("owner", "tts-id")).rejects.toMatchObject({
      status: 409,
      code: "TTS_MODEL_UNAVAILABLE",
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it.each([401, 403, 404, 502])(
    "HTTP %s不可读且不重发、不泄漏响应正文",
    async (status) => {
      mocks.fetch.mockResolvedValue(
        new Response("secret-gateway-body", { status })
      );
      const error = await assertTtsReady("owner", "tts-id").catch((e) => e);
      expect(error).toMatchObject({
        status: 409,
        code: "TTS_PREFLIGHT_UNAVAILABLE",
      });
      expect(error.message).not.toContain("secret-gateway-body");
      expect(error.message).not.toContain(config.apiKey);
      expect(mocks.fetch).toHaveBeenCalledOnce();
    }
  );
  it("请求超时保留安全错误，不重试语音请求", async () => {
    mocks.fetch.mockRejectedValue(new Error("secret-key transport timeout"));
    const error = await assertTtsReady("owner", "tts-id").catch((e) => e);
    expect(error).toMatchObject({
      status: 409,
      code: "TTS_PREFLIGHT_UNAVAILABLE",
    });
    expect(error.message).not.toContain("secret-key");
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it.each([
    "not JSON",
    JSON.stringify({ error: { message: "gateway-secret" } }),
    "null",
  ])("列表正文不可读时阻止且不把内容写入错误：%s", async (body) => {
    mocks.fetch.mockResolvedValue(new Response(body));
    await expect(assertTtsReady("owner", "tts-id")).rejects.toMatchObject({
      status: 409,
      code: "TTS_PREFLIGHT_UNAVAILABLE",
    });
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it.each(["openai", "volcengine", undefined])(
    "%s维持既有协议行为，不因模型列表不完整而误拦",
    async (protocol) => {
      mocks.config.mockResolvedValue({ ...config, protocol });
      await expect(assertTtsReady("owner", "tts-id")).resolves.toBeUndefined();
      expect(mocks.fetch).not.toHaveBeenCalled();
    }
  );
  it("配置不存在或读取失败时安全拒绝，不发网络请求", async () => {
    mocks.config
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("secret-db"));
    for (let i = 0; i < 2; i++) {
      const error = await assertTtsReady("owner", "tts-id").catch((e) => e);
      expect(error).toMatchObject({
        status: 409,
        code: "TTS_PREFLIGHT_UNAVAILABLE",
      });
      expect(error.message).not.toContain("secret-db");
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
