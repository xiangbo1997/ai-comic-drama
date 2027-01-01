import { readEpisodeSource, SourceConflict } from "./episode-source";
import { judgeEpisode } from "./episode-list";
import { decideAssets, scriptShots } from "./episode-evidence";
import type { EpisodeItem } from "@/lib/assets/episode-list";
import { type GenerationTask, Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type {
  ScriptIntakeAsset,
  ScriptIntakeAssetSearchZ,
  ScriptIntakeInputZ,
  ScriptIntakeResult,
  ScriptIntakeSaveZ,
  ScriptIntakeSaved,
  ScriptIntakeTask,
} from "@/lib/assets/script-intake";
import {
  AssetStoreError,
  assetJson,
  assetTransaction,
  createAssetRecord,
  lockAsset,
  ownProject,
  type AssetTransaction,
} from "./store";
import {
  requestAssetExtraction,
  resolveAssetExtractionModel,
} from "./extraction";
import { resolveScriptIntakeSource } from "./script-intake-source";
import {
  buildScriptIntakeResult,
  compareScriptIntakeResults,
} from "./script-intake-result";

const KIND = "script-asset-intake-v1";
const PROCESS_WINDOW_MS = 360_000;
type IntakeInput = Awaited<ReturnType<typeof resolveScriptIntakeSource>> & {
  kind: typeof KIND;
  userId: string;
  configId: string;
  configHash: string;
  workspaceProjectId?: string;
};
type IntakeOutput = {
  result?: ScriptIntakeResult;
  rawResponse?: string;
  saved?: ScriptIntakeSaved[];
};
function ownerFilter(userId: string): Prisma.GenerationTaskWhereInput {
  return {
    type: "SCRIPT_PARSE",
    id: { startsWith: "asset-intake-" },
    AND: [
      { input: { path: ["kind"], equals: KIND } },
      { input: { path: ["userId"], equals: userId } },
    ],
  };
}
function details(task: GenerationTask) {
  return {
    input: task.input as unknown as IntakeInput,
    output: (task.output ?? {}) as IntakeOutput,
  };
}
function view(task: GenerationTask): ScriptIntakeTask {
  const { input, output } = details(task);
  const stale =
    task.status === "PROCESSING" &&
    task.startedAt &&
    Date.now() - task.startedAt.getTime() > PROCESS_WINDOW_MS;
  return {
    id: task.id,
    label: input.label,
    workspaceProjectId: input.workspaceProjectId,
    status: stale ? "FAILED" : task.status,
    createdAt: task.createdAt.toISOString(),
    error: stale
      ? "分析结果待核对。请在模型供应商处查看回执，原请求不会自动重发。"
      : (task.error ?? undefined),
    result: output.result,
    saved: output.saved ?? [],
  };
}

async function readOwnedTask(
  userId: string,
  id: string,
  db: AssetTransaction = prisma
) {
  const task = await db.generationTask.findFirst({
    where: { AND: [ownerFilter(userId), { id }] },
  });
  if (!task) throw new AssetStoreError("分析任务不存在或无权访问", 404);
  return task;
}

export async function listScriptIntakeTasks(
  userId: string,
  projectId?: string
) {
  const tasks = await prisma.generationTask.findMany({
    where: projectId
      ? {
          AND: [
            ownerFilter(userId),
            { input: { path: ["workspaceProjectId"], equals: projectId } },
          ],
        }
      : ownerFilter(userId),
    take: 12,
    orderBy: { createdAt: "desc" },
  });
  return tasks.map((task) => {
    const { result, saved, ...summary } = view(task);
    return {
      ...summary,
      candidateCount: result?.candidates.length,
      savedCount: saved.length,
    };
  });
}

export function searchScriptIntakeAssets(
  userId: string,
  { kind, query, projectId }: z.infer<typeof ScriptIntakeAssetSearchZ>
) {
  return prisma.libraryAsset.findMany({
    where: {
      userId,
      kind,
      deletedAt: null,
      projectId: projectId ?? null,
      name: { contains: query, mode: "insensitive" },
    },
    select: { id: true, name: true, kind: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: 30,
  });
}

export async function readScriptIntakeTask(userId: string, id: string) {
  const task = view(await readOwnedTask(userId, id));
  if (!task.result?.candidates.length) return task;
  const candidates = task.result.candidates;
  const names = [...new Set(candidates.map(({ name }) => name))];
  const assets = await prisma.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      projectId: task.workspaceProjectId ?? null,
      name: { in: names, mode: "insensitive" },
    },
    select: { id: true, name: true, kind: true },
    orderBy: { updatedAt: "desc" },
    take: 400,
  });
  for (const candidate of candidates) {
    candidate.matches = assets
      .filter(
        (asset) =>
          asset.kind === candidate.kind &&
          asset.name.toLowerCase() === candidate.name.toLowerCase()
      )
      .slice(0, 8) as ScriptIntakeAsset[];
  }
  return task;
}

