import { beforeEach, expect, it, vi } from "vitest";
import type { AIServiceConfig } from "@/types";
const deps = vi.hoisted(() => ({
  fetch: vi.fn(),
  upload: vi.fn(),
  assertUrl: vi.fn(),
}));
vi.mock("@/lib/url-guard", async (original) => ({
  ...(await original<typeof import("@/lib/url-guard")>()),
  safeFetch: deps.fetch,
  assertSafeUrl: deps.assertUrl,
}));
vi.mock("@/services/storage", () => ({ uploadFile: deps.upload }));
import { minimax2apiVideo } from "@/services/ai/providers/minimax2api";
import { getVideoProvider } from "@/services/ai/provider-factory";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";
import { videoBoardGenerationIssue } from "@/lib/video-board-generation";
import { testProviderConnectivity } from "@/services/ai/connectivity-test";
import {
  API_PROTOCOLS,
  generateUrlPreview,
} from "@/app/(dashboard)/settings/ai-models/components/types";
const config = {
  protocol: "minimax2api",
  model: "minimax-h3-max",
  baseUrl: "https://minimax.example/v1",
  apiKey: "fixture-not-secret",
} as AIServiceConfig;
const options = {
  imageUrl: "data:image/png;base64,AAAA",
  duration: 6,
  aspectRatio: "9:16" as const,
  prompt: "人物开门。",
  storageContext: { userId: "owner" },
};
const bytes = Buffer.from("0000ftyp0000", "ascii");
const complete = (
  data = [{ url: "https://minimax.example/media/fixture.mp4" }],
  other = {}
) => {
  deps.fetch
    .mockResolvedValueOnce(
      Response.json({
        status: "succeeded",
        params: { duration: 6, ratio: "9:16", resolution: "768P" },
        data,
        ...other,
      })
    )
    .mockResolvedValueOnce(
      new Response(bytes, { headers: { "content-type": "video/mp4" } })
    );
};
beforeEach(() => {
  vi.resetAllMocks();
  deps.upload.mockResolvedValue("/private/video.mp4");
});
it("独立协议、目录与模型时长", () => {
  expect(getVideoProvider("minimax2api")).toBe(minimax2apiVideo);
  expect(getVideoProvider("minimax")).not.toBe(minimax2apiVideo);
  const protocol = API_PROTOCOLS.find((p) => p.id === "minimax2api")!;
  expect(generateUrlPreview(config.baseUrl, protocol, "VIDEO")).toBe(
    "https://minimax.example/v1/videos/generations"
  );
  expect(
    getVideoModelCapability("minimax2api", "minimax-h3-max")
      .requestableDurations
  ).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
});
it("完整参数、首尾帧顺序及私有转存，下载不带key", async () => {
  complete();
  expect(
    await minimax2apiVideo.generateVideo(
      {
        ...options,
        lastFrameImage: "https://images.example/last.png",
        identityPrompt: "保留服饰。",
      },
      config
    )
  ).toBe("/private/video.mp4");
  const [create, download] = deps.fetch.mock.calls;
  expect(create[0]).toBe("https://minimax.example/v1/videos/generations");
  expect(JSON.parse(create[1].body)).toMatchObject({
    model: "minimax-h3-max",
    ratio: "9:16",
    duration: 6,
    resolution: "768P",
    image_urls: [options.imageUrl, "https://images.example/last.png"],
  });
  expect(JSON.parse(create[1].body).prompt).toContain("保留服饰");
  expect(download[1].headers).toBeUndefined();
  expect(deps.upload).toHaveBeenCalledWith(
    bytes,
    expect.objectContaining({ userId: "owner", fileType: "video" })
  );
});
it("纯文本请求不伪造首帧", async () => {
  complete();
  await minimax2apiVideo.generateVideo({ ...options, imageUrl: "" }, config);
  expect(JSON.parse(deps.fetch.mock.calls[0][1].body).image_urls).toEqual([]);
});
it.each([undefined, 900_000])(
  "生成请求头等待遵守本次超时 %s，避免五分钟提前截断",
  async (timeoutMs) => {
    complete();
    await minimax2apiVideo.generateVideo({ ...options, timeoutMs }, config);
    expect(deps.fetch.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headersTimeout: timeoutMs ?? 1_800_000,
    });
  }
);
it.each([4, 16, 5.5])("%s秒出站前拒绝，不静默吸附", async (duration) => {
  await expect(
    minimax2apiVideo.generateVideo({ ...options, duration }, config)
  ).rejects.toThrow("5 到 15");
  expect(deps.fetch).not.toHaveBeenCalled();
});
it("H3 Max拒绝普通资产参考，H3保留参考列表", async () => {
  const referenceImages = ["https://images.example/person.png"];
  await expect(
    minimax2apiVideo.generateVideo({ ...options, referenceImages }, config)
  ).rejects.toThrow("要用多张参考图请换");
  expect(deps.fetch).not.toHaveBeenCalled();
  complete();
  await minimax2apiVideo.generateVideo(
    { ...options, referenceImages },
    { ...config, model: "minimax-h3" }
  );
  expect(JSON.parse(deps.fetch.mock.calls[0][1].body).image_urls).toHaveLength(
    2
  );
});
it.each([
  "http://127.0.0.1/a.png",
  "https://127.0.0.1/a.png",
  "file:///etc/passwd",
])("拒绝不安全参考 %s", async (imageUrl) => {
  await expect(
    minimax2apiVideo.generateVideo({ ...options, imageUrl }, config)
  ).rejects.toThrow("参考图");
  expect(deps.fetch).not.toHaveBeenCalled();
});
it("pending/无视频保留未知，不猜任务不重提", async () => {
  deps.fetch.mockResolvedValue(
    Response.json({
      status: "pending",
      data: [],
      detail: "secret upstream prose",
    })
  );
  await expect(minimax2apiVideo.generateVideo(options, config)).rejects.toThrow(
    "结果需核对"
  );
  expect(deps.fetch).toHaveBeenCalledTimes(1);
  expect(deps.upload).not.toHaveBeenCalled();
});
it("提交连接失败只发一次", async () => {
  deps.fetch.mockRejectedValue(new Error("secret-key"));
  await expect(minimax2apiVideo.generateVideo(options, config)).rejects.toThrow(
    "结果需核对"
  );
  expect(deps.fetch).toHaveBeenCalledTimes(1);
});
it("没有查询API时拒绝自动续查重提", async () => {
  await expect(
    minimax2apiVideo.generateVideo(
      { ...options, resumeTaskId: "upstream-task" },
      config
    )
  ).rejects.toThrow("不支持任务续查");
  expect(deps.fetch).not.toHaveBeenCalled();
});
it("网关改参数后保留未知，不伪称原请求完成", async () => {
  complete(undefined, {
    adjusted: [{ field: "duration", requested: "6", used: "5" }],
  });
  await expect(minimax2apiVideo.generateVideo(options, config)).rejects.toThrow(
    "结果需核对"
  );
  expect(deps.upload).not.toHaveBeenCalled();
});
it("先封面后视频时仅转存MP4", async () => {
  complete([
    { url: "https://minimax.example/media/cover.png" },
    { url: "https://minimax.example/media/fixture.mp4" },
  ]);
  await minimax2apiVideo.generateVideo(options, config);
  expect(deps.fetch.mock.calls[1][0]).toContain("fixture.mp4");
});
it("目录连接测试只读不触发收费视频", async () => {
  deps.fetch.mockResolvedValue(Response.json({ data: [{ id: config.model }] }));
  const result = await testProviderConnectivity({
    slug: "custom-minimax",
    extraConfig: null,
    category: "VIDEO",
    apiProtocol: "minimax2api",
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    modelId: config.model,
  });
  expect(result.success).toBe(true);
  expect(deps.fetch).toHaveBeenCalledTimes(1);
  expect(deps.fetch.mock.calls[0][0]).toBe("https://minimax.example/v1/models");
});
it("画板检查时长与起画身份", () => {
  const input = {
    protocol: "minimax2api",
    model: "minimax-h3-max",
    duration: 6,
    images: 1,
    hasStart: false,
  };
  expect(videoBoardGenerationIssue(input)).toContain("开场画面");
  expect(videoBoardGenerationIssue({ ...input, hasStart: true })).toBeNull();
  expect(
    videoBoardGenerationIssue({ ...input, hasStart: true, duration: 4 })
  ).toContain("5 到 15");
  expect(
    videoBoardGenerationIssue({ ...input, hasStart: true, images: 2 })
  ).toContain("要用多张参考图请换");
});

