import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { SerialBriefZ, type CreationBrief } from "@/lib/creation-agent";
import { SerialAuditError, serialMeetsTarget } from "@/lib/serial-screenplay";
import { stableHash } from "@/lib/stable-hash";
import { swapNames, swapNamesDeep } from "@/lib/screenplay/rejected-names";
import { unwantedNames } from "./rejected-names";
import {
  nextSerialStep,
  serialLeaseUntil,
  serialProgress,
  type SerialState,
  type SerialModel,
} from "./agents/serial-screenplay";
import { briefWritingAgent } from "@/lib/screenplay/writing-agents";
import { creationRetry, type CreationRetry } from "./creation-model-budget";
import { creationWritingSettings } from "./creation-agent-artifacts";
import { isTruncatedOutputError } from "./ai/errors";
import {
  lockWritingWorkspace,
  saveCreationWritingEpisode,
  writingJson,
  type WritingTransaction,
} from "./screenplay/store";

const log = createLogger("creation-serial");

function serialPhase(state: SerialState, total: number) {
  if (!state.plan) return "planning";
  if (state.pending.length) return "revision";
  if (state.drafts.length < total) return "writing";
  const digest = stableHash(state.drafts);
  return state.reports.at(-1)?.digest === digest ? "rating" : "audit";
}

function serialErrorCategory(error: unknown) {
  if (isTruncatedOutputError(error)) return "output_truncated";
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : "";
  if (/timeout|timed out|etimedout|aborterror/iu.test(name + " " + message))
    return "timeout";
  if (
    /prisma|database|transaction|connection reset/iu.test(name + " " + message)
  )
    return "database";
  if (/已编辑|已锁定|已另行修改|已有任务/u.test(message))
    return "workspace_conflict";
  if (
    /^(剧本|分集|全剧|第 |审读|收到重复|复核|没有收到|请先|找不到剧本工作区)/u.test(
      message
    )
  )
    return "content_or_workspace_validation";
  if (/\b429\b|rate.?limit|too many requests/iu.test(message))
    return "rate_limited";
  if (/\b(?:401|403)\b|unauthori[sz]ed|forbidden/iu.test(message))
    return "provider_auth";
  if (/\b5\d\d\b|provider.*unavailable/iu.test(message))
    return "provider_unavailable";
  return "upstream_or_runtime";
}

export function initialSerialState(): SerialState {
  return { plan: "", drafts: [], reports: [], pending: [] };
}

// 应用层的候选稿审读单独留在创作记录里，不能写成正式工作区的审核或作者确认。
export async function saveSerialDrafts(
  tx: WritingTransaction,
  model: SerialModel,
  runId: string,
  brief: CreationBrief,
  prior: SerialState,
  next: SerialState,
  workspaceId?: string
) {
  const operationId = "creation:" + runId;
  if (workspaceId) {
    const workspace = await lockWritingWorkspace(tx, model.userId, workspaceId);
    if (
      workspace.operationId !== operationId ||
      workspace.activeJobId ||
      workspace.version !== prior.workspaceVersion
    )
      throw Error("剧本已另行修改或已有任务，请打开当前稿核对。");
  }
  const profile = briefWritingAgent(brief);
  const settings = {
    ...creationWritingSettings(
      { ...brief, requirements: next.plan },
      model.configId,
      model.modelId
    ),
    // 规划是模型写的，不从里面认类型。
    writingAgentId: profile?.id,
  };
  for (const draft of next.drafts) {
    const former = prior.drafts[draft.episode - 1];
    if (former?.text === draft.text) continue;
    const saved = await saveCreationWritingEpisode(
      tx,
      model.userId,
      operationId,
      {
        title: brief.title,
        settings,
        skills: model.skills,
        episodeNumber: draft.episode,
        episodeTitle: draft.title,
        text: draft.text,
        ...(former && { newDraft: true, replacesText: former.text }),
      }
    );
    if (saved.text !== draft.text) throw Error("分集已编辑，请核对当前版本。");
    workspaceId = saved.id;
  }
  if (workspaceId)
    next.workspaceVersion = (
      await lockWritingWorkspace(tx, model.userId, workspaceId)
    ).version;
  return workspaceId;
}

