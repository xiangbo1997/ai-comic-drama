import * as videoBoardStore from "./video-board-store";
import {
  readReviewStorage,
  requireReviewStorage,
} from "./director/reviewers/storage";
import { machineAction } from "@/lib/director-automation";
import { authorizedMachineReview } from "./director-automation";
import { reviewCandidate } from "./director-audit";
import { frameTimes } from "@/lib/director-audit";
import type { VideoEditClip } from "@/lib/video-edit";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  qualityScore,
  reviewBlocked,
  type QualityData,
  type QualityReview,
  type VideoQualityReport,
} from "@/lib/video-quality";
import {
  qualityPlan,
  shotEvidenceError,
  shotChecks,
  type ShotCheckKey,
} from "@/lib/video-quality-shots";
import { WritingHttpError } from "./screenplay/errors";
import { privateDerivedFilePath } from "./assets/derived-media";
import {
  CREATION_PICTURE_ONLY,
  confirmedCreation,
} from "./creation-picture-only";
import { addFinding } from "./creation-video-findings";
import { inspectLocalVideo } from "./creation-video-audit";
import { readVideoBoardResult } from "./video-board-generation";
import { readVideoEditWorkspace } from "./video-edit";
import { lockVideoBoard } from "./video-board-store";
import { runWithGenerationSlot } from "@/lib/generation-concurrency";
const id = z.string().min(1).max(200);
const checkKeys = shotChecks.map((c) => c.key) as [
  ShotCheckKey,
  ...ShotCheckKey[],
];
const observedShotCommand = z
  .object({
    shotId: id,
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    stateBefore: z.string().trim().min(1).max(4000),
    stateAfter: z.string().trim().min(1).max(4000),
    checks: z
      .array(z.object({ key: z.enum(checkKeys), pass: z.boolean() }).strict())
      .length(shotChecks.length)
      .refine(
        (checks) =>
          new Set(checks.map((c) => c.key)).size === shotChecks.length,
        "逐镜核对项不能重复"
      ),
  })
  .strict();
export const qualityCommand = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("inspect"),
      operationId: z.string().uuid(),
      targetId: id,
      kind: z.enum(["candidate", "import"]),
    })
    .strict(),
  z
    .object({
      action: z.literal("decide"),
      reviewId: id,
      checks: z
        .array(z.object({ key: id, pass: z.boolean() }).strict())
        .length(7),
      note: z.string().trim().min(1).max(500),
      atMs: z.number().int().nonnegative(),
      shots: z.array(observedShotCommand).min(1).max(150).optional(),
    })
    .strict(),
]);
type Target = Pick<QualityReview, "kind" | "targetId">;
type Job = QualityReview & {
  userId: string;
  projectId: string;
  leaseToken: string;
  attempts: number;
};
const fail = (message: string) => new WritingHttpError(message, 409);
async function confirmedPictureOnly(
  userId: string,
  projectId: string,
  groupId: string
) {
  const [receipt] = await prisma.$queryRaw<{ id: string }[]>`
    SELECT g.id FROM "VideoBoardGeneration" g
    WHERE g.id=${groupId} AND g."projectId"=${projectId} AND g."userId"=${userId}
      AND ${confirmedCreation()}`;
  return !!receipt;
}

// 只追加复查原片的任务。已有人工决定、重新审核、输入变化或非本集制作的旧结果一律保留原状。
export async function queuePictureOnlyRechecks() {
  if (!(await readReviewStorage()).quality) return 0;
  const ending = "\n" + CREATION_PICTURE_ONLY;
  return prisma.$executeRaw`
  WITH outdated AS (
    SELECT q.id,q."userId",q."projectId",q."targetId",q."inputHash",q."contentHash"
    FROM "VideoQualityReview" q JOIN "VideoBoardCandidate" c ON c.id=q."targetId"
    JOIN "VideoBoardGeneration" g ON g.id=c."groupId" AND g."userId"=q."userId" AND g."projectId"=q."projectId"
    JOIN "Project" p ON p.id=q."projectId" AND p."userId"=q."userId"
    WHERE q.kind='candidate' AND q.status='completed' AND q.decision IS NULL
      AND q."operationId"='auto:'||c.id AND c.status='COMPLETED'
      AND c."contentHash"=q."contentHash" AND g.snapshot->>'inputHash'=q."inputHash"
      AND g.snapshot->>'soundStrategy'='picture-only' AND g.snapshot->>'qualityPolicy'='v1'
      AND right(g.snapshot#>>'{card,prompt}',char_length(${ending}::text))=${ending}
      AND q.report#>>'{metrics,dialogueCheck}' IN ('missing_or_silent','unverified')
      AND NOT EXISTS (SELECT 1 FROM "VideoQualityReview" newer WHERE newer."projectId"=q."projectId"
        AND newer.kind=q.kind AND newer."targetId"=q."targetId" AND newer.id<>q.id)
      AND ${confirmedCreation()}
    FOR UPDATE OF q SKIP LOCKED
  )
  INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status)
  SELECT gen_random_uuid()::text,"userId","projectId",'candidate',"targetId",'auto:picture-v1:'||id,"inputHash","contentHash",'queued'
  FROM outdated ON CONFLICT DO NOTHING`;
}

