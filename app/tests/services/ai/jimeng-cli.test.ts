import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { command, safeFetchMock, uploadMock } = vi.hoisted(() => ({
  command: vi.fn(),
  safeFetchMock: vi.fn(),
  uploadMock: vi.fn(),
}));
vi.mock("@/services/ai/providers/jimeng-cli-command", () => ({
  runJimengCommand: command,
}));
vi.mock("@/services/storage", () => ({ uploadFile: uploadMock }));
vi.mock("@/lib/url-guard", () => ({ safeFetch: safeFetchMock }));
import {
  generateJimengVideoToFile,
  jimengCliVideo,
} from "@/services/ai/providers/jimeng-cli";

let dir: string;
const config = {
  protocol: "jimeng-cli" as const,
  apiKey: "",
  baseUrl: "",
  model: "seedance2.0_fast_vision",
  configOwnerId: "alice",
};
const mp4 = Buffer.from("0000ftypisom0000");
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+iHb0AAAAASUVORK5CYII=",
  "base64"
);
const baseOptions = { imageUrl: "", prompt: "原创红球在桌面滚动", duration: 4 };
function originalTaskId(fields: Record<string, unknown> = {}) {
  return (
    "jm1." +
    Buffer.from(
      JSON.stringify({
        threadId: "thread-1",
        runId: "run-1",
        teamId: "0",
        ...fields,
      })
    ).toString("base64url")
  );
}
function successfulCommands(query?: (args: string[]) => Promise<unknown>) {
  command.mockImplementation(async (args: string[]) => {
    if (args[0] === "status") return { data: { logged_in: true } };
    if (args[0] === "generate-video")
      return {
        data: { thread_id: "thread-1", run_id: "run-1", status: "running" },
      };
    if (query) return query(args);
    await writeFile(args[args.indexOf("--out") + 1], mp4);
    return { data: { status: "completed", completed: true } };
  });
}
function generatedCalls() {
  return command.mock.calls.filter(([args]) => args[0] === "generate-video");
}
function outputPath() {
  return join(dir, "video.mp4");
}

