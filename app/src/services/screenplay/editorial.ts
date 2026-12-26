import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  writingUpstreamKinds,
  writingUpstreamReady,
  WritingBeatsZ,
  WritingOutlineZ,
  WritingPlanZ,
  WritingScriptTextZ,
  WritingScriptZ,
  WritingSkeletonZ,
} from "@/lib/screenplay/contracts";
import { QualityReviewOutputZ } from "@/lib/screenplay/quality-review";
import type {
  WritingArtifactKind,
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  formatWritingArtifact,
  readWritingReviewResponse,
  validateWritingContent,
} from "./generation";
import {
  buildWritingGenerationContext,
  computeWritingDependencies,
  lockWritingWorkspace,
  snapshotWritingWorkspace,
  syncWritingPlanUnits,
  writingJson,
  writingWorkflowSnapshot,
  WritingStoreError,
  type WritingTransaction,
} from "./store";

const key = z.string().min(1).max(128);
const version = z.number().int().positive();
const globalTarget = {
  expectedVersion: version,
  expectedRevisionId: key.optional(),
};
export const WritingEditorialGlobalZ = z.discriminatedUnion("kind", [
  z.object({
    ...globalTarget,
    kind: z.literal("skeleton"),
    content: WritingSkeletonZ,
  }),
  z.object({ ...globalTarget, kind: z.literal("plan"), content: WritingPlanZ }),
]);
export const WritingEditorialStructureZ = z.object({
  unitKey: key,
  expectedVersion: version,
  expectedPlanRevisionId: key,
  expectedScriptRevisionId: key,
  expectedOutlineRevisionId: key.optional(),
  expectedBeatsRevisionId: key.optional(),
  outline: WritingOutlineZ,
  beats: WritingBeatsZ,
  script: WritingScriptZ.omit({ text: true }),
});

export const WritingEditorialReviewZ = z.object({
  kind: z.enum([
    "skeleton",
    "plan",
    "outline",
    "beats",
    "script",
    "final_review",
  ]),
  unitKey: key,
  expectedVersion: version,
  revisionId: key,
  contentHash: key,
  dependenciesHash: key,
  reviewer: z.object({
    type: z.enum(["human", "codex", "creation_agent"]),
    name: z.string().trim().min(1).max(100),
  }),
  report: QualityReviewOutputZ,
});

async function lockEditorialWorkspace(
  tx: WritingTransaction,
  owner: string,
  workspaceId: string,
  expectedVersion: number
) {
  const workspace = await lockWritingWorkspace(tx, owner, workspaceId);
  if (workspace.version !== expectedVersion)
    throw new WritingStoreError("工作区版本已变化，请先核对当前稿件");
  if (workspace.activeJobId)
    throw new WritingStoreError("当前有写作任务，请等待任务结束");
  return writingWorkflowSnapshot(
    await snapshotWritingWorkspace(tx, owner, workspaceId)
  );
}

function requireEditorialUpstream(
  snapshot: WritingSnapshot,
  kind: WritingArtifactKind,
  unitKey: string
) {
  for (const required of writingUpstreamKinds(kind)) {
    const key =
      required === "skeleton" || required === "plan" ? "global" : unitKey;
    if (
      !writingUpstreamReady(
        snapshot.artifacts.find((a) => a.kind === required && a.unitKey === key)
      )
    )
      throw new WritingStoreError(
        `请先完成上游稿件 ${key}/${required} 的当前审核`
      );
  }
}

export async function saveWritingEditorialGlobal(
  owner: string,
  workspaceId: string,
  raw: unknown
) {
  const input = WritingEditorialGlobalZ.parse(raw);
  return prisma.$transaction(
    async (tx) => {
      const snapshot = await lockEditorialWorkspace(
        tx,
        owner,
        workspaceId,
        input.expectedVersion
      );
      const unitKey = "global";
      const { kind, content } = input;
      const current = snapshot.artifacts.find(
        (artifact) => artifact.kind === kind && artifact.unitKey === unitKey
      );
      if ((current?.revisionId || undefined) !== input.expectedRevisionId)
        throw new WritingStoreError("全局稿件版本已变化");
      if (!snapshot.requirementsBaseline)
        throw new WritingStoreError("请先确认故事需求基准");
      requireEditorialUpstream(snapshot, kind, unitKey);
      const ctx = await buildWritingGenerationContext(
        tx,
        owner,
        workspaceId,
        kind,
        kind,
        unitKey
      );
      const problems = validateWritingContent(kind, content, ctx);
      if (problems.length)
        throw new WritingStoreError(problems.join("。"), 400);
      const text = formatWritingArtifact(kind, content);
      const contentHash = stableHash({ content, text });
      const dependenciesHash = computeWritingDependencies(
        snapshot,
        kind,
        unitKey
      );
      if (
        current?.projectionStatus === "current" &&
        !current.stale &&
        current.contentHash === contentHash &&
        current.dependenciesHash === dependenciesHash
      )
        return snapshotWritingWorkspace(tx, owner, workspaceId);
      await saveStructuredRevision(tx, workspaceId, unitKey, kind, current, {
        text,
        content: writingJson(content),
        contentHash,
        dependenciesHash,
      });
      if (input.kind === "plan")
        await syncWritingPlanUnits(tx, workspaceId, input.content.units);
      await tx.writingWorkspace.update({
        where: { id: workspaceId },
        data: {
          version: { increment: 1 },
          status: "needs_review",
          error: null,
        },
      });
      return snapshotWritingWorkspace(tx, owner, workspaceId);
    },
    { timeout: 30_000 }
  );
}