async function tidySerialNames(
  userId: string,
  seed: string,
  source: string,
  brief: CreationBrief,
  prior: SerialState,
  next: SerialState
): Promise<SerialState> {
  const fresh = next.drafts.some((d, i) => d.text !== prior.drafts[i]?.text);
  if (next.plan === prior.plan && !fresh) return next;
  let own = [source];
  try {
    const { history, request } = JSON.parse(source) as {
      history: Array<{ question: string }>;
      request: string;
    };
    own = [...history.map((t) => t.question), request];
  } catch {
    // 来源是原稿时按整份核对。
  }
  const { swaps } = await unwantedNames(userId, seed, [
    ...own,
    brief.requirements,
    prior.plan,
    ...prior.drafts.map((d) => d.text),
  ]);
  if (!swaps.length) return next;
  return {
    ...next,
    plan: next.plan === prior.plan ? next.plan : swapNames(next.plan, swaps),
    drafts: next.drafts.map((d, i) =>
      d.text === prior.drafts[i]?.text ? d : swapNamesDeep(d, swaps)
    ),
  };
}

export async function runSerialTask(
  id: string,
  claimToken: string,
  model: SerialModel,
  rawBrief: unknown,
  source: string,
  saved: SerialState,
  workspaceId?: string
) {
  let state = saved;
  let failures = 0;
  let retryIssue: string | undefined;
  let retry: CreationRetry | undefined;
  let incompleteRatings = 0;
  const firstReview = state.reports.length;
  let phase = "planning";
  try {
    const brief = SerialBriefZ.parse(rawBrief);
    for (;;) {
      phase = serialPhase(state, brief.episodeCount);
      let next: SerialState;
      try {
        model = { ...model, retry, workspaceId, skills: undefined };
        next = await nextSerialStep(
          model,
          brief,
          source,
          state,
          failures ? 1 : 3,
          retryIssue
        );
      } catch (error) {
        // 只重试当前模型调用。停止或已被其他进程接管的任务不再重试。
        if (failures++ >= 1) throw error;
        // 沿用原任务的单次重试和租约检查，避免在模型层再套一轮重试。
        retry = creationRetry(error);
        // 仅将本地校验信息送回编剧，避免转发供应商错误或其他集的意见。
        const prefix = `第 ${state.pending[0]?.episode} 集返修校验失败。`;
        retryIssue =
          (error instanceof SerialAuditError && phase === "audit") ||
          (error instanceof Error && error.message.startsWith(prefix))
            ? error.message.slice(0, 600)
            : undefined;
        log.warn("连续写作步骤失败，将重试一次", {
          taskId: id,
          phase,
          errorCategory: serialErrorCategory(error),
          attempt: failures,
          retryCount: failures,
          ...(error instanceof SerialAuditError && {
            auditValidation: error.message,
          }),
          retryScheduled: true,
          savedEpisodes: state.drafts.length,
          totalEpisodes: brief.episodeCount,
        });
        const current = await prisma.generationTask.updateMany({
          where: {
            id,
            status: "PROCESSING",
            output: { path: ["claimToken"], equals: claimToken },
          },
          data: {
            output: writingJson({
              brief,
              configId: model.configId,
              modelId: model.modelId,
              status: "writing",
              workflow: "screenplay",
              serial: state,
              writingWorkspaceId: workspaceId,
              claimToken,
              leaseUntil: serialLeaseUntil(state),
              serialProgress:
                "正在重试本轮。" + serialProgress(state, brief.episodeCount),
            }),
          },
        });
        if (!current.count) return;
        continue;
      }
      // 新写的规划和正文里出现作者不要的名字时，保存前换掉。已保存的集不动。
      next = await tidySerialNames(
        model.userId,
        id,
        source,
        brief,
        state,
        next
      );
      failures = 0;
      retry = undefined;
      retryIssue = undefined;
      const report = next.reports.at(-1);
      const reviewed = report !== state.reports.at(-1);
      const complete =
        reviewed &&
        !next.pending.length &&
        report?.digest === stableHash(next.drafts) &&
        !!report.ratings &&
        serialMeetsTarget(report.ratings);
      phase = "saving";
      const applied = await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"creation-task:" + id},0))`;
          const current = await tx.generationTask.findFirst({
            where: {
              id,
              status: "PROCESSING",
              output: { path: ["claimToken"], equals: claimToken },
            },
            select: { id: true },
          });
          if (!current) return false;
          const savedWorkspace = await saveSerialDrafts(
            tx,
            model,
            id,
            brief,
            state,
            next,
            workspaceId
          );
          await tx.generationTask.update({
            where: { id },
            data: {
              ...(complete && { status: "COMPLETED", completedAt: new Date() }),
              output: writingJson({
                brief,
                modelId: model.modelId,
                configId: model.configId,
                workflow: "screenplay",
                serial: next,
                writingWorkspaceId: savedWorkspace,
                ...(complete
                  ? {
                      status: "ready",
                      serialProgress: `${brief.episodeCount} 集重组稿已完成逐集审读，待作者确认。`,
                      result: {
                        screenplayId: savedWorkspace,
                        storyboardId: "screenplay:" + savedWorkspace,
                        episodes: [],
                      },
                    }
                  : {
                      status: "writing",
                      serialProgress: serialProgress(next, brief.episodeCount),
                      claimToken,
                      leaseUntil: serialLeaseUntil(next),
                    }),
              }),
            },
          });
          return { savedWorkspace };
        },
        { timeout: 30000 }
      );
      if (!applied || complete) return;
      workspaceId = applied.savedWorkspace;
      state = next;
      if (state.ratingProgress) {
        if (++incompleteRatings >= 2)
          throw Error(
            "审读未全部完成，已保留同一稿的有效分组，继续时仅补缺组。"
          );
      } else incompleteRatings = 0;
      if (
        reviewed &&
        state.pending.length &&
        state.reports.length - firstReview >= 6
      )
        throw Error(
          "复核仍有需修订的问题。" +
            state.pending
              .map((i) => "第" + i.episode + "集 " + i.fix)
              .join(" ")
              .slice(0, 400)
        );
    }
  } catch (error) {
    const errorCategory = serialErrorCategory(error);
    const message =
      error instanceof Error &&
      /^(剧本|分集|全剧|第 |审读|收到重复|复核|没有收到|请先|找不到剧本工作区)/u.test(
        error.message
      )
        ? error.message
        : "本轮模型或保存请求未完成。";
    const conflict =
      /已另行修改|已编辑|已修改或锁定|已锁定|找不到剧本工作区/u.test(message);
    const persisted = await prisma.generationTask.updateMany({
      where: {
        id,
        status: "PROCESSING",
        output: { path: ["claimToken"], equals: claimToken },
      },
      data: {
        status: "FAILED",
        completedAt: new Date(),
        output: writingJson({
          status: "failed",
          workflow: "screenplay",
          brief: rawBrief,
          configId: model.configId,
          modelId: model.modelId,
          serial: state,
          writingWorkspaceId: workspaceId,
          error: conflict
            ? message
            : message +
              " 已保存 " +
              state.drafts.length +
              " 集，可从当前步骤重试。",
          ...(!conflict && {
            retry: { phase: "writing", token: randomUUID() },
          }),
        }),
      },
    });
    log.error("连续写作任务失败", {
      taskId: id,
      phase,
      errorCategory,
      attempts: Math.max(1, failures),
      retryCount: Math.max(0, failures - 1),
      retryScheduled: false,
      savedEpisodes: state.drafts.length,
      totalEpisodes: (() => {
        const parsed = SerialBriefZ.safeParse(rawBrief);
        return parsed.success ? parsed.data.episodeCount : null;
      })(),
      failureReceiptPersisted: persisted.count > 0,
    });
  }
}
