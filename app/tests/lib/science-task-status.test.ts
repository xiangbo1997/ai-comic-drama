import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { readScienceTask } from "../../src/services/short-video/science-task";
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "science-status-"));
  dirs.push(root);
  const profile = {
    userId: "owner",
    enabled: true,
    timeZone: "Asia/Shanghai",
    runAt: "09:00",
    videosPerDay: 3,
    publicOrigin: "https://example.test",
    llmConfigId: "PRIVATE",
    stateRoot: "/private",
  };
  await writeFile(path.join(root, "profile.json"), JSON.stringify(profile));
  const day = "2026-11-30";
  await mkdir(path.join(root, day));
  await writeFile(
    path.join(root, day, "state.json"),
    JSON.stringify({
      date: day,
      status: "COMPLETED",
      items: [
        {
          conceptKey: "cold-bottle",
          episode: 4,
          status: "READY",
          videoId: "video4",
          packageUrl:
            "https://example.test/api/download?url=https%3A%2F%2Fassets.test%2Fowner%2Fvideos%2F4.zip",
        },
      ],
    })
  );
  await writeFile(
    path.join(root, day, "batch.json"),
    JSON.stringify({
      topics: [{ conceptKey: "cold-bottle", title: "瓶外的水哪里来？" }],
    })
  );
  await writeFile(
    path.join(root, "collection.json"),
    JSON.stringify({ videoId: "collection" })
  );
  const schedule = vi.fn(async () => ({
    enabled: true,
    active: true,
    nextRunAt: "2026-12-01T01:00:00.000Z",
    running: false,
  }));
  return {
    root,
    options: {
      root,
      now: new Date("2026-11-30T04:30:00Z"),
      schedule,
      assetOrigin: "https://assets.test",
    },
    schedule,
  };
}
describe("真实科普任务状态桥接", () => {
  it("只向本人显示真实配置和已就绪下载，不暴露私有配置", async () => {
    const { options } = await fixture();
    const result = await readScienceTask("owner", options);
    expect(result).toMatchObject({
      enabled: true,
      series: "这东西，凭什么？",
      videosPerDay: 3,
      nextRunAt: "2026-12-01T01:00:00.000Z",
      today: "2026-11-30",
    });
    expect(result?.days[0].items[0]).toMatchObject({
      episode: 4,
      title: "瓶外的水哪里来？",
      url: "/short-videos/video4",
    });
    expect(result?.days[0].items[0].packageUrl).toContain("/api/download?");
    expect(JSON.stringify(result)).not.toMatch(
      /llmConfigId|PRIVATE|stateRoot|\/private/
    );
  });
  it("其他账号或无任务时返回null，不读取系统调度状态", async () => {
    const { root, options, schedule } = await fixture();
    expect(await readScienceTask("other", options)).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
    await rm(path.join(root, "profile.json"));
    expect(await readScienceTask("owner", options)).toBeNull();
  });
  it("定时器关闭或不可读不假报启用，缺今日文件显示待开始", async () => {
    const { root, options } = await fixture();
    await rm(path.join(root, "2026-11-30", "state.json"));
    const result = await readScienceTask("owner", {
      ...options,
      schedule: async () => ({
        enabled: false,
        active: false,
        nextRunAt: null,
        running: false,
      }),
    });
    expect(result).toMatchObject({ enabled: false, nextRunAt: null });
    expect(result?.days[0].status).toBe("NOT_STARTED");
    const unknown = await readScienceTask("owner", {
      ...options,
      schedule: async () => {
        throw Error("private system error");
      },
    });
    expect(unknown?.schedulerStatus).toBe("UNKNOWN");
    expect(JSON.stringify(unknown)).not.toContain("private system error");
  });
  it("失败日仍展示，未就绪或越权下载不可下载", async () => {
    const { root, options } = await fixture();
    await mkdir(path.join(root, "2026-11-29"));
    await writeFile(
      path.join(root, "2026-11-29", "state.json"),
      JSON.stringify({
        date: "2026-11-29",
        status: "NEEDS_ATTENTION",
        error: "PRIVATE_TOKEN",
        items: [],
      })
    );
    await writeFile(
      path.join(root, "2026-11-30", "state.json"),
      JSON.stringify({
        date: "2026-11-30",
        status: "PREPARING",
        items: [
          {
            conceptKey: "test",
            episode: 4,
            status: "RENDER",
            videoId: "video4",
            packageUrl: "https://evil.test/api/download",
          },
          {
            conceptKey: "test2",
            episode: 5,
            status: "READY",
            videoId: "video5",
            packageUrl:
              "https://example.test/api/download?url=https://assets.test/other/videos/4.zip",
          },
        ],
      })
    );
    const result = await readScienceTask("owner", options);
    expect(result?.days[1].status).toBe("NEEDS_ATTENTION");
    expect(result?.days[0].items.every((x) => x.packageUrl === null)).toBe(
      true
    );
    expect(JSON.stringify(result)).not.toContain("PRIVATE_TOKEN");
  });
});
