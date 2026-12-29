import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { synthesizeVideoToPath } from "@/services/video-synthesis";
import { verifyEncodedExport } from "@/services/export-verification";
const execute = promisify(execFile);
it("无底图、关闭对白字幕与普通水印，真实导演导出仍含可见标识和可读 AIGC 元数据", async () => {
  const dir = await mkdtemp(join(tmpdir(), "film-test-"));
  try {
    const source = join(dir, "source.mp4");
    await execute("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=480x480:r=24:d=4",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-pix_fmt",
      "yuv420p",
      source,
    ]);
    await synthesizeVideoToPath(
      [{ id: "s", order: 1, duration: 4, videoUrl: source }],
      {
        format: "mp4",
        quality: "480p",
        aspectRatio: "1:1",
        includeAudio: false,
        includeSubtitles: false,
        aiDisclosure: { enabled: false },
        directorOpening: {
          title: "我的剧名",
          licenseNo: "批字01",
          programNo: "节目2",
        },
      },
      async (file) => {
        const checked = await verifyEncodedExport(file, {
          width: 480,
          height: 480,
          requireAudio: false,
          directorOpening: true,
        });
        expect(checked.checks).toContainEqual(
          expect.objectContaining({ key: "director_opening", status: "passed" })
        );
        async function textRows(at: string) {
          const { stdout } = await execute(
            "ffmpeg",
            [
              "-v",
              "error",
              "-ss",
              at,
              "-threads",
              "1",
              "-i",
              file,
              "-frames:v",
              "1",
              "-pix_fmt",
              "gray",
              "-f",
              "rawvideo",
              "pipe:1",
            ],
            { encoding: "buffer" }
          );
          return Array.from({ length: 480 }, (_, y) =>
            stdout.subarray(y * 480, (y + 1) * 480).some((p) => p > 220)
          );
        }
        const during = await textRows("2.1");
        expect(
          during.slice(0, 64).filter(Boolean).length
        ).toBeGreaterThanOrEqual(24);
        expect(
          during.slice(64, 180).filter(Boolean).length
        ).toBeGreaterThanOrEqual(22);
        expect((await textRows("3.5")).filter(Boolean)).toHaveLength(0);
      },
      undefined,
      async (src, name, dest) => {
        const to = join(dest, name);
        await copyFile(src, to);
        return to;
      }
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);