beforeEach(async () => {
  vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "alice");
  command.mockReset();
  safeFetchMock.mockReset().mockRejectedValue(new Error("Unmocked safeFetch"));
  uploadMock.mockReset().mockResolvedValue("/private/jimeng-video.mp4");
  dir = await mkdtemp(join(tmpdir(), "jimeng-test-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe("即梦视频任务", () => {
  it("真实running回执形状可持久化UUID任务号，随后仅续查原任务", async () => {
    // 来源：2026-12-10真实submit/query回执；UUID已脱敏，本测试不执行CLI。
    const data = {
      audios: [],
      canvas: { status: "skipped" },
      completed: false,
      credits: {
        deducted: null,
        preDeducted: 0,
        returned: 0,
        settlementStatus: 2,
      },
      error_message: "",
      images: [],
      run_id: "22222222-2222-4222-8222-222222222222",
      status: "running",
      team_id: "0",
      thread_id: "11111111-1111-4111-8111-111111111111",
      videos: [],
    };
    const saved = vi.fn();
    command.mockImplementation(async (args: string[]) =>
      args[0] === "status"
        ? { data: { logged_in: true } }
        : { status: "running", data, error: null }
    );
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, timeoutMs: 1, onTaskSubmitted: saved },
        config,
        outputPath()
      )
    ).rejects.toThrow("继续查询原任务");
    const encoded = saved.mock.calls[0][0] as string;
    expect(
      JSON.parse(Buffer.from(encoded.slice(4), "base64url").toString())
    ).toEqual({ threadId: data.thread_id, runId: data.run_id, teamId: "0" });
    expect(generatedCalls()).toHaveLength(1);
    const query = command.mock.calls.find(
      ([args]) => args[0] === "query-result"
    )![0];
    expect(query).toContain(data.thread_id);
    expect(query).toContain(data.run_id);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("真实成功回执succeeded可完成原任务，使用CLI落盘文件而不重复拉取签名URL", async () => {
    // 真实回执新增 videos[].output_path/download_url；地址、任务号和资产号已脱敏。
    const data = {
      audios: [],
      canvas: { status: "skipped" },
      completed: true,
      credits: {
        deducted: 1,
        preDeducted: 0,
        returned: 0,
        settlementStatus: 4,
      },
      error_message: "",
      images: [],
      run_id: "22222222-2222-4222-8222-222222222222",
      status: "succeeded",
      team_id: "0",
      thread_id: "11111111-1111-4111-8111-111111111111",
      videos: [
        {
          assetId: "asset-example",
          download_url: "https://cdn.example/video.mp4",
          draft: false,
          output_path: outputPath(),
        },
      ],
    };
    const saved = vi.fn();
    command.mockImplementation(async (args: string[]) => {
      if (args[0] === "status") return { data: { logged_in: true } };
      expect(args[0]).toBe("query-result");
      expect(saved).toHaveBeenCalledOnce();
      await writeFile(args[args.indexOf("--out") + 1], mp4);
      return {
        context: { command: "query-result", projectId: null, teamId: "0" },
        data,
        error: null,
        status: "success",
      };
    });
    await generateJimengVideoToFile(
      {
        imageUrl: "",
        resumeTaskId: originalTaskId({
          threadId: data.thread_id,
          runId: data.run_id,
        }),
        onTaskSubmitted: saved,
      },
      config,
      outputPath()
    );
    expect(await readFile(outputPath())).toEqual(mp4);
    expect(generatedCalls()).toHaveLength(0);
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it("只提交一次，保存任务号后查询并下载校验", async () => {
    const saved = vi.fn();
    command.mockImplementation(async (args: string[]) => {
      if (args[0] === "status") return { data: { logged_in: true } };
      if (args[0] === "generate-video")
        return {
          data: { thread_id: "thread-1", run_id: "run-1", status: "running" },
        };
      expect(saved).toHaveBeenCalledOnce();
      await writeFile(args[args.indexOf("--out") + 1], mp4);
      return { data: { status: "completed", completed: true } };
    });
    const out = join(dir, "video.mp4");
    await generateJimengVideoToFile(
      {
        imageUrl: "",
        prompt: "红球滚动 $(false)",
        duration: 4,
        onTaskSubmitted: saved,
      },
      config,
      out
    );
    expect(await readFile(out)).toEqual(mp4);
    expect(
      command.mock.calls.filter(([args]) => args[0] === "generate-video")
    ).toHaveLength(1);
    expect(
      command.mock.calls.find(([args]) => args[0] === "generate-video")![0]
    ).toContain("--no-canvas");
    expect(
      command.mock.calls.find(([args]) => args[0] === "generate-video")![0]
    ).toContain("红球滚动 $(false)");
  });

  it("已有任务只续查；下载失败保留原任务", async () => {
    const taskId =
      "jm1." +
      Buffer.from(
        JSON.stringify({ threadId: "thread-1", runId: "run-1", teamId: "0" })
      ).toString("base64url");
    command.mockImplementation(async (args: string[]) => {
      if (args[0] === "status") return { data: { logged_in: true } };
      return { data: { status: "completed", completed: true } };
    });
    await expect(
      generateJimengVideoToFile(
        { imageUrl: "", resumeTaskId: taskId },
        config,
        join(dir, "video.mp4")
      )
    ).rejects.toThrow("原任务");
    expect(
      command.mock.calls.some(([args]) => args[0] === "generate-video")
    ).toBe(false);
    expect(
      command.mock.calls.find(([args]) => args[0] === "query-result")![0]
    ).toContain("thread-1");
  });

  it("任务提交回执缺编号时禁止继续或重投", async () => {
    command
      .mockResolvedValueOnce({ data: { logged_in: true } })
      .mockResolvedValueOnce({ data: { status: "running" } });
    await expect(
      generateJimengVideoToFile(
        { imageUrl: "", prompt: "红球", duration: 4 },
        config,
        join(dir, "video.mp4")
      )
    ).rejects.toThrow("结果需核对");
    expect(command).toHaveBeenCalledTimes(2);
  });

  it("回调持久化失败不重新生成", async () => {
    command
      .mockResolvedValueOnce({ data: { logged_in: true } })
      .mockResolvedValueOnce({ data: { thread_id: "t", run_id: "r" } });
    await expect(
      generateJimengVideoToFile(
        {
          imageUrl: "",
          prompt: "红球",
          duration: 4,
          onTaskSubmitted: async () => {
            throw new Error("db failed");
          },
        },
        config,
        join(dir, "video.mp4")
      )
    ).rejects.toThrow("原任务");
    expect(command).toHaveBeenCalledTimes(2);
  });

  it("回执持久化和查询的原始异常不进入用户提示", async () => {
    successfulCommands();
    const callbackFailure = await generateJimengVideoToFile(
      {
        ...baseOptions,
        onTaskSubmitted: async () => {
          throw new Error("postgres://private:secret@database");
        },
      },
      config,
      outputPath()
    ).catch((error: Error) => error);
    expect(callbackFailure).toBeInstanceOf(Error);
    expect((callbackFailure as Error).message).not.toMatch(
      /postgres|private|secret/
    );
    successfulCommands(async () => {
      throw new Error("Authorization: Bearer private-key");
    });
    const queryFailure = await generateJimengVideoToFile(
      baseOptions,
      config,
      outputPath()
    ).catch((error: Error) => error);
    expect(queryFailure).toBeInstanceOf(Error);
    expect((queryFailure as Error).message).not.toMatch(
      /Authorization|Bearer|private-key/
    );
  });

  it("命令桥的已核实失败码贯通为终态，未知结果仍只续查", async () => {
    const saved = vi.fn();
    successfulCommands(async () => {
      throw Object.assign(new Error("sensitive upstream failure"), {
        code: "GENERATION_FAILED",
      });
    });
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, onTaskSubmitted: saved },
        config,
        outputPath()
      )
    ).rejects.toThrow("即梦视频任务已结束（failed）");
    expect(saved).toHaveBeenCalledOnce();
    expect(generatedCalls()).toHaveLength(1);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("拒绝固定首帧、尾帧、越界模型与他人账号，提交前拦截", async () => {
    for (const options of [
      { imageUrl: "https://example.com/first.png" },
      { imageUrl: "", lastFrameImage: "end" },
      { imageUrl: "", duration: 100 },
    ]) {
      await expect(
        generateJimengVideoToFile(
          { prompt: "红球", duration: 4, ...options },
          config,
          join(dir, "video.mp4")
        )
      ).rejects.toThrow();
    }
    await expect(
      generateJimengVideoToFile(
        { imageUrl: "", prompt: "红球", duration: 4 },
        { ...config, configOwnerId: "bob" },
        join(dir, "video.mp4")
      )
    ).rejects.toThrow("未获授权");
    expect(command).not.toHaveBeenCalled();
  });

  it("将私有图片落到0600临时文件，提交后清理，不让CLI读取任意路径", async () => {
    let imagePath = "";
    successfulCommands();
    const execute = command.getMockImplementation()!;
    command.mockImplementation(async (args: string[], options: unknown) => {
      if (args[0] === "generate-video") {
        imagePath = args[args.indexOf("--image") + 1];
        expect(await readFile(imagePath)).toEqual(png);
        expect((await stat(imagePath)).mode & 0o777).toBe(0o600);
        expect(args).not.toContain(
          "data:image/png;base64," + png.toString("base64")
        );
      }
      return execute(args, options);
    });
    await generateJimengVideoToFile(
      {
        ...baseOptions,
        referenceImages: ["data:image/png;base64," + png.toString("base64")],
        seed: 0,
      },
      config,
      outputPath()
    );
    expect(safeFetchMock).not.toHaveBeenCalled();
    await expect(stat(imagePath)).rejects.toMatchObject({ code: "ENOENT" });
    const args = generatedCalls()[0][0];
    expect(
      args.slice(args.indexOf("--seed"), args.indexOf("--seed") + 2)
    ).toEqual(["--seed", "0"]);
  });

  it("公网图经safeFetch与超时信号读取，仅传受控本地文件给CLI", async () => {
    successfulCommands();
    safeFetchMock.mockResolvedValue(
      new Response(png, {
        headers: {
          "content-type": "image/png; charset=binary",
          "content-length": String(png.length),
        },
      })
    );
    const controller = new AbortController();
    await generateJimengVideoToFile(
      {
        ...baseOptions,
        referenceImages: ["https://cdn.example/reference.png"],
      },
      config,
      outputPath(),
      { signal: controller.signal }
    );
    expect(safeFetchMock).toHaveBeenCalledOnce();
    expect(safeFetchMock.mock.calls[0][0]).toBe(
      "https://cdn.example/reference.png"
    );
    const signal = safeFetchMock.mock.calls[0][1].signal as AbortSignal;
    expect(signal).toBeInstanceOf(AbortSignal);
    controller.abort();
    expect(signal.aborted).toBe(true);
    expect(generatedCalls()[0][0]).not.toContain(
      "https://cdn.example/reference.png"
    );
  });

  it("SSRF防护拒绝的公网地址不交给CLI绕过守卫", async () => {
    successfulCommands();
    safeFetchMock.mockRejectedValue(new Error("禁止访问私有网络"));
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, referenceImages: ["https://127.0.0.1/private.png"] },
        config,
        outputPath()
      )
    ).rejects.toThrow("禁止访问私有网络");
    expect(safeFetchMock).toHaveBeenCalledOnce();
    expect(generatedCalls()).toHaveLength(0);
  });

  it.each([
    "/etc/passwd",
    "file:///etc/passwd",
    "http://example.com/image.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:image/png;base64,",
    "data:image/png;base64,====",
  ])("拒绝未授权路径、协议和损坏data URL：%s", async (value) => {
    successfulCommands();
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, referenceImages: [value] },
        config,
        outputPath()
      )
    ).rejects.toThrow();
    expect(safeFetchMock).not.toHaveBeenCalled();
    expect(generatedCalls()).toHaveLength(0);
  });

  it("提交前拒绝大于20MiB的内联图片", async () => {
    successfulCommands();
    const value =
      "data:image/png;base64," +
      "A".repeat(Math.ceil((20 * 1024 * 1024) / 3) * 4 + 4);
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, referenceImages: [value] },
        config,
        outputPath()
      )
    ).rejects.toThrow("20 MiB");
    expect(generatedCalls()).toHaveLength(0);
  });

  it.each([
    [403, "image/png", png, "权限"],
    [200, "text/html", Buffer.from("<html>not an image</html>"), "权限"],
    [200, "image/png", Buffer.alloc(0), "为空"],
  ])(
    "拒绝下载状态%d、类型%s和空图",
    async (statusCode, type, body, message) => {
      successfulCommands();
      safeFetchMock.mockResolvedValue(
        new Response(body, {
          status: statusCode,
          headers: { "content-type": type },
        })
      );
      await expect(
        generateJimengVideoToFile(
          { ...baseOptions, referenceImages: ["https://cdn.example/ref"] },
          config,
          outputPath()
        )
      ).rejects.toThrow(message);
      expect(generatedCalls()).toHaveLength(0);
    }
  );

  it("声明超长的图片响应在读取前取消", async () => {
    successfulCommands();
    const cancel = vi.fn().mockResolvedValue(undefined);
    safeFetchMock.mockResolvedValue({
      ok: true,
      headers: new Headers({
        "content-type": "image/png",
        "content-length": String(20 * 1024 * 1024 + 1),
      }),
      body: { cancel },
    });
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, referenceImages: ["https://cdn.example/ref"] },
        config,
        outputPath()
      )
    ).rejects.toThrow("20 MiB");
    expect(cancel).toHaveBeenCalledOnce();
    expect(generatedCalls()).toHaveLength(0);
  });

  it("无content-length的图片流超过上限后立即取消", async () => {
    successfulCommands();
    const cancel = vi.fn().mockResolvedValue(undefined);
    const read = vi.fn().mockResolvedValueOnce({
      done: false,
      value: new Uint8Array(20 * 1024 * 1024 + 1),
    });
    safeFetchMock.mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-type": "image/png" }),
      body: { getReader: () => ({ read, cancel }) },
    });
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, referenceImages: ["https://cdn.example/ref"] },
        config,
        outputPath()
      )
    ).rejects.toThrow("20 MiB");
    expect(read).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(generatedCalls()).toHaveLength(0);
  });

  it("缺少图片响应体不提交生成", async () => {
    successfulCommands();
    safeFetchMock.mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-type": "image/png" }),
      body: null,
    });
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, referenceImages: ["https://cdn.example/ref"] },
        config,
        outputPath()
      )
    ).rejects.toThrow("为空");
    expect(generatedCalls()).toHaveLength(0);
  });

  it("未登录时止于status且不提交", async () => {
    command.mockResolvedValue({ data: { logged_in: false } });
    await expect(
      generateJimengVideoToFile(baseOptions, config, outputPath())
    ).rejects.toThrow("登录授权");
    expect(command).toHaveBeenCalledOnce();
    expect(safeFetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { model: "unknown" },
    { model: "seedance2.0_fast_vision", duration: 3 },
    { model: "seedance2.0_fast_vision", duration: 4.5 },
    { model: "seedance2.0_fast_vision", prompt: " " },
    { model: "seedance2.0_fast_vision", prompt: "字".repeat(5001) },
    {
      model: "seedance2.0_fast_vision",
      referenceImages: Array.from({ length: 10 }, () => "image"),
    },
    { model: "seedance2.0_fast_vision", resolution: "1080p" as const },
  ])(
    "模型/时长/文本/图数/档位越界在提交前拒绝：%j",
    async ({ model, ...options }) => {
      await expect(
        generateJimengVideoToFile(
          { ...baseOptions, ...options },
          { ...config, model },
          outputPath()
        )
      ).rejects.toThrow();
      expect(command).not.toHaveBeenCalled();
    }
  );

  it("服务账号未绑定时明确受阻", async () => {
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "");
    vi.stubEnv("PLATFORM_FALLBACK_USER_ID", "");
    await expect(
      generateJimengVideoToFile(baseOptions, config, outputPath())
    ).rejects.toThrow("绑定");
    expect(command).not.toHaveBeenCalled();
  });

  it("生成请求异常只报待核对，不重试、不泄漏原始异常", async () => {
    command
      .mockResolvedValueOnce({ data: { logged_in: true } })
      .mockRejectedValueOnce(new Error("private-token-request-body"));
    await expect(
      generateJimengVideoToFile(baseOptions, config, outputPath())
    ).rejects.toThrow("未取得任务ID");
    expect(command).toHaveBeenCalledTimes(2);
    expect(generatedCalls()).toHaveLength(1);
  });

  it.each([
    "not-task",
    "jm1.null",
    originalTaskId({ threadId: "invalid:thread" }),
    originalTaskId({ teamId: "wrong-space" }),
    "jm1." + "a".repeat(1024),
  ])("拒绝损坏的原任务ID且不重新提交：%s", async (resumeTaskId) => {
    await expect(
      generateJimengVideoToFile(
        { imageUrl: "", resumeTaskId },
        config,
        outputPath()
      )
    ).rejects.toThrow("原任务编号无效");
    expect(command).not.toHaveBeenCalled();
  });

  it("恢复原任务保留空间和编号，不再读取参考素材或生成", async () => {
    const saved = vi.fn();
    successfulCommands();
    const resumeTaskId = originalTaskId({ teamId: "12345" });
    await generateJimengVideoToFile(
      {
        imageUrl: "unreadable-original",
        resumeTaskId,
        referenceImages: ["/never-read"],
        onTaskSubmitted: saved,
      },
      config,
      outputPath()
    );
    expect(saved).toHaveBeenCalledWith(resumeTaskId);
    expect(safeFetchMock).not.toHaveBeenCalled();
    expect(generatedCalls()).toHaveLength(0);
    const args = command.mock.calls.find(
      ([args]) => args[0] === "query-result"
    )![0];
    expect(
      args.slice(args.indexOf("--team-id"), args.indexOf("--team-id") + 2)
    ).toEqual(["--team-id", "12345"]);
  });

  it.each(["failed", "error", "cancelled", "expired", "unresolved"])(
    "终态或未知状态%s保留任务且不重投",
    async (status) => {
      const saved = vi.fn();
      successfulCommands(async () => ({ data: { status } }));
      await expect(
        generateJimengVideoToFile(
          { ...baseOptions, onTaskSubmitted: saved },
          config,
          outputPath()
        )
      ).rejects.toThrow("原任务");
      expect(saved).toHaveBeenCalledOnce();
      expect(generatedCalls()).toHaveLength(1);
    }
  );

  it("原任务仍运行至等待期限时保留任务号，不重投", async () => {
    const saved = vi.fn();
    successfulCommands(async () => ({ data: { status: "running" } }));
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, timeoutMs: 1, onTaskSubmitted: saved },
        config,
        outputPath()
      )
    ).rejects.toThrow("继续查询原任务");
    expect(saved).toHaveBeenCalledOnce();
    expect(generatedCalls()).toHaveLength(1);
  });

  it("预先取消立即停止，未调用CLI", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      generateJimengVideoToFile(baseOptions, config, outputPath(), {
        signal: controller.signal,
      })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(command).not.toHaveBeenCalled();
  });

  it("提交后的取消传至查询并保留可恢复原任务", async () => {
    const controller = new AbortController();
    const saved = vi.fn();
    successfulCommands(async () => {
      controller.abort();
      return { data: { status: "running" } };
    });
    await expect(
      generateJimengVideoToFile(
        { ...baseOptions, onTaskSubmitted: saved },
        config,
        outputPath(),
        { signal: controller.signal }
      )
    ).rejects.toThrow("原任务");
    expect(saved).toHaveBeenCalledOnce();
    expect(
      command.mock.calls.every(
        ([, options]) => options.signal === controller.signal
      )
    ).toBe(true);
    expect(generatedCalls()).toHaveLength(1);
  });

  it.each(["short", "not-mp4", "directory", "too-large"])(
    "拒绝不合格下载%s，保留原任务",
    async (kind) => {
      successfulCommands(async (args) => {
        const out = args[args.indexOf("--out") + 1];
        if (kind === "directory") await mkdir(out);
        else {
          await writeFile(
            out,
            kind === "short"
              ? Buffer.from("short")
              : Buffer.from("<html>not an MP4!</html>")
          );
          if (kind === "too-large") await truncate(out, 128 * 1024 * 1024 + 1);
        }
        return { data: { status: "completed", completed: true } };
      });
      await expect(
        generateJimengVideoToFile(baseOptions, config, outputPath())
      ).rejects.toThrow("原任务");
      expect(uploadMock).not.toHaveBeenCalled();
    }
  );

  it("公共provider缺少存储归属时拒绝，不提交CLI", async () => {
    await expect(
      jimengCliVideo.generateVideo(baseOptions, config)
    ).rejects.toThrow("存储归属");
    expect(command).not.toHaveBeenCalled();
  });

  it("公共provider校验MP4后按用户和项目上传，清理临时输出", async () => {
    successfulCommands();
    const url = await jimengCliVideo.generateVideo(
      {
        ...baseOptions,
        storageContext: { userId: "alice", projectId: "project-1" },
      },
      config
    );
    expect(url).toBe("/private/jimeng-video.mp4");
    expect(uploadMock).toHaveBeenCalledWith(mp4, {
      userId: "alice",
      projectId: "project-1",
      fileName: "jimeng_video.mp4",
      fileType: "video",
      contentType: "video/mp4",
    });
    const args = command.mock.calls.find(
      ([args]) => args[0] === "query-result"
    )![0];
    await expect(stat(args[args.indexOf("--out") + 1])).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("上传失败仍清理临时输出，不重新调用生成", async () => {
    successfulCommands();
    uploadMock.mockRejectedValue(new Error("storage unavailable"));
    await expect(
      jimengCliVideo.generateVideo(
        { ...baseOptions, storageContext: { userId: "alice" } },
        config
      )
    ).rejects.toThrow("storage unavailable");
    expect(generatedCalls()).toHaveLength(1);
    const args = command.mock.calls.find(
      ([args]) => args[0] === "query-result"
    )![0];
    await expect(stat(args[args.indexOf("--out") + 1])).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
