import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AIServiceConfig } from "@/types";

const http = vi.hoisted(() => vi.fn());
vi.mock("@/lib/url-guard", async (original) => ({
  ...(await original<typeof import("@/lib/url-guard")>()),
  safeFetch: http,
}));
import { resolveProviderProtocol } from "@/lib/native-provider-protocol";
import {
  videoBoardFailureStatus,
  videoBoardGenerationIssue,
} from "@/lib/video-board-generation";
import { ReviseAssetVoiceZ } from "@/lib/assets/voice";
import { testProviderConnectivity } from "@/services/ai/connectivity-test";
import { lumaVideo } from "@/services/ai/providers/luma";
import { minimaxVideo } from "@/services/ai/providers/minimax";
import { fishAudioTTS } from "@/services/ai/providers/tts/fish-audio";
import { getVideoModelCapability } from "@/services/ai/video-capabilities";

const config = (
  protocol: NonNullable<AIServiceConfig["protocol"]>,
  model: string
): AIServiceConfig => ({
  apiKey: "secret-key",
  baseUrl: "https://api.example.com/v1",
  model,
  protocol,
});
const frame = "data:image/png;base64,AAAA";
const calls = () =>
  http.mock.calls.map(([url, init]) => ({
    url: String(url),
    body: init?.body ? JSON.parse(init.body) : undefined,
    headers: init?.headers,
  }));

beforeEach(() => {
  vi.useFakeTimers();
  http.mockReset().mockRejectedValue(new Error("未模拟的请求"));
});
afterEach(() => vi.useRealTimers());

it("MiniMax v1：提交、限流后继续查询、换取下载地址", async () => {
  http
    .mockResolvedValueOnce(
      Response.json({ task_id: "t1", base_resp: { status_code: 0 } })
    )
    .mockResolvedValueOnce(Response.json({ base_resp: { status_code: 1002 } }))
    .mockResolvedValueOnce(
      Response.json({
        status: "Success",
        file_id: "f1",
        base_resp: { status_code: 0 },
      })
    )
    .mockResolvedValueOnce(
      Response.json({ file: { download_url: "https://cdn.example/v.mp4" } })
    );
  const onTaskSubmitted = vi.fn();
  const result = minimaxVideo.generateVideo(
    {
      imageUrl: frame,
      lastFrameImage: frame,
      prompt: "推近",
      duration: 9,
      resolution: "1080p",
      onTaskSubmitted,
    },
    config("minimax", "MiniMax-Hailuo-02")
  );
  await vi.advanceTimersByTimeAsync(11_000);
  await expect(result).resolves.toBe("https://cdn.example/v.mp4");
  expect(onTaskSubmitted).toHaveBeenCalledWith("t1");
  expect(calls()[0]).toMatchObject({
    url: "https://api.example.com/v1/video_generation",
    // 10 秒不支持 1080P。
    body: { duration: 10, resolution: "768P", last_frame_image: frame },
  });
});

it("MiniMax v2：恢复时只查询，失败写明任务已结束", async () => {
  http.mockResolvedValueOnce(
    Response.json({
      task: { status: "failed", error: { message: "超出限制" } },
    })
  );
  const error = await minimaxVideo
    .generateVideo(
      { imageUrl: frame, resumeTaskId: "old/1" },
      config("minimax", "MiniMax-H3")
    )
    .catch((value: Error) => value);
  expect(calls()).toHaveLength(1);
  expect(calls()[0].url).toBe(
    "https://api.example.com/v2/query/video_generation/old%2F1"
  );
  expect(videoBoardFailureStatus((error as Error).message, true)).toBe(
    "FAILED"
  );
});

it("MiniMax 提交错误：余额明确失败，5xx 结果待核对，不外泄图片", async () => {
  const submit = () =>
    minimaxVideo
      .generateVideo(
        { imageUrl: frame, prompt: "推近" },
        config("minimax", "MiniMax-Hailuo-2.3")
      )
      .catch((value: Error) => value.message) as Promise<string>;
  http.mockResolvedValueOnce(
    Response.json({ base_resp: { status_code: 1008, status_msg: "x" } })
  );
  const balance = await submit();
  expect(balance).toContain("余额不足");
  expect(videoBoardFailureStatus(balance, false)).toBe("FAILED");
  http.mockResolvedValueOnce(new Response(`echo ${frame}`, { status: 502 }));
  const gateway = await submit();
  expect(gateway).not.toContain("base64");
  expect(videoBoardFailureStatus(gateway, false)).toBe("UNKNOWN");
  expect(http).toHaveBeenCalledTimes(2);
  await expect(
    minimaxVideo.generateVideo(
      { imageUrl: frame, prompt: "长".repeat(2001) },
      config("minimax", "MiniMax-Hailuo-2.3")
    )
  ).rejects.toThrow("2000");
  expect(http).toHaveBeenCalledTimes(2);
});

