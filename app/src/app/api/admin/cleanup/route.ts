/**
 * 数据生命周期清理端点（2026-07-05，a8 审计 P2-1/P2-2）
 *
 * POST /api/admin/cleanup
 *
 * 单节点部署无 cron，由外部定时器（系统 crontab / 云函数定时触发）周期性
 * 打此端点执行清理。做三件事：
 *   ① 删除 30 天前已终结（COMPLETED/FAILED）的 GenerationTask + WorkflowRun
 *      （保留制片人持久checkpoint与分镜应用凭证，随所属项目删除清理）
 *      ——两表每次生成/轮询/workflow 都写、从不删除，日活稍大即月增数十万行，
 *        拖慢 admin/metrics 的 groupBy 全表扫。
 *   ② 过期未支付订单（PENDING 且 createdAt 超 24h）置 EXPIRED
 *      ——订单无支付超时机制，PENDING 会永久堆积。
 *      同时把到期的会员置 EXPIRED。
 *   ③ 主动回收僵尸：updatedAt 超阈值仍 PROCESSING 的 GenerationTask + 关联
 *      Scene，以及 RUNNING 的 WorkflowRun，置 FAILED。此前僵尸回收全是「惰性」
 *      （只在有人轮询时触发），关页面的任务永久 PROCESSING → 分镜永久「生成中」
 *        假状态、无法重试。这里不依赖轮询主动扫。
 *   ④ 裁剪 GenerationAttempt（2026-09-08）：每分镜只保留最近 N 条非当前候选，
 *      多余行连同其 outputUrl 文件一起删——该表按 sceneId 关联时随 Scene 永存，
 *      是增长最快的表，也是第三条存储孤儿路径。
 *
 * 鉴权：管理员 session（User.role）或 x-cron-secret 头匹配 CRON_SECRET
 * （供无 session 的定时器使用）。两者都不满足返回 404 伪装。
 */

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { resolveAdmin, type AdminUser } from "@/lib/admin";
import { writeAuditLog, requestIp } from "@/lib/admin-audit";
import { expireSubscriptions } from "@/lib/subscription";
import { createLogger } from "@/lib/logger";
import { MODEL_CALL_RETENTION_MS } from "@/services/ai/model-call";
import { recycleStaleGenerationTask } from "@/services/generation/jobs/recycle";
import { pruneSceneAttempts } from "@/lib/cleanup/attempt-retention";

const log = createLogger("api:admin:cleanup");

/**
 * 常量时间比较 CRON_SECRET，防时序侧信道逐字节爆破。
 * timingSafeEqual 要求两 Buffer 等长；长度不一致直接判否（长度本身不是秘密）。
 */
