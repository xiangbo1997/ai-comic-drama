import { readEpisodeSource } from "./episode-source";
import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  SCRIPT_INTAKE_MAX_CHARS,
  type ScriptIntakeSourceZ,
  type ScriptIntakeWritingUnit,
} from "@/lib/assets/script-intake";
import { AssetStoreError } from "./store";

export interface ScriptSection {
  workspaceId?: string;
  episode?: number;
  digest?: string;
  label: string;
  revisionId: string;
  text: string;
}

function snapshot(
  label: string,
  family: string,
  sections: ScriptSection[],
  projectId?: string
) {
  const length = sections.reduce(
    (count, section) => count + section.text.length,
    0
  );
  if (!length)
    throw new AssetStoreError(
      "该来源没有已保存的正文，请先保存或选择其他剧本",
      400
    );
  if (length > SCRIPT_INTAKE_MAX_CHARS)
    throw new AssetStoreError(
      "剧本超过 8 万字符，请拆分文件或减少本次分析的集段",
      400
    );

  return {
    label,
    family,
    sections,
    projectId,
    hash: stableHash(
      sections.map(({ revisionId, text, digest }) => ({
        revisionId,
        text,
        digest,
      }))
    ),
  };
}

export async function listScriptIntakeSources(userId: string) {
  return prisma.writingWorkspace.findMany({
    where: {
      userId,
      deletedAt: null,
      artifacts: { some: { kind: "script", currentRevisionId: { not: null } } },
    },
    select: { id: true, title: true },
    orderBy: { updatedAt: "desc" },
  });
}

async function ownedWritingWorkspace(userId: string, workspaceId: string) {
  const workspace = await prisma.writingWorkspace.findFirst({
    where: { id: workspaceId, userId, deletedAt: null },
    select: { id: true, title: true },
  });
  if (!workspace) throw new AssetStoreError("编剧作品不存在或无权访问", 404);
  return workspace;
}

export async function listScriptIntakeUnits(
  userId: string,
  workspaceId: string
): Promise<ScriptIntakeWritingUnit[]> {
  await ownedWritingWorkspace(userId, workspaceId);
  const [units, artifacts] = await Promise.all([
    prisma.writingUnit.findMany({
      where: { workspaceId },
      orderBy: { order: "asc" },
      select: { key: true, title: true },
    }),
    prisma.writingArtifact.findMany({
      where: {
        workspaceId,
        kind: "script",
        workspace: { userId, deletedAt: null },
      },
      select: {
        unitKey: true,
        currentRevisionId: true,
        revisions: {
          where: { candidate: false, text: { not: "" } },
          select: { id: true, number: true },
          orderBy: { number: "desc" },
        },
      },
    }),
  ]);
  const byKey = new Map(
    artifacts.map((artifact) => [artifact.unitKey, artifact])
  );
  return units.flatMap((unit) => {
    const artifact = byKey.get(unit.key);
    if (!artifact?.revisions.length) return [];
    return [
      {
        ...unit,
        revisions: artifact.revisions.map((revision) => ({
          ...revision,
          current: revision.id === artifact.currentRevisionId,
        })),
      },
    ];
  });
}

export async function resolveScriptIntakeSource(
  userId: string,
  source: z.infer<typeof ScriptIntakeSourceZ>
) {
  if (source.kind === "upload") {
    const revisionId = `upload:${stableHash(source.text)}`;
    return snapshot(source.filename, revisionId, [
      { label: source.filename, revisionId, text: source.text },
    ]);
  }

  if (source.kind === "project") {
    const project = await prisma.project.findFirst({
      where: { id: source.projectId, userId },
      select: {
        id: true,
        title: true,
        inputText: true,
        shortDramaScripts: {
          select: { id: true, version: true, scriptDoc: true },
          orderBy: { updatedAt: "desc" },
          take: 1,
        },
      },
    });
    if (!project) throw new AssetStoreError("制作项目不存在或无权访问", 404);
    const [script] = project.shortDramaScripts;
    const original = project.inputText?.trim();
    const text = original || (script ? JSON.stringify(script.scriptDoc) : "");
    const sourceId =
      original || !script
        ? `project:${project.id}`
        : `script:${script.id}:v${script.version}`;
    const revisionId = `${sourceId}:${stableHash(text)}`;
    return snapshot(
      project.title,
      `project:${project.id}`,
      [{ label: project.title, revisionId, text }],
      project.id
    );
  }

  const workspace = await ownedWritingWorkspace(userId, source.workspaceId);
  const where: Prisma.WritingRevisionWhereInput = {
    id: { in: source.revisionIds },
    candidate: false,
    artifact: {
      workspaceId: workspace.id,
      kind: "script",
      workspace: { userId, deletedAt: null },
    },
  };
  const [revisions, units] = await Promise.all([
    prisma.writingRevision.findMany({
      where,
      select: {
        id: true,
        number: true,
        text: true,
        artifact: { select: { unitKey: true, currentRevisionId: true } },
      },
    }),
    prisma.writingUnit.findMany({
      where: { workspaceId: workspace.id },
      orderBy: { order: "asc" },
      select: { key: true, title: true, order: true },
    }),
  ]);
  const byKey = new Map(
    revisions.map((revision) => [revision.artifact.unitKey, revision])
  );
  const selected = units.filter((unit) => byKey.has(unit.key));
  if (
    selected.length !== source.revisionIds.length ||
    revisions.some((revision) => !revision.text.trim())
  )
    throw new AssetStoreError(
      "所选版本不可用，请重新选集，每集仅选一个版本",
      409
    );

  const sections = await Promise.all(
    selected.map(async (unit) => {
      const revision = byKey.get(unit.key)!;
      const shared =
        revision.id === revision.artifact.currentRevisionId
          ? await readEpisodeSource(userId, workspace.id, unit.order)
          : undefined;
      return {
        ...(shared && {
          workspaceId: workspace.id,
          episode: unit.order,
          digest: shared.source.digest,
        }),
        label: `${unit.title} · 第 ${revision.number} 版`,
        revisionId: revision.id,
        text: revision.text,
      };
    })
  );
  const family = `writing:${workspace.id}:${stableHash(selected.map((unit) => unit.key))}`;
  return snapshot(
    `${workspace.title} · ${sections.length === 1 ? sections[0].label : `${sections.length} 个集段`}`,
    family,
    sections
  );
}
