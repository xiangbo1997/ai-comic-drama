import { describe, it, expect, beforeEach, vi } from "vitest";
import type { VideoEditClip } from "@/lib/video-edit";
import { newVideoAudit } from "@/services/creation-video-findings";
const m = vi.hoisted(() => ({
  quality: vi.fn(),
  private: vi.fn(),
  inspect: vi.fn(),
  legacy: vi.fn(),
  snapshot: vi.fn(),
  artifact: vi.fn(),
  timeline: vi.fn(),
}));
vi.mock("@/services/video-quality", () => ({
  assertTimelineQuality: m.quality,
}));
vi.mock("@/services/assets/derived-media", () => ({
  privateDerivedFilePath: m.private,
}));
vi.mock("@/services/creation-video-audit", () => ({
  inspectLocalVideo: m.inspect,
  auditSeriesVideo: m.legacy,
}));
vi.mock("@/services/assets/downstream", () => ({
  snapshotAssetDownstream: m.snapshot,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: m.artifact,
    videoEditTimeline: { findUnique: m.timeline },
  },
}));
import {
  timelineAuditBinding,
  assertExportBinding,
  auditSelectedVideo,
  auditExportedEpisode,
} from "@/services/export-media-review";
const clip: VideoEditClip = {
  sceneId: "card:old",
  resultId: "new",
  cardId: "c",
  videoUrl: "/api/video-board-results/new/content",
  sourceDurationMs: 10000,
  startMs: 3000,
  endMs: 9000,
  speed: 2,
  sourceOrder: 1,
  sourceVersion: "new",
  imageUrl: null,
  audioUrl: null,
  dialogue: null,
  narration: null,
  hasEmbeddedAudio: true,
};
const timeline = { version: 3, clips: [clip] };
const expected = { aspectRatio: "9:16", dialogue: true };
const report = newVideoAudit(expected);
report.metrics.decodeStatus = "passed";
beforeEach(() => {
  vi.clearAllMocks();
  m.quality.mockResolvedValue(["q1"]);
  m.private.mockResolvedValue({ file: "/local/path", size: 1200 });
  m.timeline.mockResolvedValue(timeline);
  m.inspect.mockResolvedValue(report);
});
describe("采用片段和成片审核证据", () => {
  it("重新审核、时间线变化和候选地址错位都不能复用旧确认", async () => {
    const binding = await timelineAuditBinding("u", "p", timeline);
    await assertExportBinding("u", "p", binding);
    m.quality.mockResolvedValueOnce(["q2"]);
    await expect(assertExportBinding("u", "p", binding)).rejects.toThrow(
      /审核/
    );
    m.timeline.mockResolvedValueOnce({ ...timeline, version: 4 });
    await expect(assertExportBinding("u", "p", binding)).rejects.toThrow(
      /剪辑/
    );
    await expect(
      timelineAuditBinding("u", "p", {
        ...timeline,
        clips: [{ ...clip, resultId: "other" }],
      })
    ).rejects.toThrow(/候选/);
  });
  it("使用时间线上实际采用的候选和导入媒体，按摘要读取私有源", async () => {
    m.snapshot.mockResolvedValue({
      parents: [{ outputKey: "key", outputHash: "sha", url: clip.videoUrl }],
    });
    await auditSelectedVideo("u", "p", clip, expected);
    expect(m.private).toHaveBeenCalledWith("u", "key", "sha");
    expect(m.inspect).toHaveBeenCalledWith("/local/path", expected);
    await auditSelectedVideo(
      "u",
      "p",
      {
        videoUrl: "/api/projects/p/video-edit/media/m",
        importedMedia: {
          name: "i",
          mimeType: "video/mp4",
          objectKey: "import",
          contentHash: "sha2",
        },
      },
      expected
    );
    expect(m.private).toHaveBeenCalledWith("u", "import", "sha2");
    expect(m.legacy).not.toHaveBeenCalled();
    await auditSelectedVideo(
      "u",
      "p",
      { videoUrl: "/uploads/old.mp4" },
      expected
    );
    expect(m.legacy).toHaveBeenCalledWith("/uploads/old.mp4", expected);
  });
  it("私有成片必须与当前导出任务技术回执的文件摘要一致，未知状态不得交付", async () => {
    const url = "/api/video-board-artifacts/export-id/content";
    m.artifact.mockResolvedValue([{ objectKey: "final", contentHash: "h" }]);
    const verification = {
      technicalStatus: "passed" as const,
      contentHash: "h",
      observed: { size: 1200, durationSec: 6, hasAudio: true },
      metrics: report.metrics,
      findings: [],
    };
    const audit = await auditExportedEpisode(
      "u",
      "p",
      url,
      expected,
      verification
    );
    expect(audit.duration).toBe(6);
    expect(m.private).toHaveBeenCalledWith("u", "final", "h");
    expect(m.legacy).not.toHaveBeenCalled();
    await expect(
      auditExportedEpisode("u", "p", url, expected, {
        ...verification,
        contentHash: "other",
      })
    ).rejects.toThrow(/文件/);
    await expect(
      auditExportedEpisode("u", "p", url, expected, {
        ...verification,
        technicalStatus: "unknown",
      })
    ).rejects.toThrow(/未通过/);
  });
});
