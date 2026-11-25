import { prisma } from "@/lib/prisma";
import {
  automationEnabled,
  AutomationConfigZ,
  localDay,
} from "@/lib/short-video/automation";
import { canAccessShortVideo } from "@/lib/short-video/config";
import type { Tx } from "./store";

export async function automationAllowed(
  id: string | null | undefined,
  tx: Tx = prisma,
  context?: { runId?: string; discoveryId?: string; publicationId?: string },
  now = new Date()
) {
  if (!id) return true;
  // 旧每日任务的发布记录只保留历史，不能再由worker自动投稿。
  if (context?.publicationId) return false;
  if (!automationEnabled()) return false;
  const task = await tx.svAutomation.findUnique({
    where: { id },
    include: { user: true },
  });
  if (!task?.enabled || !canAccessShortVideo(task.user)) return false;
  const config = AutomationConfigZ.safeParse(task.config);
  if (!config.success || !config.data.allowPaidCalls) return false;
  if (!context) return true;
  const day = await tx.svAutomationDay.findFirst({
    where: {
      automationId: id,
      ...(context.discoveryId
        ? { discoveryId: context.discoveryId }
        : {
            items: {
              some: context.runId
                ? {
                    OR: [
                      { scriptRunId: context.runId },
                      { renderRunId: context.runId },
                    ],
                  }
                : { publicationId: context.publicationId },
            },
          }),
    },
  });
  if (!day) return false;
  const snapshot = AutomationConfigZ.parse(day.config);
  return day.localDate === localDay(now, snapshot.timeZone);
}
