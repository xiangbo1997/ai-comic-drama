import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import type { CreationRun } from "@/lib/creation-agent";
import type {
  Bible,
  ProductionState,
  SceneIntent,
  Stage,
} from "@/lib/director-production";
export type Db = Prisma.TransactionClient;
export type Job = {
  name: "direct" | "retention";
  revisionId: string;
  episode: number;
  points?: { second: number; percent: number }[];
  token: string;
  until?: number;
  source: string;
};
export type RecordState = {
  sequence: number;
  mode: ProductionState["mode"];
  job?: Job;
  notice?: string;
  watch?: string;
  noProgress?: number;
};
export type Edge = {
  source: string;
  version: string;
  target: string;
  stale?: boolean;
};
export const directorId = (userId: string, runId: string) =>
  stableHash(["creation-v2", userId, runId]);
export const runtimeEnabled = () => process.env.DIRECTOR_RUNTIME === "1";
export async function available(db: Db = prisma) {
  if (!runtimeEnabled()) return false;
  const [row] = await db.$queryRaw<
    { ok: boolean }[]
  >`SELECT to_regclass('"DirectorPlanItem"') IS NOT NULL AND to_regclass('"DirectorMemory"') IS NOT NULL AND to_regclass('"StoryBible"') IS NOT NULL AND to_regclass('"SceneIntent"') IS NOT NULL AND to_regclass('"ArtifactDependency"') IS NOT NULL AS ok`;
  return !!row?.ok;
}
export const planSpec: Record<Stage, [Stage[], string]> = {
  brief: [[], "当前故事需求已确认并审核通过"],
  script: [["brief"], "逐集正文和终审同版，作者确认定稿"],
  look: [["script"], "角色及场景主图已选定"],
  board: [["look"], "分镜与起画来源可用"],
  sample: [["board"], "样片通过审查且作者认可"],
  video: [["sample"], "整集片段已审查和采用"],
  film: [["video"], "本版成片可播放，独立审查通过"],
};
export async function readRecord(
  db: Db,
  userId: string,
  id: string,
  lock = false
) {
  const rows = lock
    ? await db.$queryRaw<
        { checkpoint: RecordState }[]
      >`SELECT checkpoint FROM "DirectorRun" WHERE id=${id} AND "userId"=${userId} AND context->>'kind'='creation-v2' FOR UPDATE`
    : await db.$queryRaw<
        { checkpoint: RecordState }[]
      >`SELECT checkpoint FROM "DirectorRun" WHERE id=${id} AND "userId"=${userId} AND context->>'kind'='creation-v2'`;
  return (
    rows[0]?.checkpoint ?? ({ sequence: 0, mode: "standard" } as RecordState)
  );
}
export async function beginRun(db: Db, userId: string, run: CreationRun) {
  const id = directorId(userId, run.id);
  await db.$executeRaw`INSERT INTO "DirectorRun"(id,"userId",title,mode,stage,status,budget,context,checkpoint,results,"updatedAt")
 SELECT ${id},${userId},${run.brief.title},'PLAN','CONVERSATION','PAUSED','{}',${JSON.stringify({ kind: "creation-v2", creationId: run.id })}::jsonb,'{"sequence":0,"mode":"standard"}','{}',now()
 FROM "GenerationTask" g JOIN "User" u ON u.id=g.input->>'userId' AND u.status='ACTIVE'
 WHERE g.id=${run.id} AND u.id=${userId} AND g.input->>'kind'='creation_agent' ON CONFLICT(id) DO NOTHING`;
  return id;
}
export async function savePlan(
  db: Db,
  id: string,
  state: ProductionState,
  edges: Edge[]
) {
  const items = Object.values(state.stages);
  await db.$executeRaw`INSERT INTO "DirectorPlanItem" ("directorRunId",target,dependencies,"doneWhen",status,reason)
 SELECT ${id},target,dependencies,"doneWhen",status,reason FROM jsonb_to_recordset(${JSON.stringify(items)}::jsonb) AS x(target text,dependencies jsonb,"doneWhen" text,status text,reason text)
 ON CONFLICT("directorRunId",target) DO UPDATE SET dependencies=EXCLUDED.dependencies,status=EXCLUDED.status,reason=EXCLUDED.reason,"updatedAt"=now()`;
  if (edges.length)
    await db.$executeRaw`INSERT INTO "ArtifactDependency" ("directorRunId",source,version,target,stale)
 SELECT DISTINCT ${id},source,version,target,COALESCE(stale,false) FROM jsonb_to_recordset(${JSON.stringify(edges)}::jsonb) AS x(source text,version text,target text,stale boolean)
 ON CONFLICT("directorRunId",source,version,target) DO UPDATE SET stale=EXCLUDED.stale`;
}
export async function event(
  db: Db,
  id: string,
  cp: RecordState,
  action: string,
  message: string,
  result: unknown,
  type = "TOOL_EXECUTED"
) {
  cp.sequence++;
  const receiptId = randomUUID();
  await db.$executeRaw`UPDATE "DirectorRun" SET checkpoint=${JSON.stringify(cp)}::jsonb,status=${cp.job?.until ? "RUNNING" : cp.job || cp.watch ? "PENDING" : "PAUSED"}::"DirectorRunStatus",results=${JSON.stringify({ message, receiptId })}::jsonb,"updatedAt"=now() WHERE id=${id}`;
  await db.$executeRaw`INSERT INTO "DirectorEvent" (id,"directorRunId",sequence,type,title,message,"actionTaken",result)
 VALUES(${receiptId},${id},${cp.sequence},${type}::"DirectorEventType",'创作导演',${message.slice(0, 500)},${action},${JSON.stringify(result)}::jsonb)`;
  return receiptId;
}

