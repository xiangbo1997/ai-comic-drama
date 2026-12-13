import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  finalReviewMatchesScripts,
  WritingScriptZ,
} from "@/lib/screenplay/contracts";
import { applySelectedRepair } from "@/lib/screenplay/selected-repair";
import { writingRepairRegressions } from "@/lib/screenplay/repair-regression";
import type {
  WritingGenerationContext,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { validateWritingContent } from "./generation";
import {
  lockWritingWorkspace,
  reviewSnapshot,
  snapshotWritingWorkspace,
  writingJson,
  WritingStoreError,
  type WritingTransaction,
} from "./store";

const id = z.string().trim().min(1).max(128);
const expectedVersion = z.number().int().nonnegative();
export const WritingRepairBatchZ = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare"),
    expectedVersion,
    reviewId: id,
    issueId: id,
    patches: z
      .array(
        z.object({
          revisionId: id,
          before: z.string().min(4).max(2000),
          after: z.string().max(4000),
        })
      )
      .min(2)
      .max(10),
  }),
  z.object({
    action: z.literal("apply"),
    expectedVersion,
    candidateRevisionIds: z.array(id).min(2).max(10),
  }),
]);

type Request = z.infer<typeof WritingRepairBatchZ>;
export const WritingBatchRepairManifestZ = z.object({
  batchId: id,
  reviewId: id,
  issueId: id,
  baseRevisionId: id,
  memberBaseRevisionIds: z.array(id).min(2).max(10),
});

function requireCurrentFinalIssue(
  state: WritingSnapshot,
  reviewId: string,
  issueId: string
) {
  const report = state.finalReview;
  const issue = report?.issues.find(({ id }) => id === issueId);
  if (
    report?.id !== reviewId ||
    !finalReviewMatchesScripts(state) ||
    !issue ||
    issue.status !== "FIX_REQUIRED" ||
    issue.followUp ||
    !issue.crossEpisode ||
    !issue.episodes ||
    issue.episodes.length < 2
  )
    throw new WritingStoreError(
      "终审或跨集问题已变化，请审核当前版本并重新定位"
    );
  return { issue, episodes: issue.episodes };
}

async function prepareBatch(
  tx: WritingTransaction,
  state: WritingSnapshot,
  input: Extract<Request, { action: "prepare" }>
) {
  const { issue, episodes } = requireCurrentFinalIssue(
    state,
    input.reviewId,
    input.issueId
  );
  const revisionIds = input.patches.map(({ revisionId }) => revisionId);
  const batchId = randomUUID();
  if (
    new Set(revisionIds).size !== input.patches.length ||
    new Set(episodes).size !== input.patches.length
  )
    throw new WritingStoreError("请为问题涉及的各集分别填写一处原文替换", 400);
  for (const patch of input.patches) {
    const target = state.artifacts.find(
      ({ kind, revisionId }) =>
        kind === "script" && revisionId === patch.revisionId
    );
    const unit = state.units.find(({ key }) => key === target?.unitKey);
    if (!target || !unit || !episodes.includes(unit.order) || target.locked)
      throw new WritingStoreError(
        "涉及分集已变化或被锁定，请打开对应分集核对原稿"
      );
    const matched =
      issue.citations
        ?.filter(
          ({ revisionId, episode }) =>
            revisionId === target.revisionId && episode === unit.order
        )
        .map(({ quote }) => quote) ?? [];
    const repairIssue = {
      ...issue,
      id: input.issueId,
      number: 1,
      matched,
      canConfirm: true,
      actionable: true,
    };
    const context: WritingGenerationContext = {
      settings: state.settings,
      action: "revise",
      artifactKind: "script",
      unitKey: target.unitKey,
      unit,
      units: state.units,
      artifacts: state.artifacts,
      author: null,
      referenceExcerpts: [],
      target,
      review: {
        ...target.review!,
        status: "needs_review",
        issues: [
          { ...repairIssue, repair: "automatic", evidence: patch.before },
        ],
      },
    };
    let candidate;
    try {
      candidate = applySelectedRepair(
        target,
        [repairIssue],
        {
          edits: [
            {
              issueId: input.issueId,
              field: "text",
              before: patch.before,
              after: patch.after,
            },
          ],
        },
        () => target.text
      );
    } catch (error) {
      throw new WritingStoreError(
        `第${unit.order}集：${error instanceof Error ? error.message : "无法定位所选原句"}`,
        400
      );
    }
    if (!WritingScriptZ.safeParse(candidate.content).success)
      throw new WritingStoreError(
        `第${unit.order}集的修复未形成完整剧本，请先核对正文结构`,
        400
      );
    const errors = [
      ...validateWritingContent("script", candidate.content, context),
      ...writingRepairRegressions(context, candidate.content, candidate.text),
    ];
    if (errors.length)
      throw new WritingStoreError(`第${unit.order}集：${errors[0]}`, 400);
    const last = await tx.writingRevision.aggregate({
      where: { artifactId: target.id },
      _max: { number: true },
    });
    await tx.writingRevision.create({
      data: {
        artifactId: target.id,
        number: (last._max.number ?? 0) + 1,
        text: candidate.text,
        content: writingJson(candidate.content),
        contentHash: stableHash(candidate),
        dependenciesHash: target.dependenciesHash,
        candidate: true,
        source: "human",
        inputManifest: writingJson({
          batchRepair: {
            batchId,
            reviewId: input.reviewId,
            issueId: input.issueId,
            baseRevisionId: target.revisionId,
            memberBaseRevisionIds: revisionIds,
          },
        }),
      },
    });
  }
}

