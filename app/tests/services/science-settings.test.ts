import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/services/short-video/plans", () => ({
  configState: vi.fn(async () => ({})),
}));
vi.mock("@/services/short-video/skills", () => ({
  snapshotSkills: vi.fn(async () => []),
}));
vi.mock("@/services/short-video/accounts", () => ({
  ownedAccount: vi.fn(async () => ({ platform: "DOUYIN", disabledAt: null })),
}));
import {
  readScienceSettings,
  saveScienceSettings,
} from "@/services/short-video/science-settings";
import { snapshotSkills } from "@/services/short-video/skills";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
  vi.clearAllMocks();
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "science-settings-"));
  roots.push(root);
  const original = {
    userId: "owner",
    enabled: true,
    runAt: "09:00",
    timeZone: "Asia/Shanghai",
    videosPerDay: 3,
    llmConfigId: "llm",
    allowPaidCalls: true,
    scriptsDir: "/private/scripts",
    stateRoot: root,
    python: "/usr/bin/python3",
  };
  await writeFile(path.join(root, "profile.json"), JSON.stringify(original));
  const settings = await readScienceSettings("owner", root);
  return {
    root,
    original,
    settings,
    input: {
      expectedVersion: settings.version,
      config: { ...settings.config, scienceCategory: "SOUND" },
    },
  };
}
describe("现有科普日更设置持久化", () => {
  it("只返回本人可编辑设置，保留私有运行目录；保存后可回读新场景", async () => {
    const f = await fixture();
    expect(JSON.stringify(f.settings)).not.toContain("/private/scripts");
    const saved = await saveScienceSettings("owner", f.input, {
      root: f.root,
      running: async () => false,
    });
    expect(
      (await readScienceSettings("owner", f.root)).config.scienceCategory
    ).toBe("SOUND");
    expect(saved.version).not.toBe(f.settings.version);
    expect(
      JSON.parse(await readFile(path.join(f.root, "profile.json"), "utf8"))
    ).toMatchObject({
      scriptsDir: "/private/scripts",
      enabled: true,
      workflow: { sourcePlatforms: ["XIAOHONGSHU"] },
    });
  });
  it("拒绝其他用户读取、写入与过时覆盖，原配置完整保留", async () => {
    const f = await fixture();
    await expect(readScienceSettings("other", f.root)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      saveScienceSettings("other", f.input, { root: f.root })
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      saveScienceSettings(
        "owner",
        { ...f.input, expectedVersion: "0".repeat(64) },
        { root: f.root }
      )
    ).rejects.toMatchObject({ code: "SCIENCE_SETTINGS_CHANGED" });
    expect(
      JSON.parse(await readFile(path.join(f.root, "profile.json"), "utf8"))
    ).toEqual(f.original);
    expect(snapshotSkills).not.toHaveBeenCalled();
  });
  it("制作中、系统状态未知和非法改时间均不写文件", async () => {
    const f = await fixture();
    await expect(
      saveScienceSettings("owner", f.input, {
        root: f.root,
        running: async () => true,
      })
    ).rejects.toMatchObject({ code: "SCIENCE_RUNNING" });
    await expect(
      saveScienceSettings("owner", f.input, {
        root: f.root,
        running: async () => {
          throw Error("unknown systemd");
        },
      })
    ).rejects.toThrow("unknown systemd");
    await expect(
      saveScienceSettings(
        "owner",
        { ...f.input, config: { ...f.input.config, runAt: "10:00" } },
        { root: f.root }
      )
    ).rejects.toMatchObject({ code: "SCIENCE_SYSTEM_SCHEDULE" });
    expect(
      JSON.parse(await readFile(path.join(f.root, "profile.json"), "utf8"))
    ).toEqual(f.original);
  });
  it("目标平台与账号不匹配时保留输入；请求方不能覆写基础目录", async () => {
    const f = await fixture();
    await expect(
      saveScienceSettings(
        "owner",
        {
          ...f.input,
          config: {
            ...f.input.config,
            deliveryMode: "REVIEW",
            accountId: "account",
          },
        },
        { root: f.root }
      )
    ).rejects.toMatchObject({ code: "INVALID_TARGET_ACCOUNT" });
    await expect(
      saveScienceSettings(
        "owner",
        { ...f.input, stateRoot: "/other" },
        { root: f.root }
      )
    ).rejects.toThrow();
  });
});
