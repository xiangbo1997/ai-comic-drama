import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  consumeVerifiedExport,
  verifyEncodedExport,
} from "@/services/export-verification";
import { synthesizeVideoToPath } from "@/services/video-synthesis";
import { copyFile } from "node:fs/promises";

const execute = promisify(execFile);
let dir: string, video: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "encoded-export-test-"));
  video = path.join(dir, "actual.mp4");
  await execute("ffmpeg", [
    "-v",
    "error",
    "-threads",
    "1",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=160x160:r=30:d=1",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1",
    "-c:v",
    "libx264",
    "-threads",
    "1",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    "-y",
    video,
  ]);
}, 30000);
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});
describe("实际本地媒体检查及上传边界（无网络无模型）", () => {
  it("探测真实编码文件并全片解码，流式指纹稳定", async () => {
    const expected = { width: 160, height: 160, requireAudio: true };
    const result = await verifyEncodedExport(video, expected);
    expect(result.technicalStatus).toBe("passed");
    expect(result.observed).toMatchObject({
      width: 160,
      height: 160,
      fps: 30,
      hasAudio: true,
    });
    expect(result.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.metrics).toMatchObject({
      visualCheck: "not_run",
      dialogueCheck: "unverified",
      frameRate: 30,
      integratedLufs: expect.any(Number),
      truePeakDbtp: expect.any(Number),
    });
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: "FREEZE",
        startMs: 0,
        endMs: 1000,
      })
    );
    expect((await verifyEncodedExport(video, expected)).contentHash).toBe(
      result.contentHash
    );
    const upload = vi.fn(async () => ({ url: "/result.mp4", size: 5 }));
    expect(await consumeVerifiedExport(video, expected, upload)).toMatchObject({
      url: "/result.mp4",
      verification: { deliveryStatus: "needs_review" },
    });
    expect(upload).toHaveBeenCalledOnce();
  });
  it("编码成功但全黑、实测无声时阻断上传，保留可追溯的技术问题", async () => {
    const failed = path.join(dir, "black-muted.mp4");
    await execute("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      "-filter_threads",
      "1",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=160x160:r=12:d=3",
      "-f",
      "lavfi",
      "-i",
      "anullsrc=r=16000:cl=mono:d=3",
      "-threads",
      "1",
      "-c:v",
      "mpeg4",
      "-c:a",
      "aac",
      failed,
    ]);
    const upload = vi.fn();
    await expect(
      consumeVerifiedExport(
        failed,
        {
          width: 160,
          height: 160,
          requireAudio: true,
          targetSeconds: 1,
        },
        upload
      )
    ).rejects.toMatchObject({
      verification: {
        technicalStatus: "failed",
        deliveryStatus: "needs_review",
        metrics: { dialogueCheck: "missing_or_silent" },
        findings: expect.arrayContaining([
          expect.objectContaining({ code: "BLACK", severity: "P1" }),
          expect.objectContaining({ code: "SILENT_AUDIO", severity: "P1" }),
          expect.objectContaining({
            code: "DURATION_LONG",
            startMs: 1000,
            endMs: 3000,
          }),
        ]),
      },
    });
    expect(upload).not.toHaveBeenCalled();
  });
  it("损坏/空/缺失文件以及尺寸不符均不得上传为成功", async () => {
    for (const [name, data] of [
      ["broken.mp4", "not a video"],
      ["empty.mp4", ""],
    ]) {
      const file = path.join(dir, name);
      await writeFile(file, data);
      const upload = vi.fn();
      await expect(
        consumeVerifiedExport(
          file,
          { width: 160, height: 160, requireAudio: false },
          upload
        )
      ).rejects.toMatchObject({ verification: { technicalStatus: "failed" } });
      expect(upload).not.toHaveBeenCalled();
    }
    expect(
      (
        await verifyEncodedExport(path.join(dir, "missing.mp4"), {
          width: 160,
          height: 160,
          requireAudio: true,
        })
      ).technicalStatus
    ).toBe("failed");
    expect(
      (
        await verifyEncodedExport(video, {
          width: 480,
          height: 480,
          requireAudio: true,
        })
      ).technicalStatus
    ).toBe("failed");
  });
  it("现有合成器输出能在清理临时目录前完成检查与消费", async () => {
    const image = path.join(dir, "source.png");
    await execute("ffmpeg", [
      "-v",
      "error",
      "-threads",
      "1",
      "-i",
      video,
      "-frames:v",
      "1",
      "-threads",
      "1",
      "-y",
      image,
    ]);
    const sourceAudio = path.join(dir, "voice.wav");
    await execute("ffmpeg", [
      "-v",
      "error",
      "-threads",
      "1",
      "-i",
      video,
      "-vn",
      "-y",
      sourceAudio,
    ]);
    const expected = { width: 480, height: 480, requireAudio: true };
    const saved = path.join(dir, "synthesized.mp4");
    const result = await synthesizeVideoToPath(
      [
        {
          id: "s1",
          order: 1,
          duration: 1.2,
          imageUrl: image,
          audioUrl: sourceAudio,
          dialogue: "测试",
        },
      ],
      {
        format: "mp4",
        quality: "480p",
        aspectRatio: "1:1",
        includeAudio: true,
        includeSubtitles: true,
        aiDisclosure: { enabled: false },
      },
      (file) =>
        consumeVerifiedExport(file, expected, async (filePath) => {
          await copyFile(filePath, saved);
          return { path: saved };
        }),
      undefined,
      async (source, name, destination) => {
        if (![image, sourceAudio].includes(source))
          throw new Error("Unapproved source");
        const target = path.join(destination, name);
        await copyFile(source, target);
        return target;
      }
    );
    expect(result.verification).toMatchObject({
      technicalStatus: "passed",
      deliveryStatus: "needs_review",
    });
    expect((await verifyEncodedExport(saved, expected)).contentHash).toBe(
      result.verification.contentHash
    );
  }, 30000);
});
