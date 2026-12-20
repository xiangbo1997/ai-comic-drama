import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ExportVerificationError } from "@/services/export-verification";
import { assessEncodedMedia } from "@/lib/export-verification";

const m = vi.hoisted(() => ({
  project: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  upload: vi.fn(),
  consume: vi.fn(),
  timeline: vi.fn(),
  quality: vi.fn(),
}));
vi.mock("@/services/video-composition-manifest", () => ({
  compositionBinding: async () => ({
    manifestRevision: 9,
    manifestHash: "b".repeat(64),
  }),
}));
vi.mock("@/services/video-quality", () => ({
  assertTimelineQuality: m.quality,
}));
vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: "owner" } }),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    videoEditTimeline: { findUnique: m.timeline },
    project: { findFirst: m.project, update: vi.fn() },
    generationTask: {
      create: m.create,
      update: m.update,
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));
vi.mock("@/services/assets/downstream", () => ({
  assertAssetSceneOutputsCurrent: vi.fn(),
  snapshotAssetDownstream: async () => ({ parents: [] }),
  createAssetMediaDownloader: vi.fn(),
  saveAssetDerivedResult: vi.fn(),
}));
vi.mock("@/lib/generation-concurrency", () => ({
  runWithGenerationSlot: (_key: string, run: () => unknown) => run(),
}));
vi.mock("@/services/storage", () => ({ uploadFileFromPath: m.upload }));
vi.mock("@/services/video-synthesis", () => ({
  synthesizeVideoToPath: async (
    _scenes: unknown,
    _options: unknown,
    consume: (path: string) => unknown
  ) => consume("/isolated/result.mp4"),
  resolveOutputDimensions: () => ({ width: 480, height: 854 }),
}));
vi.mock("@/services/export-verification", async (original) => ({
  ...(await original<object>()),
  consumeVerifiedExport: m.consume,
}));
import { POST } from "@/app/api/projects/[id]/export/route";

const verification = assessEncodedMedia(
  {
    contentHash: "a".repeat(64),
    size: 10,
    decode: "passed",
    probe: {
      format: { duration: "2" },
      streams: [
        {
          codec_type: "video",
          width: 480,
          height: 854,
          avg_frame_rate: "30/1",
        },
      ],
    },
  },
  { width: 480, height: 854, requireAudio: false }
);
const post = (sync: boolean) =>
  POST(
    new NextRequest("http://localhost/api/projects/p1/export", {
      method: "POST",
      body: JSON.stringify({ sync, quality: "480p", includeAudio: false }),
    }),
    { params: Promise.resolve({ id: "p1" }) }
  );
beforeEach(() => {
  vi.clearAllMocks();
  m.project.mockResolvedValue({
    id: "p1",
    title: "现有作品",
    aspectRatio: "9:16",
    seriesId: null,
    generationParams: { renderStrategy: "motion" },
    scenes: [
      {
        id: "s1",
        order: 1,
        duration: 2,
        imageUrl: "/image.png",
        audioUrl: null,
      },
    ],
  });
  m.create.mockResolvedValue({ id: "export1" });
  m.upload.mockResolvedValue({ url: "/exported.mp4", size: 10 });
  m.consume.mockImplementation(async (file, _expected, upload) => ({
    ...(await upload(file)),
    verification,
  }));
});
describe("同步与异步导出的编码检查回执", () => {
  it.each([true, false])(
    "sync=%s 合成中候选复核已变，不能沿用原审核上传",
    async (sync) => {
      m.timeline.mockResolvedValue({
        version: 2,
        clips: [
          {
            sceneId: "card:old",
            cardId: "card",
            resultId: "new",
            sourceOrder: 1,
            sourceVersion: "new",
            videoUrl: "/api/video-board-results/new/content",
            sourceDurationMs: 6000,
            startMs: 0,
            endMs: 6000,
            speed: 1,
            imageUrl: null,
            audioUrl: null,
            dialogue: null,
            narration: null,
            hasEmbeddedAudio: true,
          },
        ],
      });
      m.quality
        .mockResolvedValueOnce(["review1"])
        .mockResolvedValueOnce(["review2"]);
      const result = await POST(
        new NextRequest("http://localhost/api/projects/p1/export", {
          method: "POST",
          body: JSON.stringify({
            sync,
            videoEditVersion: 2,
            videoEditScope: "timeline",
          }),
        }),
        { params: Promise.resolve({ id: "p1" }) }
      );
      expect(result.status).toBe(sync ? 409 : 200);
      await vi.waitFor(() =>
        expect(m.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              status: "FAILED",
              error: expect.stringContaining("审核"),
            }),
          })
        )
      );
      expect(m.create.mock.calls[0][0].data.input).toMatchObject({
        manifestRevision: 9,
        manifestHash: "b".repeat(64),
      });
      expect(m.create.mock.calls[0][0].data.input.qualityReviewIds).toEqual([
        "review1",
      ]);
      expect(m.quality).toHaveBeenCalledTimes(2);
      expect(m.upload).not.toHaveBeenCalled();
    }
  );
  it.each([true, false])(
    "sync=%s 先检查本地输出再上传，完成任务保存同一回执",
    async (sync) => {
      const response = await post(sync);
      expect(response.status).toBe(200);
      await vi.waitFor(() =>
        expect(m.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              status: "COMPLETED",
              output: expect.objectContaining({
                videoUrl: "/exported.mp4",
                verification,
              }),
            }),
          })
        )
      );
      expect(m.consume).toHaveBeenCalledWith(
        "/isolated/result.mp4",
        { width: 480, height: 854, requireAudio: false },
        expect.any(Function)
      );
      expect(m.upload).toHaveBeenCalledOnce();
      if (sync) expect(await response.json()).toMatchObject({ verification });
    }
  );
  it.each([true, false])(
    "sync=%s 已知技术失败保留检查结果，不上传不伪造完成",
    async (sync) => {
      const failed = { ...verification, technicalStatus: "failed" as const };
      m.consume.mockRejectedValue(new ExportVerificationError(failed));
      const response = await post(sync);
      expect(response.status).toBe(sync ? 422 : 200);
      await vi.waitFor(() =>
        expect(m.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              status: "FAILED",
              output: { verification: failed },
            }),
          })
        )
      );
      expect(m.upload).not.toHaveBeenCalled();
      expect(
        m.update.mock.calls.some(([args]) => args.data.status === "COMPLETED")
      ).toBe(false);
    }
  );
});