export async function saveWritingEditorialStructure(
  owner: string,
  workspaceId: string,
  raw: unknown
) {
  const input = WritingEditorialStructureZ.parse(raw);
  return prisma.$transaction(
    async (tx) => {
      let snapshot = await lockEditorialWorkspace(
        tx,
        owner,
        workspaceId,
        input.expectedVersion
      );
      const { unitKey } = input;
      const unit = snapshot.units.find(
        (item) => item.key === unitKey && item.unitType === "episode"
      );
      const find = (kind: WritingArtifactKind, targetKey = unitKey) =>
        snapshot.artifacts.find(
          (artifact) => artifact.kind === kind && artifact.unitKey === targetKey
        );
      const plan = find("plan", "global");
      const original = find("script");
      if (
        !unit ||
        !plan ||
        plan.revisionId !== input.expectedPlanRevisionId ||
        !WritingPlanZ.safeParse(plan.content).success
      )
        throw new WritingStoreError("版本绑定的分集规划不存在或结构已变化");
      requireEditorialUpstream(snapshot, "outline", unitKey);
      if (
        !original ||
        original.revisionId !== input.expectedScriptRevisionId ||
        !WritingScriptTextZ.safeParse(original.text).success
      )
        throw new WritingStoreError("版本绑定的人工正文不存在或已变化");
      const stages = [
        {
          kind: "outline",
          expected: input.expectedOutlineRevisionId,
          content: input.outline,
        },
        {
          kind: "beats",
          expected: input.expectedBeatsRevisionId,
          content: input.beats,
        },
        {
          kind: "script",
          expected: input.expectedScriptRevisionId,
          content: { ...input.script, text: original.text },
        },
      ] as const;
      let changed = false;
      for (const { kind, expected, content } of stages) {
        const current = find(kind);
        if ((current?.revisionId || undefined) !== expected)
          throw new WritingStoreError(`已保存的 ${kind} 版本已变化`);
        const ctx = await buildWritingGenerationContext(
          tx,
          owner,
          workspaceId,
          kind,
          kind,
          unitKey
        );
        const problems = validateWritingContent(kind, content, ctx);
        if (problems.length)
          throw new WritingStoreError(problems.join("。"), 400);
        const text =
          kind === "script"
            ? original.text
            : formatWritingArtifact(kind, content);
        const contentHash = stableHash({ content, text });
        const dependenciesHash = computeWritingDependencies(
          snapshot,
          kind,
          unitKey
        );
        if (
          current?.projectionStatus === "current" &&
          !current.stale &&
          current.contentHash === contentHash &&
          current.dependenciesHash === dependenciesHash
        )
          continue;
        await saveStructuredRevision(tx, workspaceId, unitKey, kind, current, {
          text,
          content: writingJson(content),
          contentHash,
          dependenciesHash,
        });
        changed = true;
        snapshot = writingWorkflowSnapshot(
          await snapshotWritingWorkspace(tx, owner, workspaceId)
        );
      }
      if (!changed) return snapshotWritingWorkspace(tx, owner, workspaceId);
      await tx.writingWorkspace.update({
        where: { id: workspaceId },
        data: {
          version: { increment: 1 },
          status: "needs_review",
          error: null,
        },
      });
      return snapshotWritingWorkspace(tx, owner, workspaceId);
    },
    { timeout: 30_000 }
  );
}