function secretMatches(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided, "utf-8");
  const expectedBuf = Buffer.from(expected, "utf-8");
  if (providedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

// 普通终结任务保留期：制片人checkpoint/幂等凭证不是可过期的生成日志。
const TASK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
// 未支付订单过期期：下单 24h 未支付视为放弃
const ORDER_EXPIRE_MS = 24 * 60 * 60 * 1000;
// 僵尸阈值：15 分钟无更新仍 PROCESSING/RUNNING 视为已死（同轮询端点阈值）
const ZOMBIE_MS = 15 * 60 * 1000;

/**
 * 双通道鉴权：cron 密钥（无 session 的定时器）或管理员 session。
 *
 * 返回 null 表示拒绝；返回 `{ admin }` 时 admin 可能为 null——那是 cron 通道，
 * 没有操作者身份，故不写审计日志（写了 actorId 也没得填）。
 */
async function authorize(
  request: NextRequest
): Promise<{ admin: AdminUser | null } | null> {
  const secret = process.env.CRON_SECRET;
  const provided = request.headers.get("x-cron-secret");
  if (secret && provided && secretMatches(provided, secret)) {
    return { admin: null };
  }
  const admin = await resolveAdmin(await auth());
  return admin ? { admin } : null;
}

export async function POST(request: NextRequest) {
  const authorized = await authorize(request);
  if (!authorized) {
    return new NextResponse(null, { status: 404 });
  }

  try {
    const now = Date.now();
    const taskCutoff = new Date(now - TASK_RETENTION_MS);
    const orderCutoff = new Date(now - ORDER_EXPIRE_MS);
    const zombieCutoff = new Date(now - ZOMBIE_MS);

    // ① 删终结的老 task / workflow
    const [deletedTasks, deletedWorkflows] = await prisma.$transaction([
      // JSON path缺省是SQL NULL，不能直接NOT比较而漏清普通旧任务。
      // 凭证必须与持久流程同寿命，否则响应丢失的晚重试会再次重建分镜。
      prisma.$executeRaw`DELETE FROM "GenerationTask"
        WHERE status IN ('COMPLETED', 'FAILED') AND "updatedAt" < ${taskCutoff}
          AND COALESCE(input->>'kind', '') NOT IN (${"producer_checkpoint"}, ${"producer_scene_apply"}, ${"assistant_execution_run"})
          AND NULLIF(input->>'executionRunId', '') IS NULL`,
      prisma.workflowRun.deleteMany({
        where: {
          status: { in: ["COMPLETED", "FAILED"] },
          updatedAt: { lt: taskCutoff },
        },
      }),
    ]);

    // 模型调用记录只供排查，到期删除。失败不影响其余清理。
    const deletedModelCalls = await prisma.modelCall
      .deleteMany({
        where: { createdAt: { lt: new Date(now - MODEL_CALL_RETENTION_MS) } },
      })
      .catch((err: unknown) => {
        log.error("Model call pruning failed:", err);
        return null;
      });

    // ② 过期未支付订单置 EXPIRED
    const expiredOrders = await prisma.order.updateMany({
      where: { status: "PENDING", createdAt: { lt: orderCutoff } },
      data: { status: "EXPIRED" },
    });

    // 到期的会员改状态；页面读取本来就以到期时间为准，这里让后台统计一致
    const expiredSubscriptions = await expireSubscriptions(prisma);

    // ③ 主动回收僵尸：GenerationTask + 关联 Scene 三态 + WorkflowRun
    const zombieCandidates = await prisma.generationTask.findMany({
      where: { status: "PROCESSING", updatedAt: { lt: zombieCutoff } },
      select: {
        id: true,
        type: true,
        sceneId: true,
        input: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    // 自主执行job的未知结果只能由所属run核对，不能降为可重复派单的普通失败。
    const zombieTasks = zombieCandidates.filter(
      (task) =>
        !(task.input as { executionRunId?: unknown } | null)?.executionRunId
    );
    let recycledZombieTasks = 0;
    for (const task of zombieTasks) {
      if (
        await recycleStaleGenerationTask(task, "任务超时未完成（定时清理回收）")
      )
        recycledZombieTasks++;
    }

    const zombieWorkflows = await prisma.workflowRun.updateMany({
      where: { status: "RUNNING", updatedAt: { lt: zombieCutoff } },
      data: { status: "FAILED", error: "任务超时未完成（定时清理回收）" },
    });

    // ④ 裁剪多余候选：失败不拖垮前三步，只记日志
    const pruned = await pruneSceneAttempts().catch((err: unknown) => {
      log.error("Attempt pruning failed:", err);
      return null;
    });

    const summary = {
      deletedTasks,
      deletedWorkflows: deletedWorkflows.count,
      deletedModelCalls: deletedModelCalls?.count ?? 0,
      expiredOrders: expiredOrders.count,
      expiredSubscriptions,
      recycledZombieTasks,
      recycledZombieWorkflows: zombieWorkflows.count,
      prunedAttempts: pruned?.deletedAttempts ?? 0,
      prunedAttemptFiles: pruned?.deletedFiles ?? 0,
    };
    log.info("Cleanup completed", summary);

    // 人工触发才记审计（cron 通道无操作者身份）
    if (authorized.admin) {
      await writeAuditLog(prisma, {
        actorId: authorized.admin.id,
        action: "ops.cleanup",
        targetType: "ops",
        after: summary,
        note: "手动触发数据清理",
        ip: requestIp(request),
      });
    }

    return NextResponse.json({ ok: true, ...summary });
  } catch (error) {
    log.error("Cleanup failed:", error);
    return NextResponse.json({ error: "清理失败" }, { status: 500 });
  }
}
