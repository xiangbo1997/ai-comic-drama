import { prisma } from "@/lib/prisma";
import {
  boundExportReviewIds,
  compileVideoExportManifest,
  type ExportReview,
  type VideoExportManifest,
} from "@/lib/video-export-manifest";
import { WritingHttpError } from "./screenplay/errors";
import { readVideoCompositionManifest } from "./video-composition-manifest";

export async function readVideoExportManifest(
  userId: string,
  projectId: string,
  taskId?: string,
  videoEdit = false
): Promise<VideoExportManifest> {
  // 制作清单读取会校验作品归属。GenerationTask 没有用户外键，必须等归属确认后再查。
  const composition = await readVideoCompositionManifest(userId, projectId);
  const exportTask = await prisma.generationTask.findFirst({
    where: {
      projectId,
      type: "EXPORT",
      ...(taskId !== undefined && { id: taskId }),
      ...(videoEdit && { input: { path: ["videoEdit"], equals: true } }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, input: true, output: true, error: true },
  });
  if (taskId !== undefined && !exportTask)
    throw new WritingHttpError("导出任务不存在，请重新选择。", 404);

  // 只读本次导出绑定的审核，避免被无关候选或项目历史条数上限影响。
  const ids = boundExportReviewIds(exportTask?.input);
  const reviews = ids.length
    ? await prisma.$queryRaw<ExportReview[]>`
      SELECT q.id, q.status, COALESCE(q.decision->'approved' = 'true'::jsonb, false) AS approved,
             NOT EXISTS (
               SELECT 1 FROM "VideoQualityReview" newer
               WHERE newer."projectId" = q."projectId" AND newer."userId" = q."userId"
                 AND newer.kind = q.kind AND newer."targetId" = q."targetId"
                 AND (newer."createdAt", newer.id) > (q."createdAt", q.id)
             ) AS "current"
      FROM "VideoQualityReview" q
      WHERE q."userId" = ${userId} AND q."projectId" = ${projectId}
        AND q.kind = 'candidate' AND q.id = ANY(${ids}::text[])`
    : [];
  return compileVideoExportManifest({ composition, exportTask, reviews });
}
