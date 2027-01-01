import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

let storage: string;
let audit: typeof import("@/services/creation-video-audit").auditSeriesVideo;
let inspect: typeof import("@/services/creation-video-audit").inspectLocalVideo;
const execute = promisify(execFile);
const expected = { dialogue: true, aspectRatio: "9:16", targetSeconds: 4 };
const moving = "testsrc2=s=108x192:r=12:d=4";
const tone = "sine=frequency=650:sample_rate=16000:duration=4";
async function clip(name: string, video: string, audio?: string) {
  const file = name + ".mp4";
  await execute(
    "ffmpeg",
    [
      "-nostdin",
      "-hide_banner",
      "-v",
      "error",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-f",
      "lavfi",
      "-i",
      video,
      ...(audio ? ["-f", "lavfi", "-i", audio, "-c:a", "aac"] : []),
      "-c:v",
      "mpeg4",
      "-threads",
      "1",
      join(storage, file),
    ],
    { timeout: 15000 }
  );
  return "/uploads/" + file;
}
beforeAll(async () => {
  storage = await mkdtemp(join(tmpdir(), "audit-sample-"));
  vi.stubEnv("LOCAL_STORAGE_DIR", storage);
  vi.stubEnv("LOCAL_STORAGE_URL_PREFIX", "/uploads");
  ({ auditSeriesVideo: audit, inspectLocalVideo: inspect } =
    await import("@/services/creation-video-audit"));
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(storage, { recursive: true, force: true });
});
it("真实动图音轨与画幅正确，容许模型上取整的时长档位", async () => {
  const result = await audit(await clip("motion", moving, tone), {
    ...expected,
    targetSeconds: 3,
  });
  expect(result).toMatchObject({ hasAudio: true, issues: [], warnings: [] });
  expect(result.duration).toBeCloseTo(4, 1);
});
it("全片黑屏、存在音轨但无声和横竖屏错误均可定位", async () => {
  const url = await clip(
    "black",
    "color=c=black:s=192x108:r=12:d=4",
    "anullsrc=r=16000:cl=mono:d=4"
  );
  const result = await audit(url, expected);
  expect(result.hasAudio).toBe(true);
  expect(result.issues.join(" ")).toMatch(/黑屏/);
  expect(result.issues.join(" ")).toMatch(/静音|无声/);
  expect(result.issues.join(" ")).toMatch(/画幅/);
});
it("无对白时允许无音轨，长静帧提示单独复核", async () => {
  const url = await clip("still", "color=c=blue:s=108x192:r=12:d=4");
  const silent = await audit(url, { ...expected, dialogue: false });
  expect(silent.hasAudio).toBe(false);
  expect(silent.issues).toEqual([]);
  expect(silent.warnings.join(" ")).toMatch(/静帧/);
  expect((await audit(url, expected)).issues.join(" ")).toMatch(/音轨/);
});
it("无法探测的损坏视频不能误判为通过", async () => {
  await writeFile(join(storage, "broken.mp4"), "invalid video");
  expect(
    (await audit("/uploads/broken.mp4", expected)).issues.join(" ")
  ).toMatch(/解码|损坏/);
});
it("只接受本应用存储中的对象，拒绝外部地址和越界路径", async () => {
  await expect(
    audit("https://example.org/sample.mp4", expected)
  ).rejects.toThrow();
  await expect(audit("/uploads/%2e%2e/other.mp4", expected)).rejects.toThrow();
});

it("本机审核只接受绝对的普通文件，拒绝外部地址和目录", async () => {
  for (const file of ["https://example.invalid/movie", "pipe:0", storage]) {
    await expect(inspect(file, expected)).rejects.toThrow(/本地/);
  }
});

