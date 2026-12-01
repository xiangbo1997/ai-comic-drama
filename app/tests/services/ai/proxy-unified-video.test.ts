import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIServiceConfig, VideoGenerationOptions } from "@/types";

const m = vi.hoisted(() => ({ fetch: vi.fn(), upload: vi.fn() }));
vi.mock("@/lib/url-guard", () => ({
  safeFetch: m.fetch,
  isPrivateOrReservedIp: (ip: string) =>
    /^(127\.|10\.|192\.168\.|::1$)/.test(ip),
}));
vi.mock("@/services/storage", () => ({ uploadFile: m.upload }));
import { proxyUnifiedVideo } from "@/services/ai/providers/proxy-unified";

const config: AIServiceConfig = {
  apiKey: "test-key",
  baseUrl: "https://cn-vapi.chuangxiangai.asia",
  model: "gv6-grok-imagine-video-1.5",
  protocol: "openai",
};
const options: VideoGenerationOptions = {
  imageUrl: "https://cdn.example/frame.jpg",
  prompt: "海浪轻拍沙滩",
  duration: 6,
  aspectRatio: "9:16",
  storageContext: { userId: "user-1", projectId: "project-1" },
};
const bytes = Buffer.from(
  "000000186674797069736f6d0000000069736f6d6d703432",
  "hex"
);
const completed = (status = "completed") => Response.json({ status });
const video = () =>
  new Response(bytes, { headers: { "Content-Type": "video/mp4" } });
const run = (
  extra: Partial<VideoGenerationOptions> = {},
  settings = config,
  signal?: AbortSignal
) =>
  proxyUnifiedVideo.generateVideo({ ...options, ...extra }, settings, {
    signal,
  });

