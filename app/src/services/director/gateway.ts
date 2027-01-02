import {
  nextEpisodeWriting,
  scriptAcceptedSince,
} from "@/lib/screenplay/writing-options";
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import type {
  DirectorWritingGuidance,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { checkTextSafety } from "@/lib/content-safety";
import type { directorRequest } from "@/lib/director-production";
import type { ProductionState } from "@/lib/director-production";
import type { AgentWritingRequest } from "@/lib/creation-conversation";
import { readCreationRun } from "../creation-agent";
import {
  editWritingArtifact,
  findRecheckedReview,
  readWritingRevisionJob,
  computeWritingDependencies,
  saveRecheckedReview,
  snapshotWritingWorkspace,
  enqueueWritingJob,
  lockWritingWorkspace,
  confirmAndStartWriting,
  writingWorkflowSnapshot,
  preserveWritingUnit,
  writingFullyReviewed,
} from "../screenplay/store";
import {
  writingReviewMatchesArtifact,
  currentReview,
  nextWritingStep,
} from "@/lib/screenplay/contracts";
import {
  briefDecision,
  directorSkeletonStep,
  writingHandoff,
} from "./tools/writing";
import {
  available,
  beginRun,
  event,
  readRecord,
  savePlan,
  saveBible,
  saveIntents,
} from "./plan";
import { productionSnapshot } from "./state";
import { remember } from "./memory";
export class DirectorConflict extends Error {}
export type DirectorToolReceipt = {
  scriptRecovery?: "reuse" | "rewrite";
  editingScene?: boolean;
  status: "queued" | "in_progress" | "done" | "blocked" | "unknown";
  version?: number;
  taskId?: string;
  workspaceId?: string;
  failure?: string;
  recover?: string;
  /** 当前版本尚未获得作者确认时，服务端生成一次确认卡。 */
  confirmation?: AgentWritingRequest;
};
type WritingToolName =
  | "start_writing"
  | "continue_writing"
  | "import_script"
  | "revise_script";
const isWritingToolName = (name: string): name is WritingToolName =>
  [
    "start_writing",
    "continue_writing",
    "import_script",
    "revise_script",
  ].includes(name as WritingToolName);
const log = createLogger("director-gateway");
const conflict = (
  message = "作品或导演记录已有更新。请刷新后核对本版，输入已保留。"
): never => {
  throw new DirectorConflict(message);
};
type WritingAuthority = {
  selection?: import("@/lib/screenplay/scene-edit").SceneSelection;
  turnClaim?: { id: string; claim: string };
  executionGoal?: boolean;
  /** 后台替作者接着写，不算重新委托。 */
  auto?: boolean;
  requirementsRevisionId?: string;
  directorGuidance?: DirectorWritingGuidance;
  revisionInstruction?: string;
  revisionAdvice?: string;
  retryCandidateId?: string;
  recoveryJobId?: string;
  scriptRecovery?: "reuse" | "rewrite";
  episodeRequest?: AgentWritingRequest;
  episode?: number;
  thread?: string;
  sessionId?: string;
  handoffOptimization?: {
    finalReviewId: string;
    reportId: string;
    episode: number;
    revisionId: string;
    reviewId: string;
    revisionInstruction: string;
    revisionAdvice: string;
  };
};
export async function callDirectorTool(
  userId: string,
  { runId, baseVersion, operation: op }: z.infer<typeof directorRequest>,
  options: WritingAuthority = {}
) {
  const run = await readCreationRun(userId, runId);
  const writingOperation = isWritingToolName(op.name);
  // 剧本队列是独立后台。即使导演运行时开关在重启或升级期间关闭，
  // 已打开的创作会话仍可通过同一网关排入正式写作工作区。
  if (!run || (!(await available()) && !writingOperation))
    return conflict("作品或导演记录暂不可用，请刷新或联系管理员检查升级。");
  if (!checkTextSafety(JSON.stringify(op)).safe)
    return conflict("请调整输入内容再保存。");
  return prisma.$transaction(
    async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"director:" + userId},0))`;
      const storage = await available(db);
      if (!storage && !writingOperation) return conflict();
      // 所有同时操作两张表的事务统一先锁工作区，再锁导演记录。
      const workspace = run.writingWorkspaceId ?? run.result?.screenplayId;
      if (workspace) await lockWritingWorkspace(db, userId, workspace);
      const id = storage ? await beginRun(db, userId, run) : "";
      if (id) await readRecord(db, userId, id, true);
      const { state, w, cp, edges, source } = await productionSnapshot(
        userId,
        run,
        undefined,
        db
      );
      if (baseVersion !== state.stateVersion) return conflict();
      if (isWritingToolName(op.name)) {
        const result = await writeDirectorTool(
          db,
          userId,
          run.id,
          w,
          state,
          op.name,
          options
        );
        // 任务与原对话的回执一起提交。失去本轮租约时连同入队一起回滚。
        if (
          options.turnClaim &&
          (result.status === "queued" || result.status === "done")
        ) {
          const saved =
            await db.$executeRaw`UPDATE "GenerationTask" SET output=output||${JSON.stringify({ writingResult: result })}::jsonb,"updatedAt"=now()
          WHERE id=${options.turnClaim.id} AND status='PROCESSING' AND input->>'kind'='creation_conversation_turn'
            AND input->>'userId'=${userId} AND output->>'claim'=${options.turnClaim.claim}`;
          if (saved !== 1) return conflict();
        }
        // 与任务一起提交委托，避免快速完成或服务重启导致漏报。查进度不接管手动任务。
        if (
          id &&
          result.status === "queued" &&
          result.taskId &&
          result.workspaceId &&
          options.thread
        ) {
          cp.assetWorkspace = result.workspaceId;
          if (!options.selection) cp.watch = result.workspaceId;
          cp.conversation = {
            thread: options.thread,
            sessionId: options.sessionId,
          };
          if (!options.auto) delete cp.auto;
          await event(db, id, cp, op.name, "已提交剧本写作任务。", result);
        }
        return result;
      }
      const episode =
        "episode" in op
          ? state.episodes.find((e) => e.episode === op.episode)
          : undefined;
      if (cp.job && op.name !== "stop")
        return conflict("导演正在整理资料。请等待完成或停止本次整理。");
      let summary = "";
      if (op.name === "mode") {
        cp.mode = op.mode;
        summary = "协作偏好已保存。预算、定稿和对外发布仍需你确认。";
      } else if (op.name === "save_experience") {
        const suggestion = state.experience;
        if (!suggestion || state.memories.length >= 100) return conflict();
        await db.$executeRaw`INSERT INTO "DirectorMemory"(id,"userId","directorRunId",scope,content,source,model) VALUES(${randomUUID()},${userId},${id},'experience',${suggestion.content},${suggestion.source},${suggestion.model})`;
        summary = "已记下这次审片经验。换模型后仅供参考。";
      } else if (op.name === "remember" || op.name === "forget") {
        if (!(await remember(db, userId, id, op, state.memories)))
          return conflict("未能保存。请核对记录版本或清理不再使用的记忆。");
        summary =
          op.name === "forget"
            ? "已删除这条记忆。"
            : "已保存，下次对话会参考这条记忆。";
      } else if (op.name === "draft_bible") {
        await saveBible(db, id, cp.sequence + 1, "author", op.content);
        summary = "已保存新版作品设定。";
      } else if (op.name === "stop") {
        if (!cp.job) return conflict();
        delete cp.job;
        summary =
          "已停止整理。已发出的调用可能计入模型用量，返回内容不会覆盖原稿。";
      } else {
        const a = w?.artifacts.find(
          (a) => a.kind === "script" && a.revisionId === episode?.revisionId
        );
        if (
          !w ||
          !episode ||
          !a ||
          a.stale ||
          w.activeJob ||
          state.inFlight.some((j) => j.unknown)
        )
          return conflict("请先核对当前正文和原任务，再继续操作。");
        if (op.name === "adopt_script") {
          if (!episode.ready || episode.confirmed) return conflict();
          await editWritingArtifact(
            userId,
            w.id,
            { artifactId: a.id, confirmed: true, expectedVersion: w.version },
            db
          );
          summary = "第 " + episode.episode + " 集已定稿。";
        } else if (op.name === "write_scene_intent") {
          if (Number(op.content.scene) > episode.scenes) return conflict();
          await saveIntents(db, id, episode.revisionId, cp.sequence + 1, [
            op.content,
          ]);
          summary = "本场意图已另存新版。";
        } else {
          if (!episode.scenes || episode.scenes > 40)
            return conflict("请先在剧本页核对场次，单次可整理 1 至 40 场。");
          if (
            op.name === "retention" &&
            op.points.some(
              (point, i) => i > 0 && point.second <= op.points[i - 1].second
            )
          )
            return conflict("请按播放时间顺序填写留存，时间不能重复。");
          const [counts] = await db.$queryRaw<
            { busy: boolean; calls: number }[]
          >`
       SELECT EXISTS(SELECT FROM "DirectorRun" WHERE "userId"=${userId} AND context->>'kind'='creation-v2' AND checkpoint ? 'job') busy,
       (SELECT count(*)::int FROM "DirectorEvent" e JOIN "DirectorRun" r ON r.id=e."directorRunId"
         WHERE r."userId"=${userId} AND e."actionTaken" IN ('direct','retention') AND e.timestamp>now()-interval '1 day') AS calls`;
          if (counts.busy || counts.calls >= 30)
            return conflict(
              counts.busy
                ? "已有导演整理任务，请等待原任务。"
                : "今日导演整理次数已达上限，请稍后再试。"
            );
          cp.job = {
            name: op.name,
            episode: episode.episode,
            revisionId: a.revisionId,
            source,
            token: randomUUID(),
            ...(op.name === "retention" && { points: op.points }),
          };
          summary =
            op.name === "direct"
              ? "场次意图已排队，可关闭页面。"
              : "留存复盘已排队，可关闭页面。";
        }
      }
      cp.notice = summary;
      await savePlan(db, id, state, edges);
      const status = cp.job ? "queued" : "done";
      const receiptId = await event(
        db,
        id,
        cp,
        op.name,
        summary,
        {
          status,
          baseVersion,
          episode: episode?.episode,
          revision: episode?.revisionId,
        },
        op.name === "adopt_script" ? "APPROVED" : "USER_RESPONSE"
      );
      return { status, summary, receiptId, jobId: cp.job?.token };
    },
    { isolationLevel: "ReadCommitted", timeout: 15000 }
  );
}

/** 统一写作网关。只把当前工作区快照交给剧本服务，模型不能提交账号、版本或任务号。 */
async function writeDirectorTool(
  db: Prisma.TransactionClient,
  userId: string,
  runId: string,
  draft: WritingSnapshot | undefined,
  state: ProductionState,
  name: WritingToolName,
  options: WritingAuthority
): Promise<DirectorToolReceipt> {
  if (!draft)
    return {
      status: "blocked",
      failure: "当前作品没有正式剧本工作区。",
      recover: "请先导入剧本。",
    };
  const workspaceId = draft.id;
  const base = { version: draft.version, workspaceId };
  // “续写”可能来自旧基准。新版仍须经过同版展示、作者授权和需求审核。
  if (
    name === "continue_writing" &&
    writingHandoff(draft).stage === "confirm_brief"
  )
    name = "start_writing";
  const allowed = state.allowedActions.some((a) => a.tool === name);
  if (draft.activeJob?.id)
    return { ...base, status: "in_progress", taskId: draft.activeJob.id };
  if (
    draft.status === "unknown" ||
    draft.jobs.some((job) => job.status === "UNKNOWN")
  )
    return {
      ...base,
      status: "unknown",
      failure: "上次文字调用结果未知，已停在原任务，未自动重试。",
      recover: "请先在剧本页核对原任务和用量。",
    };
  // 仅显式点击当前版本的单集按钮才能限定范围。口语、偏好或后台恢复不能代点。
  if (options.episodeRequest) {
    const req = options.episodeRequest;
    if (req.action === "recheck_pictures") {
      const check = draft.pictureRecheck;
      if (
        name !== "continue_writing" ||
        !options.executionGoal ||
        options.auto ||
        process.env.SCREENPLAY_WRITING_ENABLED !== "true" ||
        !check ||
        !draft.runScope ||
        req.runId !== runId ||
        req.workspaceId !== workspaceId ||
        req.version !== draft.version ||
        req.jobId !== check.jobId ||
        req.episode !== check.episode ||
        req.revisionId !== check.revisionId ||
        req.reviewId !== check.reviewId
      )
        return conflict("本集画面复核的范围或审核已变化，请刷新后重新核对。");
      const saved = await enqueueWritingJob(db, userId, workspaceId, {
        action: "review",
        artifactKind: "script",
        unitKey: check.unitKey,
        scope: draft.runScope,
        auto: true,
        directorContinuation: true,
        preserveScript: true,
        pictureRecheck: check,
        expectedVersion: draft.version,
        idempotencyKey: "director-pictures:" + check.jobId,
      });
      return {
        ...base,
        version: saved.version,
        status: "queued",
        taskId: saved.activeJob!.id,
      };
    }
    const single = nextEpisodeWriting(draft);
    if (
      name !== "continue_writing" ||
      !options.executionGoal ||
      options.auto ||
      process.env.SCREENPLAY_WRITING_ENABLED !== "true" ||
      !single ||
      req.action !== "write_episode" ||
      req.runId !== runId ||
      req.workspaceId !== workspaceId ||
      req.version !== draft.version ||
      req.episode !== single.episode ||
      req.revisionId !== single.scope.planRevisionId
    )
      return conflict("分集范围或稿件有变化，请刷新后重新选择要写的集。");
    const saved = await enqueueWritingJob(db, userId, workspaceId, {
      ...single.step,
      scope: single.scope,
      auto: true,
      directorContinuation: true,
      expectedVersion: draft.version,
      idempotencyKey: `director-episode:${workspaceId}:${draft.version}:${single.episode}`,
    });
    return {
      ...base,
      version: saved.version,
      status: "queued",
      taskId: saved.activeJob!.id,
    };
  }
  if (!allowed) {
    const reason = state.blockedActions.find((a) => a.tool === name);
    return {
      ...base,
      status: "blocked",
      failure: reason?.reason ?? "当前阶段不允许这项写作操作。",
      recover: reason?.recover,
    };
  }
  const idea = draft.artifacts.find((a) => a.kind === "idea");
  if (
    name === "start_writing" &&
    (!options.executionGoal ||
      !idea?.revisionId ||
      options.requirementsRevisionId !== idea.revisionId)
  ) {
    const notice = briefDecision(runId, draft);
    return {
      ...base,
      status: "blocked",
      failure: "需要作者确认当前故事需求。",
      recover: notice.title + "\n" + notice.text,
      confirmation: notice.request,
    };
  }
  if (!options.executionGoal)
    return {
      ...base,
      status: "blocked",
      failure: "请先明确是否要执行这项写作操作。",
    };
  if (name === "import_script")
    return {
      ...base,
      status: "done",
      recover: "画布正文已在正式工作区，后续沿用原文继续。",
    };
  const submitted = (snapshot: WritingSnapshot): DirectorToolReceipt => {
    const taskId = snapshot.activeJob?.id;
    return taskId
      ? { ...base, version: snapshot.version, status: "queued", taskId }
      : {
          ...base,
          version: snapshot.version,
          status: "blocked",
          failure: "没有取得写作任务编号。",
          recover: "请刷新剧本页核对任务状态后再继续。",
        };
  };
  const expectedVersion = draft.version;
  let { directorGuidance } = options;
  const failed = draft.jobs[0];
  const retryReview =
    failed?.status === "FAILED_CONTENT" &&
    (failed.action === "review" || failed.action === "final_review") &&
    !failed.reviewCandidateRevisionId;
  // 只从当前稿紧邻的同轮失败任务取回建议。新委托中的明确建议优先。
  if (
    retryReview &&
    !directorGuidance &&
    name !== "revise_script" &&
    draft.artifacts.some(
      (a) =>
        a.kind === failed.artifactKind &&
        a.unitKey === failed.unitKey &&
        a.revisionId === failed.targetRevisionId &&
        !a.stale
    )
  ) {
    const previous = await db.writingJob.findFirst({
      where: {
        id: failed.id,
        userId,
        workspaceId,
        status: "FAILED_CONTENT",
        stopRequestedAt: null,
        runEpoch: draft.runEpoch,
        baseVersion: draft.version - 2,
        dependenciesHash: computeWritingDependencies(
          draft,
          failed.artifactKind,
          failed.unitKey
        ),
      },
      select: { snapshot: true },
    });
    if (previous)
      directorGuidance = readWritingRevisionJob(
        previous.snapshot
      ).directorGuidance;
  }
  const idempotencyKey = `director-${name}:${workspaceId}:${draft.version}:${draft.runEpoch}`;

  // 作者之后采用了这一版，或已有新的审核结论时，不再补上次的读演。
  const readthroughRetry =
    retryReview &&
    failed?.error?.includes("独立读演未完成") &&
    !scriptAcceptedSince(draft);
  if (name === "continue_writing" && readthroughRetry) {
    const script = draft.artifacts.find(
      (a) => a.kind === "script" && a.unitKey === failed.unitKey
    );
    const reasons = [
      !script && "script_missing",
      script?.revisionId !== failed.targetRevisionId && "revision_changed",
      script?.stale && "script_stale",
      script?.review?.status !== "unknown" && "review_settled",
      !writingReviewMatchesArtifact(script) && "review_mismatch",
    ].filter(Boolean);
    if (reasons.length) {
      // 拒绝发生在调用模型之前，不会有模型调用记录，只能靠这一行排查。
      log.warn("readthrough_retry_conflict", {
        workspaceId,
        jobId: failed.id,
        unitKey: failed.unitKey,
        workspaceVersion: draft.version,
        failedRevisionId: failed.targetRevisionId,
        currentRevisionId: script?.revisionId,
        reviewId: script?.review?.id,
        reviewStatus: script?.review?.status,
        reasons,
      });
      return conflict("正文或检查结果已经更新，请刷新后再继续。");
    }
    return submitted(
      await enqueueWritingJob(db, userId, workspaceId, {
        action: "review",
        artifactKind: "script",
        unitKey: failed.unitKey,
        expectedVersion,
        idempotencyKey,
        auto: true,
        directorContinuation: true,
        preserveScript: true,
        readthroughOnly: true,
      })
    );
  }

  const recovery = draft.directorScriptRecovery;
  if (name === "continue_writing" && (recovery || options.scriptRecovery)) {
    if (
      !recovery ||
      (options.recoveryJobId && recovery.jobId !== options.recoveryJobId) ||
      (options.scriptRecovery && recovery.mode !== options.scriptRecovery)
    )
      return conflict("本集正文的恢复方式已改变，未重新生成。请刷新后核对。");
    const source = await db.writingJob.findFirstOrThrow({
      where: {
        id: recovery.jobId,
        userId,
        workspaceId,
        status: "FAILED_CONTENT",
      },
      select: { snapshot: true },
    });
    const updated = await enqueueWritingJob(db, userId, workspaceId, {
      action: "script",
      artifactKind: "script",
      unitKey: recovery.unitKey,
      expectedVersion,
      idempotencyKey,
      auto: true,
      directorContinuation: true,
      directorGuidance:
        directorGuidance ??
        readWritingRevisionJob(source.snapshot).directorGuidance,
      ...(recovery.mode === "reuse"
        ? { reuseScriptRevisionId: recovery.candidateId }
        : { rewriteScriptRevisionId: recovery.candidateId }),
    });
    return { ...submitted(updated), scriptRecovery: recovery.mode };
  }

  // 恢复和写作入队共用版本锁与会话回执，任一步冲突都回滚，不能退回付费重审。
  if (options.recoveryJobId || (retryReview && name !== "revise_script")) {
    const saved = await findRecheckedReview(db, userId, draft);
    if (options.recoveryJobId && saved?.jobId !== options.recoveryJobId)
      return conflict("审核回执已变化，未重新提交审核。请刷新后核对。");
    if (saved) {
      const next = saved.continuation;
      if (
        !next ||
        draft.budgetLimit - draft.budgetUsed <
          (next.action === "revise" ? 2 : 1)
      )
        return {
          ...base,
          status: "blocked",
          failure: "已有可恢复的报告，请先保存报告并核对意见与剩余额度。",
        };
      await saveRecheckedReview(db, workspaceId, saved);
      const restored = await snapshotWritingWorkspace(db, userId, workspaceId);
      const step = nextWritingStep(writingWorkflowSnapshot(restored));
      if (
        !step ||
        step.action !== next.action ||
        step.artifactKind !== next.artifactKind ||
        step.unitKey !== next.unitKey
      )
        return conflict("写作下一步已有变化，未重新提交审核。请刷新后核对。");
      return submitted(
        await enqueueWritingJob(db, userId, workspaceId, {
          ...step,
          expectedVersion: restored.version,
          idempotencyKey,
          auto: true,
          directorContinuation: true,
          directorGuidance: directorGuidance ?? saved.guidance,
          preserveScript: preserveWritingUnit(restored, step.unitKey),
        })
      );
    }
  }
  if (
    name === "start_writing" &&
    idea &&
    draft.requirementsBaseline?.revisionId !== idea.revisionId
  ) {
    return submitted(
      currentReview(idea)
        ? await confirmAndStartWriting(db, userId, workspaceId, {
            expectedVersion,
            revisionId: idea.revisionId,
            directorGuidance,
          })
        : await enqueueWritingJob(db, userId, workspaceId, {
            action: "review",
            artifactKind: "idea",
            unitKey: "global",
            confirmRequirements: true,
            completeAfterConfirmation: true,
            directorContinuation: true,
            directorGuidance,
            expectedVersion,
            idempotencyKey,
            preserveScript: draft.artifacts.some((a) => a.authorProtected),
          })
    );
  }
  if (name === "revise_script") {
    const handoff = options.handoffOptimization;
    if (
      handoff &&
      (!draft.finalReview ||
        draft.finalReview.id !== handoff.finalReviewId ||
        draft.version !== expectedVersion ||
        draft.activeJob ||
        !writingFullyReviewed(draft))
    )
      return {
        ...base,
        status: "blocked",
        failure: "终审交稿版本已变化，请刷新后重新核对。",
      };
    const scripts = draft.artifacts.filter(
      (a) => a.kind === "script" && !!a.revisionId
    );
    const script = options.retryCandidateId
      ? scripts.find(
          (a) => a.candidate?.revisionId === options.retryCandidateId
        )
      : options.episode
        ? scripts.find(
            (a) =>
              a.unitKey ===
              draft.units.find((u) => u.order === options.episode)?.key
          )
        : scripts.length === 1
          ? scripts[0]
          : undefined;
    if (options.selection && script && options.revisionInstruction) {
      return {
        editingScene: true,
        ...submitted(
          await enqueueWritingJob(db, userId, workspaceId, {
            action: "revise",
            artifactKind: "script",
            unitKey: script.unitKey,
            expectedVersion,
            idempotencyKey,
            selection: options.selection,
            revisionInstruction: options.revisionInstruction,
            revisionAdvice: options.revisionAdvice,
          })
        ),
      };
    }
    const approvedRetry =
      !!options.retryCandidateId &&
      script?.candidate?.revisionId === options.retryCandidateId &&
      script.candidate.content.rejectedDraft === true;
    if (
      !script ||
      !draft.requirementsBaseline ||
      draft.runScope ||
      !writingReviewMatchesArtifact(script) ||
      script.locked ||
      script.confirmed ||
      (script.candidate && !approvedRetry) ||
      (!handoff && script.confirmed)
    )
      return {
        ...base,
        status: "blocked",
        failure: "请核对要修订的集数、待选候选和人工锁定状态。",
      };
    return submitted(
      await enqueueWritingJob(db, userId, workspaceId, {
        action: "revise",
        artifactKind: "script",
        unitKey: script.unitKey,
        expectedVersion,
        idempotencyKey,
        revisionInstruction: options.revisionInstruction,
        revisionAdvice: options.revisionAdvice,
        ...(handoff ? { handoffOptimization: handoff } : {}),
        auto: true,
        directorContinuation: true,
        ...(handoff
          ? { preserveScript: false }
          : { preserveScript: !approvedRetry }),
      })
    );
  }
  const skeleton = directorSkeletonStep(draft);
  if (skeleton && skeleton.action !== "adopt")
    return submitted(
      await enqueueWritingJob(db, userId, workspaceId, {
        ...skeleton,
        expectedVersion,
        idempotencyKey,
        directorContinuation: true,
        directorGuidance,
      })
    );
  // 继续写也能接手上次停在复审后的稿件。采用和下一步入队共用同一把工作区锁。
  const current = skeleton
    ? await editWritingArtifact(
        userId,
        workspaceId,
        {
          artifactId: skeleton.artifactId,
          expectedVersion,
          applyCandidateRevisionId: skeleton.applyCandidateRevisionId,
        },
        db
      )
    : draft;
  const step = nextWritingStep(writingWorkflowSnapshot(current));
  if (
    step &&
    options.episode !== undefined &&
    step.unitKey !== "global" &&
    current.units.find((u) => u.key === step.unitKey)?.order !== options.episode
  )
    return {
      ...base,
      status: "blocked",
      failure: "指定集数与当前待处理稿件不一致，请在进度卡上核对分集。",
    };
  if (!step)
    return {
      ...base,
      status: "blocked",
      failure: writingHandoff(current).reason,
      recover: "请查看当前审核意见、候选或人工锁定状态。",
    };
  return submitted(
    await enqueueWritingJob(db, userId, workspaceId, {
      ...step,
      expectedVersion: current.version,
      idempotencyKey,
      auto: true,
      directorContinuation: true,
      directorGuidance,
      preserveScript: preserveWritingUnit(current, step.unitKey),
    })
  );
}