async function saveStructuredRevision(
  tx: WritingTransaction,
  workspaceId: string,
  unitKey: string,
  kind: WritingArtifactKind,
  current: WritingArtifactSnapshot | undefined,
  data: {
    text: string;
    content: ReturnType<typeof writingJson>;
    contentHash: string;
    dependenciesHash: string;
  }
) {
  const artifact = await tx.writingArtifact.upsert({
    where: { workspaceId_kind_unitKey: { workspaceId, kind, unitKey } },
    create: { workspaceId, kind, unitKey },
    update: {},
  });
  const last = await tx.writingRevision.aggregate({
    where: { artifactId: artifact.id },
    _max: { number: true },
  });
  const revision = await tx.writingRevision.create({
    data: {
      ...data,
      artifactId: artifact.id,
      number: (last._max.number ?? 0) + 1,
      source: "human",
      inputManifest: writingJson({
        manual: true,
        structured: true,
        parentRevisionId: current?.revisionId || undefined,
      }),
    },
  });
  await tx.writingArtifact.update({
    where: { id: artifact.id },
    data: {
      currentRevisionId: revision.id,
      version: { increment: 1 },
      locked: true,
      confirmed: false,
      stale: false,
      projectionStatus: "current",
    },
  });
}

export async function saveWritingEditorialReview(
  owner: string,
  workspaceId: string,
  raw: unknown
) {
  const input = WritingEditorialReviewZ.parse(raw);
  return prisma.$transaction(
    async (tx) => {
      const snapshot = await lockEditorialWorkspace(
        tx,
        owner,
        workspaceId,
        input.expectedVersion
      );
      const final = input.kind === "final_review";
      const kind = input.kind === "final_review" ? "plan" : input.kind;
      const global = kind === "skeleton" || kind === "plan";
      const { unitKey } = input;
      if (
        global
          ? unitKey !== "global"
          : !snapshot.units.some((unit) => unit.key === unitKey)
      )
        throw new WritingStoreError("审核范围与当前规划不符", 400);
      const target = snapshot.artifacts.find(
        (artifact) => artifact.kind === kind && artifact.unitKey === unitKey
      );
      if (
        !target ||
        target.stale ||
        target.projectionStatus !== "current" ||
        target.revisionId !== input.revisionId ||
        target.contentHash !== input.contentHash ||
        target.dependenciesHash !== input.dependenciesHash
      )
        throw new WritingStoreError("审核所绑定的当前已解析稿件或依赖已变化");
      requireEditorialUpstream(snapshot, kind, unitKey);
      if (final && !writingUpstreamReady(target))
        throw new WritingStoreError("请先通过当前规划审核");
      if (final) {
        const evidence = [
          ...input.report.dimensions.flatMap((dimension) => dimension.evidence),
          ...input.report.issues.flatMap((issue) => issue.evidence),
          ...input.report.chains.flatMap((chain) =>
            chain.steps.map((step) => step.evidence)
          ),
        ];
        const coveredRevisions = new Set(
          evidence.map((citation) => citation.revisionId)
        );
        const uncitedEpisodes = snapshot.units.filter(
          (unit) =>
            input.report.coveredEpisodes.includes(unit.order) &&
            !snapshot.artifacts.some(
              (artifact) =>
                artifact.kind === "script" &&
                artifact.unitKey === unit.key &&
                coveredRevisions.has(artifact.revisionId)
            )
        );
        if (uncitedEpisodes.length)
          throw new WritingStoreError(
            `终审缺少第 ${uncitedEpisodes.map(({ order }) => order).join("、")} 集当前正文引文`,
            400
          );
      }
      const action = final ? "final_review" : "review";
      const ctx = await buildWritingGenerationContext(
        tx,
        owner,
        workspaceId,
        action,
        kind,
        unitKey
      );
      const label = {
        codex: "Codex 审读",
        human: "人工审读",
        creation_agent: "创作 Agent 审读",
      }[input.reviewer.type];
      const result = readWritingReviewResponse(
        JSON.stringify(input.report),
        ctx,
        `${label} · ${input.reviewer.name}`,
        undefined,
        true
      );
      const report = {
        ...result.review!,
        editorialReviewer: input.reviewer,
        action,
      };
      await tx.writingReview.create({
        data: {
          revisionId: target.revisionId,
          contentHash: target.contentHash,
          dependenciesHash: target.dependenciesHash,
          status: report.status,
          report: writingJson(report),
        },
      });
      await tx.writingWorkspace.update({
        where: { id: workspaceId },
        data: {
          version: { increment: 1 },
          status:
            final && report.status === "pass" ? "completed" : "needs_review",
          error: null,
        },
      });
      return snapshotWritingWorkspace(tx, owner, workspaceId);
    },
    { timeout: 30_000 }
  );
}