it("参考域名解析指向内网时在网关提交前拦截", async () => {
  deps.assertUrl.mockRejectedValueOnce(new Error("参考图地址不安全"));
  await expect(
    minimax2apiVideo.generateVideo(
      { ...options, imageUrl: "https://images.example/a.png" },
      config
    )
  ).rejects.toThrow("参考图");
  expect(deps.fetch).not.toHaveBeenCalled();
});
it("Hailuo保留6/10秒无声模型参数，拒绝尾帧", async () => {
  const hailuo = { ...config, model: "minimax-hailuo-2-3" };
  expect(
    getVideoModelCapability("minimax2api", hailuo.model).requestableDurations
  ).toEqual([6, 10]);
  await expect(
    minimax2apiVideo.generateVideo({ ...options, duration: 5 }, hailuo)
  ).rejects.toThrow("6或10");
  await expect(
    minimax2apiVideo.generateVideo(
      { ...options, lastFrameImage: options.imageUrl },
      hailuo
    )
  ).rejects.toThrow("尾帧");
  complete();
  await minimax2apiVideo.generateVideo(options, hailuo);
  expect(JSON.parse(deps.fetch.mock.calls[0][1].body)).toMatchObject({
    model: hailuo.model,
    duration: 6,
    resolution: "768P",
  });
});
it("转存失败保留未知，避免按生成失败自动退款重提", async () => {
  complete();
  deps.upload.mockRejectedValueOnce(new Error("storage unavailable"));
  await expect(minimax2apiVideo.generateVideo(options, config)).rejects.toThrow(
    "结果需核对"
  );
});