it("目标六秒实得十秒，按实际时轴保留每段黑场、静帧和低声区间", async () => {
  await clip(
    "intervals",
    "testsrc2=s=108x192:r=12:d=10,drawbox=w=iw:h=ih:color=black:t=fill:enable='between(t,1,2)+between(t,6,9)'",
    "sine=frequency=650:sample_rate=16000:duration=10,volume=enable='between(t,2,3)+between(t,6,8)':volume=0"
  );
  const result = await inspect(join(storage, "intervals.mp4"), {
    ...expected,
    targetSeconds: 6,
    dialogueWindows: [{ startMs: 6500, endMs: 7500 }],
  });
  expect(result.metrics).toMatchObject({
    frameRate: 12,
    sampleRate: 16000,
    channels: 1,
    width: 108,
    height: 192,
    subtitleTracks: 0,
    dialogueCheck: "unverified",
    visualCheck: "not_run",
  });
  expect(result.metrics.integratedLufs).toBeLessThan(-10);
  expect(result.metrics.truePeakDbtp).toBeGreaterThan(-30);
  expect(result.metrics.silenceIntervals).toHaveLength(2);
  expect(result.findings).toContainEqual(
    expect.objectContaining({
      code: "DURATION_LONG",
      severity: "P2",
      startMs: 6000,
      endMs: 10000,
    })
  );
  expect(result.findings).toContainEqual(
    expect.objectContaining({
      code: "DIALOGUE_WINDOW_SILENT",
      startMs: 6500,
      endMs: 7500,
    })
  );
  for (const code of ["BLACK", "FREEZE"]) {
    const ranges = result.findings.filter((f) => f.code === code);
    expect(ranges).toHaveLength(2);
    expect(ranges.map((f) => f.startMs)).toEqual([1000, 6000]);
  }
  expect(JSON.parse(JSON.stringify(result))).toEqual(result);
});

it("音轨存在不证明台词正确，保留低响度提醒和可追踪的视觉回调结果", async () => {
  const url = await clip("quiet", moving, tone + ",volume=0.15");
  const result = await audit(url, {
    ...expected,
    reviewFrames: async () => ["中间出现角色卡拼版"],
  });
  expect(result.metrics.dialogueCheck).toBe("unverified");
  expect(result.metrics.visualCheck).toBe("sampled");
  expect(result.findings.map((f) => f.code)).toEqual(
    expect.arrayContaining(["LOW_LOUDNESS", "VISUAL_REVIEW"])
  );
  expect(result.issues).toEqual(["中间出现角色卡拼版"]);
});

it("片尾静帧与尾部静音不能超过媒体时长，无台词时不误报缺对白", async () => {
  const url = await clip(
    "tail",
    "color=c=blue:s=108x192:r=12:d=4",
    "anullsrc=r=16000:cl=mono:d=4"
  );
  const result = await audit(url, {
    ...expected,
    dialogue: false,
    targetSeconds: 7,
  });
  expect(result.metrics.dialogueCheck).toBe("not_requested");
  expect(result.metrics.silenceIntervals).toEqual([
    { startMs: 0, endMs: 4000 },
  ]);
  expect(result.findings).toContainEqual(
    expect.objectContaining({ code: "FREEZE", startMs: 0, endMs: 4000 })
  );
  expect(result.findings.some((f) => f.code === "DURATION_SHORT")).toBe(true);
  expect(result.issues).toEqual([]);
});

it("按画面切换次数核对计划镜头，少切和多切都只提醒", async () => {
  const two =
    "color=c=white:s=108x192:r=12:d=2[a];testsrc2=s=108x192:r=12:d=2[b];[a][b]concat=n=2:v=1";
  const url = await clip("cuts", two);
  const check = (plannedShots?: number) =>
    audit(url, { ...expected, dialogue: false, plannedShots });
  const codes = (r: Awaited<ReturnType<typeof check>>) =>
    r.findings.map((f) => f.code).filter((c) => c.startsWith("SHOT_"));

  const same = await check(2);
  expect(same.metrics.cutsMs).toEqual([2000]);
  expect(codes(same)).toEqual([]);

  const less = await check(3);
  expect(codes(less)).toEqual(["SHOT_MISSING"]);
  expect(less.issues).toEqual([]);
  expect(less.warnings.join()).toContain("计划 3 镜，成片约 2 镜");

  expect(codes(await check(1))).toEqual(["SHOT_EXTRA"]);
  // 没有逐镜计划时不核对，报告里也不出现这一项。
  const none = await check();
  expect(none.metrics).not.toHaveProperty("cutsMs");
  expect(codes(none)).toEqual([]);
  // 核对切镜不改变原有的静帧统计。
  const freezes = (r: typeof none) =>
    r.findings.filter((f) => f.code === "FREEZE");
  expect(freezes(same)).toEqual(freezes(none));
});

it("超过 12 秒且时长带小数的视频能正常审核", async () => {
  const url = await clip("long", "testsrc2=s=108x192:r=12:d=12.083333");
  const result = await audit(url, {
    dialogue: false,
    aspectRatio: "9:16",
  });
  expect(result.duration * 2500).not.toBe(Math.round(result.duration * 2500));
  expect(result.metrics.decodeStatus).toBe("passed");
});
