import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock("@/lib/url-guard", () => ({ safeFetch: m.fetch }));
import { testProviderConnectivity } from "@/services/ai/connectivity-test";
import {
  API_PROTOCOLS,
  generateUrlPreview,
} from "@/app/(dashboard)/settings/ai-models/components/types";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import {
  estimateVideoCost,
  planVideoSegments,
} from "@/services/generation/video-segmenter";
import {
  usesAsyncVideoApi,
  asyncVideoApiBase,
} from "@/lib/async-video-settings";
const config = {
  category: "VIDEO" as const,
  slug: "custom-vapi",
  apiProtocol: "openai",
  apiKey: "test-key",
  baseUrl: "https://cn-vapi.chuangxiangai.asia",
  modelId: "kling-o3",
  extraConfig: null,
};
beforeEach(() => {
  m.fetch.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Must not POST chat"))
  );
});
afterEach(() => vi.unstubAllGlobals());
describe("视频模型测试入口", () => {
  it("设置页地址预览与模型列表请求均补全 /v1", () => {
    const protocol = API_PROTOCOLS.find((item) => item.id === "openai")!;
    expect(generateUrlPreview(config.baseUrl, protocol, "VIDEO")).toBe(
      config.baseUrl + "/v1/videos/generations"
    );
    expect(
      generateUrlPreview(config.baseUrl + "/v1/", protocol, "VIDEO", "list")
    ).toBe(config.baseUrl + "/v1/models");
  });
  it.each([
    [1, 10],
    [6, 20],
    [14, 30],
  ])("gv6 保留 %s 秒并按现有积分档位估算", (seconds, credits) => {
    const cap = getVideoModelCapability("openai", "gv6-grok-imagine-video-1.5");
    expect(planVideoSegments(seconds, cap).segments[0].requestDuration).toBe(
      seconds
    );
    expect(estimateVideoCost(seconds, cap)).toBe(credits);
  });
  it.each([false, true])(
    "新配置/已保存配置 fallback=%s 均只 GET 模型列表",
    async (enableCustomProviderFallback) => {
      m.fetch.mockResolvedValue(Response.json({ data: [{ id: "kling-o3" }] }));
      const result = await testProviderConnectivity({
        ...config,
        enableCustomProviderFallback,
      });
      expect(result.success).toBe(true);
      expect(result.message).toContain("未提交付费视频任务");
      expect(result.message).toContain("未验证生成权限");
      expect(m.fetch).toHaveBeenCalledWith(
        config.baseUrl + "/v1/models",
        expect.objectContaining({ method: "GET" })
      );
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it.each([401, 403, 502])("HTTP %s 不回显敏感正文", async (status) => {
    m.fetch.mockResolvedValue(new Response("test-key secret", { status }));
    const result = await testProviderConnectivity(config);
    expect(result.success).toBe(false);
    expect(result.message).not.toContain("test-key");
    expect(result.errorType).toBe(status === 502 ? "network" : "auth");
  });
  it.each([null, {}, { data: {} }])("拒绝错误响应 %#", async (body) => {
    m.fetch.mockResolvedValue(Response.json(body));
    expect((await testProviderConnectivity(config)).errorType).toBe("config");
  });
  it("HTML 不误报连接成功", async () => {
    m.fetch.mockResolvedValue(new Response("<html>secret</html>"));
    expect((await testProviderConnectivity(config)).message).toContain("JSON");
  });
  it("模型不在列表中不误报成功", async () => {
    m.fetch.mockResolvedValue(Response.json({ models: ["another"] }));
    expect((await testProviderConnectivity(config)).errorType).toBe("model");
  });
  it("主域名和 /v1 均规范化", async () => {
    m.fetch.mockResolvedValue(Response.json({ models: ["kling-o3"] }));
    expect(
      (
        await testProviderConnectivity({
          ...config,
          baseUrl: "https://vapi.chuangxiangai.asia/v1/",
        })
      ).success
    ).toBe(true);
    expect(m.fetch.mock.calls[0][0]).toBe(
      "https://vapi.chuangxiangai.asia/v1/models"
    );
  });
  it("仅列表连接不要求 modelId，忽略无效列表项", async () => {
    m.fetch.mockResolvedValue(
      Response.json({ data: [null, 1, {}, { id: "kling-o3" }] })
    );
    expect(
      (await testProviderConnectivity({ ...config, modelId: undefined }))
        .success
    ).toBe(true);
  });
  it("不把伪域名/同名模型/其他提供商误判为此站协议", () => {
    expect(
      usesAsyncVideoApi({
        baseUrl: "https://vapi.chuangxiangai.asia.evil.example",
      })
    ).toBe(false);
    expect(usesAsyncVideoApi({ baseUrl: "invalid" })).toBe(false);
    expect(
      usesAsyncVideoApi({
        baseUrl: "https://other.example",
        extraConfig: { videoApiMode: "async-generations" },
      })
    ).toBe(true);
    expect(() =>
      asyncVideoApiBase("https://user:password@example.com")
    ).toThrow();
    expect(() => asyncVideoApiBase("https://example.com?key=secret")).toThrow();
  });
});
