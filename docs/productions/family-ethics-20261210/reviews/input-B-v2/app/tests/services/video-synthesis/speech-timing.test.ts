import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { synthesizeVideoToPath } from "@/services/video-synthesis";
import { runFFmpeg } from "@/services/video-synthesis/ffmpeg-run";
import { getMediaDuration } from "@/services/video-synthesis/media-ops";

vi.mock("@/services/video-synthesis/ffmpeg-run", () => ({
  runFFmpeg: vi.fn().mockResolvedValue(undefined),
  downloadFile: vi.fn(async (_url, filename, dir) => {
    const file = path.join(dir, filename);
    await writeFile(file, "mock media");
    return file;
  }),
  absolutizeUrl: vi.fn((url) => url),
}));
vi.mock("@/services/video-synthesis/media-ops", () => ({
  getMediaDuration: vi.fn().mockResolvedValue(1),
}));
const options = {
  format: "mp4" as const,
  quality: "720p" as const,
  aspectRatio: "9:16" as const,
  includeAudio: true,
  includeSubtitles: true,
  aiDisclosure: { enabled: false },
};
const scene = {
  id: "s1",
  order: 0,
  duration: 3,
  audioUrl: "speech.mp3",
  dialogue: "别急，开饭了。",
  subtitleText: "别急，开饭了。",
  speechStartSec: 0.75,
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getMediaDuration).mockImplementation(async (file) =>
    file.includes("audio_") ? 1 : 3
  );
});
describe("短视频口播和字幕共享时点", () => {
  it("显式转场重叠后，后一镜的字幕与配音共用提前后的起点", async () => {
    const ass = await synthesizeVideoToPath(
      [0, 1].map((i) => ({
        ...scene,
        id: `s${i}`,
        order: i,
        speechStartSec: undefined,
      })),
      { ...options, transitions: [{ type: "fade", duration: 0.5 }] },
      async (file) =>
        readFile(path.join(path.dirname(file), "subtitles.ass"), "utf8")
    );
    expect(ass).toContain("Dialogue: 0,0:00:02.50,");
    expect(
      vi
        .mocked(runFFmpeg)
        .mock.calls.flatMap(([args]) => args)
        .join(" ")
    ).toContain("adelay=2500|2500");
  });
  it("对白在0.75秒开始，字幕也延后且保持镜末边界", async () => {
    const ass = await synthesizeVideoToPath([scene], options, async (file) =>
      readFile(path.join(path.dirname(file), "subtitles.ass"), "utf8")
    );
    const commands = vi
      .mocked(runFFmpeg)
      .mock.calls.map(([args]) => args.join(" "))
      .join("\n");
    expect(commands).toContain("adelay=750|750");
    expect(ass).toContain("Dialogue: 0,0:00:00.75,");
    expect(ass).toContain("0:00:03.00,");
  });
  it("延后后口播超出镜头时拒绝导出，不截断台词", async () => {
    vi.mocked(getMediaDuration).mockResolvedValue(2.5);
    const consume = vi.fn();
    await expect(
      synthesizeVideoToPath([scene], options, consume)
    ).rejects.toThrow(/配音.*超出/);
    expect(consume).not.toHaveBeenCalled();
  });
  it("普通短剧镜头的实测配音超过源视频也拒绝交付", async () => {
    vi.mocked(getMediaDuration).mockImplementation(async (file) =>
      file.includes("audio_") ? 4 : 3
    );
    const consume = vi.fn();
    await expect(
      synthesizeVideoToPath(
        [{ ...scene, videoUrl: "scene.mp4", speechStartSec: undefined }],
        options,
        consume
      )
    ).rejects.toThrow(/配音.*超出/);
    expect(consume).not.toHaveBeenCalled();
  });

  it("新时点的口播测长失败不能伪装验收成功", async () => {
    vi.mocked(getMediaDuration).mockRejectedValue(new Error("probe failed"));
    await expect(
      synthesizeVideoToPath([scene], options, vi.fn())
    ).rejects.toThrow(/配音.*时长/);
  });
  it("旧场景无时点时仍从镜首播放", async () => {
    await synthesizeVideoToPath(
      [{ ...scene, speechStartSec: undefined }],
      { ...options, includeSubtitles: false },
      async () => "ok"
    );
    expect(
      vi
        .mocked(runFFmpeg)
        .mock.calls.flatMap(([args]) => args)
        .join(" ")
    ).toContain("adelay=0|0");
  });
});