/** 写作 worker 与导演共用同一事务时记录回执。没有 watch 的工作区不会被导演接管。 */
export async function recordWritingEvent(
  db: Db,
  userId: string,
  workspaceId: string,
  action: string,
  message: string,
  result: unknown
) {
  const rows = await db.$queryRaw<
    { id: string; checkpoint: RecordState }[]
  >`SELECT id,checkpoint FROM "DirectorRun"
      WHERE "userId"=${userId} AND context->>'kind'='creation-v2'
        AND checkpoint->>'watch'=${workspaceId} FOR UPDATE`;
  const receipts: string[] = [];
  for (const row of rows) {
    const cp = row.checkpoint;
    cp.notice = message.slice(0, 500);
    receipts.push(
      await event(db, row.id, cp, action, cp.notice, result, "RESULT_RECEIVED")
    );
  }
  return receipts;
}
export async function readSceneIntents(
  userId: string,
  revisionId: string,
  db: Db = prisma
) {
  if (!(await available(db))) return [];
  const rows = await db.$queryRaw<
    { content: SceneIntent }[]
  >`SELECT DISTINCT ON (i.scene::int) i.content FROM "SceneIntent" i
 JOIN "DirectorRun" r ON r.id=i."directorRunId" AND r."userId"=${userId}
 JOIN "WritingArtifact" a ON a."currentRevisionId"=i."revisionId" AND NOT a.stale
 JOIN "WritingWorkspace" w ON w.id=a."workspaceId" AND w."userId"=r."userId" AND w."deletedAt" IS NULL
 WHERE i."revisionId"=${revisionId} ORDER BY i.scene::int,i."createdAt" DESC,i.version DESC`;
  return rows.map((x) => x.content);
}
export async function saveBible(
  db: Db,
  id: string,
  version: number,
  source: string,
  bible: Bible
) {
  await db.$executeRaw`INSERT INTO "StoryBible" ("directorRunId",version,source,content) VALUES (${id},${version},${source},${JSON.stringify(bible)}::jsonb)`;
}
export async function saveIntents(
  db: Db,
  id: string,
  revisionId: string,
  version: number,
  cards: SceneIntent[]
) {
  await db.$executeRaw`INSERT INTO "SceneIntent" ("directorRunId","revisionId",scene,version,content)
 SELECT ${id},${revisionId},c->>'scene',${version},c FROM jsonb_array_elements(${JSON.stringify(cards)}::jsonb) c`;
}
// 保留边的原始版本，换衣只沿确实引用该版本的镜头向下传播。
export function affectedBy(edges: Edge[], current: Map<string, string>) {
  const affected = new Set<string>();
  for (const e of edges)
    if (current.has(e.source) && current.get(e.source) !== e.version)
      affected.add(e.target);
  for (let before = -1; before !== affected.size; ) {
    before = affected.size;
    for (const e of edges) if (affected.has(e.source)) affected.add(e.target);
  }
  return [...affected].sort();
}
