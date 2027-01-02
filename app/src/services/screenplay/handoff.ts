import { currentReview } from "@/lib/screenplay/contracts";
import {
  chooseContinuityAssets,
  continuityTextShots,
} from "@/lib/assets/importance";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { ProducerSettingsZ } from "@/lib/producer-run";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import {
  WritingStoreError as WritingHttpError,
  snapshotWritingWorkspace,
} from "./store";
import type { WritingSettings, WritingSnapshot } from "@/lib/screenplay/types";
const json = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
export async function handoffWritingUnit(
  userId: string,
  workspaceId: string,
  input: { unitKey: string; revisionId: string; expectedVersion: number },
  batch?: { tx: Prisma.TransactionClient; snapshot: WritingSnapshot }
) {
  const handoff = async (tx: Prisma.TransactionClient) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`writing-workspace:${workspaceId}`},0))`;
    const workspace = await tx.writingWorkspace.findFirst({
      where: { id: workspaceId, userId, deletedAt: null },
    });
    if (!workspace) throw new WritingHttpError("剧本不存在", 404);
    const artifact = await tx.writingArtifact.findFirst({
      where: {
        workspaceId,
        kind: "script",
        unitKey: input.unitKey,
        currentRevisionId: input.revisionId,
      },
      include: {
        currentRevision: {
          include: { reviews: { orderBy: { createdAt: "desc" }, take: 1 } },
        },
      },
    });
    const revision = artifact?.currentRevision;
    if (!artifact || !revision)
      throw new WritingHttpError("正文版本已变化，请重新读取", 409);
    const operationKey = stableHash({
      userId,
      workspaceId,
      unitKey: input.unitKey,
      revisionId: revision.id,
      contentHash: revision.contentHash,
    });
    const existing = await tx.writingHandoff.findUnique({
      where: { operationKey },
    });
    if (!existing?.producerRunId && workspace.version !== input.expectedVersion)
      throw new WritingHttpError("工作区已有更新，请重新读取", 409);
    const snapshot =
      batch?.snapshot ??
      (await snapshotWritingWorkspace(tx, userId, workspaceId));
    if (
      batch &&
      (snapshot.id !== workspaceId || snapshot.version !== workspace.version)
    )
      throw new WritingHttpError("全剧交接期间工作区已有更新，请重新核对", 409);
    const current = snapshot.artifacts.find((item) => item.id === artifact.id);
    if (!current || !currentReview(current))
      throw new WritingHttpError(
        "稿件依赖或审核范围已变化，请重新核对当前版本后交接",
        409
      );
    const review = revision.reviews[0];
    if (
      !artifact.confirmed ||
      artifact.stale ||
      artifact.projectionStatus !== "current" ||
      review?.status !== "pass" ||
      review.contentHash !== revision.contentHash ||
      review.dependenciesHash !== revision.dependenciesHash
    )
      throw new WritingHttpError(
        "请先完成当前正文的审核、结构核对和人工确认",
        409
      );
    const report = review.report as { issues?: Array<{ severity: string }> };
    if (report.issues?.some((issue) => issue.severity === "critical"))
      throw new WritingHttpError("正文仍有严重待核对项", 409);
    if (existing?.producerRunId)
      return {
        producerRunId: existing.producerRunId,
        projectId: existing.projectId,
        url: existing.projectId
          ? `/editor/${encodeURIComponent(existing.projectId)}`
          : "/video-generation",
        reused: true,
      };
    const text = revision.text;
    if (!text.trim() || text.length > 20000)
      throw new WritingHttpError(
        "单次制作稿需为非空且不超过20000字，请按场拆分",
        409
      );
    const unit = await tx.writingUnit.findUnique({
      where: { workspaceId_key: { workspaceId, key: input.unitKey } },
    });
    if (!unit) throw new WritingHttpError("写作单元不存在", 404);
    const settings = workspace.settings as unknown as WritingSettings;
    const content = revision.content as Record<string, unknown>;
    const spec = settings.specification;
    const production = writingProductionManifest(current, unit, snapshot);
    const estimated =
      typeof content.estimatedSeconds === "number"
        ? content.estimatedSeconds
        : typeof content.durationSec === "number"
          ? content.durationSec
          : spec.medium === "short_drama"
            ? spec.targetEpisodeSeconds
            : spec.medium === "spoken_ad"
              ? spec.targetSeconds
              : Math.ceil(spec.targetRuntimeSeconds / spec.sceneCount);
    if (estimated > 600)
      throw new WritingHttpError(
        "该单元估时超过10分钟，请选择更小的场次范围",
        409
      );
    let seriesId: string | null = null;
    if (spec.medium === "short_drama") {
      const previous = await tx.writingHandoff.findFirst({
        where: { workspaceId, userId, seriesId: { not: null } },
        orderBy: { createdAt: "asc" },
      });
      if (previous?.seriesId) {
        const series = await tx.series.findFirst({
          where: { id: previous.seriesId, userId },
        });
        seriesId = series?.id ?? null;
      }
      if (!seriesId) {
        const series = await tx.series.create({
          data: {
            userId,
            title: workspace.title,
            style: settings.style,
            aspectRatio: settings.aspectRatio,
            description:
              "来自剧本撰写工作区；仅交接确认单元，未来规划未写入已发生故事圣经。",
          },
        });
        seriesId = series.id;
      }
    }
    const project = await tx.project.create({
      data: {
        userId,
        title: `${workspace.title} · ${unit.title}`,
        style: settings.style,
        aspectRatio: settings.aspectRatio,
        inputText: text,
        ...(seriesId ? { seriesId, episodeNumber: unit.order } : {}),
        generationParams: json({
          writingSource: {
            workspaceId,
            unitKey: unit.key,
            revisionId: revision.id,
            contentHash: revision.contentHash,
          },
          writingProduction: production,
          producerReview: {
            createdByProducer: true,
            confirmed: {
              worldview: false,
              script: false,
              characters: [],
              scenes: [],
            },
          },
        }),
      },
    });
    // 写作角色ID而非跨作品同名是复用依据；预建文字档不生成定妆照。
    const skeleton = await tx.writingArtifact.findFirst({
      where: { workspaceId, kind: "skeleton", unitKey: "global" },
      include: { currentRevision: true },
    });
    const castValue = (
      skeleton?.currentRevision?.content as { characters?: unknown } | undefined
    )?.characters;
    const cast = Array.isArray(castValue) ? castValue : [];
    // 导入剧本可能没有骨架。只为正文中实际出镜的关键人物建立本剧文字身份。
    if (batch && !cast.length) {
      const selected = chooseContinuityAssets(
        production.assets.characters.map((name) => ({
          kind: "character" as const,
          name,
        })),
        continuityTextShots(text)
      );
      for (const { name } of selected)
        cast.push({ name, id: "screenplay-" + stableHash(name) });
    }
    const plannedCast = Array.isArray(content.characterIds)
      ? new Set(
          content.characterIds.filter(
            (id): id is string => typeof id === "string"
          )
        )
      : new Set<string>();
    const previousMaps = await tx.writingHandoff.findMany({
      where: { workspaceId, userId },
      select: { characterMap: true },
    });
    const characterMap: Record<string, { id: string; name: string }> = {};
    for (const raw of cast) {
      if (!raw || typeof raw !== "object") continue;
      const c = raw as {
        id?: unknown;
        name?: unknown;
        description?: unknown;
        gender?: unknown;
        age?: unknown;
      };
      if (
        typeof c.id !== "string" ||
        typeof c.name !== "string" ||
        !(
          plannedCast.has(c.id) ||
          production.assets.characters.includes(c.name) ||
          (!plannedCast.size && text.includes(c.name))
        )
      )
        continue;
      const mapping = previousMaps
        .map(
          (row) =>
            (row.characterMap as Record<string, { id?: string }>)[
              c.id as string
            ]
        )
        .find((value) => value?.id);
      let character = mapping?.id
        ? await tx.character.findFirst({ where: { id: mapping.id, userId } })
        : null;
      if (character && character.name !== c.name)
        throw new WritingHttpError(
          `角色「${c.name}」已改名，请先在角色库核对其制作身份`,
          409
        );
      if (!character)
        character = await tx.character.create({
          data: {
            userId,
            name: c.name,
            description:
              typeof c.description === "string" ? c.description : null,
            gender: typeof c.gender === "string" ? c.gender : null,
            age: typeof c.age === "string" ? c.age : null,
            referenceImages: [],
          },
        });
      await tx.projectCharacter.create({
        data: { projectId: project.id, characterId: character.id },
      });
      characterMap[c.id] = { id: character.id, name: character.name };
    }
    const producerSettings = ProducerSettingsZ.parse({
      idea: `${workspace.title} · ${unit.title}`,
      mode: "script",
      sourceText: text,
      style: settings.style,
      aspectRatio: settings.aspectRatio,
      durationSec: Math.max(10, Math.min(600, Math.ceil(estimated))),
      genre: settings.tags.join("、").slice(0, 100),
    });
    const draft = await tx.generationTask.create({
      data: {
        type: "SCRIPT_PARSE",
        status: "COMPLETED",
        projectId: project.id,
        input: json({
          kind: "producer_checkpoint",
          userId,
          operationId: `writing:${operationKey}`,
          settings: producerSettings,
          writingSource: {
            workspaceId,
            unitKey: unit.key,
            revisionId: revision.id,
          },
        }),
        output: json({
          version: 1,
          status: "paused",
          completedSteps: ["worldview", "project"],
          worldviewDraft: {
            filmTitle: project.title,
            worldview: text,
            protagonist: "",
            genre: producerSettings.genre,
          },
          createdCharNames: [],
          lease: null,
          error: null,
        }),
        completedAt: new Date(),
      },
    });
    await tx.writingHandoff.create({
      data: {
        workspaceId,
        userId,
        unitKey: unit.key,
        sourceRevisionId: revision.id,
        sourceHash: revision.contentHash,
        operationKey,
        producerRunId: draft.id,
        projectId: project.id,
        seriesId,
        characterMap: json(characterMap),
        status: "COMPLETED",
      },
    });
    return {
      producerRunId: draft.id,
      projectId: project.id,
      url: `/editor/${encodeURIComponent(project.id)}`,
      reused: false,
    };
  };
  // 整剧交接复用同一事务内锁定的快照，后续集失败时不留下半套项目。
  return batch ? handoff(batch.tx) : prisma.$transaction(handoff);
}
