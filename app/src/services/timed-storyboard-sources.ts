import { prisma } from "@/lib/prisma";
import {
  timedDocumentSchema,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import { type TimedStoryboardSource } from "@/lib/timed-storyboard-file";
import { WritingHttpError } from "@/services/screenplay/errors";
import { z } from "zod";

export const timedSourceScopeZ = z
  .string()
  .regex(
    /^(?:project:[a-z0-9_-]{1,100}|standalone:[a-z0-9_-]{1,100}|writing:[a-z0-9_-]{1,100}(?::[a-z0-9_-]{1,160})?)$/i
  );

type StoredRevision = { scope: string; version: number; document: unknown };

async function titlesForScopes(userId: string, scopes: string[]) {
  const keys = scopes.map((scope) => scope.split(":"));
  const [projects, writing] = await Promise.all([
    prisma.project.findMany({
      where: {
        userId,
        id: {
          in: keys.filter(([kind]) => kind === "project").map(([, id]) => id),
        },
      },
      select: { id: true, title: true },
    }),
    prisma.writingWorkspace.findMany({
      where: {
        userId,
        deletedAt: null,
        id: {
          in: keys.filter(([kind]) => kind === "writing").map(([, id]) => id),
        },
      },
      select: { id: true, title: true },
    }),
  ]);
  return new Map([
    ...projects.map(({ id, title }) => [`project:${id}`, title] as const),
    ...writing.map(({ id, title }) => [`writing:${id}`, title] as const),
  ]);
}

function summarize(row: StoredRevision, titles: Map<string, string>) {
  const parsed = timedDocumentSchema.safeParse(row.document);
  if (!parsed.success || !parsed.data.boards.length) return null;
  const parsedScope = timedSourceScopeZ.safeParse(row.scope);
  if (!parsedScope.success) return null;
  const [kind, id] = row.scope.split(":");
  const title =
    kind === "standalone"
      ? parsed.data.filename || parsed.data.boards[0].title
      : titles.get(`${kind}:${id}`);
  if (!title) return null;
  return {
    scope: row.scope,
    title,
    version: row.version,
    episodes: parsed.data.boards.map((board) => ({
      id: board.episodeId,
      title: board.title,
      shotCount: board.scenes.reduce(
        (total, scene) =>
          total +
          scene.segments.reduce(
            (sum, segment) => sum + segment.shots.length,
            0
          ),
        0
      ),
    })),
    document: parsed.data,
  } satisfies TimedStoryboardSource & { document: TimedDocument };
}

/** 旧历史工作台仍可读取列表，新的分镜入口不会调用此函数。 */
export async function listTimedStoryboardSources(userId: string) {
  const rows = await prisma.$queryRaw<StoredRevision[]>`
    SELECT "scope", "version", "document" FROM (
      SELECT DISTINCT ON ("scope") "scope", "version", "document", "createdAt"
      FROM "TimedStoryboardRevision"
      WHERE "userId" = ${userId}
      ORDER BY "scope", "version" DESC
    ) AS latest
    ORDER BY "createdAt" DESC, "scope"
  `;
  const titles = await titlesForScopes(
    userId,
    rows.map(({ scope }) => scope)
  );
  const items: TimedStoryboardSource[] = [];
  for (const row of rows) {
    const result = summarize(row, titles);
    if (result) {
      const { document: _, ...item } = result;
      items.push(item);
    }
  }
  return items;
}

export async function readTimedStoryboardSource(
  userId: string,
  scope: string,
  version: number
) {
  const [row, titles] = await Promise.all([
    prisma.timedStoryboardRevision.findUnique({
      where: { userId_scope_version: { userId, scope, version } },
      select: { scope: true, version: true, document: true },
    }),
    titlesForScopes(userId, [scope]),
  ]);
  const result = row && summarize(row, titles);
  if (!result)
    throw new WritingHttpError("找不到已保存的分镜，请重新选择分镜版本", 404);
  return result;
}
