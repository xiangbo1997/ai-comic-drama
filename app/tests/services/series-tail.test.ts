import { execFile } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { stableHash } from "@/lib/stable-hash";

const { findMany, download } = vi.hoisted(() => ({
  findMany: vi.fn(),
  download: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: { scene: { findMany } } }));
vi.mock("@/lib/url-guard", () => ({ safeDownload: download }));

const key = "owner/show/videos/previous.mp4";
const previous = {
  id: "b",
  order: 5,
  locationKey: "客厅",
  videoStatus: "COMPLETED",
  videoUrl: "/uploads/" + key,
};
const current = {
  id: "c",
  order: 5,
  locationKey: "客厅",
  videoStatus: "PENDING",
  videoUrl: null,
};
const earlier = { ...previous, id: "a", order: 1 };
let folder: string;
let seriesTailFrame: typeof import("@/services/assistant-execution/series-tail").seriesTailFrame;
let storage: typeof import("@/services/storage");
const start = () => seriesTailFrame("owner", "show", "c");

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "test-series-tail-"));
  vi.stubEnv("LOCAL_STORAGE_DIR", folder);
  vi.stubEnv("LOCAL_STORAGE_URL_PREFIX", "/uploads");
  vi.stubEnv("R2_PUBLIC_URL", "https://owned.test");
  storage = await import("@/services/storage");
  ({ seriesTailFrame } =
    await import("@/services/assistant-execution/series-tail"));
  await mkdir(join(folder, "owner/show/videos"), { recursive: true });
  // 前十九帧为红，只有最后一帧为蓝。结束前半秒就停止解码会取到红帧。
  await promisify(execFile)(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=96x64:r=10:d=2",
      "-vf",
      "drawbox=color=blue:t=fill:enable='eq(n,19)'",
      "-c:v",
      "mpeg4",
      "-threads",
      "1",
      join(folder, key),
    ],
    { timeout: 10000 }
  );
});
beforeEach(() => {
  vi.restoreAllMocks();
  download.mockReset();
  findMany.mockReset().mockResolvedValue([earlier, previous, current]);
});
afterAll(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

it("同序号按 id 选紧邻前镜，输出真实最后一帧 JPEG，未改动可再次核验", async () => {
  const tail = await start();
  expect(findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { projectId: "show", project: { userId: "owner" } },
      orderBy: [{ order: "asc" }, { id: "asc" }],
    })
  );
  expect(tail).toMatchObject({
    previousId: "b",
    videoHash: stableHash(previous.videoUrl),
  });
  expect(tail.image).toMatch(/^data:image\/jpeg;base64,/);
  const photo = sharp(Buffer.from(tail.image.split(",")[1], "base64"));
  expect((await photo.metadata()).format).toBe("jpeg");
  const { channels } = await photo.stats();
  expect(channels[2].mean).toBeGreaterThan(220);
  expect(channels[0].mean).toBeLessThan(25);
  await tail.verify();
  expect(download).not.toHaveBeenCalled();
});

it("无权、首镜、镜头缺失、相邻场景未知或不同、相邻视频未完成时，禁止回溯更早镜头或访问文件", async () => {
  const local = vi.spyOn(storage, "storageLocalPath");
  for (const scenes of [
    [],
    [current],
    [previous],
    [earlier, { ...previous, locationKey: "房间" }, current],
    [earlier, { ...previous, videoUrl: null }, current],
    [earlier, { ...previous, videoStatus: "FAILED" }, current],
    ...[null, "  ", "地点待核对"].map((locationKey) => [
      { ...previous, locationKey },
      { ...current, locationKey },
    ]),
  ]) {
    findMany.mockResolvedValueOnce(scenes);
    await expect(start()).rejects.toThrow();
  }
  expect(local).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});
it("下载前拒绝非本应用、跨用户、跨项目、非视频与越界存储地址", async () => {
  const local = vi.spyOn(storage, "storageLocalPath");
  for (const videoUrl of [
    "https://other.test/" + key,
    "https://owned.test/another/show/videos/test.mp4",
    "/uploads/owner/show2/videos/test.mp4",
    "/uploads/owner/show/images/test.mp4",
    "/uploads/owner/show/videos/%2e%2e/test.mp4",
    "/uploads/owner/show/videos/fake.m3u8",
  ]) {
    findMany.mockResolvedValueOnce([{ ...previous, videoUrl }, current]);
    await expect(start()).rejects.toThrow();
  }
  expect(local).not.toHaveBeenCalled();
  expect(download).not.toHaveBeenCalled();
});
it("拒绝本地跨项目软链接和伪装成 MP4 的文本", async () => {
  const videos = join(folder, "owner/show/videos");
  await symlink(join(folder, key), join(videos, "link.mp4"));
  await writeFile(join(videos, "bad.mp4"), "#EXTM3U\n");
  for (const name of ["link.mp4", "bad.mp4"]) {
    findMany.mockResolvedValue([
      { ...previous, videoUrl: "/uploads/owner/show/videos/" + name },
      current,
    ]);
    await expect(start()).rejects.toThrow();
  }
});
it("对象存储下载有上限，视频在解码期间变化不能返回旧帧", async () => {
  const videoUrl = "https://owned.test/" + key;
  findMany.mockResolvedValueOnce([{ ...previous, videoUrl }, current]);
  download.mockResolvedValueOnce({ buffer: await readFile(join(folder, key)) });
  await expect(start()).rejects.toThrow(/变化|更新/);
  expect(download).toHaveBeenCalledWith(
    videoUrl,
    expect.objectContaining({ maxBytes: 128 * 1024 * 1024 })
  );
});
it("提交前重新核对权限、插镜、前镜素材、当前镜头顺序和地点", async () => {
  const tail = await start();
  for (const rows of [
    [],
    [previous, { ...earlier, id: "bb", order: 5 }, current],
    [{ ...previous, videoUrl: "/uploads/owner/show/videos/new.mp4" }, current],
    [{ ...previous, videoStatus: "PROCESSING" }, current],
    [{ ...previous, order: 4 }, current],
    [previous, { ...current, order: 8 }],
    [
      { ...previous, locationKey: "楼道" },
      { ...current, locationKey: "楼道" },
    ],
  ]) {
    findMany.mockResolvedValueOnce(rows);
    await expect(tail.verify()).rejects.toThrow();
  }
});
it("音轨比画面多两秒时保留视频流最后一帧", async () => {
  const name = "owner/show/videos/audio-long.mp4";
  await promisify(execFile)(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-i",
      join(folder, key),
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=16000:cl=mono:d=4",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      join(folder, name),
    ],
    { timeout: 10000 }
  );
  findMany.mockResolvedValue([
    { ...previous, videoUrl: "/uploads/" + name },
    current,
  ]);
  const { image } = await start();
  const { channels } = await sharp(
    Buffer.from(image.split(",")[1], "base64")
  ).stats();
  expect(channels[2].mean).toBeGreaterThan(220);
});
it("下载失败不暴露原始签名或存储路径", async () => {
  const videoUrl = "https://owned.test/" + key + "?signed=test-only";
  findMany.mockResolvedValue([{ ...previous, videoUrl }, current]);
  download.mockRejectedValueOnce(new Error("读取失败 " + videoUrl));
  await expect(start()).rejects.toThrow(/^无法读取上一镜成片/);
});
