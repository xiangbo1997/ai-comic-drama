import {
  groundedReadthroughIssue,
  scriptStatus,
  skeletonCandidateArtifact,
  canAdoptSkeletonRepair,
  writingReviewMatchesArtifact,
} from "@/lib/screenplay/contracts";
import { queueEpisodeEvent } from "../assets/episode-events";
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
  assetWorkspace?: string;
  conversation?: { thread: string; sessionId?: string };
  /** 写作停下后自动接着做的次数，作者重新委托时清零（文档 F0.4 第 1 条）。 */
  auto?: { total: number; at: Record<string, number>; job?: string };
  /** 作者交代的跨阶段目标。作品现状每次重新读取，这里只记做到哪和正在做的一步。 */
  goal?: {
    id: string;
    /** images 做到参考图备齐就停，给作者看图（文档 F0.4）。 */
    through: "storyboard" | "images" | "film";
    /** 作者点名只做这一集。不写就是全部。 */
    only?: number;
    /** 连着做的几集，例如第 2 到 5 集。和 only 只会有一个（文档 F0.12）。 */
    range?: { from: number; to: number };
    thread: string;
    sessionId?: string;
    made: number[];
    nextAt: number;
    listsSince?: number;
    /** 已经自动修过的对象，每个只修一次（文档 F0.1）。 */
    fixed?: string[];
    /** 等作者批准的报价，以及已批准的上限和已占用的金额（文档 F0.3）。 */
    quote?: {
      scope: string;
      episode: number;
      stage: "all" | "images" | "refs" | "sample" | "video";
      amounts: number[];
    };
    budget?: Record<string, number>;
    used?: Record<string, Record<string, number>>;
    /** 已经提醒过的事，每件只说一次。 */
    told?: string[];
    /** 停下来等作者处理，不是正在做。 */
    waiting?: boolean;
    /** 做的过程中替作者处理过的事，结果里写明。 */
    notes?: string[];
    /** 作者同意后由导演做到底的整集交付。 */
    deliveries?: string[];
    /** 作者在画板自己拍的集，由目标接着合成的任务编号。 */
    exports?: Record<string, string>;
    step?: {
      episode: number;
      revisionId: string;
      token: string;
      until: number;
    };
  };
};
export type Edge = {
  source: string;
  version: string;
  target: string;
  stale?: boolean;
};
export const directorId = (userId: string, runId: string) =>
  stableHash(["creation-v2", userId, runId]);
