import type { Prisma } from "@prisma/client";
import type { DramaScriptArtifact } from "@/types/drama";
import { scriptToInputText } from "@/lib/drama-to-scenes";
import { stableHash } from "@/lib/stable-hash";
import {
  dramaAgentWritingOperation,
  dramaAgentWritingSettings,
} from "@/lib/screenplay/drama-agent-platform";
import {
  computeWritingDependencies,
  createWritingWorkspace,
  readWritingWorkspace,
  snapshotWritingWorkspace,
  writingJson,
} from "./store";
import { prisma } from "@/lib/prisma";

/** 剧本 Agent 与平台剧本工作区之间的唯一适配层。 */
export { dramaAgentWritingOperation, dramaAgentWritingSettings };

export async function ensureDramaAgentWorkspace(input: {
  userId: string;
  projectId: string;
  title: string;
  artifactInput: Pick<
    DramaScriptArtifact,
    "worldview" | "style" | "aspectRatio"
  > &
    Partial<Pick<DramaScriptArtifact, "filmTitle" | "genre" | "durationSec">>;
  episodeCount?: number;
  model?: { configId?: string; modelId?: string };
}) {
  const operationId = dramaAgentWritingOperation(input.projectId);
  const existing = await prisma.writingWorkspace.findFirst({
    where: { userId: input.userId, operationId, deletedAt: null },
    select: { id: true },
  });
  if (existing) return readWritingWorkspace(input.userId, existing.id);
  return createWritingWorkspace(input.userId, {
    operationId,
    title: input.title.trim() || "未命名剧本",
    settings: dramaAgentWritingSettings(
      input.artifactInput,
      input.episodeCount ?? 1,
      input.model
    ),
  });
}

/** 逐集幂等保存。正文、结构化镜头、审核和历史版本都进入平台工作区。 */
export async function saveDramaAgentEpisodeInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    projectId: string;
    title: string;
    episodeNumber: number;
    artifact: DramaScriptArtifact;
  }
) {
  const operationId = dramaAgentWritingOperation(input.projectId);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-workspace:${operationId}`}, 0))`;
  const workspace = await tx.writingWorkspace.findFirst({
    where: { userId: input.userId, operationId, deletedAt: null },
  });
  if (!workspace) {
    throw new Error("剧本 Agent 工作区不存在，请先创建工作区");
  }
  const unitKey = `episode-${input.episodeNumber}`;
  await tx.writingUnit.upsert({
    where: { workspaceId_key: { workspaceId: workspace.id, key: unitKey } },
    create: {
      workspaceId: workspace.id,
      key: unitKey,
      order: input.episodeNumber,
      unitType: "episode",
      title: `第${input.episodeNumber}集`,
      summary: input.artifact.logline,
    },
    update: {
      title: `第${input.episodeNumber}集`,
      summary: input.artifact.logline,
    },
  });
  const snapshot = await snapshotWritingWorkspace(
    tx,
    input.userId,
    workspace.id
  );
  const dependency = computeWritingDependencies(snapshot, "script", unitKey);
  const text = scriptToInputText(input.artifact);
  const content = {
    ...JSON.parse(JSON.stringify(input.artifact)),
    platformSource: "drama-script-agent",
    episodeNumber: input.episodeNumber,
    hookReviewStatus: input.artifact.hookReview?.status ?? "UNKNOWN",
    hookReviewFingerprint: input.artifact.hookReview?.inputFingerprint,
    hookReviewVersion: input.artifact.hookReview?.version,
  } as Record<string, unknown>;
  const contentHash = stableHash({ content, text });
  const artifact = await tx.writingArtifact.upsert({
    where: {
      workspaceId_kind_unitKey: {
        workspaceId: workspace.id,
        kind: "script",
        unitKey,
      },
    },
    create: { workspaceId: workspace.id, kind: "script", unitKey },
    update: {},
  });
  const current = artifact.currentRevisionId
    ? await tx.writingRevision.findUnique({
        where: { id: artifact.currentRevisionId },
        select: { id: true, contentHash: true },
      })
    : null;
  let revisionId = current?.id;
  if (!current || current.contentHash !== contentHash) {
    const last = await tx.writingRevision.aggregate({
      where: { artifactId: artifact.id },
      _max: { number: true },
    });
    const revision = await tx.writingRevision.create({
      data: {
        artifactId: artifact.id,
        number: (last._max.number ?? 0) + 1,
        content: writingJson(content),
        text,
        contentHash,
        dependenciesHash: dependency,
        inputManifest: writingJson({
          source: "drama-script-agent",
          projectId: input.projectId,
          episodeNumber: input.episodeNumber,
          hookReviewStatus: input.artifact.hookReview?.status ?? "UNKNOWN",
          hookReviewFingerprint: input.artifact.hookReview?.inputFingerprint,
          hookReviewVersion: input.artifact.hookReview?.version,
        }),
        source: "ai_agent",
      },
    });
    revisionId = revision.id;
  }
  await tx.writingArtifact.update({
    where: { id: artifact.id },
    data: {
      currentRevisionId: revisionId,
      version: { increment: current?.contentHash === contentHash ? 0 : 1 },
      stale: false,
      // 钩子审核属于 Agent 专用审核，不能冒充平台十维正文审核。
      confirmed: false,
      projectionStatus: "current",
    },
  });
  await tx.writingWorkspace.update({
    where: { id: workspace.id },
    data: {
      status: "needs_review",
      error: "已写入平台工作区，等待剧本正文审核",
      version: { increment: 1 },
    },
  });
  return {
    workspaceId: workspace.id,
    unitKey,
    revisionId,
    hookReviewStatus: input.artifact.hookReview?.status ?? "UNKNOWN",
  };
}

export async function saveDramaAgentEpisode(input: {
  userId: string;
  projectId: string;
  title: string;
  episodeNumber: number;
  artifact: DramaScriptArtifact;
}) {
  return prisma.$transaction((tx) =>
    saveDramaAgentEpisodeInTransaction(tx, input)
  );
}
