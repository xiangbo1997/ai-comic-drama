import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { execFileMock } = vi.hoisted(() => ({ execFileMock: vi.fn() }));
vi.mock("node:child_process", () => ({ execFile: execFileMock }));
import { beginJimengAuth, readJimengAuth } from "@/services/jimeng-canvas/auth";

const reply = (value: unknown, failed = false) =>
  execFileMock.mockImplementationOnce((_file, _args, _options, done) =>
    done(
      failed ? Object.assign(new Error(), { code: 1 }) : null,
      JSON.stringify(value)
    )
  );
// 以下返回值按官方命令 1.0.27 的实际输出整理。
const authError = (reason: string) => ({
  status: "error",
  data: null,
  error: { code: "AUTH_FAILED", details: { auth: { reason } } },
});
const challenge = {
  status: "success",
  error: null,
  data: {
    status: "authorization_required",
    challenge: {
      deviceCode: "private-device-code",
      verificationUriComplete:
        "https://jimeng.jianying.com/ai-tool/cli-auth?x=1",
      expiresAt: "2027-01-01T04:28:58Z",
    },
  },
};

beforeEach(() => {
  execFileMock.mockReset();
  vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "owner");
});
afterEach(() => vi.unstubAllEnvs());

describe("即梦授权", () => {
  it("未登录时提示授权，已登录时返回 ok", async () => {
    reply({ logged_in: false, status: "not_logged_in" }, true);
    await expect(readJimengAuth("owner")).resolves.toEqual({ state: "needed" });
    reply({ logged_in: true, status: "logged_in" });
    await expect(readJimengAuth("owner")).resolves.toEqual({ state: "ok" });
  });

  it("只返回官方链接和有效期，不带设备码", async () => {
    reply(challenge);
    const result = await beginJimengAuth("owner", true);
    expect(result).toEqual({
      state: "waiting",
      url: "https://jimeng.jianying.com/ai-tool/cli-auth?x=1",
      expiresAt: "2027-01-01T04:28:58Z",
    });
    expect(JSON.stringify(result)).not.toContain("private-device-code");
    expect(execFileMock.mock.calls[0][1]).toContain("--restart");
  });

  it("不是即梦官方地址的链接不给作者", async () => {
    reply({
      ...challenge,
      data: {
        ...challenge.data,
        challenge: {
          ...challenge.data.challenge,
          verificationUriComplete: "https://jimeng.jianying.com.evil.test/",
        },
      },
    });
    await expect(beginJimengAuth("owner")).resolves.toMatchObject({
      state: "fault",
    });
  });

  it.each([
    ["authorization_wait_timeout", "waiting"],
    ["authorization_expired", "expired"],
    ["authorization_denied", "denied"],
    ["network_connection_failed", "fault"],
  ])("续等时 %s 显示为 %s", async (reason, state) => {
    reply(authError(reason), true);
    await expect(readJimengAuth("owner", true)).resolves.toMatchObject({
      state,
    });
  });

  it("其他账号不能查看或发起授权", () => {
    expect(() => readJimengAuth("other")).toThrow();
    expect(() => beginJimengAuth("other")).toThrow();
    expect(execFileMock).not.toHaveBeenCalled();
  });
});
