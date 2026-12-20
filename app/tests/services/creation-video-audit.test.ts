import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

let storage: string;
let audit: typeof import("@/services/creation-video-audit").auditSeriesVideo;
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
  ({ auditSeriesVideo: audit } =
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