it("Luma：首尾帧、时长档位，本地图片在提交前拒绝", async () => {
  http.mockResolvedValueOnce(Response.json({ id: "g1" })).mockResolvedValueOnce(
    Response.json({
      state: "completed",
      assets: { video: "https://cdn.example/l.mp4" },
    })
  );
  const image = "https://img.example/a.png";
  await expect(
    lumaVideo.generateVideo(
      {
        imageUrl: image,
        lastFrameImage: image,
        duration: 8,
        aspectRatio: "9:16",
      },
      { ...config("luma", "ray-2"), baseUrl: "https://api.example.com" }
    )
  ).resolves.toBe("https://cdn.example/l.mp4");
  expect(calls()[0]).toMatchObject({
    url: "https://api.example.com/dream-machine/v1/generations",
    body: {
      duration: "9s",
      resolution: "720p",
      keyframes: { frame0: { url: image }, frame1: { url: image } },
    },
  });
  for (const imageUrl of [
    "/uploads/a.png",
    frame,
    "http://127.0.0.1:3000/a.png",
  ])
    await expect(
      lumaVideo.generateVideo({ imageUrl }, config("luma", "ray-2"))
    ).rejects.toThrow("对象存储");
  expect(http).toHaveBeenCalledTimes(2);
});

it("Fish Audio：模型在请求头，角色声音优先，错误有明确原因", async () => {
  const tts = { ...config("fish-audio", "s1"), extraConfig: {} as never };
  tts.extraConfig = { referenceId: "default-voice" } as never;
  http.mockResolvedValue(
    new Response(new Uint8Array([1, 2]), {
      headers: { "content-type": "audio/mpeg" },
    })
  );
  await fishAudioTTS.synthesizeSpeech(
    { text: "你好", voiceId: "fish:abcdef123456", speed: 3 },
    tts
  );
  http.mockResolvedValue(
    new Response(new Uint8Array([1]), {
      headers: { "content-type": "audio/mpeg" },
    })
  );
  await fishAudioTTS.synthesizeSpeech(
    { text: "你好", voiceId: "default" },
    tts
  );
  expect(calls()[0]).toMatchObject({
    url: "https://api.example.com/v1/tts",
    headers: { model: "s1" },
    body: { reference_id: "abcdef123456", prosody: { speed: 2 } },
  });
  expect(calls()[1].body.reference_id).toBe("default-voice");
  http.mockResolvedValue(new Response("", { status: 402 }));
  await expect(
    fishAudioTTS.synthesizeSpeech({ text: "你好" }, tts)
  ).rejects.toThrow("余额不足");
  const voice = (voiceId: string) =>
    ReviseAssetVoiceZ.safeParse({ expectedVersion: 1, voiceId }).success;
  expect(voice("fish:abcdef123456")).toBe(true);
  expect(voice("fish:")).toBe(false);
});

it("连接测试只用免费接口，且能识别无效密钥", async () => {
  const probe = (slug: string, category: "VIDEO" | "TTS") =>
    testProviderConnectivity({
      slug,
      category,
      apiKey: "secret-key",
      baseUrl: "https://api.example.com",
      apiProtocol: slug,
      modelId: "any",
      enableCustomProviderFallback: true,
    } as Parameters<typeof testProviderConnectivity>[0]);
  http.mockResolvedValueOnce(
    Response.json({ base_resp: { status_code: 2013 } })
  );
  expect((await probe("minimax", "VIDEO")).success).toBe(true);
  http.mockResolvedValueOnce(
    Response.json({ base_resp: { status_code: 2049 } })
  );
  expect(await probe("minimax", "VIDEO")).toMatchObject({
    success: false,
    errorType: "auth",
  });
  http.mockResolvedValueOnce(new Response("", { status: 404 }));
  expect((await probe("luma", "VIDEO")).success).toBe(false);
  http.mockResolvedValueOnce(Response.json({ credit: "12.5" }));
  expect((await probe("fish-audio", "TTS")).message).toContain("12.5");
  expect(calls().every(({ body }) => !body)).toBe(true);
});

it("误存的协议按官方服务商纠正，自定义中转保留用户选择", () => {
  const provider = { slug: "elevenlabs", apiProtocol: null };
  expect(resolveProviderProtocol({ apiProtocol: "openai", provider })).toBe(
    "elevenlabs"
  );
  expect(
    resolveProviderProtocol({
      apiProtocol: "openai",
      customBaseUrl: "https://relay.example/v1",
      provider,
    })
  ).toBe("openai");
  expect(resolveProviderProtocol({ provider: { slug: "custom-1" } })).toBe("");
});

it("模型能力和画板校验", () => {
  expect(
    getVideoModelCapability("minimax", "MiniMax-Hailuo-2.3")
  ).toMatchObject({
    requestableDurations: [6, 10],
    supportsFirstLastFrame: false,
  });
  expect(getVideoModelCapability("minimax", "MiniMax-H3")).toMatchObject({
    nativeClipSeconds: 15,
    supportsFirstLastFrame: true,
  });
  expect(getVideoModelCapability("luma", "ray-2").requestableDurations).toEqual(
    [5, 9]
  );
  const card = {
    protocol: "minimax",
    model: "MiniMax-Hailuo-2.3",
    images: 1,
    hasStart: true,
  };
  expect(videoBoardGenerationIssue({ ...card, duration: 8 })).toBeNull();
  expect(videoBoardGenerationIssue({ ...card, duration: 12 })).toContain("10");
});
