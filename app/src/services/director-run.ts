import type { Prisma } from "@prisma/client";
import { automationEnabled, repairKey } from "./director-automation";
import { machineAction } from "@/lib/director-automation";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import {
  readVideoBoardResult,
  submitVideoBoardGeneration,
} from "./video-board-generation";
import type { QualityReview } from "@/lib/video-quality";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { deliveryStep, type DeliveryProgress } from "@/lib/director-delivery";
import { verifyDirectorSource } from "./screenplay/storyboard";
import {
  lockVideoBoard,
  readVideoBoardRow,
  readVideoBoardWorkspace,
} from "./video-board-store";
import { adoptVideoBoardResult } from "./video-board-adoption";
import { videoEditTimelineData } from "./video-edit";
import { exportCreationEpisode } from "./creation-conversation-production";
import {
  claimDirectorRun,
  saveDirectorStep,
  type Run,
} from "./director-run-store";

type Result = {
  operationId: string;
  review?: QualityReview;
  id: string;
  version: number;
  cardId: string;
  status: string;
  cost: number;
  charged: boolean;
  reviewId?: string;
  approved?: boolean;
  reviewStatus?: string;
  attemptNumber: number;
  upstreamTaskId?: string;
  protocol: string;
  previousCard?: { id: string; operationId: string };
  parentResultId?: string;
};
async function advance(run: Run) {
  const { id, userId, projectId, plan, checkpoint } = run;
  const save = (
    status: DeliveryProgress["status"],
    message: string,
    extra: Partial<Run["checkpoint"]> = {},
    download?: string
  ) => saveDirectorStep(run, { ...progress, status, message, download }, extra);
  let progress = run.results;
  if (
    checkpoint.steps > plan.cards.length * 5 + 30 ||
    Date.now() - run.createdAt.getTime() > 7 * 86400000
  )
    return save(
      "pause",
      "后台跟进已到上限，原任务已保留，请核对时间线后手动继续。"
    );
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, user: { status: "ACTIVE" } },
    select: { id: true },
  });
  if (!project) return save("pause", "暂时无法访问本集，请核对作品权限。");
  if (checkpoint.exportTaskId) {
    const task = await prisma.generationTask.findFirst({
      where: {
        id: checkpoint.exportTaskId,
        projectId,
        type: "EXPORT",
        input: { path: ["operationId"], equals: exportKey(run) },
      },
    });
    if (!task) return save("pause", "找不到原合成任务，请核对导出记录。");
    if (task.status === "FAILED")
      return save("failed", "整集合成失败，恢复后仅重试合成，已拍片段保留。");
    if (task.status !== "COMPLETED")
      return save("export", "正在合成整集，完成后将在这里显示成片。");
    const url = (task.output as { videoUrl?: unknown } | null)?.videoUrl;
    return typeof url === "string" &&
      /^(?:https?:\/\/[^/\s]+\/|\/(?![\\/]))[^\s]+$/u.test(url)
      ? save("done", "整集合成完成，可以查看成片。", {}, url)
      : save("pause", "合成任务未返回有效成片，请核对原导出记录。");
  }
  // 查询本次批准的操作，不以项目历史中的任意成功候选替代。
  const orders = [
    ...new Set(plan.cards.map((c) => c.operationId ?? plan.operationId)),
  ];
  const ordered = await prisma.$queryRaw<
    Result[]
  >`SELECT g."operationId",g.snapshot->'previousCard' AS "previousCard",g.snapshot->>'parentResultId' AS "parentResultId",to_jsonb(q) review,g.snapshot->>'protocol' protocol,c."upstreamTaskId",c.id,c.status,c.cost,c.charged,c."attemptNumber",g."cardId",g."cardVersion" version,
 q.status AS "reviewStatus",q.id AS "reviewId",CASE WHEN q.status='completed' THEN (q.decision->>'approved')::boolean END approved
 FROM "VideoBoardGeneration" g JOIN "VideoBoardCandidate" c ON c."groupId"=g.id
 LEFT JOIN LATERAL (SELECT * FROM "VideoQualityReview" v WHERE v."userId"=g."userId" AND v."projectId"=g."projectId" AND v.kind='candidate' AND v."targetId"=c.id ORDER BY v."createdAt" DESC,v.id DESC LIMIT 1) q ON q."inputHash"=g.snapshot->>'inputHash' AND q."contentHash"=c."contentHash"
 WHERE g."projectId"=${projectId} AND g."userId"=${userId} AND g."operationId"=ANY(${orders}::text[]) AND (g.snapshot->>'boardVersion')::int=${plan.boardVersion}`;
  const rows = ordered.filter((row) =>
    plan.cards.some(
      (c) =>
        c.id === row.cardId &&
        (c.operationId ?? plan.operationId) === row.operationId
    )
  );
  const paid = rows.filter(
    (r) => !plan.cards.find((c) => c.id === r.cardId)?.reused
  );
  if (
    plan.cards.some(
      (c) =>
        c.reused &&
        !rows.some(
          (r) => r.id === c.resultId && r.reviewId === c.reviewId && r.approved
        )
    )
  )
    return save("pause", "已采用的试拍审核或候选发生变化，请核对首场。");
  const automatic = run.budget.auto && automationEnabled();
  if (automatic)
    for (const r of rows) {
      // 前段已重拍时，旧末帧不能授权相邻段自动通过。保留人工复审入口。
      const predecessor =
        r.previousCard && rows.find((p) => p.cardId === r.previousCard!.id);
      if (
        !r.review?.decision &&
        ((r.previousCard &&
          predecessor?.operationId !== r.previousCard.operationId) ||
          (r.parentResultId && !rows.some((p) => p.id === r.parentResultId)))
      ) {
        if (r.review) delete r.review;
        continue;
      }
      if (r.review && machineAction(r.review)?.kind === "approve")
        r.approved = true;
    }
  const completed = rows.filter((r) => r.status === "COMPLETED").length;
  const approved = rows.filter((r) => r.approved).length;
  const total = plan.cards.length;
  progress = {
    ...progress,
    completed,
    approved,
    total,
    spent:
      (run.budget.used ?? 0) +
      paid.filter((r) => r.charged).reduce((s, r) => s + r.cost, 0),
  };
  if (
    paid.reduce((s, r) => s + r.cost, 0) !==
      (run.budget.base ?? run.budget.limit) ||
    rows.some((r) => r.attemptNumber !== 1)
  )
    return save("pause", "订单费用或尝试次数已变化，请核对原订单。");
  const timeline = videoEditTimelineData(
    await prisma.videoEditTimeline.findUnique({ where: { projectId } })
  );
  const step = deliveryStep(
    plan.cards,
    rows,
    plan.fullEpisode ? timeline.clips : []
  );
  if (step.action === "unknown") {
    const query = rows.find(
      (r) =>
        r.status === "UNKNOWN" &&
        r.protocol === "muse2api" &&
        r.upstreamTaskId &&
        (checkpoint.queried?.[r.id] ?? 0) < 2
    );
    if (query) {
      // 只唤醒保留上游编号的同一候选，通道按该编号 GET，绝不创建新尝试。
      const queried = {
        ...checkpoint.queried,
        [query.id]: (checkpoint.queried?.[query.id] ?? 0) + 1,
      };
      const saved = await save(
        "unknown",
        "正在用原订单编号核对进度，不会重复扣费。",
        { queried }
      );
      if (saved)
        await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='QUEUED',error=NULL,"updatedAt"=now() WHERE id=${query.id} AND status='UNKNOWN' AND "upstreamTaskId"=${query.upstreamTaskId} AND "attemptNumber"=1`;
      return saved;
    }
    return save("unknown", "原订单回执待核对，请续查原任务。未重复下单。");
  }
  if (step.action === "failed")
    return save(
      "failed",
      "有片段生成失败，请核对退款和失败片段。已保留其他结果。"
    );
  if (step.action === "wait")
    return save("wait", `已生成 ${completed}/${total} 段，正在等待原任务。`);
  if (step.action === "pause" || rows.some((r) => r.reviewStatus === "failed"))
    return save("pause", "候选、审核或剪辑顺序需要核对。请在画板处理后恢复。");
  if (
    step.action === "review" &&
    automatic &&
    plan.auditHash &&
    !timeline.clips.length
  ) {
    const failed = rows.find(
      (r) => r.review && machineAction(r.review)?.kind === "repair"
    );
    if (failed?.reviewId) {
      const card = plan.cards.find((c) => c.id === failed.cardId)!;
      const round = (card.round ?? 0) + 1;
      if (round > 2)
        return save("pause", "此段已经重拍两次。请核对原片与修订版后再决定。");
      if (
        (run.budget.base ?? 0) + (run.budget.used ?? 0) + failed.cost >
        run.budget.limit
      )
        return save(
          "pause",
          "剩余授权不足以重拍本段，请人工核对候选或重新核价。"
        );
      const source = await prisma.timedStoryboardRevision.findFirst({
        where: { userId, scope: plan.scope },
        orderBy: { version: "desc" },
      });
      if (source?.id !== plan.revisionId)
        return save("pause", "分镜已更新，未重拍。请核对新版本。");
      const original = await readVideoBoardResult(userId, failed.id);
      const base = original.snapshot;
      await submitVideoBoardGeneration(
        userId,
        projectId,
        {
          expectedVersion: plan.boardVersion,
          operationId: repairKey(run.id, failed.reviewId),
          cardIds: [card.id],
          repair: { reviewId: failed.reviewId, maxCost: failed.cost },
        },
        {
          document: timedDocumentSchema.parse(source.document),
          scope: plan.scope,
          sourceId: source.id,
          model: base.model,
          protocol: base.protocol,
          budget: failed.cost,
          auditHash: plan.auditHash,
          frames: base.framePlan
            ? [{ id: card.id, ...base.framePlan }]
            : undefined,
          automation: {
            runId: id,
            token: checkpoint.token!,
            cardId: card.id,
            reviewId: failed.reviewId,
            round,
          },
        }
      );
      progress = {
        ...progress,
        spent: (progress.spent ?? 0) + failed.cost,
        completed: completed - 1,
      };
      return save(
        "wait",
        `第 ${plan.cards.indexOf(card) + 1} 段已提交第 ${round} 次定向重拍，保留原片和审核记录。`
      );
    }
  }
  if (step.action === "review")
    return save(
      "review",
      `视频已生成，已确认 ${approved}/${total} 段。请在画板逐段审片并确认。`
    );
  if (!plan.fullEpisode)
    return save("done", "试拍片段已全部确认，本次未合成整集。");
  const workspace = await readVideoBoardWorkspace(
    userId,
    projectId,
    prisma,
    false
  );
  const source = await prisma.timedStoryboardRevision.findFirst({
    where: { userId, scope: plan.scope },
    orderBy: { version: "desc" },
    select: { id: true },
  });
  if (
    source?.id !== plan.revisionId ||
    workspace.episodeSource?.revisionId !== plan.revisionId ||
    workspace.episodeSource.scope !== plan.scope ||
    workspace.episodeSource.episodeId !== String(plan.episode) ||
    workspace.version !== plan.boardVersion ||
    workspace.document.cards.length !== total ||
    plan.cards.some(
      (c, i) =>
        workspace.document.cards[i]?.id !== c.id ||
        (workspace.document.cards[i]?.version ?? workspace.version) !==
          c.version
    )
  )
    return save("pause", "分镜或画板已更新，请核对当前版本再合成。");
  // 中途退出后，只接续本轮已写入的前缀。人工重排、裁切或替换均暂停。
  if (timeline.version !== timeline.clips.length)
    return save("pause", "已保留人工剪辑，请核对时间线并手动合成。");
  if (timeline.clips.length) {
    const prior = await prisma.$queryRaw<
      { version: string }[]
    >`SELECT receipt->>'version' version FROM "VideoBoardAdoption" WHERE "userId"=${userId} AND "projectId"=${projectId} AND "operationId"=ANY(${timeline.clips.map((c) => adoptKey(id, c.resultId!))}::text[])`;
    if (prior.length !== timeline.clips.length)
      return save("pause", "时间线已有其他采用记录，保留原剪辑，请手动合成。");
  }
  const [active] = await prisma.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "DirectorRun" WHERE id=${id} AND status='RUNNING' AND checkpoint->>'token'=${checkpoint.token} AND (checkpoint->>'leaseUntil')::bigint>${Date.now()}`;
  if (!active) return false;
  // 和提交视频使用相同的锁顺序，在真正落笔时再次核实正文及分镜。
  async function checkSource(tx: Prisma.TransactionClient) {
    const current = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope: plan.scope },
      orderBy: { version: "desc" },
    });
    if (!current || current.id !== plan.revisionId) throw Error("分镜已更新");
    const doc = timedDocumentSchema.parse(current.document);
    if (
      plan.scope.startsWith("standalone:script-") &&
      (!doc.screenplay ||
        plan.scope !== "standalone:script-" + doc.screenplay.revisionId)
    )
      throw Error("正文来源已变化");
    await verifyDirectorSource(userId, doc, tx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"timed-storyboard:" + userId + ":" + plan.scope}, 0))`;
    const latest = await tx.timedStoryboardRevision.findFirst({
      where: { userId, scope: plan.scope },
      orderBy: { version: "desc" },
      select: { id: true },
    });
    if (latest?.id !== current.id) throw Error("分镜已更新");
  }
  if (step.action === "adopt") {
    const result = await adoptVideoBoardResult(
      userId,
      projectId,
      {
        operationId: adoptKey(id, step.resultId),
        expectedTimelineVersion: timeline.version,
        resultId: step.resultId,
        reviewId: step.reviewId,
      },
      {
        id,
        token: checkpoint.token!,
        boardVersion: plan.boardVersion,
        checkSource,
      }
    );
    if ("conflict" in result)
      return save("pause", "片段与原剪辑重叠，请先核对时间线。");
    return save(
      "adopt",
      `按分镜顺序已采用 ${result.clips.length}/${total} 段。`
    );
  }
  const receipt = await exportCreationEpisode(
    userId,
    projectId,
    plan.episode,
    exportKey(run),
    timeline.version,
    async (tx) => {
      await checkSource(tx);
      await lockVideoBoard(tx, projectId);
      const [lease] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT r.id FROM "DirectorRun" r JOIN "Project" p ON p.id=r."projectId" AND p."userId"=r."userId" JOIN "VideoEditTimeline" t ON t."projectId"=p.id WHERE r.id=${id} AND r."userId"=${userId} AND p.id=${projectId} AND r.status='RUNNING' AND r.checkpoint->>'token'=${checkpoint.token} AND (r.checkpoint->>'leaseUntil')::bigint>${Date.now()} AND t.version=${timeline.version} FOR UPDATE OF r,t`;
      if (
        !lease ||
        (await readVideoBoardRow(projectId, tx))?.version !== plan.boardVersion
      )
        throw Error("交付状态已更新");
    }
  );
  if (!receipt.exportTaskId)
    return save("pause", "合成未提交，请检查剪辑和最新审片结果后恢复。");
  return save("export", "正在合成整集，完成后将在这里显示成片。", {
    exportTaskId: receipt.exportTaskId,
  });
}
const adoptKey = (id: string, resultId: string) =>
  "director-" + stableHash([id, resultId]);
const exportKey = (run: Run) =>
  "director-" + stableHash([run.id, run.checkpoint.exportAttempt ?? 0]);
export async function runOneDirectorStep(id?: string) {
  const run = await claimDirectorRun(id);
  if (!run) return false;
  try {
    return await advance(run);
  } catch {
    const errors = (run.checkpoint.errors ?? 0) + 1;
    return saveDirectorStep(
      run,
      {
        ...run.results,
        ...(errors >= 3
          ? {
              status: "pause" as const,
              message:
                "连续三次无法核对本集，已暂停。请检查原任务与画板后恢复。",
            }
          : { message: "暂时无法核对进度，正在重读原任务。" }),
      },
      { errors }
    );
  }
}