export async function enqueueScriptIntake(
  userId: string,
  raw: z.infer<typeof ScriptIntakeInputZ>
) {
  if (raw.workspaceProjectId)
    await ownProject(prisma, userId, raw.workspaceProjectId);
  const [source, { configHash }] = await Promise.all([
    resolveScriptIntakeSource(userId, raw.source),
    resolveAssetExtractionModel(userId, raw.llmConfigId),
  ]);
  const id = `asset-intake-${stableHash([KIND, userId, source.family, source.hash, configHash, ...(raw.workspaceProjectId ? [raw.workspaceProjectId] : [])])}`;
  const task = await assetTransaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id},0))`;
    const prior = await tx.generationTask.findUnique({ where: { id } });
    if (prior) return prior;
    return tx.generationTask.create({
      data: {
        id,
        type: "SCRIPT_PARSE",
        status: "PENDING",
        input: assetJson({
          ...source,
          userId,
          kind: KIND,
          configId: raw.llmConfigId,
          configHash,
          workspaceProjectId: raw.workspaceProjectId,
        }),
      },
    });
  });
  return view(task);
}

export async function runScriptIntake(userId: string, id: string) {
  const task = await readOwnedTask(userId, id);
  const { input } = details(task);
  const claimed = await prisma.generationTask.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "PROCESSING", startedAt: new Date() },
  });
  if (!claimed.count) return;

  let error = "文字模型配置已变化，请重新选择模型并提交分析。";
  let rawResponse: string | undefined;
  try {
    const { config, configHash } = await resolveAssetExtractionModel(
      userId,
      input.configId
    );
    if (configHash !== input.configHash)
      throw new Error("Model configuration changed");
    error = "分析结果待核对。请在模型供应商处查看回执，原请求不会自动重发。";
    const decisions: EpisodeItem[] = [];
    for (const section of input.sections) {
      if (section.workspaceId && section.episode) {
        const d = await readEpisodeSource(
          userId,
          section.workspaceId,
          section.episode
        );
        if (
          d.source.revisionId !== section.revisionId ||
          d.source.digest !== section.digest
        )
          throw new SourceConflict();
        const list = await judgeEpisode(userId, d, config);
        if (list.status !== "ready") throw new SourceConflict();
        decisions.push(...list.items);
      } else {
        rawResponse = await requestAssetExtraction(config, section.text);
        decisions.push(
          ...decideAssets(rawResponse, scriptShots(1, section.text))
        );
      }
    }
    let result = buildScriptIntakeResult(decisions, input.sections);
    const previous = await prisma.generationTask.findFirst({
      where: {
        id: { not: id },
        status: "COMPLETED",
        createdAt: { lt: task.createdAt },
        AND: [
          ownerFilter(userId),
          { input: { path: ["family"], equals: input.family } },
          { NOT: { input: { path: ["hash"], equals: input.hash } } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
    if (previous) {
      const { input, output } = details(previous);
      if (output.result)
        result = compareScriptIntakeResults(result, {
          label: input.label,
          result: output.result,
        });
    }
    await prisma.generationTask.update({
      where: { id },
      data: {
        status: "COMPLETED",
        completedAt: new Date(),
        output: assetJson({ result }),
      },
    });
  } catch {
    await prisma.generationTask.update({
      where: { id },
      data: {
        status: "FAILED",
        completedAt: new Date(),
        error,
        output: rawResponse ? assetJson({ rawResponse }) : undefined,
      },
    });
  }
}

export async function saveScriptIntakeAssets(
  userId: string,
  { taskId, items }: z.infer<typeof ScriptIntakeSaveZ>
) {
  return assetTransaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${taskId},0))`;
    const task = await readOwnedTask(userId, taskId, tx);
    const { input, output } = details(task);
    if (task.status !== "COMPLETED" || !output.result)
      throw new AssetStoreError("请等待剧本分析完成后再保存候选");
    const candidates = new Map(
      output.result.candidates.map((candidate) => [candidate.id, candidate])
    );
    const saved = new Map(
      (output.saved ?? []).map((item) => [item.candidateId, item])
    );
    const reusedAssets = new Map();
    const existingIds = items.flatMap((item) =>
      !saved.has(item.candidateId) && item.action === "reuse"
        ? [item.assetId]
        : []
    );
    // 固定锁顺序，避免不同批次复用相同素材时发生死锁。
    for (const id of [...new Set(existingIds)].sort())
      reusedAssets.set(id, await lockAsset(tx, userId, id));
    for (const item of items) {
      if (saved.has(item.candidateId)) continue;
      const candidate = candidates.get(item.candidateId);
      if (!candidate)
        throw new AssetStoreError("候选已变化，请重新载入分析结果", 400);
      if (item.action === "reuse") {
        const asset = reusedAssets.get(item.assetId);
        if (
          !asset ||
          asset.kind !== candidate.kind ||
          asset.projectId !== (input.workspaceProjectId ?? null)
        )
          throw new AssetStoreError("请选择同一类型的已有素材", 400);
        saved.set(candidate.id, {
          candidateId: candidate.id,
          id: asset.id,
          name: asset.name,
          kind: candidate.kind,
          action: item.action,
        });
        continue;
      }
      const id = await createAssetRecord(tx, userId, {
        kind: candidate.kind,
        projectId: input.workspaceProjectId,
        name: item.name,
        definition: { description: item.description },
        operationId: `script-intake:${stableHash([taskId, candidate.id])}`,
        source: {
          kind: "script",
          intakeTaskId: taskId,
          title: input.label,
          projectId: input.projectId,
          sourceHash: input.hash,
          quote: candidate.quote,
          evidence: candidate.evidence,
          userEdited:
            item.name !== candidate.name ||
            item.description !== candidate.quote,
        },
      });
      saved.set(candidate.id, {
        candidateId: candidate.id,
        id,
        name: item.name,
        kind: candidate.kind,
        action: item.action,
      });
    }
    const records = [...saved.values()];
    await tx.generationTask.update({
      where: { id: taskId },
      data: { output: assetJson({ ...output, saved: records }) },
    });
    return records;
  });
}

export async function projectAssetScriptSource(
  userId: string,
  projectId: string
) {
  const task = await prisma.generationTask.findFirst({
    where: {
      AND: [
        ownerFilter(userId),
        { input: { path: ["workspaceProjectId"], equals: projectId } },
      ],
      status: "COMPLETED",
      output: { path: ["saved", "0"], not: Prisma.AnyNull },
    },
    orderBy: { createdAt: "desc" },
  });
  return task
    ? details(task)
        .input.sections.map(({ text }) => text)
        .join("\n\n")
    : "";
}
