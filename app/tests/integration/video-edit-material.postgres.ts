import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { VIDEO_EDIT_TRIM_REQUIRED } from "@/lib/video-edit";
import { prisma } from "@/lib/prisma";
import {
  readVideoEditWorkspace,
  updateVideoEditTimeline,
} from "@/services/video-edit";
import { recognizeVideoEditSubtitles } from "@/services/video-edit-subtitles";

const config = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/lib/ai-config", () => ({
  getUserLLMConfig: async () => config.value,
}));

const execute = promisify(execFile);
let directory = "";
let base = "";
let heard: { status: number; body: string } = { status: 200, body: "{}" };
let calls = 0;
let beforeReply: (() => Promise<void>) | undefined;
const files = new Map<string, Buffer>();
const previous = process.env.INTERNAL_API_ALLOWLIST;
const server = createServer(async (request, response) => {
  if (request.url === "/v1/audio/transcriptions") {
    calls++;
    request.resume();
    await beforeReply?.();
    response.statusCode = heard.status;
    response.end(heard.body);
    return;
  }
  const file = files.get(request.url ?? "");
  if (!file) response.statusCode = 404;
  response.setHeader("Content-Type", "video/mp4");
  response.end(file);
});

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "video-edit-material-"));
  for (const [name, seconds] of [
    ["long", 3],
    ["short", 1],
  ] as const) {
    const file = join(directory, `${name}.mp4`);
    await execute("ffmpeg", [
      ...["-v", "error", "-f", "lavfi", "-i"],
      `color=c=black:s=160x120:r=10:d=${seconds}`,
      ...["-f", "lavfi", "-i", `sine=frequency=600:duration=${seconds}`],
      ...["-c:v", "libx264", "-c:a", "aac", "-threads", "1", file],
    ]);
    files.set(`/${name}.mp4`, await readFile(file));
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("Missing port");
  base = `http://127.0.0.1:${bound.port}`;
  process.env.INTERNAL_API_ALLOWLIST = base;
  config.value = { baseUrl: `${base}/v1`, apiKey: "test", model: "test" };
});

