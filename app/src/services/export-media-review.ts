import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  videoEditClipsSchema,
  type VideoEditClip,
  type VideoEditTimelineData,
} from "@/lib/video-edit";
import type { ExportVerification } from "@/lib/export-verification";
import { snapshotAssetDownstream } from "./assets/downstream";
import { privateDerivedFilePath } from "./assets/derived-media";
import {
  auditSeriesVideo,
  inspectLocalVideo,
  type VideoAuditExpectations,
  type VideoAuditReport,
} from "./creation-video-audit";
import { WritingHttpError } from "./screenplay/errors";

export async function timelineAuditBinding(
  userId: string,
  projectId: string,
  timeline: VideoEditTimelineData
) {
  for (const clip of timeline.clips) {
    if (
      (clip.resultId ||
        clip.videoUrl.startsWith("/api/video-board-results/")) &&
      (!clip.resultId ||
        clip.importedMedia ||
        clip.videoUrl !==
          "/api/video-board-results/" + clip.resultId + "/content")
    )
      throw new WritingHttpError("候选与剪辑来源不匹配，请重新采用。", 409);
  }
  const reviewIds = timeline.clips.some((clip) => !!clip.resultId)
    ? await (
        await import("./video-quality")
      ).assertTimelineQuality(userId, projectId, timeline.clips)
    : [];
  return {
    version: timeline.version,
    reviewIds,
    key: stableHash({ timeline, reviewIds }),
  };
}

export type TimelineAuditBinding = Awaited<
  ReturnType<typeof timelineAuditBinding>
>;

export async function assertExportBinding(
  userId: string,
  projectId: string,
  binding: TimelineAuditBinding | null
) {
  if (!binding) return;
  const row = await prisma.videoEditTimeline.findUnique({
    where: { projectId },
    select: { version: true, clips: true },
  });
  if (!row || row.version !== binding.version)
    throw new WritingHttpError("导出期间剪辑已变化，请重新读取时间线。", 409);
  const current = await timelineAuditBinding(userId, projectId, {
    version: row.version,
    clips: videoEditClipsSchema.parse(row.clips),
  });
  if (current.key !== binding.key)
    throw new WritingHttpError(
      "导出期间片段或审核已更新，请复核后重新导出。",
      409
    );
}

// 只有经过项目归属校验的私有产物能从本地读取。普通存储地址仍走原有桶与路径校验。
async function selectedFile(
  userId: string,
  projectId: string,
  source: Pick<VideoEditClip, "videoUrl" | "importedMedia">
) {
  if (source.importedMedia) return source.importedMedia;
  const url = source.videoUrl;
  if (url.startsWith("/api/video-board-artifacts/")) {
    const id =
      /^\/api\/video-board-artifacts\/([A-Za-z0-9_-]+)\/content$/u.exec(
        url
      )?.[1];
    if (!id) throw Error("私有成片地址不完整。");
    const [item] = await prisma.$queryRaw<
      Array<{ objectKey: string; contentHash: string }>
    >`SELECT a."objectKey",a."contentHash" FROM "VideoBoardArtifact" a JOIN "Project" p ON p.id=a."projectId" AND p."userId"=a."userId" WHERE a.id=${id} AND a."projectId"=${projectId} AND a."userId"=${userId} AND a."mimeType" IN ('video/mp4','video/webm')`;
    if (!item) throw Error("私有成片不存在或不属于当前作品。");
    return item;
  }
  if (!url.startsWith("/api/")) return null;
  const snapshot = await snapshotAssetDownstream(userId, projectId, { url }, [
    url,
  ]);
  const parent = snapshot.parents.find((p) => p.url === url);
  if (!parent) throw Error("私有视频来源无法核验，请重新选择片段。");
  return { objectKey: parent.outputKey, contentHash: parent.outputHash };
}

export async function auditSelectedVideo(
  userId: string,
  projectId: string,
  source: Pick<VideoEditClip, "videoUrl" | "importedMedia">,
  expected: VideoAuditExpectations
) {
  const media = await selectedFile(userId, projectId, source);
  if (!media) return auditSeriesVideo(source.videoUrl, expected);
  const { file } = await privateDerivedFilePath(
    userId,
    media.objectKey,
    media.contentHash
  );
  return inspectLocalVideo(file, expected);
}

type Receipt = Pick<
  ExportVerification,
  "technicalStatus" | "metrics" | "findings" | "contentHash"
> & {
  observed: Pick<
    ExportVerification["observed"],
    "size" | "durationSec" | "hasAudio"
  >;
};

export async function auditExportedEpisode(
  userId: string,
  projectId: string,
  videoUrl: string,
  expected: VideoAuditExpectations,
  verification?: Receipt | null
): Promise<VideoAuditReport> {
  if (verification && verification.technicalStatus !== "passed")
    throw Error("成片技术检查未通过或尚未确认，请重新核对文件。");
  const media = await selectedFile(userId, projectId, { videoUrl });
  if (!media) return auditSeriesVideo(videoUrl, expected);
  const { file, size } = await privateDerivedFilePath(
    userId,
    media.objectKey,
    media.contentHash
  );
  if (
    verification &&
    (verification.contentHash !== media.contentHash ||
      verification.observed?.size !== size)
  )
    throw Error("导出文件与技术回执不一致，请重新合成。");
  // 老回执没有分段证据时读取实际文件复查，不能把私有接口地址当作公开 URL。
  if (
    !verification?.metrics ||
    !verification.observed.durationSec ||
    verification.metrics.decodeStatus !== "passed" ||
    (expected.dialogue &&
      verification.metrics.dialogueCheck === "not_requested")
  )
    return inspectLocalVideo(file, expected);
  const findings = verification.findings ?? [];
  const blocked = (finding: VideoAuditReport["findings"][number]) =>
    finding.severity === "P0" || finding.severity === "P1";
  return {
    duration: verification.observed.durationSec,
    hasAudio: verification.observed.hasAudio === true,
    metrics: verification.metrics,
    findings,
    issues: findings.filter(blocked).map((f) => f.description),
    warnings: findings.filter((f) => !blocked(f)).map((f) => f.description),
  };
}
