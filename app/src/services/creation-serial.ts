import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { SerialBriefZ, type CreationBrief } from "@/lib/creation-agent";
import { serialMeetsTarget } from "@/lib/serial-screenplay";
import { stableHash } from "@/lib/stable-hash";
import {
  nextSerialStep,
  serialProgress,
  type SerialState,
  type SerialModel,
} from "./agents/serial-screenplay";
import { audienceProfile } from "./creation-audience";
import { creationWritingSettings } from "./creation-agent-artifacts";
import {
  lockWritingWorkspace,
  saveCreationWritingEpisode,
  writingJson,
  type WritingTransaction,
} from "./screenplay/store";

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
  const profile = audienceProfile(brief.audience + " " + brief.requirements);
  const settings = {
    ...creationWritingSettings(
      { ...brief, requirements: next.plan },
      model.configId,
      model.modelId
    ),
    ...(profile && { writingAgentId: profile.id }),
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
  let incompleteRatings = 0;
  const firstReview = state.reports.length;
  try {
    const brief = SerialBriefZ.parse(rawBrief);
    for (;;) {
      let next: SerialState;
      try {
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
        // 仅将本地校验信息送回编剧，避免转发供应商错误或其他集的意见。
        const prefix = `第 ${state.pending[0]?.episode} 集返修校验失败。`;
        retryIssue =
          error instanceof Error && error.message.startsWith(prefix)
            ? error.message.slice(0, 600)
            : undefined;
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
              leaseUntil: Date.now() + 360000,
              serialProgress:
                "正在重试本轮。" + serialProgress(state, brief.episodeCount),
            }),
          },
        });
        if (!current.count) return;
        continue;
      }
      failures = 0;
      retryIssue = undefined;
      const report = next.reports.at(-1);
      const reviewed = report !== state.reports.at(-1);
      const complete =
        reviewed &&
        !next.pending.length &&
        report?.digest === stableHash(next.drafts) &&
        !!report.ratings &&
        serialMeetsTarget(report.ratings);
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
                      leaseUntil: Date.now() + 360000,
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
    const message =
      error instanceof Error &&
      /^(剧本|分集|全剧|第 |审读|收到重复|复核|没有收到|请先|找不到剧本工作区)/u.test(
        error.message
      )
        ? error.message
        : "本轮模型或保存请求未完成。";
    const conflict =
      /已另行修改|已编辑|已修改或锁定|已锁定|找不到剧本工作区/u.test(message);
    await prisma.generationTask.updateMany({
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
  }
}
