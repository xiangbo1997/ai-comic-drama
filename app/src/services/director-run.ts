import {
  MUSE_ACCOUNT_UNAVAILABLE,
  museAccountBlocked,
} from "@/lib/muse2api-settings";
import type { FilmReview } from "@/lib/director-film";
import type { ExportVerification } from "@/lib/export-verification";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { WritingHttpError } from "./screenplay/errors";
import { readCalibration } from "./director/reviewers/calibration";
import { readReviewStorage } from "./director/reviewers/storage";
import { automationEnabled, repairKey } from "./director-automation";
import { consentVerdict, machineAction } from "@/lib/director-automation";
import { acceptByConsent, updateQuality } from "./video-quality";
import { timedDocumentSchema } from "@/lib/timed-storyboard";
import {
  readVideoBoardResult,
  retryVideoBoardResult,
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
  closeUp?: boolean;
  attemptNumber: number;
  error?: string;
  upstreamTaskId?: string;
  protocol: string;
  duration?: number;
  contentHash?: string;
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
  const consent = !!run.budget.consent;
  const maxAttempts = 1 + (run.budget.retries ?? 1);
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
    if (task.status !== "COMPLETED") {
      if (
        task.status === "PROCESSING" &&
        Date.now() - task.updatedAt.getTime() > 10 * 60 * 1000
      ) {
        // 与手动导出共用十分钟无进展判据，按更新时间核对，不能覆盖刚写入的新进度。
        const ended = await prisma.generationTask.updateMany({
          where: {
            id: task.id,
            projectId,
            status: "PROCESSING",
            updatedAt: task.updatedAt,
            type: "EXPORT",
          },
          data: {
            status: "FAILED",
            completedAt: new Date(),
            error: "导出进度中断，请核对原片后恢复合成。",
          },
        });
        if (ended.count)
          return save(
            "failed",
            "合成已超过十分钟没有进展。原片保留，恢复后只重试合成。"
          );
      }
      const percent =
        (task.output as { progress?: number } | null)?.progress ?? 0;
      return save(
        "export",
        percent >= 95
          ? "已编码，正在核对成片音画、文件标识与审查回执。"
          : percent >= 60
            ? "已拼接画面，正在合成声音、字幕和片头。"
            : "正在合成整集，完成后将在这里显示成片。"
      );
    }
    const output = task.output as {
      videoUrl?: unknown;
      verification?: ExportVerification;
      filmReview?: FilmReview;
    } | null;
    const url = output?.videoUrl;
    if (
      typeof url !== "string" ||
      !/^(?:https?:\/\/[^/\s]+\/|\/(?![\\/]))[^\s]+$/u.test(url)
    )
      return save("pause", "合成任务未返回有效成片，请核对原导出记录。");
    const check = output?.verification;
    if (!(task.input as { openingHash?: string }).openingHash)
      return save(
        "done",
        "历史导出可查看。请核对编号、标识与内容后再决定是否使用。",
        {},
        url
      );
    if (
      check?.technicalStatus !== "passed" ||
      !check.contentHash ||
      !check.observed.durationSec ||
      !output?.filmReview
    )
      return save("pause", "未能核对成片的技术和审查回执，请检查导出记录。");
    progress = {
      ...progress,
      film: {
        id: task.id,
        hash: check.contentHash,
        durationMs: Math.round(check.observed.durationSec * 1000),
        review: output.filmReview,
      },
    };
    return save(
      "pause",
      "整集已合成，请观看成片和独立审查意见后决定是否定稿。",
      {},
      url
    );
  }
  // 查询本次批准的操作，不以项目历史中的任意成功候选替代。
  if (!(await readReviewStorage()).quality)
    return save(
      "pause",
      "审片服务尚未完成数据库升级。请在升级后恢复跟进，原订单保留。"
    );
  const orders = [
    ...new Set(plan.cards.map((c) => c.operationId ?? plan.operationId)),
  ];
  const ordered = await prisma.$queryRaw<
    Result[]
  >`SELECT g."operationId",g.snapshot->'previousCard' AS "previousCard",g.snapshot->>'parentResultId' AS "parentResultId",to_jsonb(q) review,g.snapshot->>'protocol' protocol,c."upstreamTaskId",c.duration,c."contentHash",c.id,c.status,c.error,c.cost,c.charged,c."attemptNumber",g."cardId",g."cardVersion" version,
 g.snapshot#>>'{card,direction,shots,0,size}' IN ('近景','特写','大特写') AS "closeUp",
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
  if (!plan.fullEpisode) {
    const samples = plan.cards.flatMap((card, i) =>
      rows.flatMap((r) =>
        r.cardId === card.id &&
        r.version === card.version &&
        r.status === "COMPLETED" &&
        r.duration &&
        r.contentHash
          ? [
              {
                id: r.id,
                hash: r.contentHash,
                durationMs: r.duration * 1000,
                index: i + 1,
              },
            ]
          : []
      )
    );
    progress = { ...progress, samples };
  }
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
  const automatic =
    run.budget.auto &&
    automationEnabled() &&
    (await readCalibration(prisma, userId, plan.auditHash, plan.videoIdentity))
      .ready;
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
      if (
        r.review?.report?.wouldApprove &&
        machineAction(r.review)?.kind === "approve"
      )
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
    // 同意过自动继续的订单，失败退款后会用原价重试。
    paid.some(
      (r) => r.attemptNumber > (run.budget.base === undefined ? 1 : maxAttempts)
    )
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
        await prisma.$executeRaw`UPDATE "VideoBoardCandidate" SET status='QUEUED',error=NULL,"updatedAt"=now() WHERE id=${query.id} AND status='UNKNOWN' AND "upstreamTaskId"=${query.upstreamTaskId} AND "attemptNumber"=${query.attemptNumber}`;
      return saved;
    }
    return save("unknown", "原订单回执待核对，请续查原任务。未重复下单。");
  }
  // 固定账号不可用时马上重试也不会成功，换账号会变声，停下由作者决定。
  const retries = run.budget.retries ?? 1;
  if (
    step.action === "failed" &&
    rows.some((r) => r.status === "FAILED" && museAccountBlocked(r.error)) &&
    (!consent || (checkpoint.accountStop ?? retries) >= retries)
  )
    return save(
      "failed",
      MUSE_ACCOUNT_UNAVAILABLE +
        "已停止自动重试，失败片段的积分会退回。可以等账号恢复后重试，也可以在视频画板的失败片段里选择“换账号继续”，人物声音可能会变。",
      { accountStop: retries }
    );
  if (step.action === "failed" && consent) {
    // 失败的费用已退回，用原价再试一次，不占用新的额度。
    const again = rows.filter(
      (r) => r.status === "FAILED" && r.attemptNumber < maxAttempts
    );
    if (
      again.length === rows.filter((r) => r.status === "FAILED").length &&
      (await retryFailed(run, again))
    )
      return save(
        "wait",
        `有 ${again.length} 段生成失败，费用已退回，正在自动重试。`,
        // 作者的一次“接着做”只换来一次重试，账号仍不可用就再停下。
        { accountStop: retries }
      );
  }
  if (step.action === "failed")
    return save(
      "failed",
      "有片段生成失败，请核对退款和失败片段。已保留其他结果。"
    );
  if (step.action === "wait")
    return save("wait", `已生成 ${completed}/${total} 段，正在等待原任务。`);
  const unchecked = rows.find(
    (r) => r.reviewStatus === "failed" && !checkpoint.rechecked?.includes(r.id)
  );
  if (consent && step.action === "review" && unchecked) {
    // 先记下再重新检查，避免反复排队。
    const saved = await save("review", "审片没有完成，正在重新检查。", {
      rechecked: [...(checkpoint.rechecked ?? []), unchecked.id],
    });
    if (saved)
      await updateQuality(userId, projectId, {
        action: "inspect",
        operationId: randomUUID(),
        targetId: unchecked.id,
        kind: "candidate",
      });
    return saved;
  }
  if (step.action === "pause" || rows.some((r) => r.reviewStatus === "failed"))
    return save("pause", "候选、审核或剪辑顺序需要核对。请在画板处理后恢复。");
  if (step.action === "review" && consent) {
    const stopped: string[] = [];
    for (const [i, card] of plan.cards.entries()) {
      const row = rows.find((r) => r.cardId === card.id);
      if (!row?.review || row.approved) continue;
      const verdict = consentVerdict(
        row.review,
        // 作者要求再试一次时，多给一次重拍机会。
        (card.round ?? 0) < (run.budget.retries ?? 1) ? 1 : 2,
        run.budget.acceptExisting
      );
      if (!verdict) continue;
      const label = `第 ${i + 1} 段`;
      if (
        verdict.kind === "repair" &&
        (await retake(run, card, row, timeline.clips.length))
      )
        return save(
          "wait",
          `${label}审片发现问题，已在上限内重拍一次，原片保留。`
        );
      // 额度不够重拍时，能播放的照用并写明问题。
      if (
        verdict.kind === "approve" ||
        (verdict.kind === "repair" && verdict.usable)
      ) {
        await acceptByConsent(userId, projectId, row.review, verdict.doubt);
        if (verdict.doubt)
          progress = {
            ...progress,
            doubts: [...(progress.doubts ?? []), label + verdict.doubt],
          };
      } else stopped.push(label + verdict.doubt);
    }
    if (stopped.length)
      return save(
        "pause",
        `${stopped.join("；").replace(/[。；]?$/u, "。")}重拍后仍不能直接用，没有合成。`
      );
    const accepted = plan.cards.filter((c) =>
      rows.some((r) => r.cardId === c.id && r.review?.status === "completed")
    ).length;
    return save(
      accepted === total ? "wait" : "review",
      `已生成 ${total} 段，审完 ${accepted} 段。按你的同意自动采用，不用逐段确认。`
    );
  }
  if (
    step.action === "review" &&
    automatic &&
    plan.auditHash &&
    !timeline.clips.length
  ) {
    // 同一轮只处理最值得修复的一条。优先开头、结尾和人物近景，保留其它原片供作者核对。
    const prioritized = [...plan.cards].sort((a, b) => {
      const rank = (id: string) =>
        id === plan.cards[0].id
          ? 0
          : id === plan.cards.at(-1)?.id
            ? 1
            : rows.some((r) => r.cardId === id && r.closeUp)
              ? 2
              : 3;
      return rank(a.id) - rank(b.id);
    });
    const failed = prioritized
      .map((c) => rows.find((r) => r.cardId === c.id))
      .find((r) => r?.review && machineAction(r.review)?.kind === "repair");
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
  if (step.action === "review") {
    const flagged = plan.cards.flatMap((c, i) => {
      const r = rows.find((row) => row.cardId === c.id);
      if (!r?.review || r.approved) return [];
      const review = r.review.report?.directorReview;
      if (!review || review.status === "passed") return [];
      return [
        `第 ${i + 1} 段` +
          (review.atMs != null ? ` ${(review.atMs / 1000).toFixed(2)} 秒` : ""),
      ];
    });
    const pending = rows.filter(
      (r) => r.reviewStatus === "running" || r.reviewStatus === "queued"
    ).length;
    return save(
      "review",
      `已生成 ${total} 段，已确认 ${approved} 段。` +
        (pending ? `正在审核 ${pending} 段。` : "") +
        (flagged.length
          ? "请先看" + flagged.slice(0, 5).join("、") + "，这些片段仍需核对。"
          : "") +
        "请在画板中确认要采用的片段。"
    );
  }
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
    },
    plan.auditHash
  );
  progress = { ...progress, openingProjectId: receipt.openingProjectId };
  if (!receipt.exportTaskId)
    return save(
      "pause",
      receipt.text || "合成未提交，请检查剪辑和最新审片结果后恢复。"
    );
  return save("export", "正在合成整集，完成后将在这里显示成片。", {
    exportTaskId: receipt.exportTaskId,
  });
}
/** 失败的任务逐个重试。补不上时交给作者，不反复提交。 */
async function retryFailed(run: Run, rows: Result[]) {
  try {
    for (const row of rows)
      await retryVideoBoardResult(
        run.userId,
        run.projectId,
        row.id,
        "director-retry-" + stableHash([run.id, row.id, row.attemptNumber]),
        museAccountBlocked(row.error) &&
          run.budget.switchRetry === (run.budget.retries ?? 1)
      );
    return rows.length > 0;
  } catch (cause) {
    if (cause instanceof WritingHttpError) return false;
    throw cause;
  }
}

/** 按作者同意重拍一段。额度、版本或提示词不允许时返回 false，由调用处决定用不用原片。 */
async function retake(
  run: Run,
  card: Run["plan"]["cards"][number],
  row: Result,
  edited: number
) {
  const { userId, projectId, plan, budget } = run;
  if (
    !row.reviewId ||
    card.reused ||
    edited ||
    (budget.base ?? budget.limit) + (budget.used ?? 0) + row.cost > budget.limit
  )
    return false;
  const source = await prisma.timedStoryboardRevision.findFirst({
    where: { userId, scope: plan.scope },
    orderBy: { version: "desc" },
  });
  if (source?.id !== plan.revisionId) return false;
  const { snapshot } = await readVideoBoardResult(userId, row.id);
  try {
    await submitVideoBoardGeneration(
      userId,
      projectId,
      {
        expectedVersion: plan.boardVersion,
        operationId: repairKey(run.id, row.reviewId),
        cardIds: [card.id],
        repair: { reviewId: row.reviewId, maxCost: row.cost },
      },
      {
        document: timedDocumentSchema.parse(source.document),
        scope: plan.scope,
        sourceId: source.id,
        model: snapshot.model,
        protocol: snapshot.protocol,
        budget: row.cost,
        auditHash: plan.auditHash,
        sampleScene: snapshot.sampleScene,
        frames: snapshot.framePlan
          ? [{ id: card.id, ...snapshot.framePlan }]
          : undefined,
        automation: {
          runId: run.id,
          token: run.checkpoint.token!,
          cardId: card.id,
          reviewId: row.reviewId,
          round: (card.round ?? 0) + 1,
          consent: true,
        },
      }
    );
    return true;
  } catch (cause) {
    // 提交和扣费在同一事务里，被拒绝时没有新订单。
    if (cause instanceof WritingHttpError) return false;
    throw cause;
  }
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
