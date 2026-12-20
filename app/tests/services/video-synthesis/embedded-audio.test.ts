import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { synthesizeVideoToPath } from "@/services/video-synthesis";
import { hasEmbeddedAudio } from "@/services/video-synthesis/embedded-audio";

const execute = promisify(execFile);
let dir: string;
const sources: string[] = [];
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "embedded-dialogue-"));
  for (const frequency of [440, 0, 880, 110, 660]) {
    const file = path.join(dir, `${frequency}.mp4`);
    const args = [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=blue:s=96x96:r=25:d=1.2",
    ];
    if (frequency)
      args.push(
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${frequency}:duration=1.2`
      );
    args.push(
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-y",
      file
    );
    await execute("ffmpeg", args);
    sources.push(file);
  }
  const logo = path.join(dir, "logo.png");
  await execute("ffmpeg", [
    "-v",
    "error",
    "-i",
    sources[0],
    "-frames:v",
    "1",
    "-threads",
    "1",
    "-y",
    logo,
  ]);
  sources.push(logo);
}, 30_000);
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function exportScenes(indices: number[], extra = {}, voice = false) {
  const target = path.join(dir, `result-${Math.random()}.mp4`);
  await synthesizeVideoToPath(
    indices.map((index, order) => ({
      id: `s${order}`,
      order,
      duration: 1.2,
      videoUrl: sources[index],
      ...(voice ? { audioUrl: sources[4] } : {}),
    })),
    {
      format: "mp4",
      quality: "480p",
      clipQuality: "480p",
      aspectRatio: "1:1",
      includeAudio: true,
      includeSubtitles: false,
      aiDisclosure: { enabled: false },
      ...extra,
    },
    async (file) => {
      await copyFile(file, target);
    },
    undefined,
    async (source, name, destination) => {
      const fixture =
        source === "https://fixture.invalid/bgm.mp4" ? sources[3] : source;
      if (!sources.includes(fixture)) throw new Error("Unapproved fixture");
      const local = path.join(destination, name);
      await copyFile(fixture, local);
      return local;
    }
  );
  return target;
}
async function spectrum(file: string, start: number) {
  const { stdout } = await execute(
    "ffmpeg",
    [
      "-v",
      "error",
      "-ss",
      String(start),
      "-i",
      file,
      "-t",
      "0.25",
      "-vn",
      "-ac",
      "1",
      "-ar",
      "8000",
      "-f",
      "f32le",
      "pipe:1",
    ],
    { encoding: "buffer" }
  );
  const samples = Array.from({ length: stdout.length / 4 }, (_, i) =>
    stdout.readFloatLE(i * 4)
  );
  const power = (frequency: number) => {
    let real = 0,
      imaginary = 0;
    samples.forEach((value, i) => {
      const angle = (2 * Math.PI * frequency * i) / 8000;
      real += value * Math.cos(angle);
      imaginary += value * Math.sin(angle);
    });
    return (real * real + imaginary * imaginary) / samples.length ** 2;
  };
  return { power, peak: Math.max(...samples.map(Math.abs)) };
}
async function audioStreams(file: string) {
  const { stdout } = await execute("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "a",
    "-show_entries",
    "stream=index",
    "-of",
    "json",
    file,
  ]);
  return JSON.parse(stdout).streams as unknown[];
}
describe("实际FFmpeg导出保留原片对白（合成信号，不是主观听审）", () => {
  it("多片转场与无声镜头混排时保留两端原声，静音镜头保持静音", async () => {
    const file = await exportScenes([0, 1, 2]);
    expect(await audioStreams(file)).toHaveLength(1);
    const first = await spectrum(file, 0.2),
      last = await spectrum(file, 2.6);
    expect(first.power(440)).toBeGreaterThan(first.power(880) * 20);
    expect(last.power(880)).toBeGreaterThan(last.power(440) * 20);
    expect((await spectrum(file, 1.5)).peak).toBeLessThan(0.001);
  }, 30_000);
  it("混背景音乐后原片对白仍在，不被BGM替换", async () => {
    const file = await exportScenes([0, 2], {
      backgroundMusic: {
        enabled: true,
        url: "https://fixture.invalid/bgm.mp4",
        volume: 0.2,
        ducking: true,
        fadeIn: 0,
        fadeOut: 0,
      },
    });
    const first = await spectrum(file, 0.2),
      last = await spectrum(file, 1.5);
    expect(first.power(440)).toBeGreaterThan(first.power(110) * 2);
    expect(last.power(880)).toBeGreaterThan(last.power(110) * 2);
    expect(first.power(110)).toBeGreaterThan(0.0000001);
  }, 30_000);
  it("显式关闭音频后单镜头导出也不泄漏原声", async () => {
    expect(
      await audioStreams(await exportScenes([0], { includeAudio: false }))
    ).toHaveLength(0);
  }, 30_000);
  it("替换配音存在时保留替换配音，避免同时播放原对白", async () => {
    const signal = await spectrum(await exportScenes([0], {}, true), 0.2);
    expect(signal.power(660)).toBeGreaterThan(signal.power(440) * 20);
  }, 30_000);
  it("加水印的合成分支同样保留原声", async () => {
    const signal = await spectrum(
      await exportScenes([0, 2], {
        watermark: {
          enabled: true,
          imageUrl: sources[5],
          position: "tr",
          opacity: 0.8,
          scale: 0.1,
        },
      }),
      1.5
    );
    expect(signal.power(880)).toBeGreaterThan(signal.power(440) * 20);
  }, 30_000);
  it("关闭xfade的混合静音序列仍按原时间轴保留声音", async () => {
    vi.stubEnv("ENABLE_VIDEO_XFADE", "0");
    const file = await exportScenes([0, 1, 2]);
    expect((await spectrum(file, 2.7)).power(880)).toBeGreaterThan(0.0001);
    expect((await spectrum(file, 1.5)).peak).toBeLessThan(0.001);
  }, 30_000);
  it("音轨未知的探测失败不能伪装为静音", async () => {
    expect(await hasEmbeddedAudio(sources[0])).toBe(true);
    expect(await hasEmbeddedAudio(sources[1])).toBe(false);
    await expect(
      hasEmbeddedAudio(path.join(dir, "missing.mp4"))
    ).rejects.toThrow();
  });
  it("长转场后的声音与画面同长，末镜无声也保留完整静音尾部", async () => {
    const file = await exportScenes([0, 2, 1], {
      transitions: [
        { type: "fade", duration: 0.3 },
        { type: "fade", duration: 0.3 },
      ],
    });
    const { stdout } = await execute("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "stream=codec_type,duration",
      "-of",
      "json",
      file,
    ]);
    const streams = JSON.parse(stdout).streams as {
      codec_type: string;
      duration: string;
    }[];
    const duration = (type: string) =>
      Number(streams.find((s) => s.codec_type === type)?.duration);
    expect(Math.abs(duration("audio") - duration("video"))).toBeLessThan(0.08);
    expect(duration("video")).toBeGreaterThan(2.9);
    expect(duration("video")).toBeLessThan(3.2);
    expect((await spectrum(file, 1.3)).power(880)).toBeGreaterThan(0.0001);
    expect((await spectrum(file, 2.5)).peak).toBeLessThan(0.001);
  }, 30_000);
  it("无音轨的视频变速后仍可与原声片混排", async () => {
    const file = await exportScenes([0, 1, 2], {
      sceneEffects: [{ sceneId: "s1", speed: 2 }],
    });
    expect((await spectrum(file, 2.1)).power(880)).toBeGreaterThan(0.0001);
    expect((await spectrum(file, 1.4)).peak).toBeLessThan(0.001);
  }, 30_000);
});

it("1080 竖版导出保留实测视频源分辨率与放大标识", async () => {
  const result = await exportScenes([0], {
    quality: "1080p",
    clipQuality: "720p",
    aspectRatio: "9:16",
  });
  const { stdout } = await execute("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height,sample_aspect_ratio:format_tags=comment",
    "-of",
    "json",
    result,
  ]);
  const data = JSON.parse(stdout);
  expect(data.streams[0]).toMatchObject({
    width: 1080,
    height: 1920,
    sample_aspect_ratio: "1:1",
  });
  expect(data.format.tags.comment).toContain("96x96");
  expect(data.format.tags.comment).toContain("720x1280");
  expect(data.format.tags.comment).toContain("Lanczos");
  expect(data.format.tags.comment).toContain("非原生");
}, 30_000);
