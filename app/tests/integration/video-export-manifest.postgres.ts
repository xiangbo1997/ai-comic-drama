import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { assessEncodedMedia } from "@/lib/export-verification";
import { prisma } from "@/lib/prisma";
import { readVideoCompositionManifest } from "@/services/video-composition-manifest";
import { readVideoExportManifest } from "@/services/video-export-manifest";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
afterAll(() => prisma.$disconnect());

it("普通剪辑无画板时可读取绑定的导出，跨用户隔离并识别更新后的审核", async () => {
  const { id: userId } = await prisma.user.create({
    data: { email: randomUUID() + "@test.invalid" },
  });
  const { id: projectId } = await prisma.project.create({
    data: { userId, title: "导出清单测试", aspectRatio: "16:9" },
  });
  await prisma.videoEditTimeline.create({
    data: {
      projectId,
      version: 1,
      clips: [
        {
          sceneId: "scene",
          sourceOrder: 1,
          sourceVersion: "media-version",
          videoUrl: "/video.mp4",
          imageUrl: null,
          audioUrl: null,
          sourceDurationMs: 1000,
          startMs: 0,
          endMs: 1000,
          speed: 1,
          dialogue: null,
          narration: null,
          hasEmbeddedAudio: false,
        },
      ],
    },
  });
  const source = await readVideoCompositionManifest(userId, projectId);
  const verification = assessEncodedMedia(
    {
      contentHash: "a".repeat(64),
      size: 2048,
      decode: "passed",
      probe: {
        format: { duration: "1" },
        streams: [
          {
            codec_type: "video",
            width: 1280,
            height: 720,
            avg_frame_rate: "30/1",
          },
        ],
      },
    },
    { width: 1280, height: 720, requireAudio: false }
  );
  async function approvedReview() {
    const id = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status,decision)
      VALUES (${id},${userId},${projectId},'candidate','candidate-one',${randomUUID()},'input','content','completed','{"approved":true}'::jsonb)`;
    return id;
  }
  const reviewId = await approvedReview();
  const { id: taskId } = await prisma.generationTask.create({
    data: {
      projectId,
      type: "EXPORT",
      status: "COMPLETED",
      input: {
        videoEdit: true,
        videoEditVersion: 1,
        format: "mp4",
        manifestHash: source.manifestHash,
        manifestRevision: source.manifestRevision,
        qualityReviewIds: [reviewId],
      },
      output: {
        videoUrl: "/export.mp4",
        size: 2048,
        verification: JSON.parse(JSON.stringify(verification)),
      },
    },
  });
  const read = () =>
    readVideoExportManifest(userId, projectId, undefined, true);
  const current = await read();
  expect(current).toMatchObject({
    status: "ready_for_review",
    exportTaskId: taskId,
    quality: { approvedCount: 1 },
  });
  expect((await read()).deliveryHash).toBe(current.deliveryHash);
  await expect(
    readVideoExportManifest(randomUUID(), projectId, taskId)
  ).rejects.toMatchObject({ status: 404 });
  await approvedReview();
  const stale = await read();
  expect(stale.status).toBe("stale");
  expect(stale.quality).toMatchObject({
    boundReviewIds: [reviewId],
    approvedCount: 0,
    supersededCount: 1,
  });
  expect(stale.deliveryHash).not.toBe(current.deliveryHash);
});