async function applyBatch(
  tx: WritingTransaction,
  state: WritingSnapshot,
  input: Extract<Request, { action: "apply" }>
) {
  const revisions = await tx.writingRevision.findMany({
    where: {
      id: { in: input.candidateRevisionIds },
      candidate: true,
      artifact: { workspaceId: state.id, kind: "script" },
    },
    include: {
      artifact: true,
      reviews: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const members = revisions.map((revision) => ({
    revision,
    manifest: WritingBatchRepairManifestZ.safeParse(
      (revision.inputManifest as { batchRepair?: unknown })?.batchRepair
    ).data,
  }));
  const batch = members[0]?.manifest;
  if (
    !batch ||
    members.length !== input.candidateRevisionIds.length ||
    members.length !== batch.memberBaseRevisionIds.length ||
    new Set(members.map(({ manifest }) => manifest?.baseRevisionId)).size !==
      members.length ||
    members.some(
      ({ manifest }) =>
        manifest?.batchId !== batch.batchId ||
        !batch.memberBaseRevisionIds.includes(manifest.baseRevisionId)
    )
  )
    throw new WritingStoreError("请选择同一跨集修复的全部候选", 400);
  requireCurrentFinalIssue(state, batch.reviewId, batch.issueId);

  for (const { revision, manifest } of members) {
    const artifact = state.artifacts.find(
      ({ id }) => id === revision.artifactId
    );
    if (
      !artifact ||
      artifact.revisionId !== manifest?.baseRevisionId ||
      artifact.locked ||
      artifact.stale ||
      revision.dependenciesHash !== artifact.dependenciesHash
    )
      throw new WritingStoreError(
        "原稿、人工锁或依赖发生变化，请按当前终审重新预览"
      );
    const report = revision.reviews[0] && reviewSnapshot(revision.reviews[0]);
    if (
      report?.status !== "pass" ||
      report.action !== "review" ||
      report.contentHash !== revision.contentHash ||
      report.dependenciesHash !== revision.dependenciesHash ||
      !report.readManifest.some(
        ({ id, hash }) => id === revision.id && hash === revision.contentHash
      )
    )
      throw new WritingStoreError("请等待全部分集候选通过独立复审后再采用");
  }
  for (const { revision } of members) {
    await tx.writingRevision.update({
      where: { id: revision.id },
      data: { candidate: false },
    });
    await tx.writingArtifact.update({
      where: { id: revision.artifactId },
      data: {
        currentRevisionId: revision.id,
        version: { increment: 1 },
        confirmed: false,
      },
    });
  }
}

export async function writingRepairBatch(
  userId: string,
  workspaceId: string,
  input: Request
) {
  return prisma.$transaction(async (tx) => {
    const workspace = await lockWritingWorkspace(tx, userId, workspaceId);
    if (workspace.version !== input.expectedVersion || workspace.activeJobId)
      throw new WritingStoreError(
        "工作区已更新或任务正在执行，请完成任务后刷新重试"
      );
    const state = await snapshotWritingWorkspace(tx, userId, workspaceId);
    if (input.action === "prepare") await prepareBatch(tx, state, input);
    else await applyBatch(tx, state, input);
    await tx.writingWorkspace.update({
      where: { id: workspaceId },
      data: {
        version: { increment: 1 },
        ...(input.action === "apply"
          ? { status: "needs_review", error: null }
          : {}),
      },
    });
    return snapshotWritingWorkspace(tx, userId, workspaceId);
  });
}
