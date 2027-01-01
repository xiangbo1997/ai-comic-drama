import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";
import type { AIServiceConfig } from "@/types";

const deps = vi.hoisted(() => ({
  fetch: vi.fn(),
  upload: vi.fn(),
  project: vi.fn(),
}));
vi.mock("@/lib/url-guard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/url-guard")>()),
  safeFetch: deps.fetch,
}));
vi.mock("@/services/storage", () => ({ uploadFile: deps.upload }));
vi.mock("@/lib/prisma", () => ({
  prisma: { project: { findUnique: deps.project } },
}));

import {
  generateMuseVideoToFile,
  muse2apiVideo,
} from "@/services/ai/providers/muse2api";
import { videoBoardFailureStatus } from "@/lib/video-board-generation";
import { getVideoProvider } from "@/services/ai/provider-factory";
import {
  MUSE_ASSISTANT_VIDEO_TIMEOUT_MS,
  MUSE_VIDEO_MODEL,
  MuseTerminalFailure,
  museAccountBlocked,
} from "@/lib/muse2api-settings";
import { testProviderConnectivity } from "@/services/ai/connectivity-test";
import {
  API_PROTOCOLS,
  generateUrlPreview,
} from "@/app/(dashboard)/settings/ai-models/components/types";

const config: AIServiceConfig = {
  protocol: "muse2api",
  model: "muse-video",
  baseUrl: "https://muse.example/v1/",
  apiKey: "fake-muse-key",
};
const firstFrame = "data:image/png;base64,AAAA";
const reference = "data:image/jpeg;base64,BBBB";
const mp4 = Buffer.from("0000ftyp0000", "ascii");

function completeWith(result: { filename?: string; url?: string }) {
  deps.fetch
    .mockResolvedValueOnce(Response.json({ id: "task_123", status: "queued" }))
    .mockResolvedValueOnce(Response.json({ status: "completed", result }))
    .mockResolvedValueOnce(
      new Response(Uint8Array.from(mp4), {
        headers: { "Content-Type": "video/mp4" },
      })
    );
}