afterAll(async () => {
  if (previous === undefined) delete process.env.INTERNAL_API_ALLOWLIST;
  else process.env.INTERNAL_API_ALLOWLIST = previous;
  await new Promise((resolve) => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
  await prisma.$disconnect();
});

async function setup(name: string) {
  const owner = await prisma.user.create({
    data: { email: `${name}-${Date.now()}@example.test` },
  });
  const project = await prisma.project.create({
    data: { title: name, userId: owner.id, aspectRatio: "9:16" },
  });
  const scenes = await Promise.all(
    [1, 2].map((order) =>
      prisma.scene.create({
        data: {
          order,
          projectId: project.id,
          description: `镜头${order}`,
          duration: 3,
          dialogue: "原台词",
          videoUrl: `${base}/long.mp4`,
          videoStatus: "COMPLETED",
        },
      })
    )
  );
  return { owner, project, scenes };
}

it("replaces with a shorter version only after confirmation and leaves copies alone", async () => {
  const {
    owner,
    project,
    scenes: [scene],
  } = await setup("replace");
  const added = await updateVideoEditTimeline(owner.id, project.id, {
    action: "adopt",
    sceneId: scene.id,
    videoUrl: scene.videoUrl!,
  });
  const trimmed = await updateVideoEditTimeline(owner.id, project.id, {
    action: "edit",
    sceneId: scene.id,
    startMs: 500,
    endMs: 2_500,
    speed: 2,
    subtitleText: "改过的字幕",
    expectedVersion: added.version,
  });
  const copyId = crypto.randomUUID();
  const duplicate = {
    action: "duplicate" as const,
    sceneId: scene.id,
    copyId,
    expectedVersion: trimmed.version,
  };
  const copied = await updateVideoEditTimeline(owner.id, project.id, duplicate);
  // 网络重试同一次点击时不会再多出一份。
  expect(
    await updateVideoEditTimeline(owner.id, project.id, duplicate)
  ).toEqual({ version: copied.version, clips: copied.clips });
  expect(copied.clips.map((clip) => clip.sceneId)).toEqual([
    scene.id,
    `copy:${copyId}`,
  ]);

  const videoUrl = `${base}/short.mp4`;
  await prisma.scene.update({ where: { id: scene.id }, data: { videoUrl } });
  const replace = {
    action: "replace" as const,
    sceneId: scene.id,
    videoUrl,
    expectedVersion: copied.version,
  };
  await expect(
    updateVideoEditTimeline(owner.id, project.id, replace)
  ).rejects.toMatchObject({ status: 409, code: VIDEO_EDIT_TRIM_REQUIRED });
  const { clips } = await updateVideoEditTimeline(owner.id, project.id, {
    ...replace,
    allowTrim: true,
  });
  expect(clips[0]).toMatchObject({
    videoUrl,
    startMs: 500,
    speed: 2,
    subtitleText: "改过的字幕",
  });
  expect(clips[0].endMs).toBe(clips[0].sourceDurationMs);
  expect(clips[1]).toMatchObject({
    videoUrl: `${base}/long.mp4`,
    endMs: 2_500,
    sourceSceneIds: [scene.id],
  });
});

it("writes recognized text only to the clip that was heard", async () => {
  const {
    owner,
    project,
    scenes: [first, second],
  } = await setup("subtitles");
  let timeline = await updateVideoEditTimeline(owner.id, project.id, {
    action: "adopt",
    sceneId: first.id,
    videoUrl: first.videoUrl!,
  });
  const recognize = () =>
    recognizeVideoEditSubtitles(owner.id, project.id, {
      sceneId: first.id,
      expectedVersion: timeline.version,
    });

  heard = {
    status: 200,
    body: JSON.stringify({
      segments: [
        { start: 0, end: 1, text: " 你来了 " },
        { start: 1, end: 2, text: "坐吧" },
      ],
    }),
  };
  // 识别期间加入另一个镜头，不影响本片段写入。
  beforeReply = async () => {
    await updateVideoEditTimeline(owner.id, project.id, {
      action: "adopt",
      sceneId: second.id,
      videoUrl: second.videoUrl!,
    });
  };
  timeline = await recognize();
  beforeReply = undefined;
  expect(timeline.clips.map((clip) => clip.subtitleText)).toEqual([
    "你来了\n坐吧",
    undefined,
  ]);
  expect(timeline.clips[0].dialogue).toBe("原台词");
  expect(
    await prisma.scene.findUnique({ where: { id: first.id } })
  ).toMatchObject({ dialogue: "原台词" });

  // 识别期间本片段被裁剪，旧结果作废。
  beforeReply = async () => {
    await updateVideoEditTimeline(owner.id, project.id, {
      action: "edit",
      sceneId: first.id,
      startMs: 0,
      endMs: 1_000,
      speed: 1,
      expectedVersion: timeline.version,
    });
  };
  await expect(recognize()).rejects.toMatchObject({ status: 409 });
  beforeReply = undefined;
  ({ timeline } = await readVideoEditWorkspace(owner.id, project.id));
  expect(timeline.clips[0].endMs).toBe(1_000);

  heard = { status: 200, body: JSON.stringify({ text: "  " }) };
  await expect(recognize()).rejects.toThrow("未识别到人声");
  heard = { status: 500, body: "secret upstream detail" };
  const before = calls;
  await expect(recognize()).rejects.toThrow("原字幕没有改动");
  expect(calls).toBe(before + 1);
  expect((await readVideoEditWorkspace(owner.id, project.id)).timeline).toEqual(
    timeline
  );
});

it("lists only the latest finished multi-shot video whose scenes still exist", async () => {
  const { owner, project, scenes } = await setup("segments");
  const sceneIds = scenes.map(({ id }) => id);
  const task = (
    status: "COMPLETED" | "FAILED",
    ids: string[],
    minutes: number
  ) =>
    prisma.generationTask.create({
      data: {
        projectId: project.id,
        type: "VIDEO_GENERATE",
        status,
        input: {
          userId: owner.id,
          storyboardSegmentVideo: { anchorId: ids[0], sceneIds: ids },
        },
        output: { videoUrl: `/api/asset-renders/r${minutes}/content` },
        completedAt: new Date(Date.now() - minutes * 60_000),
      },
    });
  await task("COMPLETED", sceneIds, 5);
  const latest = await task("COMPLETED", sceneIds, 1);
  await task("FAILED", sceneIds, 0);
  await task("COMPLETED", [sceneIds[0], "deleted"], 0);
  const { segments } = await readVideoEditWorkspace(owner.id, project.id);
  expect(segments).toEqual([
    {
      taskId: latest.id,
      videoUrl: "/api/asset-renders/r1/content",
      sceneIds,
      orders: [1, 2],
    },
  ]);
});
