import { afterEach, describe, expect, it, vi } from "vitest";
import {
  jimengCliAccessIssue,
  jimengVideoInputIssue,
} from "@/lib/jimeng-cli-settings";

afterEach(() => vi.unstubAllEnvs());

describe("即梦服务器授权归属", () => {
  it("未绑定或其他用户不能借用服务器账号", () => {
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "");
    vi.stubEnv("PLATFORM_FALLBACK_USER_ID", "");
    expect(jimengCliAccessIssue("alice")).toContain("绑定");
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "alice");
    expect(jimengCliAccessIssue("bob")).toContain("未获授权");
    expect(jimengCliAccessIssue()).toContain("未获授权");
    expect(jimengCliAccessIssue("alice")).toBeNull();
  });

  it("允许显式平台兜底账号归属，专用绑定优先", () => {
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "");
    vi.stubEnv("PLATFORM_FALLBACK_USER_ID", "platform");
    expect(jimengCliAccessIssue("platform")).toBeNull();
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "alice");
    expect(jimengCliAccessIssue("platform")).not.toBeNull();
  });
});

describe("即梦无画布参考视频边界", () => {
  const input = { model: "seedance2.0_fast_vision", duration: 4, images: 1 };
  it("按官方目录校验时长、图数及分辨率", () => {
    expect(jimengVideoInputIssue(input)).toBeNull();
    expect(jimengVideoInputIssue({ ...input, duration: 16 })).toContain("4–15");
    expect(jimengVideoInputIssue({ ...input, images: 10 })).toContain("9");
    expect(jimengVideoInputIssue({ ...input, resolution: "1080p" })).toContain(
      "480p"
    );
    expect(jimengVideoInputIssue({ ...input, duration: 4.5 })).toContain(
      "整数"
    );
    expect(
      jimengVideoInputIssue({
        ...input,
        model: "Seedance_2.5_flash",
        duration: 30,
        images: 10,
      })
    ).toBeNull();
    expect(jimengVideoInputIssue({ ...input, model: "unknown" })).toContain(
      "尚未核实"
    );
  });
});
