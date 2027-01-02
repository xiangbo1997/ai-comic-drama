import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  WritingSettingsZ,
  writingUnitCount,
  writingUnitKey,
  writingUnitType,
} from "@/lib/screenplay/contracts";
import type { WritingArtifactKind } from "@/lib/screenplay/types";
import { heldRevision } from "./kept-draft";
import {
  computeWritingDependencies,
  lockWritingWorkspace,
  reviewSnapshot,
  restoreWritingRequirementsDraft,
  snapshotWritingWorkspace,
  writingJson,
  writingUnitKeyOrder,
  WritingStoreError,
} from "./store";

const IdentifierZ = z.string().min(1).max(128);
export const WritingHistoryQueryZ = z.object({
  artifactId: IdentifierZ,
  cursor: IdentifierZ.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(10),
});
export const WritingRestoreZ = z.object({
  artifactId: IdentifierZ,
  revisionId: IdentifierZ,
  expectedVersion: z.number().int().positive(),
});

export async function readWritingHistory(
  userId: string,
  workspaceId: string,
  input: { artifactId: string; cursor?: string; limit?: number }
) {
  const query = WritingHistoryQueryZ.parse(input);
  return prisma.$transaction(
    async (tx) => {
      const artifact = await tx.writingArtifact.findFirst({
        where: {
          id: query.artifactId,
          workspaceId,
          workspace: { userId, deletedAt: null },
        },
        select: { id: true, currentRevisionId: true },
      });
      if (!artifact) throw new WritingStoreError("找不到稿件历史", 404);
      const cursor = query.cursor
        ? await tx.writingRevision.findFirst({
            where: { id: query.cursor, artifactId: artifact.id },
            select: { number: true },
          })
        : null;
      if (query.cursor && !cursor)
        throw new WritingStoreError("找不到历史分页位置", 404);
      const rows = await tx.writingRevision.findMany({
        where: {
          artifactId: artifact.id,
          ...(cursor ? { number: { lt: cursor.number } } : {}),
        },
        orderBy: { number: "desc" },
        take: query.limit + 1,
        include: {
          reviews: {
            where: {
              OR: [
                { revision: { artifact: { kind: "skeleton" } } },
                {
                  revision: { artifact: { kind: "plan" } },
                  NOT: { report: { path: ["action"], equals: "final_review" } },
                },
                {
                  report: { path: ["quality", "protocol"], equals: 2 },
                  NOT: { report: { path: ["action"], equals: "final_review" } },
                },
              ],
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
          },
        },
      });
      const revisions = rows.slice(0, query.limit).map((revision) => {
        const manifest = (
          revision.inputManifest && typeof revision.inputManifest === "object"
            ? revision.inputManifest
            : {}
        ) as Record<string, unknown>;
        return {
          id: revision.id,
          version: revision.number,
          text: revision.text,
          content: revision.content,
          contentHash: revision.contentHash,
          dependenciesHash: revision.dependenciesHash,
          source: revision.source,
          skills: Array.isArray(manifest.skills) ? manifest.skills : [],
          // 比不出更好的改稿可以恢复，不当成等人挑的候选。
          candidate: revision.candidate && !heldRevision(manifest),
          ...(heldRevision(manifest) ? { held: true } : {}),
          createdAt: revision.createdAt.toISOString(),
          isCurrent: revision.id === artifact.currentRevisionId,
          ...(revision.reviews[0]
            ? { review: reviewSnapshot(revision.reviews[0]) }
            : {}),
          ...(typeof manifest.skeletonOption === "number"
            ? { skeletonOption: manifest.skeletonOption }
            : {}),
          ...(typeof manifest.restoredFromRevisionId === "string"
            ? { restoredFromRevisionId: manifest.restoredFromRevisionId }
            : {}),
          ...(typeof manifest.requirementsConfirmedAt === "string"
            ? { requirementsConfirmedAt: manifest.requirementsConfirmedAt }
            : {}),
        };
      });
      return {
        revisions,
        nextCursor: rows.length > query.limit ? revisions.at(-1)!.id : null,
      };
    },
    { isolationLevel: "RepeatableRead" }
  );
}

export async function restoreWritingRevision(
  userId: string,
  workspaceId: string,
  input: z.infer<typeof WritingRestoreZ>,
  directorTransaction?: import("./store").WritingTransaction
) {
  const restore = WritingRestoreZ.parse(input);
  const apply = async (tx: import("./store").WritingTransaction) => {
    const workspace = await lockWritingWorkspace(tx, userId, workspaceId);
    if (workspace.version !== restore.expectedVersion)
      throw new WritingStoreError(
        "服务器已有较新版本，请保留本地修改并重新载入"
      );
    const artifact = await tx.writingArtifact.findFirst({
      where: { id: restore.artifactId, workspaceId },
    });
    if (!artifact?.currentRevisionId)
      throw new WritingStoreError("找不到可恢复的稿件", 404);
    const source = await tx.writingRevision.findFirst({
      where: { id: restore.revisionId, artifactId: artifact.id },
    });
    if (!source) throw new WritingStoreError("找不到历史版本", 404);
    if (source.candidate && !heldRevision(source.inputManifest))
      throw new WritingStoreError("候选稿请通过采用候选处理，不能从历史恢复");
    if (artifact.kind === "idea")
      return restoreWritingRequirementsDraft(tx, workspace, source);
    const before = await snapshotWritingWorkspace(tx, userId, workspaceId);
    if (artifact.kind === "plan") {
      const settings = WritingSettingsZ.parse(workspace.settings);
      const content = source.content as Record<string, unknown>;
      const units =
        content && Array.isArray(content.units) ? content.units : [];
      const incompatible =
        units.length !== writingUnitCount(settings) ||
        units.some((raw, index) => {
          const unit =
            raw && typeof raw === "object"
              ? (raw as Record<string, unknown>)
              : {};
          return (
            unit.order !== index + 1 ||
            unit.key !== writingUnitKey(settings, index + 1, before.units) ||
            unit.unitType !== writingUnitType(settings)
          );
        });
      if (incompatible)
        throw new WritingStoreError(
          "历史规划与当前集数或体裁不一致，请先调整写作规格后再恢复"
        );
    }
    if (!before.artifacts.some((item) => item.id === artifact.id))
      throw new WritingStoreError("该稿件不在当前规划中，请先调整规划后再恢复");
    const last = await tx.writingRevision.aggregate({
      where: { artifactId: artifact.id },
      _max: { number: true },
    });
    // A→B→A 也创建新因果版本；旧审核和结构投影不得随相同文本复活。
    const revision = await tx.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: (last._max.number ?? 0) + 1,
        text: source.text,
        content: writingJson(source.content),
        contentHash: stableHash({
          content: source.content,
          text: source.text,
        }),
        dependenciesHash: computeWritingDependencies(
          before,
          artifact.kind as WritingArtifactKind,
          artifact.unitKey
        ),
        inputManifest: writingJson({
          manual: true,
          parentRevisionId: artifact.currentRevisionId,
          restoredFromRevisionId: source.id,
          skills:
            (source.inputManifest as { skills?: unknown } | null)?.skills ?? [],
        }),
        source: "human",
      },
    });
    await tx.writingArtifact.update({
      where: { id: artifact.id },
      data: {
        currentRevisionId: revision.id,
        version: { increment: 1 },
        locked: directorTransaction ? artifact.locked : true,
        confirmed: false,
        stale: false,
        projectionStatus: "stale",
      },
    });
    const after = await snapshotWritingWorkspace(tx, userId, workspaceId);
    const affected = new Set(
      after.artifacts
        .filter((a) => a.id !== artifact.id && a.stale)
        .map((a) => a.id)
    );
    if (artifact.kind === "script") {
      const later = await tx.writingArtifact.findMany({
        where: { workspaceId, kind: "script", id: { not: artifact.id } },
        select: { id: true, unitKey: true },
      });
      later
        .filter(
          (a) =>
            writingUnitKeyOrder(a.unitKey) >
            writingUnitKeyOrder(artifact.unitKey)
        )
        .forEach((a) => affected.add(a.id));
    }
    if (affected.size)
      await tx.writingArtifact.updateMany({
        where: { id: { in: [...affected] } },
        data: { stale: true, confirmed: false },
      });
    await tx.writingWorkspace.update({
      where: { id: workspaceId },
      data: {
        version: { increment: 1 },
        runEpoch: { increment: 1 },
        status: "paused",
        error: null,
        activeJobId: null,
      },
    });
    await tx.writingJob.updateMany({
      where: { workspaceId, status: "QUEUED" },
      data: { status: "CANCELLED", stopRequestedAt: new Date() },
    });
    await tx.writingJob.updateMany({
      where: {
        workspaceId,
        status: { in: ["CLAIMED", "SUBMITTING", "PROCESSING", "COMMITTING"] },
      },
      data: { stopRequestedAt: new Date() },
    });
    return snapshotWritingWorkspace(tx, userId, workspaceId);
  };
  return directorTransaction
    ? apply(directorTransaction)
    : prisma.$transaction(apply, { maxWait: 10_000, timeout: 20_000 });
}