describe("Muse2API 视频适配", () => {
  let directory: string;
  let path: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    directory = await mkdtemp(join(tmpdir(), "muse-video-test-"));
    path = join(directory, "output.mp4");
  });
  afterEach(async () => {
    vi.useRealTimers();
    await rm(directory, { recursive: true, force: true });
  });

  it("已受理单镜长排队后仍按原任务核对，短暂掉线也不重新创建", async () => {
    vi.useFakeTimers();
    const start = Date.now();
    const submitted = vi.fn();
    deps.fetch.mockImplementation(async (url: string, init: RequestInit) => {
      if (init.method === "POST")
        return Response.json({ id: "one", status: "queued" });
      if (url.endsWith("/media/one.mp4"))
        return new Response(Uint8Array.from(mp4));
      expect(url).toBe("https://muse.example/v1/videos/one");
      const elapsed = Date.now() - start;
      if (elapsed < 2_800_000) return Response.json({ status: "queued" });
      if (elapsed < 3_000_000) return Response.json({ status: "processing" });
      if (elapsed < 3_010_000) throw new TypeError("fetch failed");
      return Response.json({
        status: "completed",
        result: { filename: "one.mp4" },
      });
    });
    const outcome = generateMuseVideoToFile(
      {
        timeoutMs: MUSE_ASSISTANT_VIDEO_TIMEOUT_MS,
        onTaskSubmitted: submitted,
      },
      config,
      path
    );
    const checked = expect(outcome).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(3_100_000);
    await checked;
    expect(submitted).toHaveBeenCalledTimes(1);
    expect(
      deps.fetch.mock.calls.filter(([, init]) => init.method === "POST")
    ).toHaveLength(1);
    expect(await readFile(path)).toEqual(mp4);
  });

  it.each(["failed", "error", "cancelled", "canceled"])(
    "明确终态 %s 可区分于断联和本地等待到期",
    async (status) => {
      deps.fetch.mockResolvedValueOnce(Response.json({ status }));
      await expect(
        generateMuseVideoToFile({ resumeTaskId: "known" }, config, path)
      ).rejects.toBeInstanceOf(MuseTerminalFailure);
      expect(deps.fetch).toHaveBeenCalledTimes(1);
    }
  );

  it("临时网络错误持续到生成预算用尽只提示核对，不标记终态失败", async () => {
    vi.useFakeTimers();
    deps.fetch
      .mockResolvedValueOnce(Response.json({ status: "processing" }))
      .mockRejectedValue(new TypeError("fetch failed"));
    const checked = expect(
      generateMuseVideoToFile(
        { resumeTaskId: "known", timeoutMs: MUSE_ASSISTANT_VIDEO_TIMEOUT_MS },
        config,
        path
      )
    ).rejects.toThrow("原任务 known 可继续核对");
    await vi.advanceTimersByTimeAsync(1_900_000);
    await checked;
    expect(
      deps.fetch.mock.calls.every(([, init]) => init.method !== "POST")
    ).toBe(true);
  });

  it.each([undefined, "实际通道提示"])(
    "应用发出的提示和通道明确返回的文本分别记录 %s",
    async (effective_prompt) => {
      const receipt = vi.fn();
      deps.fetch
        .mockResolvedValueOnce(
          Response.json({
            id: "task",
            status: "queued",
            prompt: "回显",
            effective_prompt,
          })
        )
        .mockResolvedValueOnce(
          Response.json({
            status: "completed",
            result: { filename: "scene.mp4" },
          })
        )
        .mockResolvedValueOnce(
          new Response(Uint8Array.from(mp4), {
            headers: { "Content-Type": "video/mp4" },
          })
        );
      await generateMuseVideoToFile(
        { prompt: "窗边，固定机位", onMusePrompt: receipt },
        config,
        path
      );
      expect(receipt).toHaveBeenCalledWith(
        JSON.parse(deps.fetch.mock.calls[0][1].body).prompt,
        effective_prompt
      );
    }
  );

  it("逐镜资产标签保留到实际 POST，与上传顺序逐一对应，无录音时不传音频", async () => {
    completeWith({ filename: "scene.mp4" });
    const compiled = compileVideoBoardPrompt(
      "镜头 1：\n本镜资产：@阿禾-1 @花园-1",
      [
        {
          id: "a",
          type: "image",
          name: "花园",
          alias: "@花园-1",
          kind: "location",
        },
        {
          id: "b",
          type: "image",
          name: "阿禾",
          alias: "@阿禾-1",
          kind: "character",
        },
      ],
      { compilerVersion: "video-board-muse-v4" }
    );
    await generateMuseVideoToFile(
      {
        referenceImages: [firstFrame, reference],
        prompt: compiled.submissionPrompt,
      },
      config,
      path
    );
    const body = JSON.parse(deps.fetch.mock.calls[0][1].body);
    expect(body.images).toEqual([{ url: firstFrame }, { url: reference }]);
    expect(body.prompt).toContain("本镜资产：@Image2 @Image1");
    expect(body.prompt).toContain('[图2] 角色参考："阿禾"');
    expect(body.audios).toBeUndefined();
  });

  it("起始画面与资产参考保持顺序，鉴权和下载均留在配置源站", async () => {
    completeWith({ url: "https://different.example/v1/media/video_1.mp4" });
    const submitted = vi.fn().mockResolvedValue(undefined);
    await generateMuseVideoToFile(
      {
        imageUrl: firstFrame,
        referenceImages: [reference],
        onTaskSubmitted: submitted,
        prompt: "镜头跟拍。",
        identityPrompt: "保留发型。",
        aspectRatio: "9:16",
        duration: 7,
      },
      config,
      path
    );
    expect(await readFile(path)).toEqual(mp4);
    expect(submitted).toHaveBeenCalledWith("task_123");
    expect(submitted.mock.invocationCallOrder[0]).toBeLessThan(
      deps.fetch.mock.invocationCallOrder[1]
    );
    const [create, query, media] = deps.fetch.mock.calls;
    expect([create[0], query[0], media[0]]).toEqual([
      "https://muse.example/v1/videos",
      "https://muse.example/v1/videos/task_123",
      "https://muse.example/v1/media/video_1.mp4",
    ]);
    expect(media[1]).toMatchObject({
      redirect: "error",
      headers: { Authorization: "Bearer fake-muse-key" },
    });
    const payload = JSON.parse(create[1].body);
    expect(payload).toMatchObject({
      model: "muse-video",
      images: [{ url: firstFrame }, { url: reference }],
      reference_mode: "first_frame",
      aspect_ratio: "9:16",
      duration: 7,
    });
    expect(payload.prompt).toContain("[图1] 是运动起点");
    expect(payload.prompt).toContain("保留发型");
  });

  it("场景和道具引用会按图号说明随图片数组提交", async () => {
    completeWith({ filename: "scene-prop.mp4" });
    const location = "data:image/png;base64,LOCATION";
    const prop = "data:image/png;base64,PROP";
    await generateMuseVideoToFile(
      {
        imageUrl: firstFrame,
        referenceImages: [location, prop],
        prompt: "她把账本放在客厅桌面。",
        identityPrompt:
          "[图2] 场景参考「客厅」；只参考空间布局。\n[图3] 道具参考「账本」；只参考外观和比例。",
        duration: 5,
      },
      config,
      path
    );
    const payload = JSON.parse(deps.fetch.mock.calls[0][1].body);
    expect(payload.images).toEqual([
      { url: firstFrame },
      { url: location },
      { url: prop },
    ]);
    expect(payload.prompt).toContain("[图2] 场景参考");
    expect(payload.prompt).toContain("[图3] 道具参考");
  });

  it("任务编号不符不能把别的失败当成本镜的终态", async () => {
    deps.fetch.mockResolvedValueOnce(
      Response.json({ task_id: "other", status: "failed" })
    );
    await expect(
      generateMuseVideoToFile({ resumeTaskId: "known" }, config, path)
    ).rejects.toThrow("Muse 返回的任务编号与原任务不符");
    expect(deps.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([4, 5, 5.5, 7, 10, 20, 30])(
    "目标 %s 秒按新 Muse Video 2 时长提交",
    async (duration) => {
      completeWith({ filename: "clip.mp4" });
      await generateMuseVideoToFile(
        {
          imageUrl: firstFrame,
          referenceImages: Array(8).fill(reference),
          prompt: "抬头",
          duration,
        },
        config,
        path
      );
      const body = JSON.parse(deps.fetch.mock.calls[0][1].body);
      expect(body.duration).toBe(Math.round(duration));
      expect(body.images).toHaveLength(9);
    }
  );
  it.each([0, 3.49, 30.51, 60, NaN])(
    "拒绝非法 Muse 时长 %s，不提交",
    async (duration) => {
      await expect(
        generateMuseVideoToFile(
          { imageUrl: firstFrame, prompt: "抬头", duration },
          config,
          path
        )
      ).rejects.toThrow("4–30 秒");
      expect(deps.fetch).not.toHaveBeenCalled();
    }
  );

  it("直接提交资产参考可以省略分镜图", async () => {
    completeWith({ filename: "asset_reference.mp4" });
    await generateMuseVideoToFile(
      { referenceImages: [reference] },
      config,
      path
    );
    const payload = JSON.parse(deps.fetch.mock.calls[0][1].body);
    expect(payload.images).toEqual([{ url: reference }]);
    expect(payload.reference_mode).toBe("reference");
    expect(payload.prompt).toContain("[图1] 及其余附图只用于");
    expect(payload.prompt).toContain("重新构图");
  });

  it("从已有任务续查，不创建重复任务，完成后按用户存储", async () => {
    deps.fetch
      .mockResolvedValueOnce(
        Response.json({
          status: "completed",
          result: { filename: "same.mp4" },
        })
      )
      .mockResolvedValueOnce(new Response(Uint8Array.from(mp4)));
    deps.upload.mockResolvedValue("/media/saved.mp4");
    expect(getVideoProvider("muse2api")).toBe(muse2apiVideo);
    await expect(
      muse2apiVideo.generateVideo(
        {
          imageUrl: "",
          resumeTaskId: "existing_task",
          storageContext: { userId: "owner", projectId: "project" },
        },
        config
      )
    ).resolves.toBe("/media/saved.mp4");
    expect(deps.fetch).toHaveBeenCalledTimes(2);
    expect(deps.fetch.mock.calls[0][0]).toBe(
      "https://muse.example/v1/videos/existing_task"
    );
    expect(deps.upload).toHaveBeenCalledWith(
      mp4,
      expect.objectContaining({
        userId: "owner",
        projectId: "project",
        contentType: "video/mp4",
      })
    );
  });

  it("模糊的提交异常只调用一次，牵涉上游密钥的正文不回显", async () => {
    deps.fetch.mockResolvedValue(
      new Response("fake-muse-key", { status: 502 })
    );
    await expect(generateMuseVideoToFile({}, config, path)).rejects.toThrow(
      "Muse 视频创建结果需核对（HTTP 502）"
    );
    expect(deps.fetch).toHaveBeenCalledTimes(1);
  });

  it("识别上游已结束的生成超时，不继续轮询或重新创建", async () => {
    deps.fetch.mockResolvedValueOnce(
      Response.json({
        status: "failed",
        error: "等待生成超时，未出现新的生成结果",
      })
    );
    await expect(
      generateMuseVideoToFile({ resumeTaskId: "timed_out" }, config, path)
    ).rejects.toThrow("Muse 视频生成超时，未返回成片。");
    expect(deps.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["找不到上传控件，已停止生成", "参考图没有传进 Muse 网页"],
    ["参考素材上传未确认（0/3），已停止生成", "参考图没有传进 Muse 网页"],
    ["参考素材被 Muse 拒绝（0/1）: too large", "Muse 拒收了参考图"],
    ["找不到聊天输入框；请检查页面加载", "Muse 网页没有打开"],
    ["账号视频/媒体额度已耗尽: someone@example.com", "视频额度不足"],
  ])("网关失败 %s 给出可操作的原因，不回显原文", async (error, reason) => {
    deps.fetch.mockResolvedValueOnce(
      Response.json({ status: "failed", error })
    );
    const failure = await generateMuseVideoToFile(
      { resumeTaskId: "failed_task" },
      config,
      path
    ).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(MuseTerminalFailure);
    const { message } = failure as Error;
    expect(message).toContain(reason);
    expect(message).not.toMatch(/someone@|0\/3|too large/u);
    // 画板只展示带这些字样的失败原因，并据此退回积分。
    expect(message).toMatch(/图片|参考|配置/u);
    expect(videoBoardFailureStatus(message, true)).toBe("FAILED");
  });

  it("同一部作品各集带同一个账号标记，默认不换号，作者确认后才允许", async () => {
    const send = async (
      projectId: string,
      first?: string,
      allowAccountSwitch?: boolean
    ) => {
      deps.project.mockResolvedValueOnce({
        series: first ? { projects: [{ id: first }] } : null,
      });
      completeWith({ filename: "one.mp4" });
      await muse2apiVideo.generateVideo(
        {
          imageUrl: firstFrame,
          prompt: "转身",
          duration: 5,
          allowAccountSwitch,
          storageContext: { userId: "u", projectId },
        },
        config
      );
      const post = deps.fetch.mock.calls.filter(
        ([, init]) => init.method === "POST"
      );
      return JSON.parse(post.at(-1)![1].body);
    };
    const one = await send("ep1");
    expect(one.affinity_key).toMatch(/^comic-[a-f0-9]{40}$/u);
    expect(one).not.toHaveProperty("affinity_fallback");
    // 单集转成系列后，第一集和后面各集都沿用原来的标记。
    expect((await send("ep1", "ep1")).affinity_key).toBe(one.affinity_key);
    const second = await send("ep2", "ep1", true);
    expect(second.affinity_key).toBe(one.affinity_key);
    expect(second.affinity_fallback).toBe(true);
    expect((await send("other")).affinity_key).not.toBe(one.affinity_key);
  });

  it("没有所属作品或续查原任务时不带账号标记", async () => {
    completeWith({ filename: "one.mp4" });
    await muse2apiVideo.generateVideo(
      {
        imageUrl: firstFrame,
        prompt: "转身",
        duration: 5,
        storageContext: { userId: "u" },
      },
      config
    );
    expect(JSON.parse(deps.fetch.mock.calls[0][1].body)).not.toHaveProperty(
      "affinity_key"
    );
    expect(deps.project).not.toHaveBeenCalled();
  });

  it.each([
    // 以下返回结构来自网关维护方 2027-01-01 的说明。
    [
      "创建时返回 503",
      () => [
        Response.json(
          {
            detail: {
              error_code: "affinity_account_unavailable",
              message:
                "affinity_account_unavailable: 绑定账号视频额度处于冷却中，可重试时间 01-08 00:00",
              retry_at: 1799366400,
              retry_at_iso: "2027-01-08T00:00:00Z",
            },
          },
          { status: 503 }
        ),
      ],
      "预计北京时间 1月8日 08:00 以后可以重试",
    ],
    [
      "入队后任务失败",
      () => [
        Response.json({ id: "task_123", status: "queued" }),
        Response.json({
          status: "failed",
          error_code: "affinity_account_unavailable",
          retry_at: 1799366400,
          retry_at_iso: "2027-01-08T00:00:00Z",
          error:
            "affinity_account_unavailable: 绑定账号额度已用完，可重试时间 01-08 00:00",
        }),
      ],
      "预计北京时间 1月8日 08:00 以后可以重试",
    ],
    [
      "没有确定的恢复时间",
      () => [
        Response.json({ id: "task_123", status: "queued" }),
        Response.json({
          status: "failed",
          error_code: "affinity_account_unavailable",
          retry_at: null,
          retry_at_iso: null,
          error: "affinity_account_unavailable: 账号 d7b423df7dc7 登录失效",
        }),
      ],
      "登录失效。可以等它恢复后重试，或换账号继续。",
    ],
  ])("固定账号不可用：%s", async (_, responses, text) => {
    for (const response of responses())
      deps.fetch.mockResolvedValueOnce(response);
    const failure = (await generateMuseVideoToFile(
      { prompt: "转身", duration: 5, affinityKey: "comic-1" },
      config,
      path
    ).catch((e: Error) => e)) as Error;
    expect(failure).toBeInstanceOf(MuseTerminalFailure);
    expect(museAccountBlocked(failure.message)).toBe(true);
    expect(failure.message).toContain(text);
    expect(failure.message).not.toMatch(/d7b423|someone@|affinity_/u);
    expect(videoBoardFailureStatus(failure.message, false)).toBe("FAILED");
  });

  it.each(["edit", "extend"] as const)(
    "按类型交付混合参考与30秒视频模式 %s",
    async (mode) => {
      completeWith({ filename: "one.mp4" });
      const audio = "data:audio/wav;base64,AAAA",
        video = "data:video/mp4;base64,BBBB",
        pdf = "data:application/pdf;base64,AAAA";
      await generateMuseVideoToFile(
        {
          duration: 30,
          prompt: "@Audio1 @Video1",
          muse: { mode, audios: [audio], videos: [video], files: [pdf] },
          referenceImages: [reference],
        },
        config,
        path
      );
      expect(JSON.parse(deps.fetch.mock.calls[0][1].body)).toMatchObject({
        duration: 30,
        video_mode: mode,
        images: [{ url: reference }],
        audios: [{ url: audio }],
        videos: [{ url: video }],
        files: [{ url: pdf }],
      });
    }
  );
  it("首尾只做软引导，首图和结束图依序发送", async () => {
    completeWith({ filename: "one.mp4" });
    await generateMuseVideoToFile(
      {
        duration: 25,
        imageUrl: firstFrame,
        referenceImages: [reference],
        muse: { endHint: true, audios: [], videos: [], files: [] },
      },
      config,
      path
    );
    expect(JSON.parse(deps.fetch.mock.calls[0][1].body)).toMatchObject({
      duration: 25,
      reference_mode: "first_last_hint",
      images: [{ url: firstFrame }, { url: reference }],
    });
  });
  it("校验尾帧和参考图数量，拒绝后无上游请求", async () => {
    await expect(
      generateMuseVideoToFile({ lastFrameImage: firstFrame }, config, path)
    ).rejects.toThrow("关闭指定结束画面");
    await expect(
      generateMuseVideoToFile(
        {
          imageUrl: firstFrame,
          referenceImages: Array.from(
            { length: 10 },
            (_, index) => `https://assets.example/${index}.png`
          ),
        },
        config,
        path
      )
    ).rejects.toThrow("最多接收 10 张图");
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it("拒绝异常取片路径和假 MP4", async () => {
    deps.fetch.mockResolvedValueOnce(
      Response.json({
        status: "completed",
        result: {
          filename: "../secret.mp4",
          url: "https://redirect.example/admin",
        },
      })
    );
    await expect(
      generateMuseVideoToFile({ resumeTaskId: "bad_file" }, config, path)
    ).rejects.toThrow("缺少 MP4 文件名");
    expect(deps.fetch).toHaveBeenCalledTimes(1);
    deps.fetch
      .mockResolvedValueOnce(
        Response.json({ status: "completed", url: "/v1/media/invalid.mp4" })
      )
      .mockResolvedValueOnce(new Response("<html>bad</html>"));
    await expect(
      generateMuseVideoToFile({ resumeTaskId: "bad_content" }, config, path)
    ).rejects.toThrow("非 MP4 内容");
  });

  it("模型设置显示实际接口，连通测试只查询模型登记", async () => {
    const protocol = API_PROTOCOLS.find((item) => item.id === "muse2api")!;
    expect(generateUrlPreview(config.baseUrl, protocol, "VIDEO")).toBe(
      "https://muse.example/v1/videos"
    );
    deps.fetch.mockResolvedValue(
      Response.json({ data: [{ id: "muse-video" }] })
    );
    const result = await testProviderConnectivity({
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
      apiProtocol: config.protocol,
      slug: "custom-muse",
      category: "VIDEO",
      extraConfig: null,
    });
    expect(result.success).toBe(true);
    expect(deps.fetch).toHaveBeenCalledExactlyOnceWith(
      "https://muse.example/v1/models",
      expect.objectContaining({ method: "GET" })
    );
  });

  it("接受新官方模型名并保留旧别名配置", async () => {
    completeWith({ filename: "new-model.mp4" });
    await generateMuseVideoToFile(
      { imageUrl: firstFrame, duration: 30 },
      { ...config, model: MUSE_VIDEO_MODEL },
      path
    );
    expect(JSON.parse(deps.fetch.mock.calls[0][1].body).model).toBe(
      "muse-video-2.0"
    );
  });
});
