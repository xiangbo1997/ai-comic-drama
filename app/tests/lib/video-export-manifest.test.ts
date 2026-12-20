import { describe, expect, it } from "vitest";
import { assessEncodedMedia } from "@/lib/export-verification";
import { stableHash } from "@/lib/stable-hash";
import {
  compileVideoExportManifest,
  videoExportManifestSchema,
  type VideoExportManifestInput,
} from "@/lib/video-export-manifest";

const verification = assessEncodedMedia(
  {
    contentHash: "b".repeat(64),
    size: 100,
    decode: "passed",
    probe: {
      format: { duration: "2" },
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
const base = () =>
  ({
    composition: {
      schemaVersion: 1,
      projectId: "p1",
      mode: "episode-drama",
      manifestRevision: 8,
      manifestHash: "a".repeat(64),
      sources: { videoBoardVersion: 3, timelineVersion: 8 },
      canvas: { aspectRatio: "16:9", fps: 30, width: 1280, height: 720 },
      shots: [],
      tracks: [{ kind: "visual", clips: [] }],
      audioCues: [],
      blockers: [],
      status: "ready",
    },
    exportTask: {
      id: "task-1",
      status: "COMPLETED",
      input: {
        format: "mp4",
        videoEditVersion: 8,
        manifestRevision: 8,
        manifestHash: "a".repeat(64),
        coverage: { planned: 2, adopted: 2, missing: [] as number[] },
        qualityReviewIds: ["review-1"],
      },
      output: { videoUrl: "/uploads/export.mp4", size: 100, verification },
    },
    reviews: [
      { id: "review-1", status: "completed", approved: true, current: true },
      { id: "unrelated", status: "failed", approved: false, current: true },
    ],
  }) satisfies VideoExportManifestInput;
const compile = (
  task: Partial<NonNullable<VideoExportManifestInput["exportTask"]>> = {}
) =>
  compileVideoExportManifest({
    ...base(),
    exportTask: { ...base().exportTask, ...task },
  });

describe("导出交付清单", () => {
  it("技术通过只可提交复核，哈希可由公开字段复算，质量只统计绑定的审核", () => {
    const manifest = compile();
    expect(manifest).toEqual(compile());
    expect(manifest).toMatchObject({
      status: "ready_for_review",
      manifestRevision: 8,
      manifestHash: "a".repeat(64),
      verification: {
        technicalStatus: "passed",
        deliveryStatus: "needs_review",
      },
      output: {
        videoUrl: "/uploads/export.mp4",
        size: 100,
        contentHash: "b".repeat(64),
      },
      quality: {
        reviewCount: 1,
        approvedCount: 1,
        failedCount: 0,
        boundReviewIds: ["review-1"],
      },
    });
    const { deliveryHash, ...unsigned } = manifest;
    expect(deliveryHash).toBe(stableHash(unsigned));
    expect(videoExportManifestSchema.parse(manifest)).toEqual(manifest);
  });

  it("读取处理中任务会保留进度，不要求已写完文件", () => {
    const manifest = compile({
      status: "PROCESSING",
      output: { progress: 42 },
    });
    expect(manifest).toMatchObject({
      status: "processing",
      task: { progress: 42 },
      blockers: [],
    });
    expect(manifest.output.videoUrl).toBeUndefined();
  });

  it("即使没有画板和旧版本绑定，失败回执仍然可查", () => {
    const manifest = compile({
      status: "FAILED",
      error: "编码文件技术检查失败",
      input: {},
      output: { verification: { ...verification, technicalStatus: "failed" } },
    });
    expect(manifest.status).toBe("failed");
    expect(manifest.task.error).toContain("技术检查");
    expect(manifest.verification?.technicalStatus).toBe("failed");
    expect(manifest.blockers).toContainEqual(
      expect.objectContaining({ code: "verification_failed" })
    );
  });

  it("任务版本和当前清单版本分开记录，过时文件不能当作当前交付", () => {
    const manifest = compile({
      input: {
        ...base().exportTask.input,
        videoEditVersion: 7,
        manifestHash: "c".repeat(64),
      },
    });
    expect(manifest).toMatchObject({
      status: "stale",
      timelineVersion: 7,
      manifestHash: "c".repeat(64),
      current: { timelineVersion: 8, manifestHash: "a".repeat(64) },
    });
    expect(manifest.blockers.map(({ code }) => code)).toEqual(
      expect.arrayContaining([
        "timeline_version_changed",
        "manifest_hash_changed",
      ])
    );
  });

  it("部分预览保留实际缺镜，不冒充整集交付", () => {
    const manifest = compile({
      input: {
        ...base().exportTask.input,
        videoEditScope: "preview",
        coverage: { planned: 3, adopted: 2, missing: [3] },
      },
    });
    expect(manifest).toMatchObject({
      status: "blocked",
      coverage: { planned: 3, adopted: 2, missing: [3], complete: false },
    });
  });

  it("无任务时不要虚构进行中的任务、版本或覆盖范围", () => {
    const manifest = compileVideoExportManifest({
      ...base(),
      exportTask: null,
    });
    expect(manifest).toMatchObject({
      status: "blocked",
      exportTaskId: null,
      coverage: null,
      manifestHash: null,
      manifestRevision: null,
    });
  });

  it("历史回执缺少制作清单哈希时不能套用当前版本", () => {
    const manifest = compile({ input: { videoEditVersion: 8 } });
    expect(manifest).toMatchObject({
      status: "unbound",
      manifestHash: null,
      manifestRevision: null,
    });
  });

  it("历史任务的空哈希不会丢失已知的时间线和审核记录", () => {
    const manifest = compile({
      input: { ...base().exportTask.input, manifestHash: null },
    });
    expect(manifest).toMatchObject({
      status: "unbound",
      manifestHash: null,
      timelineVersion: 8,
      quality: { approvedCount: 1 },
    });
  });

  it("只暴露导出时存下的音画表摘要，不透传任务中的私有字段", () => {
    const output = {
      ...base().exportTask.output,
      renderPlanHash: "c".repeat(64),
      privatePath: "private-media",
    };
    const manifest = compile({ output });
    expect(manifest.renderPlanHash).toBe(output.renderPlanHash);
    expect(JSON.stringify(manifest)).not.toContain("private-media");
    expect(manifest.deliveryHash).not.toEqual(compile().deliveryHash);
  });

  it.each([
    { videoUrl: "/export.mp4", size: 100 },
    { videoUrl: "/export.mp4", size: 100, verification: null },
    {
      videoUrl: "/export.mp4",
      size: 100,
      verification: { technicalStatus: "passed" },
    },
    {
      videoUrl: "/export.mp4",
      size: 100,
      verification: { ...verification, checks: [] },
    },
    {
      videoUrl: "/export.mp4",
      size: 100,
      verification: { ...verification, observed: undefined },
    },
    {
      videoUrl: "/export.mp4",
      size: 100,
      verification: {
        ...verification,
        observed: { ...verification.observed, durationSec: null },
      },
    },
    {
      videoUrl: "/export.mp4",
      size: 100,
      verification: { ...verification, technicalStatus: "unknown" },
    },
    {
      videoUrl: "/export.mp4",
      size: 100,
      verification: { ...verification, contentHash: null },
    },
    { videoUrl: "/export.mp4", size: 101, verification },
    { verification },
  ])("缺少文件或无法核验时应阻止交付 %#", (output) => {
    expect(compile({ output }).status).toBe("blocked");
  });

  it("未知任务状态不会误报导出正在进行", () => {
    expect(compile({ status: "UNKNOWN", output: null }).status).toBe("blocked");
  });

  it("审核记录缺失、驳回或已被新审核替代时保留阻断证据", () => {
    const input = base();
    expect(compileVideoExportManifest({ ...input, reviews: [] }).status).toBe(
      "blocked"
    );
    expect(
      compileVideoExportManifest({
        ...input,
        reviews: [{ ...input.reviews[0], approved: false }],
      }).status
    ).toBe("blocked");
    expect(
      compileVideoExportManifest({
        ...input,
        reviews: [{ ...input.reviews[0], current: false }],
      }).status
    ).toBe("stale");
  });
});