beforeEach(() => {
  vi.useFakeTimers();
  m.fetch.mockReset().mockRejectedValue(new Error("Unexpected request"));
  m.upload
    .mockReset()
    .mockResolvedValue("/uploads/user-1/project-1/videos/output.mp4");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Unexpected global fetch"))
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("异步视频项目适配", () => {
  it("提交文档字段，留存任务后查询并用原 Key 下载至同用户存储", async () => {
    const recorded = vi.fn().mockResolvedValue(undefined);
    m.fetch
      .mockResolvedValueOnce(Response.json({ request_id: "task/123" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    const result = await run({
      onTaskSubmitted: recorded,
      resolution: "720p",
      identityPrompt: "same character",
    });
    expect(result).toBe("/uploads/user-1/project-1/videos/output.mp4");
    expect(m.fetch.mock.calls.map((c) => c[0])).toEqual([
      config.baseUrl + "/v1/videos/generations",
      config.baseUrl + "/v1/videos/generations/task%2F123",
      config.baseUrl + "/v1/videos/task%2F123/content?index=0",
    ]);
    expect(JSON.parse(m.fetch.mock.calls[0][1].body)).toEqual({
      duration: 6,
      model: config.model,
      prompt: "same character. 海浪轻拍沙滩",
      resolution: "720p",
      aspect_ratio: "9:16",
      reference_image_urls: [options.imageUrl],
    });
    for (const [, init] of m.fetch.mock.calls) {
      expect(init.headers.Authorization).toBe("Bearer test-key");
      expect(init.redirect).toBe("error");
    }
    expect(recorded).toHaveBeenCalledWith("task/123");
    expect(recorded.mock.invocationCallOrder[0]).toBeLessThan(
      m.fetch.mock.invocationCallOrder[1]
    );
    expect(m.upload).toHaveBeenCalledWith(
      bytes,
      expect.objectContaining({
        userId: "user-1",
        projectId: "project-1",
        contentType: "video/mp4",
        fileType: "video",
      })
    );
  });

  it.each(["id", "request_id", "task_id"])(
    "接受响应体 %s 并去重 /v1",
    async (field) => {
      m.fetch
        .mockResolvedValueOnce(Response.json({ [field]: "t1" }))
        .mockResolvedValueOnce(completed())
        .mockResolvedValueOnce(video());
      await run({}, { ...config, baseUrl: config.baseUrl + "/v1/" });
      expect(m.fetch.mock.calls[0][0]).toBe(
        config.baseUrl + "/v1/videos/generations"
      );
    }
  );

  it("没有正文 ID 时不使用 X-Request-Id，不轮询也不再次提交", async () => {
    m.fetch.mockResolvedValueOnce(
      Response.json({}, { headers: { "X-Request-Id": "not-task" } })
    );
    await expect(run()).rejects.toThrow(/账单.*勿重复提交/);
    expect(m.fetch).toHaveBeenCalledOnce();
  });

  it("创建超时只发一次并要求核对账单", async () => {
    m.fetch.mockRejectedValueOnce(new TypeError("key secret connection reset"));
    await expect(run()).rejects.toThrow(/账单/);
    expect(m.fetch).toHaveBeenCalledOnce();
  });

  it.each([400, 401, 403, 429, 500, 502])(
    "提交 HTTP %s 不自动重提，不回显上游正文",
    async (status) => {
      m.fetch.mockResolvedValueOnce(
        new Response("test-key private body", { status })
      );
      const result = await run().catch((e) => e);
      expect(result.message).toContain(String(status));
      expect(result.message).not.toContain("test-key");
      expect(result.message).not.toContain("private");
      expect(m.fetch).toHaveBeenCalledOnce();
    }
  );

  it.each([
    "submitting",
    "queued",
    "pending",
    "processing",
    "in_progress",
    "running",
  ])("%s 间隔 10 秒继续原 ID", async (status) => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed(status))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    const promise = run();
    await vi.advanceTimersByTimeAsync(9999);
    expect(m.fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(m.fetch.mock.calls[2][0]).toBe(m.fetch.mock.calls[1][0]);
    expect(
      m.fetch.mock.calls.filter((c) => c[1].method === "POST")
    ).toHaveLength(1);
  });

  it.each(["completed", "done", "succeeded", "success"])(
    "%s 均下载成片",
    async (status) => {
      m.fetch
        .mockResolvedValueOnce(Response.json({ id: "t1" }))
        .mockResolvedValueOnce(completed(status))
        .mockResolvedValueOnce(video());
      expect(await run()).toContain("/uploads/");
    }
  );

  it.each([
    "failed",
    "error",
    "canceled",
    "cancelled",
    "expired",
    "unresolved",
    "mystery",
    "",
  ])("%s 停止并保留原 ID", async (status) => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed(status));
    await expect(run()).rejects.toThrow(/原任务 ID：t1/);
    expect(m.upload).not.toHaveBeenCalled();
    expect(m.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([429, 500, 502, 503])(
    "轮询 HTTP %s 继续原任务，不重提",
    async (status) => {
      m.fetch
        .mockResolvedValueOnce(Response.json({ id: "t1" }))
        .mockResolvedValueOnce(new Response("temp", { status }))
        .mockResolvedValueOnce(completed())
        .mockResolvedValueOnce(video());
      const promise = run();
      await vi.runAllTimersAsync();
      await promise;
      expect(
        m.fetch.mock.calls.filter((c) => c[1].method === "POST")
      ).toHaveLength(1);
    }
  );

  it.each([409, 429, 500])("下载 HTTP %s 回到查询原 ID", async (status) => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(new Response("temp", { status }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    const promise = run();
    await vi.runAllTimersAsync();
    await promise;
    expect(m.fetch.mock.calls[1][0]).toBe(m.fetch.mock.calls[3][0]);
    expect(m.fetch.mock.calls[2][0]).toBe(m.fetch.mock.calls[4][0]);
  });

  it("查询网络超时继续原任务", async () => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    const promise = run();
    await vi.runAllTimersAsync();
    await promise;
    expect(
      m.fetch.mock.calls.filter((c) => c[1].method === "POST")
    ).toHaveLength(1);
  });

  it("下载断流重试查询及下载", async () => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(
        new Response(
          new ReadableStream({
            start(c) {
              c.error(new TypeError("terminated"));
            },
          })
        )
      )
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    const promise = run();
    await vi.runAllTimersAsync();
    await promise;
    expect(m.upload).toHaveBeenCalledOnce();
  });

  it.each([401, 403, 404])("查询 HTTP %s 停止并保留原 ID", async (status) => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(new Response("test-key secret", { status }));
    const err = await run().catch((e) => e);
    expect(err.message).toContain("原任务 ID：t1");
    expect(err.message).not.toContain("test-key");
  });

  it("仅续查指定原任务时完全不 POST", async () => {
    m.fetch.mockResolvedValueOnce(completed()).mockResolvedValueOnce(video());
    await run({ resumeTaskId: "old/id" });
    expect(m.fetch.mock.calls[0][0]).toContain("generations/old%2Fid");
    expect(m.fetch.mock.calls.every((c) => c[1].method !== "POST")).toBe(true);
  });

  it("任务 ID 持久化回调失败后不查询/重提，错误仍保留 ID", async () => {
    m.fetch.mockResolvedValueOnce(Response.json({ id: "t1" }));
    await expect(
      run({
        onTaskSubmitted: vi
          .fn()
          .mockRejectedValue(new Error("database unavailable")),
      })
    ).rejects.toThrow(/原任务 ID：t1/);
    expect(m.fetch).toHaveBeenCalledOnce();
  });

  it("取消等待停止请求并保留原 ID", async () => {
    const controller = new AbortController();
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed("processing"));
    const promise = run({}, config, controller.signal);
    const check = expect(promise).rejects.toThrow(/原任务 ID：t1/);
    await vi.advanceTimersByTimeAsync(1);
    controller.abort();
    await check;
    expect(m.fetch).toHaveBeenCalledTimes(2);
  });

  it("轮询期限到期后保留原 ID", async () => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockImplementation(() => Promise.resolve(completed("processing")));
    const check = expect(run()).rejects.toThrow(/轮询超时.*原任务 ID：t1/);
    await vi.runAllTimersAsync();
    await check;
  });

  it("项目 /uploads 图址补全公网站点；不使用第二张角色参考图占槽", async () => {
    vi.stubEnv("APP_BASE_URL", "https://comic.example/");
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    await run({
      imageUrl: "/uploads/user-1/frame.jpg",
      referenceImages: ["https://cdn.example/character.jpg"],
    });
    expect(
      JSON.parse(m.fetch.mock.calls[0][1].body).reference_image_urls
    ).toEqual(["https://comic.example/uploads/user-1/frame.jpg"]);
  });

  it("文生视频和默认档位/时长", async () => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    await run({ imageUrl: "", duration: undefined, prompt: undefined });
    expect(JSON.parse(m.fetch.mock.calls[0][1].body)).toMatchObject({
      duration: 6,
      resolution: "480p",
      prompt: "gentle camera movement",
    });
    expect(JSON.parse(m.fetch.mock.calls[0][1].body)).not.toHaveProperty(
      "reference_image_urls"
    );
  });

  it.each([
    "data:image/png;base64,aaaa",
    "file:///tmp/f.jpg",
    "http://cdn.example/f.jpg",
    "https://127.0.0.1/f.jpg",
    "//localhost/f.jpg",
  ])("非法素材 %s 在付费前拒绝", async (imageUrl) => {
    await expect(run({ imageUrl })).rejects.toThrow(/公网 HTTPS/);
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it.each([0, 16, 1.5, NaN])(
    "非法 gv6 时长 %s 在付费前拒绝",
    async (duration) => {
      await expect(run({ duration })).rejects.toThrow(/时长/);
      expect(m.fetch).not.toHaveBeenCalled();
    }
  );

  it("缺少归属、首尾帧、过多参考图或错误档位在付费前拒绝", async () => {
    await expect(run({ storageContext: undefined })).rejects.toThrow(/归属/);
    await expect(run({ lastFrameImage: options.imageUrl })).rejects.toThrow(
      /首尾帧/
    );
    await expect(
      run({
        imageUrl: "",
        referenceImages: [options.imageUrl, options.imageUrl],
      })
    ).rejects.toThrow(/一张/);
    await expect(
      run({}, { ...config, extraConfig: { resolution: "4k" } })
    ).rejects.toThrow(/档位/);
    expect(m.fetch).not.toHaveBeenCalled();
  });

  it.each([
    () =>
      new Response("<html>secret</html>", {
        headers: { "Content-Type": "text/html" },
      }),
    () => new Response("bad bytes"),
    () =>
      new Response(bytes, {
        headers: { "Content-Length": String(129 * 1024 * 1024) },
      }),
    () => new Response(null),
  ])("200 非成片/空内容/超限不能保存 %#", async (response) => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(response());
    await expect(run()).rejects.toThrow(/原任务 ID：t1/);
    expect(m.upload).not.toHaveBeenCalled();
  });

  it("存储失败保留原 ID，绝不返回受保护 URL 或 Base64", async () => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    m.upload.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(run()).rejects.toThrow(/原任务 ID：t1/);
  });

  it("未知型号保留用户模型和参数，不套用 gv6 默认值", async () => {
    m.fetch
      .mockResolvedValueOnce(Response.json({ id: "t1" }))
      .mockResolvedValueOnce(completed())
      .mockResolvedValueOnce(video());
    await run({ duration: undefined }, { ...config, model: "kling-o3" });
    const body = JSON.parse(m.fetch.mock.calls[0][1].body);
    expect(body.model).toBe("kling-o3");
    expect(body).not.toHaveProperty("duration");
    expect(body).not.toHaveProperty("resolution");
  });

  it("其他同名 Grok 网关保持原同步协议", async () => {
    m.fetch.mockResolvedValueOnce(
      Response.json({ url: "https://cdn.example/output.mp4" })
    );
    await run({}, { ...config, baseUrl: "https://other.example/v1" });
    expect(m.fetch.mock.calls[0][0]).toBe(
      "https://other.example/v1/video/generations"
    );
  });
});
