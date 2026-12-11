import { randomUUID } from "node:crypto";
import type { SvAutomationDay, SvAutomationItem } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import {
  AutomationConfigZ,
  automationEnabled,
  localDay,
  nextDailyTime,
  type AutomationConfig,
} from "@/lib/short-video/automation";
import { shortVideoConfig } from "@/lib/short-video/config";
import { ScriptZ } from "@/lib/short-video/contracts";
import { invariant, SvError } from "@/lib/short-video/errors";
import {
  createHotBrief,
  readHotBrief,
  saveHotIdea,
  saveAiHotBrief,
} from "./hot-discovery/store";
import { automationAllowed } from "./automation-access";
import { automationChoices, AI_IDEA, operationId } from "./automation-helpers";
import { ensureAutomationDay } from "./automations";
import { ownedVideo, userLock } from "./store";
import { createScriptPlan, createRenderPlan, PlanZ } from "./plans";
import { ownedRun, controlRun } from "./runs";
import { ensureAutomationPackage } from "./automation-package";
import { advanceScienceAutomation } from "./science-automation";
import { ensureAutomationPublication } from "./automation-publication";
const log = createLogger("short-video:automation");
const working = ["SEARCHING", "PRODUCING", "PUBLISHING"];
type Day = SvAutomationDay & {
  items: SvAutomationItem[];
  automation: { userId: string };
};
async function check(day: Day, token: string, now: Date) {
  invariant(
    await automationAllowed(day.automationId),
    409,
    "AUTOMATION_PAUSED",
    "每日任务已暂停"
  );
  invariant(
    await prisma.svAutomationDay.findFirst({
      where: { id: day.id, leaseToken: token, leaseUntil: { gt: new Date() } },
    }),
    409,
    "LEASE_LOST",
    "每日任务已交给其他执行器"
  );
  invariant(
    day.localDate ===
      localDay(now, AutomationConfigZ.parse(day.config).timeZone),
    409,
    "DAY_EXPIRED",
    "当天执行窗口已结束；素材与原请求已保留，不补跑"
  );
}
async function confirm(userId: string, id: string, owner: string) {
  const run = await ownedRun(userId, id);
  if (run.status === "PLANNED")
    await controlRun(userId, id, {
      requestId: operationId(owner, `confirm:${id}`),
      expectedVersion: run.version,
      action: "confirm",
      planHash: run.planHash,
    });
  return ownedRun(userId, id);
}
function checkRun(run: Awaited<ReturnType<typeof ownedRun>>) {
  invariant(
    ![
      "PAUSED",
      "FAILED",
      "STOPPED",
      "STOPPING",
      "NEEDS_RECONCILIATION",
    ].includes(run.status),
    409,
    run.errorCode || "RUN_NEEDS_ATTENTION",
    run.errorSummary || "原生成任务需要核对，请打开作品处理；不会重新下单"
  );
}
async function advanceItem(
  day: Day,
  item: SvAutomationItem,
  config: AutomationConfig,
  token: string,
  now: Date
) {
  const userId = day.automation.userId;
  await check(day, token, now);
  if (!item.renderRunId) {
    const budget = await prisma.svAutomationDay.findUniqueOrThrow({
      where: { id: day.id },
    });
    invariant(
      budget.allocatedCredits < config.dailyMaxCredits,
      409,
      "BUDGET_EXCEEDED",
      "当天积分预算已分配完，停止后续制作"
    );
  }
  if (!item.videoId) {
    const saved =
      item.ideaId === AI_IDEA
        ? await saveAiHotBrief(userId, day.discoveryId!, {
            requestId: operationId(item.id, "save-ai"),
            title: `${config.name} ${day.localDate}`.slice(0, 80),
          })
        : await saveHotIdea(userId, day.discoveryId!, {
            requestId: operationId(item.id, "save-idea"),
            ideaId: item.ideaId,
          });
    await prisma.$transaction(async (tx) => {
      await userLock(tx, userId);
      if (
        (
          await tx.svAutomationItem.findUniqueOrThrow({
            where: { id: item.id },
          })
        ).videoId
      )
        return;
      const v = await ownedVideo(userId, saved.videoId, tx);
      await tx.svVideo.update({
        where: { id: v.id },
        data: {
          templateId: config.templateId,
          brief:
            `${v.brief}\n创作方向：${config.query}\n排除内容：${config.excludeKeywords.join("、")}\n请基于来源创作全新剧情和台词。`.slice(
              0,
              4000
            ),
        },
      });
      await tx.svAutomationItem.update({
        where: { id: item.id },
        data: { videoId: v.id },
      });
    });
    return;
  }
  if (!item.scriptRunId) {
    const video = await ownedVideo(userId, item.videoId);
    invariant(
      video.template?.enabled,
      409,
      "TEMPLATE_UNAVAILABLE",
      "创作模板已停用"
    );
    const ref = await createScriptPlan(userId, video.id, {
      requestId: operationId(item.id, "script"),
      llmConfigId: config.llmConfigId,
      renderMode: config.renderMode,
      templateVersion: video.template.version,
      expectedVideoVersion: video.version,
    });
    await prisma.$transaction(async (tx) => {
      await tx.svRun.update({
        where: { id: ref.id, userId },
        data: { automationId: day.automationId },
      });
      await tx.svAutomationItem.update({
        where: { id: item.id },
        data: { scriptRunId: ref.id },
      });
    });
    return;
  }
  const scriptRun = await confirm(userId, item.scriptRunId, item.id);
  checkRun(scriptRun);
  if (scriptRun.status !== "COMPLETED") return;
  if (!item.renderRunId) {
    const video = await ownedVideo(userId, item.videoId);
    invariant(
      video.currentScriptVersionId === scriptRun.scriptVersionId,
      409,
      "SCRIPT_CHANGED",
      "脚本已被修改，请打开作品核对；每日任务不会覆盖或打包手动修改的脚本"
    );
    const version = await prisma.svScriptVersion.findFirst({
      where: { id: video.currentScriptVersionId!, userId, videoId: video.id },
    });
    invariant(version, 409, "SCRIPT_MISSING", "缺少已完成的有效脚本");
    const content = ScriptZ.parse(version.content);
    const plain = JSON.stringify(content).toLocaleLowerCase();
    invariant(
      !config.excludeKeywords.some((k) =>
        plain.includes(k.toLocaleLowerCase())
      ),
      409,
      "EXCLUDED_CONTENT",
      "生成脚本包含排除词，已停止，不继续生成"
    );
    const fresh = await prisma.svAutomationDay.findUniqueOrThrow({
      where: { id: day.id },
    });
    const ref = await createRenderPlan(userId, video.id, {
      requestId: operationId(item.id, "render"),
      scriptVersionId: version.id,
      renderMode: config.renderMode,
      modelConfigIds: {
        image: config.imageConfigId,
        ...(config.renderMode === "video"
          ? { video: config.videoConfigId! }
          : {}),
        ...(config.ttsEnabled ? { tts: config.ttsConfigId } : {}),
      },
      maxCredits: config.dailyMaxCredits - fresh.allocatedCredits,
      ttsEnabled: config.ttsEnabled,
    });
    const run = await ownedRun(userId, ref.id);
    const cost = PlanZ.parse(run.plan).upperBoundCredits;
    await prisma.$transaction(async (tx) => {
      await userLock(tx, userId);
      const current = await tx.svAutomationItem.findUniqueOrThrow({
        where: { id: item.id },
      });
      if (current.renderRunId) return;
      const d = await tx.svAutomationDay.findUniqueOrThrow({
        where: { id: day.id },
      });
      invariant(
        d.allocatedCredits + cost <= config.dailyMaxCredits,
        409,
        "BUDGET_EXCEEDED",
        "当天积分预算不足，已保留脚本"
      );
      await tx.svRun.update({
        where: { id: ref.id, userId },
        data: { automationId: day.automationId },
      });
      await tx.svAutomationItem.update({
        where: { id: item.id },
        data: {
          renderRunId: ref.id,
          allocatedCredits: cost,
          status: "RENDERING",
        },
      });
      await tx.svAutomationDay.update({
        where: { id: day.id },
        data: { allocatedCredits: { increment: cost } },
      });
    });
    return;
  }
  const render = await confirm(userId, item.renderRunId, item.id);
  checkRun(render);
  if (render.status !== "COMPLETED") return;
  const artifact = await prisma.svArtifact.findFirst({
    where: {
      userId,
      videoId: item.videoId,
      runId: render.id,
      kind: "VIDEO",
      verifiedAt: { not: null },
      archivedAt: null,
    },
    orderBy: { version: "desc" },
  });
  invariant(artifact, 409, "ARTIFACT_MISSING", "缺少本次生成且已验证的成片");
  const video = await ownedVideo(userId, item.videoId);
  invariant(
    !video.archivedAt && video.currentArtifactId === artifact.id,
    409,
    "ARTIFACT_CHANGED",
    "作品或当前成片已变化，已停止自动打包"
  );
  await ensureAutomationPackage(userId, item.id);
  await check(day, token, now);
  await prisma.svAutomationItem.update({
    where: { id: item.id },
    data: { status: "PACKAGE_READY", errorCode: null, errorSummary: null },
  });
  const version = await prisma.svScriptVersion.findFirst({
    where: { id: render.scriptVersionId!, userId },
  });
  if (config.deliveryMode !== "PACKAGE") {
    invariant(version, 409, "SCRIPT_MISSING", "缺少当前成片脚本");
    await ensureAutomationPublication(
      userId,
      item,
      config,
      ScriptZ.parse(version.content)
    );
  }
}
async function advance(day: Day, token: string, now: Date) {
  const config = AutomationConfigZ.parse(day.config);
  await check(day, token, now);
  const userId = day.automation.userId;
  if (config.contentType === "LIFE_PHYSICS") {
    await advanceScienceAutomation(day, token);
    return;
  }
  if (!day.discoveryId) {
    const job = await createHotBrief(userId, {
      requestId: operationId(day.id, "search"),
      query: config.query,
      platforms: config.sourcePlatforms,
      style: config.style,
      windowDays: config.windowDays,
      ...(config.searchConfigId
        ? { searchConfigId: config.searchConfigId }
        : {}),
    });
    await prisma.$transaction(async (tx) => {
      await tx.svDiscoveryJob.update({
        where: { id: job.id, userId },
        data: { automationId: day.automationId },
      });
      await tx.svAutomationDay.update({
        where: { id: day.id },
        data: { discoveryId: job.id },
      });
    });
    return;
  }
  const brief = await readHotBrief(userId, day.discoveryId);
  invariant(
    !["FAILED", "BLOCKED"].includes(brief.status),
    409,
    brief.errorCode || "SEARCH_FAILED",
    brief.errorSummary || "搜索失败，未自动重试收费请求"
  );
  if (!brief.report) return;
  if (day.status === "SEARCHING") {
    const used = await prisma.svAutomationItem.findMany({
      where: { automationId: day.automationId },
      select: { topicKey: true },
    });
    const choices = automationChoices(
      brief.report,
      config.excludeKeywords,
      used.map((x) => x.topicKey),
      config.videosPerDay
    );
    invariant(
      choices.length,
      409,
      "NO_FRESH_IDEAS",
      "没有符合方向且未使用的新话题；当天不凑数、不调用生成模型"
    );
    await prisma.$transaction(async (tx) => {
      for (const [slot, choice] of choices.entries())
        await tx.svAutomationItem.upsert({
          where: { dayId_slot: { dayId: day.id, slot } },
          update: {},
          create: {
            automationId: day.automationId,
            dayId: day.id,
            slot,
            topicKey: choice.topicKey,
            ideaId: choice.ideaId,
          },
        });
      await tx.svAutomationDay.update({
        where: { id: day.id },
        data: { status: "PRODUCING" },
      });
    });
    return;
  }
  for (const item of day.items) {
    if (
      [
        "PACKAGE_READY",
        "PUBLISHED",
        "AWAITING_REVIEW",
        "WAITING_CONNECTION",
        "NEEDS_ATTENTION",
      ].includes(item.status)
    )
      continue;
    try {
      await advanceItem(day, item, config, token, now);
    } catch (error) {
      if (
        error instanceof SvError &&
        ["LEASE_LOST", "AUTOMATION_PAUSED"].includes(error.code)
      )
        throw error;
      await prisma.svAutomationItem.update({
        where: { id: item.id },
        data: {
          status: "NEEDS_ATTENTION",
          errorCode: error instanceof SvError ? error.code : "AUTOMATION_ERROR",
          errorSummary:
            error instanceof SvError
              ? error.message
              : "执行受阻，原请求和素材已保留，请打开作品核对",
        },
      });
    }
    // 顺序制作，先为上一条分配预算再开始下一条，避免多条并发突破当日上限。
    if (!["PUBLISHING"].includes(item.status)) return;
  }
  const items = await prisma.svAutomationItem.findMany({
    where: { dayId: day.id },
  });
  if (
    items.length &&
    items.every((i) =>
      [
        "PACKAGE_READY",
        "PUBLISHED",
        "AWAITING_REVIEW",
        "WAITING_CONNECTION",
        "NEEDS_ATTENTION",
      ].includes(i.status)
    )
  ) {
    const status = items.some((i) => i.status === "NEEDS_ATTENTION")
      ? "NEEDS_ATTENTION"
      : items.some((i) => i.status === "WAITING_CONNECTION")
        ? "WAITING_CONNECTION"
        : items.some((i) => i.status === "AWAITING_REVIEW")
          ? "AWAITING_REVIEW"
          : "COMPLETED";
    await prisma.svAutomationDay.update({
      where: { id: day.id },
      data: { status },
    });
  }
}
export async function sweepAutomations(
  now = new Date(),
  stopping: () => boolean = () => false
) {
  if (!automationEnabled() || !shortVideoConfig().enabled || stopping()) return;
  const due = await prisma.svAutomation.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: 20,
  });
  for (const task of due) {
    if (stopping()) return;
    await prisma.$transaction(async (tx) => {
      await userLock(tx, task.userId);
      const current = await tx.svAutomation.findUniqueOrThrow({
        where: { id: task.id },
      });
      if (!current.enabled || current.nextRunAt > now) return;
      const config = AutomationConfigZ.parse(current.config);
      await ensureAutomationDay(tx, current, now);
      await tx.svAutomation.update({
        where: { id: task.id },
        data: { nextRunAt: nextDailyTime(now, config.runAt, config.timeZone) },
      });
    });
  }
  const days = await prisma.svAutomationDay.findMany({
    where: {
      status: { in: working },
      automation: { enabled: true },
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }],
    },
    orderBy: { updatedAt: "asc" },
    take: 20,
    include: {
      items: { orderBy: { slot: "asc" } },
      automation: { select: { userId: true } },
    },
  });
  for (const day of days) {
    if (stopping()) break;
    if (!(await automationAllowed(day.automationId))) continue;
    const token = randomUUID();
    const claim = await prisma.svAutomationDay.updateMany({
      where: {
        id: day.id,
        OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }],
      },
      data: { leaseToken: token, leaseUntil: new Date(Date.now() + 60000) },
    });
    if (!claim.count) continue;
    try {
      const fresh = await prisma.svAutomationDay.findUniqueOrThrow({
        where: { id: day.id },
        include: {
          items: { orderBy: { slot: "asc" } },
          automation: { select: { userId: true } },
        },
      });
      await advance(fresh, token, now);
    } catch (error) {
      const code = error instanceof SvError ? error.code : "AUTOMATION_ERROR";
      if (
        !["AUTOMATION_PAUSED", "LEASE_LOST", "DISCOVERY_ACTIVE"].includes(code)
      ) {
        await prisma.svAutomationDay.updateMany({
          where: { id: day.id, leaseToken: token },
          data: {
            status: "NEEDS_ATTENTION",
            errorCode: code,
            errorSummary:
              error instanceof SvError
                ? error.message
                : "任务受阻，请核对已有搜索和生成记录；不会重放收费请求",
          },
        });
        log.warn("每日任务需要核对", { dayId: day.id, code });
      }
    } finally {
      await prisma.svAutomationDay.updateMany({
        where: { id: day.id, leaseToken: token },
        data: { leaseToken: null, leaseUntil: null },
      });
    }
  }
}
