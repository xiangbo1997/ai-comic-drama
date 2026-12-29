import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { DirectorOperation, Memory } from "@/lib/director-production";
import { prisma } from "@/lib/prisma";

export async function recall(
  userId: string,
  id: string,
  model?: string | null,
  db: Prisma.TransactionClient = prisma
) {
  const rows = await db.$queryRaw<
    Memory[]
  >`SELECT id,version,scope,content,source,model FROM "DirectorMemory" WHERE "userId"=${userId}
 AND ("directorRunId"=${id} OR (scope='author' AND "directorRunId" IS NULL)) ORDER BY "updatedAt" DESC,id LIMIT 100`;
  return rows.map((r) =>
    r.scope === "experience"
      ? { ...r, reference: !model || r.model !== model }
      : r
  );
}
export async function remember(
  db: Prisma.TransactionClient,
  userId: string,
  id: string,
  op: Extract<DirectorOperation, { name: "remember" | "forget" }>,
  memories: Memory[]
) {
  const current = memories.find((m) => m.id === op.id);
  if (op.id && !current) throw Error("记忆已变化，请刷新。");
  if (op.name === "forget" && current) {
    return db.$executeRaw`DELETE FROM "DirectorMemory" WHERE "userId"=${userId} AND id=${current.id} AND version=${current.version} AND ("directorRunId"=${id} OR scope='author')`;
  }
  if (op.name !== "remember") return 0;
  if (current) {
    if (current.scope !== op.scope) return 0;
    return db.$executeRaw`UPDATE "DirectorMemory" SET content=${op.content},source='作者修订',version=version+1,"updatedAt"=now() WHERE "userId"=${userId} AND id=${current.id} AND version=${current.version} AND ("directorRunId"=${id} OR scope='author')`;
  }
  if (memories.length >= 100 || op.scope === "experience") return 0;
  return db.$executeRaw`INSERT INTO "DirectorMemory"(id,"userId","directorRunId",scope,content,source) VALUES(${randomUUID()},${userId},${op.scope === "author" ? null : id},${op.scope},${op.content},'作者明确记录')`;
}

// 不把单个坏样片总结成经验。只汇总本作品同一通道的不同原片，机器建议须经作者确认后入库。
export async function suggestExperience(
  db: Prisma.TransactionClient,
  userId: string,
  projects: string[],
  identity: string,
  model: string
) {
  const [row] = await db.$queryRaw<
    { issue: string; total: number; day: string }[]
  >`
 WITH evidence AS (
 SELECT DISTINCT ON(q."contentHash") q."contentHash",q.decision,q."createdAt"
 FROM "VideoQualityReview" q
 JOIN "VideoBoardCandidate" c ON c.id=q."targetId" AND c."contentHash"=q."contentHash"
 JOIN "VideoBoardGeneration" g ON g.id=c."groupId" AND g."userId"=q."userId" AND g."projectId"=q."projectId"
 WHERE q."userId"=${userId} AND q."projectId"=ANY(${projects}::text[]) AND q.kind='candidate' AND q.status='completed'
 AND q.decision->>'reviewerId'=q."userId" AND q."inputHash"=g.snapshot->>'inputHash' AND g.snapshot->>'configIdentity'=${identity}
 ORDER BY q."contentHash",q."createdAt" DESC,q.id DESC)
 SELECT check_item->>'key' issue,count(DISTINCT "contentHash")::int total,to_char(max("createdAt"),'YYYY-MM-DD') AS day
 FROM evidence CROSS JOIN LATERAL jsonb_array_elements(decision->'checks') check_item
 WHERE check_item->'pass'='false' AND decision->'approved'='false'
 GROUP BY 1 HAVING count(DISTINCT "contentHash")>=3 ORDER BY 2 DESC,1 LIMIT 1`;
  const tips: Record<string, string> = {
    identity: "定妆容易漂移，优先核对换机位后的脸和服装",
    action: "动作或持物易出错，先拆分复合动作，再核对持物手",
    picture: "先核对定位图与受光，再拍同场反打",
    camera: "先锁定视线轴，再切机位",
    acting: "分开相似声线，逐句核对开口者",
    sound: "先核对对白起止和静音，再决定是否配音",
    story: "先对照揭示和反应的时间点，再调整节奏",
  };
  if (!row || !Object.hasOwn(tips, row.issue)) return;
  return {
    model,
    source:
      row.day + " · " + model + " · " + row.total + " 条不同原片的人工退回记录",
    content: tips[row.issue],
  };
}
