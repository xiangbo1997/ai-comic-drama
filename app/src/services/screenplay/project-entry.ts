import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { hasCurrentReview } from "@/lib/screenplay/presentation";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import {
  lockWritingWorkspace,
  snapshotWritingWorkspace,
  writingJson,
  WritingStoreError,
} from "./store";

export const WritingProjectIdZ = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/);
export const projectWritingOperationId = (projectId: string) =>
  `project-writing-${projectId}`;

const sourceSchema = z.object({
  writingSource: z.object({
    workspaceId: z.string(),
    unitKey: z.string(),
  }),
});

export async function readProjectWritingEntry(
  userId: string,
  projectId: string,
  db: Pick<typeof prisma, "project" | "writingWorkspace"> = prisma
) {
  if (!WritingProjectIdZ.safeParse(projectId).success) return null;
  const project = await db.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true, title: true, generationParams: true, updatedAt: true },
  });
  if (!project) return null;

  const source = sourceSchema.safeParse(project.generationParams).data
    ?.writingSource;
  if (source) {
    const workspace = await db.writingWorkspace.findFirst({
      where: { id: source.workspaceId, userId, deletedAt: null },
      select: {
        id: true,
        units: { where: { key: source.unitKey }, select: { key: true } },
      },
    });
    if (workspace)
      return {
        project,
        workspaceId: workspace.id,
        unitKey: workspace.units[0]?.key,
      };
  }

  const workspace = await db.writingWorkspace.findFirst({
    where: {
      userId,
      operationId: projectWritingOperationId(projectId),
      deletedAt: null,
    },
    select: { id: true },
  });
  return { project, workspaceId: workspace?.id, unitKey: undefined };
}

export async function applyWritingToProject(
  userId: string,
  workspaceId: string,
  input: {
    projectId: string;
    unitKey: string;
    revisionId: string;
    expectedVersion: number;
  }
) {
  return prisma.$transaction(async (tx) => {
    const workspace = await lockWritingWorkspace(tx, userId, workspaceId);
    if (workspace.version !== input.expectedVersion)
      throw new WritingStoreError("作品已有更新，请刷新并核对当前正文", 409);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`project-scenes:${input.projectId}`},0))`;
    const entry = await readProjectWritingEntry(userId, input.projectId, tx);
    if (!entry || entry.workspaceId !== workspaceId)
      throw new WritingStoreError("找不到与本剧本关联的视频项目", 404);
    if (entry.unitKey && entry.unitKey !== input.unitKey)
      throw new WritingStoreError("请切回视频项目关联的写作单元", 409);
    const snapshot = await snapshotWritingWorkspace(tx, userId, workspaceId);
    const script = snapshot.artifacts.find(
      (item) =>
        item.kind === "script" &&
        item.unitKey === input.unitKey &&
        item.revisionId === input.revisionId
    );
    if (!script?.confirmed || !hasCurrentReview(script) || !script.text.trim())
      throw new WritingStoreError("请先审核并确认当前正文", 409);
    const unit = snapshot.units.find(({ key }) => key === script.unitKey);
    if (!unit) throw new WritingStoreError("写作单元不存在", 404);
    const params = entry.project.generationParams;
    const saved = await tx.project.updateMany({
      where: {
        id: entry.project.id,
        userId,
        updatedAt: entry.project.updatedAt,
      },
      data: {
        inputText: script.text,
        generationParams: writingJson({
          ...(params && typeof params === "object" && !Array.isArray(params)
            ? params
            : {}),
          writingSource: {
            workspaceId,
            unitKey: script.unitKey,
            revisionId: script.revisionId,
            contentHash: script.contentHash,
          },
          writingProduction: writingProductionManifest(
            script,
            unit,
            snapshot.settings.specification
          ),
        }),
      },
    });
    if (!saved.count)
      throw new WritingStoreError("视频项目已有更新，请刷新后重试", 409);
    return {
      url: `/storyboards?project=${encodeURIComponent(entry.project.id)}`,
    };
  });
}
