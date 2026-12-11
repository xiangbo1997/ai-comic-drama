import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  updateMany: vi.fn(async () => ({ count: 1 })),
  skills: vi.fn(async () => []),
}));
vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("@/lib/prisma", () => ({
  prisma: { svAutomationDay: { updateMany: mocks.updateMany } },
}));
vi.mock("@/services/short-video/skills", () => ({
  snapshotSkills: mocks.skills,
}));
vi.mock("@/services/short-video/automation-publication", () => ({
  ensureAutomationPublication: vi.fn(),
}));
import { advanceScienceAutomation } from "@/services/short-video/science-automation";
import { AutomationConfigZ } from "@/lib/short-video/automation";
import { stableHash } from "@/lib/short-video/hash";
import { automationConfig } from "../fixtures/short-video-automation";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
  delete process.env.SHORT_VIDEO_SCIENCE_PROFILE;
  vi.clearAllMocks();
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "science-supervisor-"));
  roots.push(root);
  await writeFile(path.join(root, "render.py"), "");
  const profile = path.join(root, "runtime.json");
  await writeFile(
    profile,
    JSON.stringify({
      python: "/usr/bin/python3",
      pythonPackages: root,
      scriptsDir: root,
      stateRoot: root,
      publicOrigin: "https://example.test",
    })
  );
  process.env.SHORT_VIDEO_SCIENCE_PROFILE = profile;
  const config = AutomationConfigZ.parse({
    ...automationConfig,
    contentType: "LIFE_PHYSICS",
    videosPerDay: 3,
    sourcePlatforms: ["XIAOHONGSHU"],
  });
  const day = {
    id: "day",
    automationId: "task",
    localDate: "2026-12-11",
    config,
    automation: { userId: "owner" },
  };
  const directory = path.join(root, "automations", "task", day.localDate);
  return { root, day, directory };
}
describe("科普进程启动回执", () => {
  it("启动前冻结配置与Skill，worker重启不再次启动未知进程", async () => {
    const f = await fixture();
    const child = Object.assign(new EventEmitter(), {
      pid: 2_000_000_000,
      unref: vi.fn(),
    });
    mocks.spawn.mockImplementation(() => {
      queueMicrotask(() => child.emit("spawn"));
      return child;
    });
    await advanceScienceAutomation(f.day, "lease");
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(mocks.spawn.mock.calls[0][0]).toBe("/usr/bin/flock");
    const profile = JSON.parse(
      await readFile(path.join(f.directory, "automation-profile.json"), "utf8")
    );
    expect(profile).toMatchObject({
      automationId: "task",
      localDate: "2026-12-11",
      workflow: { sourcePlatforms: ["XIAOHONGSHU"] },
    });
    await expect(
      advanceScienceAutomation(f.day, "lease2")
    ).rejects.toMatchObject({ code: "SCIENCE_PROCESS_NEEDS_RECONCILIATION" });
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
  });
  it("启动回执pid未知不能重做收费；旧配置变化也不能覆盖快照", async () => {
    const f = await fixture();
    await mkdir(f.directory, { recursive: true });
    await writeFile(
      path.join(f.directory, "automation-launch.json"),
      JSON.stringify({
        pid: null,
        configHash: stableHash(f.day.config),
        startedAt: new Date().toISOString(),
      })
    );
    await expect(
      advanceScienceAutomation(f.day, "lease")
    ).rejects.toMatchObject({ code: "SCIENCE_PROCESS_NEEDS_RECONCILIATION" });
    await expect(
      advanceScienceAutomation(
        { ...f.day, config: { ...f.day.config, query: "changed" } },
        "lease"
      )
    ).rejects.toMatchObject({ code: "SCIENCE_CONFIG_CHANGED" });
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});