async function source(userId: string, projectId: string, target: Target) {
  if (target.kind === "candidate") {
    const result = await readVideoBoardResult(userId, target.targetId);
    if (result.projectId !== projectId)
      throw new WritingHttpError("片段不属于本项目", 404);
    const { card, inputHash } = result.snapshot;
    const silentPicture =
      result.snapshot.soundStrategy === "picture-only" &&
      card.prompt.endsWith("\n" + CREATION_PICTURE_ONLY) &&
      (await confirmedPictureOnly(userId, projectId, result.groupId));
    const shots = card.direction?.shots ?? [];
    const dialogueWindows: { startMs: number; endMs: number }[] = [];
    let offset: number | null = 0;
    for (const shot of shots) {
      const audio = shot.cues?.audio;
      const lines = shot.continuityPlan?.dialogueLines;
      if (offset !== null && lines?.length) {
        for (const line of lines)
          dialogueWindows.push({
            startMs: offset + line.startMs,
            endMs: offset + line.endMs,
          });
      } else if (
        offset !== null &&
        audio &&
        audio.delivery !== "silent" &&
        audio.speechStartMs != null &&
        audio.speechEndMs != null
      )
        dialogueWindows.push({
          startMs: offset + audio.speechStartMs,
          endMs: offset + audio.speechEndMs,
        });
      offset =
        offset !== null && shot.seconds != null
          ? offset + Math.round(shot.seconds * 1000)
          : null;
    }
    const prompt = card.prompt.replace(
      /(?:没有|无|禁止|不含|不要)(?:任何)?(?:对白|台词|画外音)/gu,
      ""
    );
    const speech =
      shots.some(
        (shot) =>
          !!shot.continuityPlan?.dialogueLines?.length ||
          !!shot.continuityPlan?.dialogue?.trim()
      ) ||
      shots.some(
        (s) => s.cues?.audio?.delivery && s.cues.audio.delivery !== "silent"
      ) ||
      (!(
        shots.length && shots.every((s) => s.cues?.audio?.delivery === "silent")
      ) &&
        /对白|台词|画外音|电话[）)]|[「“]|(?:说|喊|问)[：:]/u.test(prompt));
    const plan = qualityPlan(result.snapshot.card);
    return {
      result,
      key: result.outputKey!,
      contentHash: result.contentHash!,
      inputHash,
      aspectRatio: card.aspectRatio,
      targetSeconds: result.snapshot.museRequestSeconds ?? card.duration,
      silentPicture,
      dialogueWindows: silentPicture ? [] : dialogueWindows,
      dialogue:
        !silentPicture &&
        (speech || result.snapshot.soundStrategy === "post-production"),
      plan,
      plannedShots: plan.shots.length,
    };
  }
  const { project, timeline } = await readVideoEditWorkspace(
    userId,
    projectId,
    false
  );
  const clip = timeline.clips.find((c) => c.sceneId === target.targetId);
  if (!clip?.importedMedia)
    throw new WritingHttpError("导入片段已移除，请重新读取时间线", 404);
  return {
    key: clip.importedMedia.objectKey,
    contentHash: clip.importedMedia.contentHash,
    inputHash: clip.sourceVersion,
    aspectRatio: project.aspectRatio ?? "9:16",
    targetSeconds: clip.sourceDurationMs / 1000,
    dialogue: !!(clip.dialogue || clip.narration),
  };
}
async function fileFor(userId: string, projectId: string, row: QualityReview) {
  const media = await source(userId, projectId, row);
  if (
    media.contentHash !== row.contentHash ||
    media.inputHash !== row.inputHash
  )
    throw fail("原片或输入已变化，请重新审核");
  const { file } = await privateDerivedFilePath(
    userId,
    media.key,
    media.contentHash
  );
  return { file, media };
}
export async function readQuality(
  userId: string,
  projectId: string
): Promise<QualityData> {
  await requireReviewStorage("quality");
  const { timeline } = await readVideoEditWorkspace(userId, projectId, false);
  const reviewSource = videoBoardStore.readEpisodeSource;
  const basis = reviewSource
    ? await reviewSource(userId, projectId, prisma)
    : undefined;

  const reviews = await prisma.$queryRaw<
    QualityReview[]
  >`SELECT id,kind,"targetId",status,"inputHash","contentHash",report,decision,error,"createdAt" FROM "VideoQualityReview" WHERE "userId"=${userId} AND "projectId"=${projectId} ORDER BY "createdAt" DESC,id DESC LIMIT 500`;
  const prior = await prisma.$queryRaw<
    { operationId: string }[]
  >`SELECT "operationId" FROM "VideoBoardAdoption" WHERE "projectId"=${projectId} AND "userId"=${userId} AND receipt->>'version'=${String(timeline.version)} AND receipt ? 'before' LIMIT 1`;
  return {
    ...(basis?.evidence
      ? {
          evidence: basis.evidence,
          sourceIssue: basis.sourceIssue,
          changedShots: basis.changedShots,
        }
      : {}),
    reviews,
    timelineVersion: timeline.version,
    clips: timeline.clips.map((c) => ({
      clipId: c.clipId ?? c.sceneId,
      resultId: c.resultId,
      cardId: c.cardId,
    })),
    undo: prior[0]?.operationId,
  };
}
async function findReview(userId: string, projectId: string, reviewId: string) {
  const [row] = await prisma.$queryRaw<
    QualityReview[]
  >`SELECT * FROM "VideoQualityReview" WHERE id=${reviewId} AND "userId"=${userId} AND "projectId"=${projectId}`;
  if (!row) throw new WritingHttpError("审核记录不存在", 404);
  return row;
}
export async function updateQuality(
  userId: string,
  projectId: string,
  command: z.infer<typeof qualityCommand>
) {
  await requireReviewStorage("quality");
  if (command.action === "inspect") {
    const media = await source(userId, projectId, command);
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status) VALUES (${randomUUID()},${userId},${projectId},${command.kind},${command.targetId},${command.operationId},${media.inputHash},${media.contentHash},'queued') ON CONFLICT DO NOTHING`;
  } else {
    const row = await findReview(userId, projectId, command.reviewId);
    if (
      row.status !== "completed" ||
      !row.report ||
      command.atMs >= row.report.duration * 1000
    )
      throw fail("审核未完成或时间超出片段，请核对");
    const { media } = await fileFor(userId, projectId, row);
    const expected = "plan" in media ? media.plan : undefined;
    if (expected?.shots.length && !row.report.plan?.shots.length)
      throw fail("旧审核未记录逐镜计划，请先新建复审。");
    if (command.shots && !row.report.plan?.shots.length)
      throw fail("当前原片无逐镜计划，请核对审核版本。");
    const score = qualityScore(command.checks);
    if (score === null) throw fail("请逐项核对全部七项");
    const decision: NonNullable<QualityReview["decision"]> = {
      reviewerId: userId,
      checks: command.checks,
      note: command.note,
      atMs: command.atMs,
      score,
      approved: score === 100 && !reviewBlocked(row.report),
      decidedAt: new Date().toISOString(),
    };
    if (row.report.plan?.shots.length) {
      if (!command.shots) throw fail("请逐镜填写实测起止状态和核对项后再确认");
      const evidenceError = shotEvidenceError(
        row.report.plan,
        command.shots,
        Math.round(row.report.duration * 1000)
      );
      if (evidenceError) throw fail(evidenceError);
      decision.shots = command.shots;
      decision.approved =
        decision.approved &&
        command.shots.every((shot) => shot.checks.every((c) => c.pass));
    }
    await prisma.$transaction(async (db) => {
      await lockVideoBoard(db, projectId);
      const updated =
        await db.$executeRaw`UPDATE "VideoQualityReview" SET decision=${JSON.stringify(decision)}::jsonb WHERE id=${row.id} AND decision IS NULL AND id=(SELECT id FROM "VideoQualityReview" WHERE "projectId"=${projectId} AND "userId"=${userId} AND kind=${row.kind} AND "targetId"=${row.targetId} ORDER BY "createdAt" DESC,id DESC LIMIT 1)`;
      if (!updated) throw fail("审核版本已更新或已确认，请重新读取");
    });
  }
  return readQuality(userId, projectId);
}
/** 按作者在对话里的同意自动采用。不写审核人，不冒充人工评分，也不计入校准样本。 */
export async function acceptByConsent(
  userId: string,
  projectId: string,
  row: Pick<QualityReview, "id" | "targetId">,
  doubt?: string
) {
  const decision: NonNullable<QualityReview["decision"]> = {
    by: "director",
    checks: [],
    score: 0,
    atMs: 0,
    approved: true,
    decidedAt: new Date().toISOString(),
    note:
      "导演按作者同意自动采用，作者未逐段查看。" +
      (doubt ? "留意：" + doubt : ""),
    ...(doubt && { doubt }),
  };
  return prisma.$transaction(async (db) => {
    await lockVideoBoard(db, projectId);
    return !!(await db.$executeRaw`UPDATE "VideoQualityReview" SET decision=${JSON.stringify(decision)}::jsonb WHERE id=${row.id} AND "userId"=${userId} AND status='completed' AND decision IS NULL AND id=(SELECT id FROM "VideoQualityReview" WHERE "projectId"=${projectId} AND "userId"=${userId} AND kind='candidate' AND "targetId"=${row.targetId} ORDER BY "createdAt" DESC,id DESC LIMIT 1)`);
  });
}
/** 作者看完直接选用一条。检查还没做完时先排队，做完再用；文件坏了不能用。 */
export async function acceptByAuthor(
  userId: string,
  projectId: string,
  resultId: string
): Promise<
  { state: "checking" } | { state: "ready"; reviewId: string; concern?: string }
> {
  await requireReviewStorage("quality");
  const media = await source(userId, projectId, {
    kind: "candidate",
    targetId: resultId,
  });
  return prisma.$transaction(async (db) => {
    await lockVideoBoard(db, projectId);
    const [row] = await db.$queryRaw<QualityReview[]>`
      SELECT * FROM "VideoQualityReview"
      WHERE "userId"=${userId} AND "projectId"=${projectId} AND kind='candidate' AND "targetId"=${resultId}
      ORDER BY "createdAt" DESC,id DESC LIMIT 1`;
    if (row?.status === "queued" || row?.status === "running")
      return { state: "checking" as const };
    if (
      !row?.report ||
      row.status !== "completed" ||
      row.contentHash !== media.contentHash ||
      row.inputHash !== media.inputHash ||
      // 之前逐项打分没通过，作者改主意时按新的一次检查来。
      (row.decision && !row.decision.approved)
    ) {
      await db.$executeRaw`INSERT INTO "VideoQualityReview" (id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status)
        VALUES (${randomUUID()},${userId},${projectId},'candidate',${resultId},${`use:${randomUUID()}`},${media.inputHash},${media.contentHash},'queued')`;
      return { state: "checking" as const };
    }
    if (
      row.report.metrics.decodeStatus === "failed" ||
      row.report.duration <= 0
    )
      throw fail("这条视频文件打不开，不能用，请重拍这一段。");
    const concern =
      row.report.directorReview?.status === "failed"
        ? row.report.directorReview.note
        : reviewBlocked(row.report)
          ? row.report.issues[0]
          : undefined;
    if (!row.decision) {
      const decision: NonNullable<QualityReview["decision"]> = {
        by: "author",
        checks: [],
        score: 0,
        atMs: 0,
        approved: true,
        decidedAt: new Date().toISOString(),
        note: "作者看过，直接选用。",
        ...(concern && { doubt: concern }),
      };
      await db.$executeRaw`UPDATE "VideoQualityReview" SET decision=${JSON.stringify(decision)}::jsonb WHERE id=${row.id}`;
    }
    return { state: "ready" as const, reviewId: row.id, concern };
  });
}
// 每次领取一个实际文件，媒体错误仅影响审核任务，不能使已付费生成重新下单。
export async function runOneQualityReview(projectId?: string) {
  if (!(await readReviewStorage()).quality) return false;
  // 生成和配音完结后按真实内容摘要排队，旧版本只在用户点选时审核。
  if (!projectId)
    await prisma.$executeRaw`INSERT INTO "VideoQualityReview"(id,"userId","projectId",kind,"targetId","operationId","inputHash","contentHash",status)
 SELECT gen_random_uuid()::text,g."userId",g."projectId",'candidate',c.id,'auto:'||c.id,g.snapshot->>'inputHash',c."contentHash",'queued'
 FROM "VideoBoardCandidate" c JOIN "VideoBoardGeneration" g ON c."groupId"=g.id JOIN "Project" p ON p.id=g."projectId" AND p."userId"=g."userId"
 WHERE c.status='COMPLETED' AND c."contentHash" IS NOT NULL AND g.snapshot->>'qualityPolicy'='v1' AND g.snapshot->>'queueVersion'='2' AND NOT EXISTS (SELECT 1 FROM "VideoQualityReview" q WHERE q."projectId"=g."projectId" AND q.kind='candidate' AND q."targetId"=c.id)
 ORDER BY c."createdAt" LIMIT 10 ON CONFLICT DO NOTHING`;
  await prisma.$executeRaw`UPDATE "VideoQualityReview" SET status='failed',error='审核超时，请检查素材后重试',"leaseToken"=NULL,"leaseUntil"=NULL WHERE status='running' AND "leaseUntil"<now() AND attempts>=3 AND (${projectId ?? null}::text IS NULL OR "projectId"=${projectId ?? null})`;
  const token = randomUUID();
  const [job] = await prisma.$queryRaw<
    Job[]
  >`UPDATE "VideoQualityReview" SET status='running',"leaseToken"=${token},"leaseUntil"=now()+interval '6 minutes',attempts=attempts+1 WHERE id=(SELECT id FROM "VideoQualityReview" WHERE (status='queued' OR (status='running' AND "leaseUntil"<now())) AND (${projectId ?? null}::text IS NULL OR "projectId"=${projectId ?? null}) ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`;
  if (!job) return false;
  try {
    const { file, media } = await fileFor(job.userId, job.projectId, job);
    const report = (await inspectLocalVideo(file, media)) as VideoQualityReport;
    if ("plan" in media && media.plan) report.plan = media.plan;
    // 仅对已成功解码的原片取样，音频问题不影响画面证据。实测镜头边界由人工另行填写。
    if (report.metrics.decodeStatus === "passed" && report.duration > 0) {
      const middle = Math.floor(report.duration * 500);
      const candidate = "result" in media ? media.result : undefined;
      const detailed = !!candidate?.snapshot.directorAudit;
      const samples = detailed
        ? frameTimes(report.duration, media.dialogueWindows ?? [])
        : [...new Set([0, middle])];
      const frames = new Map<number, Buffer>();
      for (const at of samples) {
        try {
          frames.set(at, await extractFrame(file, at));
        } catch {
          if (!detailed) throw fail("采样失败");
        }
      }
      report.sampledAtMs = [...frames.keys()];
      if (frames.size) report.metrics.visualCheck = "sampled";
      if (candidate) {
        try {
          const [prior] = detailed
            ? await prisma.$queryRaw<
                { id: string; review: VideoQualityReport["directorReview"] }[]
              >`
            SELECT id,report->'directorReview' AS review FROM "VideoQualityReview"
            WHERE "userId"=${job.userId} AND "projectId"=${job.projectId} AND "targetId"=${job.targetId}
              AND kind='candidate' AND "contentHash"=${job.contentHash} AND "inputHash"=${job.inputHash}
              AND status='completed' AND report ? 'directorReview' AND report ? 'wouldApprove'
            ORDER BY "createdAt" DESC,id DESC LIMIT 1`
            : [];
          if (prior?.review && frames.size === samples.length) {
            report.directorReview = prior.review;
            report.reusedReview = prior.id;
          } else if (job.attempts > 1) {
            report.directorReview = {
              status: "uncertain",
              note: "上一次审片曾中断，未重复调用模型。请人工核对原片。",
            };
          } else
            report.directorReview =
              frames.size === samples.length
                ? await reviewCandidate(
                    candidate,
                    file,
                    frames,
                    extractFrame,
                    report.hasAudio,
                    media.dialogue
                  )
                : {
                    status: "uncertain",
                    note: "部分采样点无法解码，请查看原片。",
                  };
        } catch {
          report.directorReview = {
            status: "not_run",
            note: "未能读取完整参考或取得模型回执，请人工核对原片。",
          };
        }
      }
    } else
      report.directorReview = {
        status: "not_run",
        note: "原片未通过解码检查，请核对文件。",
      };
    if (
      "silentPicture" in media &&
      media.silentPicture &&
      report.hasAudio &&
      report.metrics.integratedLufs !== null
    )
      addFinding(
        report,
        "PICTURE_AUDIO_PRESENT",
        "P2",
        "本段要求无声画面，返回的视频含有可测音量的音轨。",
        "合成前请核对原声，避免与后期声轨重叠。",
        undefined,
        false
      );
    report.wouldApprove =
      machineAction({ report, status: "completed", decision: null })?.kind ===
      "approve";
    report.findings = report.findings.map((f, i) => ({
      ...f,
      issue_id: job.id + ":" + (i + 1),
    }));
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET status='completed',report=${JSON.stringify(report)}::jsonb,"leaseToken"=NULL,"leaseUntil"=NULL WHERE id=${job.id} AND "leaseToken"=${token}`;
  } catch {
    await prisma.$executeRaw`UPDATE "VideoQualityReview" SET status='failed',error='无法完成审核，请核对原片权限、文件和解码工具后重试。',"leaseToken"=NULL,"leaseUntil"=NULL WHERE id=${job.id} AND "leaseToken"=${token}`;
  }
  return true;
}
export async function extractFrame(file: string, atMs: number) {
  const { stdout } = await promisify(execFile)(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
      "-threads",
      "1",
      "-ss",
      (atMs / 1000).toFixed(3),
      "-i",
      file,
      "-map",
      "0:V:0",
      "-frames:v",
      "1",
      "-vf",
      "scale=w='min(iw,960)':h='min(ih,960)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      "-c:v",
      "mjpeg",
      "-threads",
      "1",
      "-f",
      "image2pipe",
      "pipe:1",
    ],
    { encoding: "buffer", maxBuffer: 2 * 1024 * 1024, timeout: 15000 }
  );
  if (!stdout.length) throw fail("该时刻无可用画面，请向前选帧");
  return stdout;
}
export async function evidenceFrame(
  userId: string,
  projectId: string,
  reviewId: string,
  atMs: number
) {
  const row = await findReview(userId, projectId, reviewId);
  if (
    !row.report ||
    !Number.isSafeInteger(atMs) ||
    atMs < 0 ||
    atMs >= row.report.duration * 1000
  )
    throw fail("证据时码不在已检片段内");
  return runWithGenerationSlot("quality:" + reviewId, async () => {
    const { file } = await fileFor(userId, projectId, row);
    const stdout = await extractFrame(file, atMs);
    return new Response(new Uint8Array(stdout), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}

// 复核实际时间线引用。旧版候选保留原有导出能力，受管候选必须仍有与媒体和输入相符的最新通过记录。
export async function assertTimelineQuality(
  userId: string,
  projectId: string,
  clips: VideoEditClip[]
): Promise<string[]> {
  const ids: string[] = [];
  for (const resultId of new Set(
    clips.map((c) => c.resultId).filter((v): v is string => !!v)
  )) {
    const result = await readVideoBoardResult(userId, resultId);
    if (result.projectId !== projectId) throw fail("候选不属于当前作品");
    if (!result.snapshot.qualityPolicy && !result.snapshot.repair) continue;
    if (
      clips.some(
        (c) =>
          c.resultId === resultId &&
          ((c.inputVersion && c.inputVersion !== result.snapshot.inputHash) ||
            c.cardId !== result.cardId ||
            c.sourceVersion !== result.id ||
            c.videoUrl !== "/api/video-board-results/" + resultId + "/content")
      )
    )
      throw fail("时间线与候选来源不一致，请重新采用");
    const [r] = await prisma.$queryRaw<
      QualityReview[]
    >`SELECT id,status,decision,report,"targetId","contentHash","inputHash" FROM "VideoQualityReview" WHERE "userId"=${userId} AND "projectId"=${projectId} AND kind='candidate' AND "targetId"=${resultId} ORDER BY "createdAt" DESC,id DESC LIMIT 1`;
    if (
      r?.status !== "completed" ||
      (!r.decision?.approved &&
        !(await authorizedMachineReview(prisma, userId, projectId, r))) ||
      r.contentHash !== result.contentHash ||
      r.inputHash !== result.snapshot.inputHash
    )
      throw fail(
        "请在质量面板复核“" +
          result.snapshot.card.title +
          "”的最新片段，完成确认后再导出"
      );
    ids.push(r.id);
  }
  return ids;
}