export async function available(db: Db = prisma) {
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

/** 已持有工作区锁。只消费本次委托，作者之后在剧本页的操作不会再次触发汇报。 */
export async function recordWritingEvent(
  db: Db,
  userId: string,
  draft: import("@/lib/screenplay/types").WritingSnapshot,
  job: { id: string; artifactKind: string; action: string }
) {
  if (
    draft.activeJob ||
    ![
      "completed",
      "scope_completed",
      "needs_review",
      "unknown",
      "failed",
    ].includes(draft.status)
  )
    return;
  const rows = await db.$queryRaw<
    { id: string; checkpoint: RecordState }[]
  >`SELECT id,checkpoint FROM "DirectorRun"
      WHERE "userId"=${userId} AND context->>'kind'='creation-v2'
        AND checkpoint->>'watch'=${draft.id} ORDER BY id FOR UPDATE`;
  for (const { id, checkpoint: cp } of rows) {
    const conversation = cp.conversation;
    delete cp.watch;
    delete cp.conversation;
    if (!conversation) continue;
    if (draft.status === "scope_completed") {
      cp.notice = "所选分集已写完并审核，其他集和全剧终审保持原状。";
      await event(
        db,
        id,
        cp,
        "writing_scope_completed",
        cp.notice,
        { jobId: job.id, workspaceId: draft.id, version: draft.version },
        "RESULT_RECEIVED"
      );
      continue;
    }
    if (draft.status === "completed") {
      cp.assetWorkspace = draft.id;
      if (cp.goal) cp.goal.nextAt = 0;
      for (const unit of draft.units) {
        const revisionId = draft.artifacts.find(
          (a) => a.kind === "script" && a.unitKey === unit.key
        )?.revisionId;
        if (revisionId)
          await queueEpisodeEvent(db, {
            userId,
            workspaceId: draft.id,
            episode: unit.order,
            revisionId,
          });
      }
    }
    const repair = draft.directorRepair || draft.directorDraftRepair;
    const budget =
      draft.budgetUsed >= draft.budgetLimit || draft.error?.includes("预算");
    const currentJob = draft.jobs.find((j) => j.id === job.id);
    const missing =
      job.action !== "final_review" &&
      draft.artifacts
        .find(
          (a) =>
            a.kind === job.artifactKind &&
            a.unitKey === currentJob?.unitKey &&
            writingReviewMatchesArtifact(a)
        )
        ?.review?.dimensions.find((d) => d.status === "INSUFFICIENT_EVIDENCE");
    const candidate = draft.artifacts.some(
      (a) =>
        a.kind === job.artifactKind &&
        a.candidate &&
        !a.candidate.skeletonRevision?.stale &&
        !a.candidate.planningRevision?.stale &&
        !a.candidate.batchRepair?.stale &&
        !a.candidate.content.rejectedDraft
    );
    const stage =
      job.action === "final_review"
        ? "全剧终审"
        : ((
            {
              idea: "故事需求",
              skeleton: "故事骨架",
              plan: "全剧规划",
              outline: "分集大纲",
              beats: "节拍",
              script: "正文",
            } as Record<string, string>
          )[job.artifactKind] ?? "写作");
    const reviewIssue = (
      job.action === "final_review"
        ? (draft.finalReview?.issues ?? [])
        : draft.artifacts
            .filter(
              (a) =>
                a.kind === job.artifactKind &&
                a.unitKey === currentJob?.unitKey &&
                writingReviewMatchesArtifact(a)
            )
            .flatMap((artifact) => artifact.review?.issues ?? [])
    ).find(
      (issue) =>
        !issue.followUp &&
        (issue.severity === "critical" ||
          issue.severity === "warning" ||
          issue.status === "INSUFFICIENT_EVIDENCE")
    );
    const skeletonReport =
      job.artifactKind === "skeleton"
        ? skeletonCandidateArtifact(
            draft.artifacts.find((a) => a.kind === "skeleton")
          )?.review
        : undefined;
    const progress = scriptStatus(draft);
    cp.notice =
      draft.status === "completed"
        ? progress.state === "completed"
          ? "剧本已通过全剧终审。"
          : progress.label
        : stage +
          (draft.status === "unknown"
            ? "的调用结果未知，未自动重试。请在剧本页核对原任务和用量。"
            : currentJob?.status === "FAILED_CONTENT"
              ? "任务已暂停。" +
                (currentJob.error || "返回内容未通过校验，当前稿已保留。")
              : draft.directorStructureCheck
                ? budget
                  ? "已核对本版结构，剩余文字额度不足。稿件和待核事项已保留。"
                  : "已核对本版起因、行动和结果。后续核对事项已保留，可以继续写作。"
                : draft.directorCarryForward
                  ? budget
                    ? "已保存，剩余文字额度不足。待核事项已保留。"
                    : "已保存。待核事项会随稿带入下一步，可以继续写作。"
                  : repair
                    ? draft.budgetLimit - draft.budgetUsed < 2
                      ? "需要补写情节，稿件已保留。修订和复审共需 2 次文字调用，请先核对预算。"
                      : "已定位到需要补写的情节，原稿已保留。继续后会修订并复审新版。"
                    : skeletonReport && !canAdoptSkeletonRepair(skeletonReport)
                      ? "复审仍有待解决的问题，原稿和候选均已保留。请按复审意见继续修订。"
                      : candidate
                        ? "已保留修订候选，原稿未变。请在剧本页核对并决定是否采用。"
                        : budget
                          ? "已停下，文字调用额度不足。请核对累计上限后再继续。"
                          : draft.status === "failed"
                            ? "任务失败。请在剧本页核对模型配置与任务记录后重试。"
                            : reviewIssue
                              ? "审核仍需处理。" +
                                reviewIssue.message +
                                " 建议" +
                                groundedReadthroughIssue(reviewIssue)
                                  .proposedChange +
                                " 请核对当前稿件。"
                              : missing
                                ? "的“" +
                                  missing.label +
                                  "”缺少依据。" +
                                  missing.reason +
                                  " 请打开本版审核查看详情。"
                                : "审核没有指出具体哪一处需要改。稿件已保存，请在下方进度卡选择下一步。");
    const eventId = await event(
      db,
      id,
      cp,
      "writing_result",
      cp.notice,
      {
        ...conversation,
        jobId: job.id,
        workspaceId: draft.id,
        version: draft.version,
        status: draft.status,
      },
      "RESULT_RECEIVED"
    );
    await db.$executeRaw`UPDATE "DirectorEvent" SET "nextSteps"='{"due":0}'::jsonb WHERE id=${eventId}`;
  }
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
