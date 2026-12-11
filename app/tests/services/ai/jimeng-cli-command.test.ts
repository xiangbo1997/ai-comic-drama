import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { homedir } from "node:os";

const { execFileMock } = vi.hoisted(() => ({ execFileMock: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

import {
  JimengCliError,
  runJimengCommand,
} from "@/services/ai/providers/jimeng-cli-command";

function reply(value: unknown, error: unknown = null, stderr = "") {
  execFileMock.mockImplementationOnce((_file, _args, _options, callback) => {
    callback(
      error,
      typeof value === "string" ? value : JSON.stringify(value),
      stderr
    );
    return {};
  });
}

beforeEach(() => {
  execFileMock.mockReset();
  vi.stubEnv("JIMENG_CLI_BINARY", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("即梦 CLI 命令桥", () => {
  it("直接执行固定二进制，提示词作为单一参数原样传递", async () => {
    reply({ status: "success", data: { run_id: "run-1" }, error: null });
    const prompt = "女孩说：'你好'；$(touch /tmp/unwanted) `uname`\n第二行";
    const controller = new AbortController();
    const args = ["generate-video", "--no-canvas", "--prompt", prompt, "-j"];
    await expect(
      runJimengCommand(args, { signal: controller.signal, timeoutMs: 12_345 })
    ).resolves.toMatchObject({ status: "success", data: { run_id: "run-1" } });
    expect(execFileMock).toHaveBeenCalledOnce();
    expect(execFileMock.mock.calls[0].slice(0, 3)).toEqual([
      join(homedir(), ".local/bin/jimeng-novel"),
      args,
      expect.objectContaining({
        shell: false,
        encoding: "utf8",
        timeout: 12_345,
        maxBuffer: 2 * 1024 * 1024,
        signal: controller.signal,
      }),
    ]);
  });

  it("仅从服务端环境读取可执行文件覆盖", async () => {
    vi.stubEnv("JIMENG_CLI_BINARY", "/opt/jimeng/bin/jimeng-novel");
    reply({ status: "success", data: {} });
    await runJimengCommand(["model", "list", "-j"]);
    expect(execFileMock.mock.calls[0][0]).toBe("/opt/jimeng/bin/jimeng-novel");
  });

  it("将裸 status 输出归一到 data，不读取凭据", async () => {
    reply({ status: "logged_in", logged_in: true, renewal: "auto" });
    await expect(runJimengCommand(["status"])).resolves.toEqual({
      status: "logged_in",
      data: { status: "logged_in", logged_in: true, renewal: "auto" },
    });
  });

  it("保留运行中的业务状态和查询任务号", async () => {
    reply({
      status: "success",
      data: { status: "running", thread_id: "t", run_id: "r" },
      context: { command: "query-result" },
    });
    await expect(
      runJimengCommand(["query-result", "-j"])
    ).resolves.toMatchObject({
      data: { status: "running", thread_id: "t", run_id: "r" },
      context: { command: "query-result" },
    });
  });

  it("解析2026-12-10真实提交回执形状：外层running、未结算和UUID任务号", async () => {
    // 来源：jimeng-live-20261210/submit.stdout.json；仅替换标识符，不依赖本机工件。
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
    reply({
      context: { command: "generate-video", projectId: null, teamId: "0" },
      data,
      error: null,
      next: "jimeng-novel query-result --thread-id <thread> --run-id <run> --wait 60 --no-canvas --team-id 0",
      status: "running",
    });
    await expect(
      runJimengCommand(["generate-video", "--no-canvas", "-j"])
    ).resolves.toMatchObject({ status: "running", data });
  });

  it("解析2026-12-10实际成功回执：succeeded、下载路径与本次实扣", async () => {
    // 来源：jimeng-live-20261210/query-1796866539510188660.json；标识和下载地址已脱敏。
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
          output_path: "/tmp/example/video.mp4",
        },
      ],
    };
    reply({
      context: { command: "query-result", projectId: null, teamId: "0" },
      data,
      error: null,
      status: "success",
    });
    await expect(
      runJimengCommand(["query-result", "--no-canvas", "-j"])
    ).resolves.toMatchObject({ status: "success", data });
  });

  it("明确的任务失败在外层failed时仍映射生成终态，不误报传输未知", async () => {
    reply({
      status: "failed",
      data: {
        status: "failed",
        completed: true,
        error_message: "private failure details",
      },
      error: null,
      context: { command: "query-result" },
    });
    await expect(
      runJimengCommand(["query-result", "-j"])
    ).rejects.toMatchObject({
      code: "GENERATION_FAILED",
      message: expect.not.stringContaining("private failure details"),
    });
  });

  it.each(["failed", "error", "canceled", "cancelled", "expired"])(
    "无传输错误且data明确%s时保留业务终态",
    async (status) => {
      reply({
        status: "failed",
        data: { status, completed: true },
        error: null,
      });
      await expect(
        runJimengCommand(["query-result", "-j"])
      ).rejects.toMatchObject({ code: "GENERATION_FAILED" });
    }
  );

  it.each([
    { status: "failed", data: { status: "running" }, error: null },
    { status: "failed", error: null },
    {
      status: "error",
      data: { status: "failed" },
      error: { code: "NETWORK_ERROR" },
    },
  ])("未知外层失败或显式传输错误不得误判任务终态：%j", async (value) => {
    reply(value);
    await expect(
      runJimengCommand(["query-result", "-j"])
    ).rejects.toMatchObject({ code: "CLI_FAILED" });
  });

  it("顶层 success 中的业务 failed 仍作为生成失败", async () => {
    reply({
      status: "success",
      data: { status: "failed", error_message: "secret-upstream" },
      error: null,
    });
    await expect(
      runJimengCommand(["query-result", "-j"])
    ).rejects.toMatchObject({
      code: "GENERATION_FAILED",
      message: expect.not.stringContaining("secret-upstream"),
    });
  });

  it("未登录与授权错误给出官方 CLI 恢复提示", async () => {
    reply({ status: "not_logged_in", logged_in: false });
    await expect(runJimengCommand(["status"])).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      message: expect.stringContaining("jimeng-novel login"),
    });
    reply(
      {
        status: "error",
        data: null,
        error: { code: "AUTH_FAILED", message: "access-token-secret" },
      },
      { code: 1 }
    );
    await expect(
      runJimengCommand(["account", "get", "-j"])
    ).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
      message: expect.not.stringContaining("access-token-secret"),
    });
  });

  it("非零退出码不会因 success JSON 误判成功，也不泄漏命令和 stderr", async () => {
    reply(
      { status: "success", data: {} },
      new Error("Command failed: --prompt private-prompt"),
      "private-token"
    );
    await expect(
      runJimengCommand(["generate-video", "-j"])
    ).rejects.toMatchObject({
      code: "CLI_FAILED",
      message: expect.not.stringMatching(/private-prompt|private-token/),
    });
  });

  it.each([
    ["network_timeout", "CLI_TIMEOUT"],
    ["credential_store_corrupt", "CLI_FAILED"],
  ])("授权设施故障 %s 不错误要求重新登录", async (reason, code) => {
    reply(
      {
        status: "error",
        data: null,
        error: { code: "AUTH_FAILED", details: { auth: { reason } } },
      },
      { code: 1 }
    );
    await expect(runJimengCommand(["status"])).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining("jimeng-novel login"),
    });
  });

  it.each([
    [{ code: "ENOENT" }, "CLI_UNAVAILABLE"],
    [{ code: "EACCES" }, "CLI_UNAVAILABLE"],
    [{ code: "ETIMEDOUT", killed: true }, "CLI_TIMEOUT"],
    [{ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }, "CLI_OUTPUT_LIMIT"],
    [{ name: "AbortError", code: "ABORT_ERR" }, "CLI_ABORTED"],
  ])("分类进程错误 %j", async (error, code) => {
    reply("", error, "secret-stderr");
    await expect(runJimengCommand(["status"])).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining("secret-stderr"),
    });
  });

  it.each([
    "not json",
    "[]",
    "null",
    "42",
    '{"status":"success","data":null}',
    '{"data":{}}',
  ])("拒绝无效机器输出 %s", async (value) => {
    reply(value);
    await expect(
      runJimengCommand(["query-result", "-j"])
    ).rejects.toMatchObject({ code: "CLI_INVALID_RESPONSE" });
  });

  it("不执行已经取消的命令", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      runJimengCommand(["status"], { signal: controller.signal })
    ).rejects.toBeInstanceOf(JimengCliError);
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("拒绝空参数组、NUL和非法超时，不发起命令", async () => {
    for (const args of [[], ["status\u0000"]]) {
      await expect(runJimengCommand(args)).rejects.toMatchObject({
        code: "CLI_INVALID_ARGUMENT",
      });
    }
    await expect(
      runJimengCommand(["status"], { timeoutMs: -1 })
    ).rejects.toMatchObject({ code: "CLI_INVALID_ARGUMENT" });
    expect(execFileMock).not.toHaveBeenCalled();
  });
});
