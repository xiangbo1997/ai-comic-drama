import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import {
  filmOpening,
  openingValues,
  type OpeningForm,
} from "@/lib/director-film";
import type { Run } from "@/services/director-run-store";
import { WritingHttpError } from "@/services/screenplay/errors";
import {
  assertExportBinding,
  type TimelineAuditBinding,
} from "@/services/export-media-review";
import type { Prisma } from "@prisma/client";

const key = z.string().min(1).max(180);
const hash = z.string().regex(/^[0-9a-f]{64}$/u);
const runRef = z
  .object({ id: hash, sequence: z.number().int().positive() })
  .strict();
export const filmCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("opening"),
      projectId: key,
      version: hash,
      opening: filmOpening,
      resume: runRef.optional(),
    })
    .strict(),
  runRef
    .extend({
      action: z.literal("comment"),
      targetId: key,
      hash,
      atMs: z.number().int().nonnegative(),
      note: z.string().trim().min(1).max(500),
    })
    .strict(),
  runRef
    .extend({
      action: z.literal("decision"),
      targetId: key,
      hash,
      approve: z.boolean(),
      acceptRisk: z.boolean(),
    })
    .strict(),
]);
type Command = z.infer<typeof filmCommand>;
function conflict(): never {
  throw new WritingHttpError(
    "作品或任务进度已更新，请核对当前版本后重试。",
    409
  );
}
export async function readOpening(
  userId: string,
  projectId: string,
  db: Prisma.TransactionClient = prisma
): Promise<OpeningForm> {
  const project = await db.project.findFirst({
    where: { id: projectId, userId, user: { status: "ACTIVE" } },
    select: { title: true, generationParams: true },
  });
  if (!project) throw new WritingHttpError("找不到本集，请检查作品权限。", 404);
  const opening = openingValues(project.title, project.generationParams);
  return { ...opening, version: stableHash([projectId, opening]) };
}

