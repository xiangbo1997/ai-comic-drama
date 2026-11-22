/**
 * 从 app 目录运行：pnpm exec tsx ../docs/motion-comic/verify-media.mjs
 * 独立真实媒体烟测；只读源码，样片和报告写入新建 /tmp 目录。
 * 无数据库、模型或网络；主 agent 在其他重验证结束后串行调度。
 */
import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const execFile = promisify(execFileCallback);
const appRoot = process.cwd();
assert.equal(
  JSON.parse(await readFile(path.join(appRoot, "package.json"), "utf8")).name,
  "app",
);
// 不允许意外调用真实服务；合成下载通过下面的本地白名单处理。
globalThis.fetch = async () => {
  throw new Error("Media verification forbids network requests");
};
const { synthesizeVideoToPath } = await import(
  pathToFileURL(path.join(appRoot, "src/services/video-synthesis.ts")).href
);
const { runFFmpeg } = await import(
  pathToFileURL(
    path.join(appRoot, "src/services/video-synthesis/ffmpeg-run.ts"),
  ).href
);
const { selectSceneVisuals } = await import(
  pathToFileURL(path.join(appRoot, "src/lib/scene-visuals.ts")).href
);
const work = await mkdtemp(path.join(os.tmpdir(), "motion-comic-media-"));
const downloads = [];
const allowed = new Set();
const checks = {};
const begin = Date.now();

