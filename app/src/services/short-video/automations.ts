import { prisma } from "@/lib/prisma";
import {
  AutomationConfigZ,
  AutomationCreateZ,
  AutomationUpdateZ,
  AutomationActionZ,
  automationEnabled,
  localDay,
  nextDailyTime,
  type AutomationConfig,
} from "@/lib/short-video/automation";
import { invariant } from "@/lib/short-video/errors";
import { shortVideoConfig } from "@/lib/short-video/config";
import { assertTtsReady } from "./tts-preflight";
import { configState } from "./plans";
import { dto, json, receipt, type Tx } from "./store";

async function validateConfig(userId: string, config: AutomationConfig) {
  const science = config.contentType === "LIFE_PHYSICS";
  const ids: Record<string, string> = { LLM: config.llmConfigId };
  if (!science) ids.IMAGE = config.imageConfigId;
  if (!science && config.renderMode === "video")
    ids.VIDEO = config.videoConfigId!;
  if (!science && config.ttsEnabled) ids.TTS = config.ttsConfigId!;
  await configState(userId, ids);
  if (!science && config.ttsEnabled)
    await assertTtsReady(userId, config.ttsConfigId!);
  if (config.searchConfigId) {
    const { searchConfig } = await import("./hot-discovery/store");
    await searchConfig(userId, config.searchConfigId);
  }
  if (config.deliveryMode !== "PACKAGE") {
    const { ownedAccount } = await import("./accounts");
    const account = await ownedAccount(userId, config.accountId!);
    invariant(
      account.platform === config.targetPlatform && !account.disabledAt,
      409,
      "INVALID_TARGET_ACCOUNT",
      "请选择目标平台可用的发布账号"
    );
  }
  if (science) {
    const { validateScienceConfig } = await import("./science-automation");
    await validateScienceConfig(userId, config);
    return;
  }
  invariant(
    await prisma.svTemplate.findFirst({
      where: { id: config.templateId, userId, enabled: true },
    }),
    404,
    "TEMPLATE_UNAVAILABLE",
    "请选择可用的创作模板"
  );
}
async function owned(userId: string, id: string, tx: Tx = prisma) {
  const task = await tx.svAutomation.findFirst({ where: { id, userId } });
  invariant(task, 404, "NOT_FOUND", "每日任务不存在");
  return task;
}
export async function readAutomation(userId: string, id: string) {
  const task = await owned(userId, id);
  const days = await prisma.svAutomationDay.findMany({
    where: { automationId: id },
    orderBy: { createdAt: "desc" },
    take: 14,
    include: { items: { orderBy: { slot: "asc" } } },
  });
  const publicationIds = days.flatMap((day) =>
    day.items.flatMap((item) =>
      item.publicationId ? [item.publicationId] : []
    )
  );
  const publications = publicationIds.length
    ? await prisma.svPublication.findMany({
        where: { userId, id: { in: publicationIds } },
        select: { id: true, status: true, errorSummary: true },
      })
    : [];
  const currentPublications = new Map(
    publications.map((publication) => [publication.id, publication])
  );
  const publicationStates: Record<string, string> = {
    DRAFT: "AWAITING_REVIEW",
    APPROVED: "AWAITING_SCHEDULE",
    SCHEDULED: "SCHEDULED",
    CLAIMED: "PUBLISHING",
    SUBMITTING: "PUBLISHING",
    PROCESSING: "PUBLISHING",
    PUBLISHED: "PUBLISHED",
    AWAITING_MANUAL: "AWAITING_MANUAL",
    CANCELLED: "PUBLICATION_CANCELLED",
    FAILED: "NEEDS_ATTENTION",
    BLOCKED: "WAITING_CONNECTION",
    REJECTED: "NEEDS_ATTENTION",
    EXPIRED: "NEEDS_ATTENTION",
    NEEDS_RECONCILIATION: "NEEDS_ATTENTION",
  };
  return dto({
    ...task,
    config: AutomationConfigZ.parse(task.config),
    days: days.map(({ leaseToken: _token, leaseUntil: _lease, ...day }) => {
      void _token;
      void _lease;
      return {
        ...day,
        items: day.items.map((item) => {
          const publication = item.publicationId
            ? currentPublications.get(item.publicationId)
            : null;
          return publication
            ? {
                ...item,
                status:
                  publicationStates[publication.status] || "NEEDS_ATTENTION",
                errorSummary: publication.errorSummary || item.errorSummary,
              }
            : item;
        }),
      };
    }),
  });
}
export async function listAutomations(userId: string) {
  const tasks = await prisma.svAutomation.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true },
  });
  return {
    items: await Promise.all(tasks.map((t) => readAutomation(userId, t.id))),
    enabled: automationEnabled(),
  };
}
export async function createAutomation(userId: string, raw: unknown) {
  const input = AutomationCreateZ.parse(raw);
  await validateConfig(userId, input.config);
  const ref = await receipt(userId, "automation:create", input, async (tx) => {
    invariant(
      (await tx.svAutomation.count({ where: { userId } })) < 20,
      409,
      "AUTOMATION_LIMIT",
      "最多保存20个每日任务"
    );
    return {
      id: (
        await tx.svAutomation.create({
          data: {
            userId,
            name: input.config.name,
            config: json(input.config),
            nextRunAt: nextDailyTime(
              new Date(),
              input.config.runAt,
              input.config.timeZone
            ),
          },
        })
      ).id,
    };
  });
  return readAutomation(userId, ref.id);
}
export async function updateAutomation(
  userId: string,
  id: string,
  raw: unknown
) {
  const input = AutomationUpdateZ.parse(raw);
  await owned(userId, id);
  await validateConfig(userId, input.config);
  await receipt(userId, `automation:${id}:update`, input, async (tx) => {
    const task = await owned(userId, id, tx);
    invariant(
      task.version === input.expectedVersion && !task.enabled,
      409,
      "PAUSE_BEFORE_EDIT",
      "请先暂停并读取最新任务后修改"
    );
    await tx.svAutomation.update({
      where: { id },
      data: {
        name: input.config.name,
        config: json(input.config),
        version: { increment: 1 },
        nextRunAt: nextDailyTime(
          new Date(),
          input.config.runAt,
          input.config.timeZone
        ),
      },
    });
    return { id };
  });
  return readAutomation(userId, id);
}
export async function ensureAutomationDay(
  tx: Tx,
  task: Awaited<ReturnType<typeof owned>>,
  now: Date
) {
  const config = AutomationConfigZ.parse(task.config);
  return tx.svAutomationDay.upsert({
    where: {
      automationId_localDate: {
        automationId: task.id,
        localDate: localDay(now, config.timeZone),
      },
    },
    update: {},
    create: {
      automationId: task.id,
      localDate: localDay(now, config.timeZone),
      config: json(config),
    },
  });
}
export async function controlAutomation(
  userId: string,
  id: string,
  raw: unknown
) {
  const input = AutomationActionZ.parse(raw);
  await receipt(userId, `automation:${id}:action`, input, async (tx) => {
    const task = await owned(userId, id, tx);
    invariant(task.version === input.expectedVersion);
    const config = AutomationConfigZ.parse(task.config);
    if (input.action !== "pause") {
      invariant(
        automationEnabled() && shortVideoConfig().enabled,
        409,
        "AUTOMATION_DISABLED",
        "每日任务运行开关尚未开启，请联系管理员完成迁移和启用"
      );
      invariant(
        config.allowPaidCalls,
        409,
        "AUTOMATION_CONSENT_REQUIRED",
        "请在任务设置中确认每日自动调用模型的费用授权"
      );
      invariant(
        shortVideoConfig().autoSubmit,
        409,
        "SUBMISSION_DISABLED",
        "模型自动提交开关已关闭"
      );
      if (input.action === "run_now") {
        invariant(task.enabled, 409, "AUTOMATION_PAUSED", "请先启用任务");
        const day = await ensureAutomationDay(tx, task, new Date());
        // 继续原批次，仅重新核对原凭证；不删除失败搜索、不创建新生成请求。
        if (
          ["NEEDS_ATTENTION", "WAITING_CONNECTION", "AWAITING_REVIEW"].includes(
            day.status
          )
        ) {
          const count = await tx.svAutomationItem.count({
            where: { dayId: day.id },
          });
          await tx.svAutomationItem.updateMany({
            where: {
              dayId: day.id,
              status: {
                in: [
                  "NEEDS_ATTENTION",
                  "WAITING_CONNECTION",
                  "AWAITING_REVIEW",
                ],
              },
            },
            data: { status: "SCRIPTING", errorCode: null, errorSummary: null },
          });
          await tx.svAutomationDay.update({
            where: { id: day.id },
            data: {
              status: count ? "PRODUCING" : "SEARCHING",
              errorCode: null,
              errorSummary: null,
            },
          });
        }
      }
    }
    await tx.svAutomation.update({
      where: { id },
      data: {
        enabled: input.action !== "pause",
        version: { increment: 1 },
        ...(input.action === "enable"
          ? {
              nextRunAt: nextDailyTime(
                new Date(),
                config.runAt,
                config.timeZone
              ),
            }
          : {}),
      },
    });
    return { id };
  });
  return readAutomation(userId, id);
}