async function readRun(
  tx: Prisma.TransactionClient,
  userId: string,
  ref: z.infer<typeof runRef>
) {
  const [run] = await tx.$queryRaw<
    Run[]
  >`SELECT r.* FROM "DirectorRun" r JOIN "Project" p ON p.id=r."projectId" AND p."userId"=r."userId" JOIN "User" u ON u.id=p."userId"
 WHERE r.id=${ref.id} AND r."userId"=${userId} AND u.status='ACTIVE' AND r.context->>'kind'='episode-delivery-v1' FOR UPDATE OF r`;
  if (
    !run ||
    run.checkpoint.sequence !== ref.sequence ||
    run.status === "RUNNING"
  )
    conflict();
  return run;
}
async function record(
  tx: Prisma.TransactionClient,
  run: Run,
  action: string,
  message: string,
  context: Prisma.InputJsonObject
) {
  run.checkpoint.sequence++;
  await tx.$executeRaw`UPDATE "DirectorRun" SET status=${run.status}::"DirectorRunStatus",checkpoint=${JSON.stringify(run.checkpoint)}::jsonb,results=${JSON.stringify(run.results)}::jsonb,"updatedAt"=now(),
 "completedAt"=CASE WHEN ${run.status}='COMPLETED' THEN COALESCE("completedAt",now()) ELSE "completedAt" END WHERE id=${run.id}`;
  await tx.directorEvent.create({
    data: {
      directorRunId: run.id,
      sequence: run.checkpoint.sequence,
      type: "USER_RESPONSE",
      title: message,
      message,
      actionTaken: action,
      context,
    },
  });
}
async function saveOpening(
  tx: Prisma.TransactionClient,
  userId: string,
  input: Extract<Command, { action: "opening" }>
) {
  const { projectId, version, opening, resume } = input;
  const run = resume ? await readRun(tx, userId, resume) : null;
  if (
    run &&
    (process.env.DIRECTOR_RUNS !== "1" ||
      run.status !== "PAUSED" ||
      run.projectId !== projectId ||
      run.results.openingProjectId !== projectId ||
      run.checkpoint.exportTaskId)
  )
    conflict();
  await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} AND "userId"=${userId} FOR UPDATE`;
  const current = await readOpening(userId, projectId, tx);
  if (current.version !== version) conflict();
  const { title, ...credentials } = opening;
  // 锁内只替换用户填写的三个字段，保留其他样式、字幕和自动化参数。
  await tx.$executeRaw`UPDATE "Project" SET title=${title},"updatedAt"=now(),"generationParams"="generationParams"||jsonb_build_object(
 'titleCards',COALESCE("generationParams"->'titleCards','{}'::jsonb)||jsonb_build_object('credentials',${JSON.stringify(credentials)}::jsonb))
 WHERE id=${projectId} AND "userId"=${userId}`;
  if (run) {
    run.status = "PENDING";
    run.checkpoint.wakeAt = 0;
    delete run.results.openingProjectId;
    run.results.status = "wait";
    run.results.message = "已保存片头信息，正在核对本集剪辑并继续合成。";
    await record(tx, run, "opening", run.results.message, {
      projectId,
      openingHash: stableHash(opening),
    });
  }
  return await readOpening(userId, projectId, tx);
}

export async function submitFilm(userId: string, input: Command) {
  return prisma.$transaction(
    async (tx) => {
      if (input.action === "opening") return saveOpening(tx, userId, input);
      const run = await readRun(tx, userId, input);
      const { projectId, plan, results } = run;
      const { targetId, hash } = input;
      const film = results.film;
      const sample = results.samples?.find(
        (c) => c.id === targetId && c.hash === hash
      );
      const target =
        film?.id === targetId && film.hash === hash ? film : sample;
      if (!target) conflict();
      if (sample) {
        const card = plan.cards[(sample.index ?? 0) - 1];
        if (!card || plan.fullEpisode) conflict();
        const [current] = await tx.$queryRaw<
          { id: string }[]
        >`SELECT c.id FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON g.id=c."groupId"
     WHERE c.id=${targetId} AND c."contentHash"=${hash} AND c.status='COMPLETED' AND g."userId"=${userId} AND g."projectId"=${projectId}
     AND g."operationId"=${card.operationId ?? plan.operationId} AND g."cardId"=${card.id} AND g."cardVersion"=${card.version}`;
        if (!current) conflict();
      } else {
        if (!film || run.checkpoint.exportTaskId !== targetId) conflict();
        const task = await tx.generationTask.findFirst({
          where: {
            id: targetId,
            type: "EXPORT",
            projectId,
            status: "COMPLETED",
          },
        });
        const output = task?.output as {
          verification?: { contentHash?: string; technicalStatus?: string };
          videoUrl?: string;
        } | null;
        if (
          output?.verification?.contentHash !== hash ||
          output.verification.technicalStatus !== "passed" ||
          output.videoUrl !== results.download
        )
          conflict();
        if (input.action === "decision" && input.approve) {
          if (film.review.status !== "passed" && !input.acceptRisk)
            throw new WritingHttpError(
              "独立审查未通过或未完成，请人工复核并明确接受后再定稿。",
              409
            );
          const saved = task?.input as {
            openingHash?: string;
            timelineAuditKey?: string;
            videoEditVersion?: number;
            qualityReviewIds?: string[];
          };
          const [current] = await tx.$queryRaw<
            { title: string; generationParams: unknown }[]
          >`SELECT p.title,p."generationParams" FROM "Project" p
       JOIN "VideoEditTimeline" t ON p.id=t."projectId"
       JOIN "VideoBoard" b ON b."projectId"=p.id AND b."userId"=p."userId"
       WHERE p.id=${projectId} AND p."userId"=${userId} AND t.version=${saved.videoEditVersion ?? -1} AND b.version=${plan.boardVersion}
       AND ${plan.revisionId}=(SELECT id FROM "TimedStoryboardRevision" WHERE "userId"=${userId} AND scope=${plan.scope} ORDER BY version DESC LIMIT 1)
       FOR SHARE OF p,t,b`;
          if (
            !current ||
            stableHash(
              openingValues(current.title, current.generationParams)
            ) !== saved.openingHash ||
            !saved.timelineAuditKey ||
            !saved.videoEditVersion
          )
            conflict();
          const binding: TimelineAuditBinding = {
            version: saved.videoEditVersion,
            key: saved.timelineAuditKey,
            reviewIds: saved.qualityReviewIds ?? [],
          };
          await assertExportBinding(userId, projectId, binding);
        }
      }
      if (input.action === "comment") {
        if (input.atMs >= target.durationMs)
          throw new WritingHttpError("时间点超出片长，请重新定位。");
        const message =
          (sample ? "样片 " + sample.index : "成片") +
          " · " +
          (input.atMs / 1000).toFixed(2) +
          " 秒 · " +
          input.note;
        await record(tx, run, "comment", message, {
          targetId,
          hash,
          atMs: input.atMs,
          note: input.note,
        });
      } else {
        if (sample || !film || film.decision || run.status !== "PAUSED")
          conflict();
        film.decision = input.approve ? "approved" : "changes";
        run.status = input.approve ? "COMPLETED" : "PAUSED";
        results.status = input.approve ? "done" : "pause";
        results.message = input.approve
          ? "你已确认此版成片，可下载后自行发布。"
          : "已记录修改决定并保留原片。请在审片与剪辑中调整，再提交合成。";
        await record(tx, run, "decision", results.message, {
          targetId,
          hash,
          approve: input.approve,
          acceptRisk: input.acceptRisk,
          review: film.review.status,
        });
      }
      return { ok: true };
    },
    { timeout: 15000 }
  );
}
