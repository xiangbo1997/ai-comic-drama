import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import {
  readVideoEditWorkspace,
  updateVideoEditTimeline,
} from "@/services/video-edit";
import { synthesizeVideoToPath } from "@/services/video-synthesis";

const execute = promisify(execFile);

afterAll(() => prisma.$disconnect());

it("persists a dialogue offset and rejects one that exceeds the pinned audio window", async () => {
  const directory = await mkdtemp(join(tmpdir(), "video-edit-speech-"));
  const video = join(directory, "clip.mp4");
  const audio = join(directory, "clip.mp3");
  await execute("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=320x240:r=30:d=3",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    video,
  ]);
  await execute("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=600:duration=1",
    "-c:a",
    "libmp3lame",
    audio,
  ]);
  const videoBytes = await readFile(video);
  const audioBytes = await readFile(audio);
  const server = createServer((request, response) => {
    if (request.url === "/clip.mp4") {
      response.setHeader("Content-Type", "video/mp4");
      response.end(videoBytes);
    } else {
      response.setHeader("Content-Type", "audio/mpeg");
      response.end(audioBytes);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const bound = server.address();
  if (!bound || typeof bound === "string")
    throw new Error("Missing fixture port");
  const base = "http://127.0.0.1:" + bound.port;
  const previous = process.env.INTERNAL_API_ALLOWLIST;
  process.env.INTERNAL_API_ALLOWLIST = base;
  try {
    const owner = await prisma.user.create({
      data: { email: "video-edit-speech-" + Date.now() + "@example.test" },
    });
    const project = await prisma.project.create({
      data: { title: "对白起点", userId: owner.id, aspectRatio: "9:16" },
    });
    const scene = await prisma.scene.create({
      data: {
        order: 1,
        projectId: project.id,
        description: "空画面",
        duration: 3,
        dialogue: "等一下。",
        videoUrl: base + "/clip.mp4",
        videoStatus: "COMPLETED",
        audioUrl: base + "/clip.mp3",
        audioStatus: "COMPLETED",
      },
    });
    const adopted = await updateVideoEditTimeline(owner.id, project.id, {
      action: "adopt",
      sceneId: scene.id,
      videoUrl: scene.videoUrl!,
    });
    const edit = {
      action: "edit" as const,
      sceneId: scene.id,
      expectedVersion: adopted.version,
      startMs: 0,
      endMs: 3_000,
      speed: 1,
      speechStartMs: 650,
    };
    await expect(
      updateVideoEditTimeline(owner.id, project.id, {
        ...edit,
        speechStartMs: 2_500,
      })
    ).rejects.toMatchObject({ status: 422 });
    const saved = await updateVideoEditTimeline(owner.id, project.id, edit);
    const refreshed = await readVideoEditWorkspace(owner.id, project.id);
    expect(refreshed.timeline).toEqual(saved);
    const [clip] = refreshed.timeline.clips;
    expect(clip.speechStartMs).toBe(650);
    // 编码后的无声区和字幕区须一起从 650 毫秒开始。
    await synthesizeVideoToPath(
      [
        {
          id: scene.id,
          order: 1,
          duration: 3,
          videoUrl: clip.videoUrl,
          audioUrl: clip.audioUrl,
          dialogue: clip.dialogue,
          speechStartSec: (clip.speechStartMs ?? 0) / 1_000,
        },
      ],
      {
        format: "mp4",
        quality: "480p",
        aspectRatio: "9:16",
        includeSubtitles: true,
        includeAudio: true,
        aiDisclosure: { enabled: false },
        autoBgmSegments: false,
      },
      async (path) => {
        const { stderr } = await execute("ffmpeg", [
          "-hide_banner",
          "-i",
          path,
          "-af",
          "silencedetect=noise=-35dB:d=0.1",
          "-f",
          "null",
          "-",
        ]);
        const onset = Number(/silence_end: ([\d.]+)/.exec(stderr)?.[1]);
        expect(onset).toBeGreaterThan(0.58);
        expect(onset).toBeLessThan(0.82);
        const luminance = async (time: string) => {
          const { stdout } = await execute(
            "ffmpeg",
            [
              "-v",
              "error",
              "-ss",
              time,
              "-i",
              path,
              "-frames:v",
              "1",
              "-vf",
              "format=gray",
              "-f",
              "rawvideo",
              "-",
            ],
            { encoding: "buffer", maxBuffer: 1024 * 1024 }
          );
          return stdout.some((value) => value > 100);
        };
        expect(await luminance("0.22")).toBe(false);
        expect(await luminance("0.96")).toBe(true);
      }
    );
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (previous === undefined) delete process.env.INTERNAL_API_ALLOWLIST;
    else process.env.INTERNAL_API_ALLOWLIST = previous;
    await rm(directory, { recursive: true, force: true });
  }
}, 90_000);