async function frame(file, seconds) {
  const { stdout } = await execFile(
    "ffmpeg",
    [
      "-v",
      "error",
      "-threads",
      "1",
      "-ss",
      String(seconds),
      "-i",
      file,
      "-vf",
      "scale=160:160",
      "-frames:v",
      "1",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "pipe:1",
    ],
    { encoding: "buffer", maxBuffer: 1024 * 1024, timeout: 30_000 },
  );
  assert.equal(stdout.length, 160 * 160 * 3);
  return stdout;
}
function upperDifference(left, right) {
  const size = 160 * 90 * 3;
  let sum = 0;
  for (let i = 0; i < size; i++) sum += Math.abs(left[i] - right[i]);
  return sum / size;
}
try {
  const scenes = [];
  for (let index = 0; index < 3; index++) {
    // 规则灰度纹理容易量化推拉，且不含字幕使用的洋红色。
    const ppm = path.join(work, `image-${index}.ppm`);
    const pixels = Buffer.alloc(640 * 640 * 3);
    for (let y = 0; y < 640; y++)
      for (let x = 0; x < 640; x++) {
        const value =
          (Math.floor(x / 36) + Math.floor(y / 52) + index) % 2 ? 190 : 50;
        pixels.fill(value, (y * 640 + x) * 3, (y * 640 + x) * 3 + 3);
      }
    await writeFile(
      ppm,
      Buffer.concat([Buffer.from("P6\n640 640\n255\n"), pixels]),
    );
    const png = path.join(work, `image-${index}.png`);
    await runFFmpeg(["-i", ppm, "-frames:v", "1", "-y", png]);
    allowed.add(png);
    scenes.push({
      id: `media-${index}`,
      order: index,
      duration: 2,
      imageUrl: png,
      videoUrl: `https://old-video.invalid/${index}.mp4`,
      subtitleText: "MOTION COMIC VERIFY",
      cameraMovement: index === 1 ? "pan_right" : "zoom_in",
    });
  }
  const speech = path.join(work, "voice.wav");
  await runFFmpeg([
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=660:sample_rate=48000:duration=2",
    "-c:a",
    "pcm_s16le",
    "-y",
    speech,
  ]);
  allowed.add(speech);
  scenes[1].audioUrl = speech;
  const originals = scenes.map((scene) => ({ ...scene }));
  const selected = selectSceneVisuals(scenes, "motion");
  assert.deepEqual(scenes, originals, "selection mutated saved scene assets");
  assert(selected.every((scene) => scene.videoUrl == null));
  const output = path.join(work, "motion-comic.mp4");
  await synthesizeVideoToPath(
    selected,
    {
      format: "mp4",
      quality: "480p",
      aspectRatio: "1:1",
      includeSubtitles: true,
      includeAudio: true,
      subtitleStyle: {
        fontSize: 90,
        fontColor: "#FF00FF",
        outlineColor: "#000000",
        outlineWidth: 2,
        position: "bottom",
        bold: true,
        backgroundBox: false,
        animation: "none",
      },
      sceneEffects: [
        {
          sceneId: "media-2",
          effect: "none",
          speed: 1,
          motion: null,
          impact: null,
        },
      ],
      transitions: [
        { type: "none", duration: 0 },
        { type: "none", duration: 0 },
      ],
      autoBgmSegments: false,
      aiDisclosure: { enabled: false },
    },
    async (file) => {
      await copyFile(file, output);
      return output;
    },
    undefined,
    async (source, name, destination) => {
      assert(allowed.has(source), `Unapproved media source: ${source}`);
      downloads.push(source);
      const target = path.join(destination, name);
      await copyFile(source, target);
      return target;
    },
  );
  const { stdout: metadata } = await execFile(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,width,height,nb_frames",
      "-of",
      "json",
      output,
    ],
    { timeout: 30_000 },
  );
  const probe = JSON.parse(metadata);
  const duration = Number(probe.format.duration);
  assert(
    duration >= 6.35 && duration <= 6.75,
    `Expected reconciled 6.5s, got ${duration}`,
  );
  const video = probe.streams.find((stream) => stream.codec_type === "video");
  assert(video && video.width === 480 && video.height === 480);
  assert(Number(video.nb_frames) >= 190);
  assert(probe.streams.some((stream) => stream.codec_type === "audio"));
  await execFile(
    "ffmpeg",
    ["-v", "error", "-threads", "1", "-i", output, "-f", "null", "-"],
    { timeout: 60_000 },
  );
  const early = await frame(output, 0.3);
  const later = await frame(output, 1.6);
  const motionDifference = upperDifference(early, later);
  assert(
    motionDifference > 2,
    `Image motion not observable: ${motionDifference}`,
  );
  const stillDifference = upperDifference(
    await frame(output, 4.8),
    await frame(output, 6.1),
  );
  assert(
    stillDifference < 1.5,
    `Explicit motion=null moved: ${stillDifference}`,
  );
  let subtitlePixels = 0;
  for (let i = 160 * 100 * 3; i < early.length; i += 3) {
    if (early[i] > 120 && early[i + 2] > 120 && early[i + 1] < 100)
      subtitlePixels++;
  }
  assert(
    subtitlePixels > 8,
    `Burned subtitle color not found: ${subtitlePixels}`,
  );
  assert(downloads.every((source) => !source.includes("old-video.invalid")));
  assert(
    originals.every((scene) =>
      scene.videoUrl.startsWith("https://old-video.invalid/"),
    ),
  );
  Object.assign(checks, {
    sourceAssetsPreserved: true,
    oldVideoDownloads: 0,
    imageCount: 3,
    decodesCompletely: true,
    duration,
    audioStream: true,
    subtitlesBurned: true,
    subtitlePixels,
    motionDifference,
    explicitStillDifference: stillDifference,
    width: video.width,
    height: video.height,
    frames: Number(video.nb_frames),
  });
  await writeFile(
    path.join(work, "result.json"),
    JSON.stringify(
      {
        passed: true,
        output,
        elapsedSeconds: (Date.now() - begin) / 1000,
        checks,
        boundary:
          "Real local media only; no AI image quality or arbitrary-length dialogue guarantee",
      },
      null,
      2,
    ) + "\n",
  );
  console.log(
    JSON.stringify({
      passed: true,
      report: path.join(work, "result.json"),
      output,
      checks,
    }),
  );
} catch (error) {
  await writeFile(
    path.join(work, "result.json"),
    JSON.stringify(
      {
        passed: false,
        error: String(error),
        elapsedSeconds: (Date.now() - begin) / 1000,
        checks,
      },
      null,
      2,
    ) + "\n",
  );
  console.error(`Media verification failed; evidence retained at ${work}`);
  throw error;
}
