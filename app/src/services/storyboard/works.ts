import { prisma } from "@/lib/prisma";

/** 一集做到哪里。changed 表示分镜还是按旧正文做的。 */
export type WorkEpisode = {
  order: number;
  title: string;
  unitKey: string;
  state: "no_script" | "ready" | "working" | "done" | "changed";
  /** 当前正文版本，做分镜时带上。 */
  revisionId?: string;
  board?: { href: string; shots: number; durationMs: number };
};
export type StoryboardWork = {
  id: string;
  title: string;
  episodes: WorkEpisode[];
};
export type SavedStoryboard = {
  href: string;
  title: string;
  version: number;
  shots: number;
  interactive: boolean;
};

type BoardRow = {
  scope: string;
  version: number;
  title: string | null;
  mode: string | null;
  workspaceId: string | null;
  unitKey: string | null;
  shots: number;
  durationMs: number;
};

const href = (scope: string, episode?: number) => {
  const [kind, id, unitKey] = scope.split(":");
  const key = kind === "standalone" ? "board" : kind;
  if (!["board", "project", "writing"].includes(key) || !id) return;
  const query = new URLSearchParams({ [key]: id });
  if (unitKey) query.set("unitKey", unitKey);
  if (episode) query.set("episodeId", String(episode));
  return `/storyboards?${query}`;
};

/** 分镜首页：每部作品各集做到哪里，以及没有绑定剧本的分镜。 */
export async function storyboardWorks(userId: string): Promise<{
  works: StoryboardWork[];
  others: SavedStoryboard[];
}> {
  const [workspaces, boards, running] = await Promise.all([
    prisma.writingWorkspace.findMany({
      where: { userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        title: true,
        units: {
          where: { unitType: "episode" },
          orderBy: { order: "asc" },
          select: { key: true, order: true, title: true },
        },
        artifacts: {
          where: { kind: "script", currentRevisionId: { not: null } },
          select: { unitKey: true, currentRevisionId: true },
        },
      },
    }),
    // 只取镜数和时长，不把整份分镜读进来。
    prisma.$queryRaw<BoardRow[]>`
      SELECT "scope", "version",
        COALESCE(NULLIF("document"->>'filename', ''), "document" #>> '{boards,0,title}') AS "title",
        "document"->>'mode' AS "mode",
        "document" #>> '{screenplay,workspaceId}' AS "workspaceId",
        "document" #>> '{screenplay,unitKey}' AS "unitKey",
        jsonb_array_length(jsonb_path_query_array("document", '$.boards[*].scenes[*].segments[*].shots[*]'))::int AS "shots",
        COALESCE((
          SELECT SUM((board->>'durationMs')::int)
          FROM jsonb_array_elements("document"->'boards') AS board
        ), 0)::int AS "durationMs"
      FROM (
        SELECT DISTINCT ON ("scope") "scope", "version", "document", "createdAt"
        FROM "TimedStoryboardRevision"
        WHERE "userId" = ${userId}
        ORDER BY "scope", "version" DESC
      ) AS latest
      ORDER BY "createdAt" DESC, "scope"
    `,
    prisma.generationTask.findMany({
      where: {
        type: "SCRIPT_PARSE",
        status: "PROCESSING",
        updatedAt: { gt: new Date(Date.now() - 5 * 60_000) },
        AND: [
          { input: { path: ["kind"], equals: "timed_storyboard_director" } },
          { input: { path: ["userId"], equals: userId } },
        ],
      },
      select: { input: true },
    }),
  ]);
  const working = new Set(
    running.map(({ input }) => String((input as { scope?: string }).scope))
  );
  const known = new Set(workspaces.map(({ id }) => id));
  const byScope = new Map(boards.map((board) => [board.scope, board]));
  const works = workspaces.flatMap(({ id, title, ...work }) => {
    const scripts = new Map(
      work.artifacts.map((item) => [item.unitKey, item.currentRevisionId!])
    );
    if (!scripts.size || !work.units.length) return [];
    const episodes = work.units.map(({ key, order, title }): WorkEpisode => {
      const revisionId = scripts.get(key);
      const base = { order, title, unitKey: key, revisionId };
      const scope = `standalone:script-${revisionId}`;
      const current = revisionId ? byScope.get(scope) : undefined;
      const done = (row: BoardRow) => ({
        href: href(row.scope, order)!,
        shots: row.shots,
        durationMs: row.durationMs,
      });
      if (!revisionId) return { ...base, state: "no_script" };
      if (current?.shots)
        return { ...base, state: "done", board: done(current) };
      if (working.has(scope)) return { ...base, state: "working" };
      const previous = boards.find(
        (row) => row.workspaceId === id && row.unitKey === key && row.shots
      );
      return previous
        ? { ...base, state: "changed", board: done(previous) }
        : { ...base, state: "ready" };
    });
    return [{ id, title, episodes }];
  });
  const others = boards.flatMap((row) => {
    const link = href(row.scope);
    // 绑定了剧本的分镜在作品下面。作品已删除时分镜仍要找得到。
    if (!link || (row.workspaceId && known.has(row.workspaceId))) return [];
    if (!row.shots && !row.title) return [];
    return [
      {
        href: link,
        title: row.title || "未命名分镜",
        version: row.version,
        shots: row.shots,
        interactive: row.mode === "interactive",
      },
    ];
  });
  return { works, others };
}
