import { clipWithin } from "@/lib/segment-planning";
import { readVideoClipLimit } from "../storyboard/clip-limit";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import { stableHash } from "@/lib/stable-hash";
import { screenplayStoryboardReferences } from "./storyboard-references";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import {
  type TimedDocument,
  emptyTimedDocument,
  timedDocumentSchema,
} from "@/lib/timed-storyboard";
import { WritingHttpError } from "./errors";
import {
  lockWritingWorkspace,
  snapshotWritingWorkspace,
  readWritingWorkspace,
  writingWorkflowSnapshot,
} from "./store";

export async function readEpisodeProduction(
  userId: string,
  workspaceId: string,
  input: { unitKey: string; revisionId: string; expectedVersion: number }
) {
  const snapshot = await readWritingWorkspace(userId, workspaceId);
  const unit = snapshot.units.find((u) => u.key === input.unitKey);
  const script = snapshot.artifacts.find(
    (a) =>
      a.kind === "script" &&
      a.unitKey === input.unitKey &&
      a.revisionId === input.revisionId
  );
  if (
    snapshot.version !== input.expectedVersion ||
    !unit ||
    !script?.text.trim()
  )
    throw new WritingHttpError("剧本版本已变化，请刷新后再核对素材。", 409);
  const manifest = writingProductionManifest(script, unit, snapshot);
  const references = await screenplayStoryboardReferences(
    userId,
    screenplayStoryboardBlock(unit.order, unit.title, script.text)
  );
  return { manifest, references };
}

function checkedSource(
  snapshot: ReturnType<typeof writingWorkflowSnapshot>,
  unitKey: string,
  revisionId: string,
  expectedVersion?: number
) {
  const unit = snapshot.units.find(({ key }) => key === unitKey);
  const script = snapshot.artifacts.find(
    (item) => item.kind === "script" && item.unitKey === unitKey
  );
  if (
    (expectedVersion !== undefined && expectedVersion !== snapshot.version) ||
    !unit ||
    unit.unitType !== "episode" ||
    !script ||
    script.revisionId !== revisionId
  )
    throw new WritingHttpError(
      "当前分集正文版本已变化，请从剧本撰写重新打开当前集。",
      409
    );
  const manifest = writingProductionManifest(script, unit, snapshot);
  if (manifest.blockers.length)
    throw new WritingHttpError(manifest.blockers[0], 409);
  const source = screenplayStoryboardBlock(unit.order, unit.title, script.text);
  const production = {
    contentHash: script.contentHash,
    dependenciesHash: script.dependenciesHash,
    requirementsRevisionId: manifest.source.requirements?.revisionId ?? null,
    planRevisionId:
      manifest.source.upstream.find((item) => item.kind === "plan")
        ?.revisionId ?? null,
    storyboardSourceHash: stableHash(source),
  };
  return { source, production, script, unit };
}

// 历史分镜仍可查看、编辑和下载。重新调用导演之前再核对一次正文及其上游依赖。
export async function verifyDirectorSource(
  userId: string,
  document: TimedDocument,
  tx?: Prisma.TransactionClient
) {
  const binding = document.screenplay;
  if (!binding) return;
  if (tx) await lockWritingWorkspace(tx, userId, binding.workspaceId);
  const snapshot = writingWorkflowSnapshot(
    await snapshotWritingWorkspace(tx ?? prisma, userId, binding.workspaceId)
  );
  const { source, production } = checkedSource(
    snapshot,
    binding.unitKey,
    binding.revisionId
  );
  if (
    document.source !== source ||
    (binding.production &&
      (binding.production.contentHash !== production.contentHash ||
        binding.production.dependenciesHash !== production.dependenciesHash ||
        binding.production.storyboardSourceHash !==
          production.storyboardSourceHash))
  )
    throw new WritingHttpError(
      "分镜来源已变化，请从剧本撰写重新打开当前集。",
      409
    );
}

export async function prepareScreenplayStoryboard(
  userId: string,
  workspaceId: string,
  unitKey: string,
  revisionId: string,
  expectedVersion?: number
) {
  const limit = await readVideoClipLimit(userId);
  return prisma.$transaction(async (tx) => {
    await lockWritingWorkspace(tx, userId, workspaceId);
    const snapshot = writingWorkflowSnapshot(
      await snapshotWritingWorkspace(tx, userId, workspaceId)
    );
    const { source, production, script, unit } = checkedSource(
      snapshot,
      unitKey,
      revisionId,
      expectedVersion
    );
    const spec = snapshot.settings.specification;
    if (spec.medium !== "short_drama")
      throw new WritingHttpError("此入口用于短剧分集正文。", 409);
    const boardKey = `script-${revisionId}`;
    const scope = `standalone:${boardKey}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`timed-storyboard:${userId}:${scope}`}, 0))`;
    const saved = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope },
      orderBy: { version: "desc" },
    });
    if (!saved) {
      const settings = snapshot.settings;
      const document = timedDocumentSchema.parse({
        ...emptyTimedDocument,
        filename: `${snapshot.title} · 第${unit.order}集`.slice(0, 200),
        source,
        screenplay: {
          production,
          workspaceId,
          unitKey,
          revisionId,
          revisionNumber: script.revisionNumber ?? script.version,
          style: settings.style,
          configId: settings.configId,
          modelId: settings.modelId,
        },
        options: {
          ...emptyTimedDocument.options,
          clipSec: clipWithin(limit),
          aspect: settings.aspectRatio,
          minSec:
            spec.secondsRange?.min ??
            Math.max(
              1,
              Math.min(600, Math.round(spec.targetEpisodeSeconds * 0.9))
            ),
          maxSec:
            spec.secondsRange?.max ??
            Math.min(600, Math.round(spec.targetEpisodeSeconds * 1.1)),
          skill: settings.technique ?? "live_drama",
        },
      });
      await tx.timedStoryboardRevision.create({
        data: {
          userId,
          scope,
          version: 1,
          document: document as Prisma.InputJsonValue,
        },
      });
    } else {
      const previous = timedDocumentSchema.parse(saved.document);
      const binding = previous.screenplay;
      // 已有分镜保留人工修改，旧版本按正文和来源身份兼容，避免不相关规划更新使本集被重建。
      if (
        !binding ||
        binding.revisionId !== revisionId ||
        binding.workspaceId !== workspaceId ||
        binding.unitKey !== unitKey ||
        previous.source !== source ||
        (binding.production &&
          (binding.production.contentHash !== production.contentHash ||
            binding.production.dependenciesHash !==
              production.dependenciesHash ||
            binding.production.storyboardSourceHash !==
              production.storyboardSourceHash))
      )
        throw new WritingHttpError(
          "该分镜工作区已有其他来源，请从已保存的分镜列表核对。",
          409
        );
    }
    return { href: `/storyboards?board=${boardKey}&episodeId=${unit.order}` };
  });
}
