import { prisma } from "@/lib/prisma";
import {
  readPerformanceReviews,
  reviewPerformance,
  type PerformanceInput,
  type PerformanceReview,
} from "@/lib/performance-review";

/** 发布后的播放数据。页面和创作 Agent 共用（文档 03）。没有这个项目时返回空。 */
export async function listPerformance(userId: string, projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { generationParams: true },
  });
  return project && readPerformanceReviews(project.generationParams);
}

export async function savePerformance(
  userId: string,
  projectId: string,
  input: PerformanceInput
): Promise<PerformanceReview | null> {
  return prisma.$transaction(async (tx) => {
    // 两处同时填时排队写，不互相覆盖。
    await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId} FOR UPDATE`;
    const project = await tx.project.findFirst({
      where: { id: projectId, userId },
      select: { generationParams: true, updatedAt: true },
    });
    if (!project) return null;
    const saved = readPerformanceReviews(project.generationParams);
    const review = reviewPerformance(input, saved, {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      baseVersion: project.updatedAt.toISOString(),
    });
    await tx.project.update({
      where: { id: projectId },
      data: {
        generationParams: {
          ...((project.generationParams ?? {}) as object),
          performanceReviews: [...saved, review].slice(-30),
        } as never,
      },
    });
    return review;
  });
}

/** 填错的可以删，写下一集时就不再参考。 */
export async function removePerformance(
  userId: string,
  projectId: string,
  id: string
) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT 1 FROM "Project" WHERE id=${projectId} FOR UPDATE`;
    const project = await tx.project.findFirst({
      where: { id: projectId, userId },
      select: { generationParams: true },
    });
    if (!project) return false;
    await tx.project.update({
      where: { id: projectId },
      data: {
        generationParams: {
          ...((project.generationParams ?? {}) as object),
          performanceReviews: readPerformanceReviews(
            project.generationParams
          ).filter((review) => review.id !== id),
        } as never,
      },
    });
    return true;
  });
}
