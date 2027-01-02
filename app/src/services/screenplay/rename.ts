import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  nameSwapRule,
  swapNamesDeep,
  swapStoryNames,
  type NameSwap,
} from "@/lib/screenplay/rejected-names";
import { writingPlanEpisodeInput } from "@/lib/screenplay/story-dependencies";
import {
  writingCreativeSettings,
  writingIdeaContent,
  writingStoryRequirements,
  type WritingConfirmedRequirements,
} from "@/lib/screenplay/story-requirements";
import type {
  WritingArtifactKind,
  WritingSettings,
} from "@/lib/screenplay/types";
import {
  computeWritingDependencies,
  liveJobs,
  lockWritingWorkspace,
  snapshotWritingWorkspace,
  writingJson,
  WritingStoreError,
} from "./store";

const ORDER: WritingArtifactKind[] = [
  "idea",
  "skeleton",
  "plan",
  "outline",
  "beats",
  "script",
];

/**
 * 整部作品换名字（文档 A21 第 3 条）。只换名字不改别的字，所以审核结论跟着新版走。
 * 每份稿另存新版，旧版留在历史。正在写的任务先停下，由调用方决定是否接着写。
 */
export async function renameWritingNames(
  userId: string,
  id: string,
  input: { expectedVersion: number; swaps: NameSwap[] }
) {
  const { swaps } = input;
  const rules = swaps.map(nameSwapRule).join("");
  // 作者说规则的那几句保留原话，新规则写在最前面。
  const story = (text: string) =>
    (text.includes(rules) ? "" : rules + "\n\n") + swapStoryNames(text, swaps);
  const creative = <T extends object>(value: T): T => {
    const next = swapNamesDeep(value, swaps) as T & { requirements?: unknown };
    const { requirements } = value as { requirements?: unknown };
    if (typeof requirements === "string")
      next.requirements = story(requirements);
    return next;
  };
  return prisma.$transaction(
    async (tx) => {
      const w = await lockWritingWorkspace(tx, userId, id);
      if (w.version !== input.expectedVersion)
        throw new WritingStoreError("剧本刚刚有更新，请再说一次。", 409);
      const before = await snapshotWritingWorkspace(tx, userId, id);
      const running = !!before.activeJob || before.status === "running";
      await tx.writingJob.updateMany({
        where: { workspaceId: id, status: { in: liveJobs } },
        data: { stopRequestedAt: new Date() },
      });
      await tx.writingJob.updateMany({
        where: { workspaceId: id, status: "QUEUED" },
        data: { status: "CANCELLED", error: "作者换了名字，按新名字重新排队" },
      });
      const title = swapNamesDeep(before.title, swaps);
      const settings: WritingSettings = {
        ...before.settings,
        ...creative(writingCreativeSettings(before.settings)),
      };
      if (settings.requirements.length > 20_000)
        throw new WritingStoreError(
          "故事要求已经很长，放不下新名字。请先在故事卡里精简，再说一次。"
        );
      const baseline = before.requirementsBaseline;
      const nextBaseline: WritingConfirmedRequirements | null | undefined =
        baseline && {
          ...creative(baseline),
          creativeSettings: creative(baseline.creativeSettings),
          references: baseline.references,
        };
      if (baseline && nextBaseline) {
        const asStory = (b: WritingConfirmedRequirements) =>
          writingStoryRequirements(
            b.title,
            b.creativeSettings as WritingSettings
          );
        if (
          stableHash(baseline.storyRequirements) ===
          stableHash(asStory(baseline))
        )
          nextBaseline.storyRequirements = asStory(nextBaseline);
      }

      const order = new Map(before.units.map((u) => [u.key, u.order]));
      const current = before.artifacts
        .filter((a) => a.revisionId)
        .sort(
          (a, b) =>
            (order.get(a.unitKey) ?? 0) - (order.get(b.unitKey) ?? 0) ||
            ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)
        );
      const after = {
        ...before,
        title,
        settings,
        requirementsBaseline: nextBaseline,
        artifacts: [...before.artifacts],
      };
      // 版本号和摘要都是唯一字符串，审核报告里逐个换成新版的。
      const ids = new Map<string, string>();
      const numbers = new Map<string, number>();
      for (const a of current) {
        const last = await tx.writingRevision.aggregate({
          where: { artifactId: a.id },
          _max: { number: true },
        });
        const source = await tx.writingRevision.findUniqueOrThrow({
          where: { id: a.revisionId },
        });
        const isIdea = a.kind === "idea";
        const sameIdea =
          isIdea &&
          stableHash(a.content) ===
            stableHash(writingIdeaContent(before.title, before.settings));
        const content = (
          sameIdea
            ? writingIdeaContent(title, settings)
            : swapNamesDeep(a.content, swaps)
        ) as Record<string, unknown>;
        const text = isIdea ? story(a.text) : swapNamesDeep(a.text, swaps);
        const contentHash = stableHash({ content, text });
        // 本来就过时的稿件保持过时。
        const full = [false, true].find(
          (useFullPlan) =>
            computeWritingDependencies(
              before,
              a.kind,
              a.unitKey,
              useFullPlan
            ) === a.dependenciesHash
        );
        const dependenciesHash =
          full === undefined
            ? a.dependenciesHash
            : computeWritingDependencies(after, a.kind, a.unitKey, full);
        const manifest = swapNamesDeep(source.inputManifest, swaps) as object;
        const revision = await tx.writingRevision.create({
          data: {
            artifactId: a.id,
            number: (last._max.number ?? 0) + 1,
            text,
            content: writingJson(content),
            contentHash,
            dependenciesHash,
            inputManifest: writingJson({
              ...manifest,
              parentRevisionId: a.revisionId,
              nameSwaps: swaps,
            }),
            source: source.source,
            jobId: source.jobId,
            createdAt: new Date(),
          },
        });
        // 待选的改稿还是旧名字，只留在历史里。
        await tx.writingRevision.updateMany({
          where: { artifactId: a.id, candidate: true },
          data: { candidate: false },
        });
        await tx.writingArtifact.update({
          where: { id: a.id },
          data: { currentRevisionId: revision.id, version: { increment: 1 } },
        });
        ids.set(a.revisionId, revision.id);
        ids.set(a.contentHash, contentHash);
        ids.set(a.dependenciesHash, dependenciesHash);
        numbers.set(revision.id, revision.number);
        after.artifacts[before.artifacts.indexOf(a)] = {
          ...a,
          text,
          content,
          contentHash,
          dependenciesHash,
          revisionId: revision.id,
          revisionNumber: revision.number,
        };
        if (isIdea && nextBaseline?.revisionId === a.revisionId) {
          nextBaseline.revisionId = revision.id;
          nextBaseline.contentHash = contentHash;
        }
      }
      const plans = [before, after].map((d) =>
        d.artifacts.find((a) => a.kind === "plan")
      );
      for (const { key } of before.units) {
        const [old, next] = plans.map(
          (plan) => writingPlanEpisodeInput(plan, key)?.hash
        );
        if (old && next) ids.set(old, next);
      }

      const reviews = [
        ...current.map((a) => ({ a, review: a.review })),
        ...current
          .filter((a) => a.kind === "plan")
          .map((a) => ({ a, review: before.finalReview })),
      ];
      const now = Date.now();
      for (const [i, { a, review }] of reviews.entries()) {
        if (!review?.id || review.contentHash !== a.contentHash) continue;
        const saved = await tx.writingReview.findUniqueOrThrow({
          where: { id: review.id },
        });
        let raw = JSON.stringify(swapNamesDeep(saved.report, swaps));
        for (const [from, to] of ids) raw = raw.replaceAll(from, to);
        const revisionId = ids.get(a.revisionId)!;
        const report = JSON.parse(raw);
        if (report.quality?.revisionId === revisionId)
          report.quality.version = numbers.get(revisionId);
        const createdAt = new Date(now + i);
        await tx.writingReview.create({
          data: {
            revisionId,
            contentHash: ids.get(saved.contentHash) ?? saved.contentHash,
            dependenciesHash:
              ids.get(saved.dependenciesHash) ?? saved.dependenciesHash,
            status: saved.status,
            createdAt,
            report: writingJson({
              ...report,
              sourceReviewId: saved.id,
              createdAt: createdAt.toISOString(),
            }),
          },
        });
      }
      for (const unit of await tx.writingUnit.findMany({
        where: { workspaceId: id },
      }))
        await tx.writingUnit.update({
          where: { id: unit.id },
          data: {
            title: swapNamesDeep(unit.title, swaps),
            summary: swapNamesDeep(unit.summary, swaps),
          },
        });
      await tx.writingWorkspace.update({
        where: { id },
        data: {
          title,
          settings: writingJson({
            ...settings,
            ...(nextBaseline && { requirementsBaseline: nextBaseline }),
          }),
          version: { increment: 1 },
          ...(running && {
            runEpoch: { increment: 1 },
            status: "paused",
            activeJobId: null,
            error: null,
          }),
        },
      });
      // 对话里的故事卡和“我替你定的几处”来自创作任务，一起换。
      const taskId = w.operationId.startsWith("creation:")
        ? w.operationId.slice("creation:".length)
        : undefined;
      const task =
        taskId &&
        (await tx.generationTask.findFirst({
          where: { id: taskId, input: { path: ["userId"], equals: userId } },
        }));
      if (task) {
        const withBrief = (value: unknown) => {
          const data = value as { brief?: object } | null;
          return data?.brief
            ? writingJson({ ...data, brief: creative(data.brief) })
            : undefined;
        };
        await tx.generationTask.update({
          where: { id: task.id },
          data: {
            input: withBrief(task.input),
            output: withBrief(task.output),
          },
        });
      }
      return {
        running,
        draft: await snapshotWritingWorkspace(tx, userId, id),
      };
    },
    { maxWait: 10_000, timeout: 20_000 }
  );
}
