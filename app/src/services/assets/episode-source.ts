import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  timedDocumentSchema,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import { pendingSource, type Basis } from "@/lib/assets/episode-list";
import { boardShots, scriptShots, type ShotFacts } from "./episode-evidence";
export const json = (v: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(v));
export type Db = Prisma.TransactionClient;
export const scopeFor = (revisionId: string) =>
  "standalone:script-" + revisionId;
export type Source = {
  source: Basis;
  text: string;
  shots: ShotFacts[];
  recomputed: string[];
  document?: TimedDocument;
  configId?: string;
  modelId?: string;
  runId?: string;
};
export class SourceConflict extends Error {
  status = 409;
  constructor() {
    super(pendingSource);
  }
}
export async function currentStoryboard(
  db: Db,
  userId: string,
  revisionId: string,
  workspaceId: string,
  episode: number,
  unitKey?: string
) {
  try {
    const row = await db.timedStoryboardRevision.findFirst({
      where: { userId, scope: scopeFor(revisionId) },
      orderBy: { version: "desc" },
    });
    if (!row) return;
    const doc = timedDocumentSchema.parse(row.document);
    const link = doc.screenplay;
    if (
      !link ||
      link.workspaceId !== workspaceId ||
      link.revisionId !== revisionId ||
      (unitKey && link.unitKey !== unitKey) ||
      doc.boards.length > 1 ||
      (doc.boards.length && doc.boards[0].episodeId !== String(episode)) ||
      (link.production &&
        link.production.storyboardSourceHash !== stableHash(doc.source))
    )
      throw new SourceConflict();
    return { row, doc, board: doc.boards[0] };
  } catch {
    throw new SourceConflict();
  }
}
export const episodeFamily = (
  userId: string,
  workspaceId: string,
  episode: number
) => stableHash([userId, workspaceId, episode]);
export const episodeKey = (family: string, basis: Basis) =>
  stableHash([family, basis.revisionId, basis.boardId, basis.digest]);
type Cache = Pick<Source, "shots" | "recomputed">;
// 旧证据未区分场级绑定和逐镜出镜人。换缓存前缀保留历史判断与人工选择。
const evidencePrefix = "evidence-v2-";
export async function readEpisodeSource(
  userId: string,
  workspaceId: string,
  episode: number,
  db: Db = prisma,
  scriptOnly = false
): Promise<Source> {
  const unit = await db.writingUnit.findFirst({
    where: {
      workspaceId,
      order: episode,
      workspace: { userId, deletedAt: null },
    },
  });
  if (!unit) throw new SourceConflict();
  const a = await db.writingArtifact.findFirst({
    where: {
      workspaceId,
      unitKey: unit.key,
      kind: "script",
      workspace: { userId, deletedAt: null },
    },
    include: {
      currentRevision: true,
      workspace: { select: { operationId: true, settings: true } },
    },
  });
  const rev = a?.currentRevision;
  if (!a || !rev?.text.trim() || a.stale) throw new SourceConflict();
  const current = scriptOnly
    ? undefined
    : await currentStoryboard(
        db,
        userId,
        rev.id,
        workspaceId,
        episode,
        unit.key
      );
  const { board, row, doc } = current ?? {};
  const link = doc?.screenplay;
  if (
    doc &&
    (doc.source !== screenplayStoryboardBlock(episode, unit.title, rev.text) ||
      (link?.production &&
        (link.production.contentHash !== rev.contentHash ||
          link.production.dependenciesHash !== rev.dependenciesHash)))
  )
    throw new SourceConflict();
  const source: Basis = {
    workspaceId,
    episode,
    revisionId: rev.id,
    revisionNumber: rev.number,
    basis: board ? "分镜" : "正文",
    ...(board && row && { boardId: row.id, version: row.version }),
    digest: stableHash([rev.text, board ?? null]),
  };
  const family = episodeFamily(userId, workspaceId, episode);
  const key = episodeKey(family, source);
  const id = evidencePrefix + key;
  const cached = await db.generationTask.findUnique({
    where: { id },
    select: { output: true },
  });
  let facts = cached?.output as Cache | null;
  if (!facts) {
    const previous = board
      ? await db.generationTask.findFirst({
          where: {
            id: { startsWith: evidencePrefix },
            input: { path: ["family"], equals: family },
          },
          orderBy: { createdAt: "desc" },
          select: { output: true },
        })
      : null;
    facts = board
      ? boardShots(
          board,
          doc!.source,
          (previous?.output as Cache | null)?.shots
        )
      : { shots: scriptShots(episode, rev.text), recomputed: [] };
    await db.generationTask.createMany({
      skipDuplicates: true,
      data: [
        {
          id,
          type: "SCRIPT_PARSE",
          status: "COMPLETED",
          input: json({ kind: "episode_evidence", family, source, userId }),
          output: json(facts),
          completedAt: new Date(),
        },
      ],
    });
  }
  const settings = a.workspace.settings as {
    configId?: string;
    modelId?: string;
  };
  return {
    source,
    ...facts,
    text: rev.text,
    document: doc,
    configId: settings.configId,
    modelId: settings.modelId,
    runId: a.workspace.operationId.startsWith("creation:")
      ? a.workspace.operationId.slice(9)
      : undefined,
  };
}
function handover(s: ShotFacts) {
  const show = (
    p: NonNullable<NonNullable<ShotFacts["before"]>["props"]>[number]
  ) =>
    p.holders
      .map(
        (h) =>
          h.name +
          { left: "左手", right: "右手", both: "双手", none: "", unknown: "" }[
            h.hand ?? "unknown"
          ]
      )
      .join("、") || p.position;
  return (s.after?.props ?? [])
    .flatMap((p) => {
      const match = (o: typeof p) =>
        p.instanceId ? p.instanceId === o.instanceId : p.name === o.name;
      const original = s.before?.props?.find(match) ?? s.previous?.find(match);
      const earlier = s.previous?.find(match);
      const states = [
        ...new Set([earlier, original, p].flatMap((v) => (v ? [show(v)] : []))),
      ];
      return states.length > 1 ? [p.name + " " + states.join(" → ")] : [];
    })
    .join("，");
}
export function boardSummary(doc: Source) {
  return {
    ...doc.source,
    shots: doc.shots.map((s) => ({ ...s, handover: handover(s) })),
  };
}
