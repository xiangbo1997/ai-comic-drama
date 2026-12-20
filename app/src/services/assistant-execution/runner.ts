import { prisma } from "@/lib/prisma";
import {
  AssistantExecutionError,
  type AssistantExecutionStep,
  type AssistantExecutionOptions,
  type AssistantExecutionState,
} from "@/lib/assistant-execution";
import {
  claimAssistantExecution,
  mutateExecution,
  requireExecutionLease,
  EXECUTION_LEASE_MS,
} from "./store";
import {
  describeAssistantCapabilities,
  executeAssistantAction,
  reconcileAssistantAction,
} from "./tools";
import {
  readAssistantAssetFingerprint,
  hasLegacyAssistantLocations,
} from "./planner";
import { readAssistantReviewFingerprint } from "./review-fingerprint";

export async function runAssistantExecution(
  id: string,
  reconcileOnly = false
): Promise<void> {
  const claim = await claimAssistantExecution(id, reconcileOnly);
  if (!claim) return;
  const { userId, projectId, token } = claim;
  let lostLease = false;
  let heartbeatBusy = false;
  const heartbeat = setInterval(() => {
    if (heartbeatBusy || lostLease) return;
    heartbeatBusy = true;
    void mutateExecution(id, userId, (state) => {
      requireExecutionLease(state, token);
      state.lease!.expiresAt = Date.now() + EXECUTION_LEASE_MS;
    })
      .catch(() => {
        lostLease = true;
      })
      .finally(() => {
        heartbeatBusy = false;
      });
  }, 10_000);
  heartbeat.unref();
  try {
    if (reconcileOnly) {
      const read = await mutateExecution(id, userId, (state) => {
        requireExecutionLease(state, token);
        return {
          steps: state.steps.filter((step) => step.status === "unknown"),
          options: state.options,
        };
      });
      await finishBatch(
        read.result.steps.map((step) => reconcile(step, read.result.options))
      );
      return;
    }
    for (let iteration = 0; iteration < 500 && !lostLease; iteration++) {
      const selected = await mutateExecution(id, userId, (state, task) => {
        requireExecutionLease(state, token);
        if (!["running", "stopping"].includes(state.status)) return null;
        const running = state.steps.filter((step) => step.status === "running");
        if (
          !running.length &&
          (state.status === "stopping" || state.requiresAttention)
        ) {
          updateActiveStep(state);
          return null;
        }
        const pending = state.steps.filter((item) => item.status === "pending");
        const step = running[0] ?? pending[0];
        if (!step) {
          state.status = "completed";
          state.currentStepId = null;
          return null;
        }
        // 只有整剧服务端创建的子任务可并发，前置准备、出图、审查和修复始终串行。
        const requestId = (task.input as { requestId?: string }).requestId;
        const pair =
          process.env.COMIC_SERIES_VIDEO_CONCURRENCY === "2" &&
          typeof requestId === "string" &&
          requestId.startsWith("series:") &&
          step.kind === "video" &&
          pending[1]?.kind === "video" &&
          pending[1].videoSource !== "previous";
        return {
          // 重启、关开关后都要优先核对整个已启动批次。
          steps: running.length ? running : pending.slice(0, pair ? 2 : 1),
          seriesPlan:
            step.kind === "inspect"
              ? state.steps.flatMap((item) =>
                  item.videoSource && item.targetId
                    ? [{ sceneId: item.targetId, source: item.videoSource }]
                    : []
                )
              : undefined,
          options: state.options,
          configFingerprint: state.plan.configFingerprint,
          assetFingerprint: state.plan.assetFingerprint,
          reviewFingerprint: state.reviewFingerprint,
          locationLabelsVersion: state.plan.locationLabelsVersion,
        };
      });
      if (!selected.result) return;
      const { steps, options, configFingerprint } = selected.result;
      const step = steps[0];
      if (step.status === "running") {
        await finishBatch(steps.map((active) => reconcile(active, options)));
        continue;
      }
      if (
        selected.result.locationLabelsVersion !== 2 &&
        (await hasLegacyAssistantLocations(userId, projectId))
      ) {
        await mutateExecution(id, userId, (state) => {
          requireExecutionLease(state, token);
          state.status = "paused";
          state.requiresAttention = true;
          state.resumeBlocked = true;
          state.error =
            "旧计划将剧情标题当作地点，请重新生成计划以校准物理地点；已有素材和费用记录已保留";
        });
        return;
      }
      if (
        ["links", "video"].includes(step.kind) &&
        (!selected.result.reviewFingerprint ||
          (await readAssistantReviewFingerprint(userId, projectId)) !==
            selected.result.reviewFingerprint)
      ) {
        await mutateExecution(id, userId, (state) => {
          requireExecutionLease(state, token);
          state.status = "paused";
          state.resumeBlocked = true;
          state.requiresAttention = true;
          state.error =
            "视觉检查后素材发生变化或检查凭证缺失，请重新计划并检查后再制作视频";
        });
        return;
      }
      if (
        step.kind === "prepare" &&
        selected.result.assetFingerprint &&
        (await readAssistantAssetFingerprint(userId, projectId, options)) !==
          selected.result.assetFingerprint
      ) {
        await mutateExecution(id, userId, (state) => {
          requireExecutionLease(state, token);
          state.status = "paused";
          state.resumeBlocked = true;
          state.requiresAttention = true;
          state.error = "确认后素材发生变化，请重新生成计划";
        });
        return;
      }
      const caps = await describeAssistantCapabilities({
        userId,
        projectId,
        options,
      });
      if (caps.configFingerprint !== configFingerprint) {
        await pause("模型配置或价格已变化，请重新生成计划后确认");
        return;
      }

      const ready: AssistantExecutionStep[] = [];
      for (const item of steps) {
        if (await existingAsset(item)) {
          await mutateExecution(id, userId, (state) => {
            requireExecutionLease(state, token);
            state.steps.find((s) => s.id === item.id)!.status = "skipped";
          });
        } else ready.push(item);
      }
      if (!ready.length) continue;
      const total = ready.reduce((sum, item) => sum + item.maxCredits, 0);
      const started = await mutateExecution(
        id,
        userId,
        async (state, task, tx) => {
          requireExecutionLease(state, token);
          if (state.status !== "running" || state.requiresAttention)
            return false;
          // 父任务可能已收到停止指令，不能等全剧轮询到下一次时才阻止子任务发单。
          if (state.options.seriesCastIds !== undefined) {
            const request = (task.input as { requestId: string }).requestId;
            const [, parentId, episode] =
              /^series:([^:]+):(\d+)$/u.exec(request) ?? [];
            if (!parentId)
              throw new AssistantExecutionError("全剧计划编号已失效");
            await tx.$executeRaw`SELECT "id" FROM "GenerationTask" WHERE "id" = ${parentId} FOR SHARE`;
            const parent = await tx.generationTask.findFirst({
              where: {
                id: parentId,
                type: "SCRIPT_PARSE",
                AND: [
                  { input: { path: ["kind"], equals: "creation_series_run" } },
                  { input: { path: ["userId"], equals: userId } },
                ],
              },
              select: { output: true },
            });
            const series = parent?.output as {
              status: string;
              stop?: boolean;
              episodes?: {
                episode: number;
                projectId?: string;
                executionId?: string;
                parked?: boolean;
                download?: string;
              }[];
            } | null;
            if (
              series?.status !== "running" ||
              series.stop ||
              !series.episodes?.some(
                (e) =>
                  e.episode === Number(episode) &&
                  e.projectId === projectId &&
                  e.executionId === id &&
                  !e.parked &&
                  !e.download
              )
            ) {
              state.status = "stopped";
              state.error = "全剧已停止或计划已更新，不再提交后续任务";
              return false;
            }
          }
          if (
            state.budget.spent + state.budget.reserved + total >
            state.budget.limit
          ) {
            state.status = "paused";
            state.error = "已到达本次积分上限，未启动后续生成";
            state.requiresAttention = true;
            return false;
          }
          const account = await tx.user.findUnique({
            where: { id: userId },
            select: { credits: true },
          });
          if (!account || account.credits < total) {
            state.status = "paused";
            state.error = "账户积分不足，未启动后续生成；补足后可继续";
            state.requiresAttention = true;
            return false;
          }
          // 一次锁内校验并预留整批费用。任务号、实扣和失败分别写回各自的步骤。
          for (const item of ready) {
            const current = state.steps.find((s) => s.id === item.id);
            if (
              current?.status !== "pending" ||
              current.maxCredits !== item.maxCredits
            )
              throw new AssistantExecutionError("执行步骤已改变");
            current.status = "running";
          }
          state.currentStepId = ready[0].id;
          state.budget.reserved += total;
          return true;
        }
      );
      if (!started.result) return;
      await finishBatch(
        ready.map((item) => submit(item, options, selected.result!.seriesPlan))
      );
    }
    if (!lostLease) await pause("执行步骤达到安全上限，请检查当前集后重新计划");
  } catch {
    if (!lostLease)
      await pause(
        "后台执行已暂停，已完成素材与费用记录均保留，请刷新查看"
      ).catch(() => {});
  } finally {
    clearInterval(heartbeat);
    await mutateExecution(id, userId, (state) => {
      if (state.lease?.token === token) state.lease = null;
    }).catch(() => {});
  }

  async function finishBatch(tasks: Promise<void>[]) {
    // 回执可能乱序到达或单镜异常，等待同批其他镜头结算后再暂停。
    const results = await Promise.allSettled(tasks);
    if (results.some((result) => result.status === "rejected"))
      throw new AssistantExecutionError("部分回执未能核对");
  }

  function actionFor(
    step: AssistantExecutionStep,
    options: AssistantExecutionOptions
  ) {
    return {
      userId,
      projectId,
      runId: id,
      operationKey: `assistant:${id}:${step.id}`,
      kind: step.kind,
      ...(step.videoSource && {
        videoSource: step.videoSource,
        referenceKey: step.referenceKey,
      }),
      targetId: step.targetId,
      note: step.note,
      anchorSceneId: step.anchorSceneId,
      maxCost: step.maxCredits,
      options,
    };
  }

  async function submit(
    step: AssistantExecutionStep,
    options: AssistantExecutionOptions,
    seriesPlan?: import("./tool-types").AssistantActionInput["seriesPlan"]
  ) {
    if (lostLease) return;
    let receiptId = step.taskId;
    try {
      const result = await executeAssistantAction({
        ...actionFor(step, options),
        ...(seriesPlan?.length && { seriesPlan }),
        onTaskCreated: async (taskId) => {
          await mutateExecution(id, userId, (state) => {
            requireExecutionLease(state, token);
            if (state.status !== "running" || state.requiresAttention)
              throw new AssistantExecutionError(
                "制作已停止，不再启动新的上游调用"
              );
            const current = state.steps.find((s) => s.id === step.id);
            if (
              current?.status !== "running" ||
              (current.taskId && current.taskId !== taskId)
            )
              throw new AssistantExecutionError("生成任务编号冲突");
            current.taskId = taskId;
          });
          receiptId = taskId;
        },
      });
      if (!lostLease) await settle(step, result);
    } catch {
      if (!lostLease)
        await reconcile({ ...step, taskId: receiptId }, options, true);
    }
  }

  async function reconcile(
    step: AssistantExecutionStep,
    options: AssistantExecutionOptions,
    afterSubmit = false
  ) {
    if (lostLease) return;
    const result = await reconcileAssistantAction(
      actionFor(step, options),
      step.taskId
    );
    if (result.status === "completed" && result.result) {
      await settle(step, result.result);
      return;
    }
    const unclaimed =
      result.status === "not_started" && (!step.taskId || !!result.taskId);
    const failed = result.status === "failed" || (unclaimed && afterSubmit);
    await mutateExecution(id, userId, (state) => {
      requireExecutionLease(state, token);
      const current = state.steps.find((item) => item.id === step.id)!;
      if (current.status !== "running" && current.status !== "unknown") return;
      if (result.taskId && !current.taskId) current.taskId = result.taskId;
      if (failed || unclaimed) state.budget.reserved -= current.maxCredits;
      if (unclaimed && !afterSubmit) {
        // 没有上游已领单的证据。回到待执行，重新检查停止、指纹和预算。
        current.status = "pending";
      } else {
        current.status = failed ? "failed" : "unknown";
        current.error =
          result.error ??
          (failed
            ? "本步骤未完成，请检查任务与素材后重新计划"
            : "生成结果暂时未知，已暂停以避免重复付费，请检查任务与素材");
        state.requiresAttention = true;
        state.error = current.error;
      }
      updateActiveStep(state);
    });
  }

  function updateActiveStep(state: AssistantExecutionState) {
    const active = state.steps.find((item) => item.status === "running");
    state.currentStepId = active?.id ?? null;
    if (active) return;
    if (state.status === "stopping") state.status = "stopped";
    else if (state.status === "running" && state.requiresAttention)
      state.status = "paused";
  }

  async function pause(message: string) {
    await mutateExecution(id, userId, (state) => {
      requireExecutionLease(state, token);
      // 数据库瞬断等异常无法确认回执时，保留预留额度，由 worker 继续逐镜核对。
      for (const item of state.steps) {
        if (item.status === "running") item.status = "unknown";
      }
      state.error = message;
      state.requiresAttention = true;
      updateActiveStep(state);
    });
  }
  async function existingAsset(step: AssistantExecutionStep) {
    if (step.kind === "location")
      return !!(await prisma.projectLocation.findFirst({
        where: {
          projectId,
          OR: [{ id: step.targetId }, { locationKey: step.targetId }],
          imageUrl: { not: null },
        },
        select: { id: true },
      }));
    if (step.kind !== "image" && step.kind !== "video") return false;
    const scene = await prisma.scene.findFirst({
      where: { id: step.targetId, projectId, project: { userId } },
      select: { imageUrl: true, videoUrl: true },
    });
    if (!scene)
      throw new AssistantExecutionError("分镜已删除或不属于当前集", 404);
    return !!(step.kind === "image" ? scene.imageUrl : scene.videoUrl);
  }
  async function settle(
    step: AssistantExecutionStep,
    result: Awaited<ReturnType<typeof executeAssistantAction>>
  ) {
    if (
      !Number.isSafeInteger(result.actualCost) ||
      result.actualCost < 0 ||
      result.actualCost > step.maxCredits
    )
      throw new AssistantExecutionError(
        "任务实际费用超出已授权上限，已暂停核对"
      );
    await mutateExecution(id, userId, (state) => {
      requireExecutionLease(state, token);
      const current = state.steps.find((item) => item.id === step.id)!;
      if (current.status === "completed") return;
      if (current.status !== "running" && current.status !== "unknown")
        throw new AssistantExecutionError("生成步骤状态已变化");
      const wasUnknown = current.status === "unknown";
      current.status = "completed";
      current.actualCredits = result.actualCost;
      if (result.taskId) current.taskId = result.taskId;
      state.budget.reserved -= step.maxCredits;
      state.budget.spent += result.actualCost;
      delete current.error;
      state.currentStepId =
        state.steps.find((item) => item.status === "running")?.id ?? null;
      if (step.kind === "inspect") delete state.reviewFingerprint;
      if (
        step.kind === "inspect" &&
        !result.requiresReview &&
        !result.issues?.length &&
        result.artifact &&
        typeof result.artifact === "object"
      ) {
        const fingerprint = (result.artifact as { reviewFingerprint?: unknown })
          .reviewFingerprint;
        if (typeof fingerprint === "string" && fingerprint.length > 0)
          state.reviewFingerprint = fingerprint;
        const keys = (
          result.artifact as { referenceKeys?: Record<string, string> }
        ).referenceKeys;
        for (const item of state.steps)
          if (item.videoSource && item.targetId)
            item.referenceKey = keys?.[item.targetId];
      }
      if (
        step.kind === "prepare" &&
        result.artifact &&
        typeof result.artifact === "object"
      ) {
        const keys = (result.artifact as { locations?: unknown }).locations;
        if (Array.isArray(keys)) {
          const existing = new Set([
            ...(state.plan.locationKeys ?? []),
            ...state.steps
              .filter((item) => item.kind === "location")
              .map((item) => item.targetId),
          ]);
          const newKeys = [
            ...new Set(
              keys.filter(
                (key): key is string =>
                  typeof key === "string" && key.length > 0 && key.length <= 255
              )
            ),
          ].filter((key) => !existing.has(key));
          if (newKeys.length > (state.plan.unlabeledLocationSlots ?? 0)) {
            state.status = "paused";
            state.resumeBlocked = true;
            state.requiresAttention = true;
            state.error = "识别出的新场景超出已授权计划，请重新计划";
            return;
          }
          const locationSteps: AssistantExecutionStep[] = newKeys.map(
            (key) => ({
              id: `location:${key}`,
              kind: "location",
              label: `补齐场景参考：${key}`,
              targetId: key,
              maxCredits: state.plan.locationCost ?? 0,
              status: "pending",
            })
          );
          state.steps.splice(
            state.steps.findIndex((item) => item.id === step.id) + 1,
            0,
            ...locationSteps
          );
        }
      }
      if (result.requiresReview && state.status !== "stopping") {
        state.requiresAttention = true;
        const review = result.artifact as
          | {
              title?: unknown;
              report?: { skippedPairs?: number };
              stale?: boolean;
              stopped?: boolean;
            }
          | undefined;
        const missed = review?.report?.skippedPairs;
        state.error =
          step.kind === "inspect" && typeof review?.title === "string"
            ? missed && !review.stale && !review.stopped
              ? `视觉复检仍有${missed}对镜头未取得结果，已发现${result.issues?.length ?? 0}镜需修复。请核对视觉模型后重新计划。`
              : review.title.slice(0, 240)
            : "素材已被修改或检查未完整执行，新产物保存在任务中，请检查后继续或重新计划";
        state.resumeBlocked =
          state.options.seriesCastIds !== undefined ||
          ["prepare", "inspect", "links"].includes(step.kind);
        updateActiveStep(state);
        return;
      }
      if (
        step.kind === "inspect" &&
        result.issues?.length &&
        state.status !== "stopping"
      ) {
        const issues = [
          ...new Map(
            result.issues
              .filter((issue) => state.plan.sceneIds.includes(issue.sceneId))
              .map((issue) => [issue.sceneId, issue])
          ).values(),
        ];
        if (!issues.length) return;
        if (state.repairRounds >= state.options.maxRepairRounds) {
          state.status = "paused";
          state.resumeBlocked = true;
          state.requiresAttention = true;
          state.error = `视觉检查仍有${issues.length}处需人工确认，已停止后续视频生成，请检查素材后重新计划`;
          return;
        }
        state.repairRounds++;
        const repairs: AssistantExecutionStep[] = issues.map((issue) => ({
          id: `repair:${state.repairRounds}:${issue.sceneId}`,
          kind: "repair",
          label: `第${state.repairRounds}轮修复画面`,
          targetId: issue.sceneId,
          maxCredits: state.plan.imageMaxCost,
          status: "pending",
          note: issue.note.slice(0, 1000),
          ...(issue.anchorSceneId &&
            state.plan.sceneIds.includes(issue.anchorSceneId) && {
              anchorSceneId: issue.anchorSceneId,
            }),
        }));
        repairs.push({
          id: `inspect:${state.repairRounds}`,
          kind: "inspect",
          label: `第${state.repairRounds}轮修复后复查`,
          maxCredits: 0,
          status: "pending",
        });
        const index = state.steps.findIndex((item) => item.id === step.id);
        state.steps.splice(index + 1, 0, ...repairs);
      }
      updateActiveStep(state);
      if (
        wasUnknown &&
        state.options.seriesCastIds !== undefined &&
        state.status === "paused" &&
        !state.resumeBlocked &&
        state.budget.reserved === 0 &&
        !state.steps.some((item) =>
          ["unknown", "running", "failed"].includes(item.status)
        )
      )
        state.reconciledReceipt = current.id;
    });
  }
}
