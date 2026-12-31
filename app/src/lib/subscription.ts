import type { Prisma } from "@prisma/client";

const DAY_MS = 24 * 60 * 60_000;
/** 剩余不超过这个天数时提醒续费。 */
export const RENEWAL_REMINDER_DAYS = 7;

type SubscriptionRow = {
  planId: string;
  planName: string;
  status: string;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
};
export interface Membership {
  state: "active" | "expired" | "cancelled";
  planId: string;
  planName: string;
  startsAt: string;
  endsAt: string;
  /** 不足一天按一天算，避免当天仍有效却显示 0 天。 */
  remainingDays: number;
  expiringSoon: boolean;
}

/**
 * 当前会员状态。以到期时间为准，不等定时任务改状态。
 * 周期重叠时取到期最晚的一条；退款取消的只在没有其他记录时显示。
 */
export function currentMembership(
  rows: readonly SubscriptionRow[],
  now = new Date()
): Membership | null {
  const latest = (items: readonly SubscriptionRow[]) =>
    [...items].sort(
      (left, right) =>
        right.currentPeriodEnd.getTime() - left.currentPeriodEnd.getTime()
    )[0];
  const row =
    latest(rows.filter(({ status }) => status !== "CANCELLED")) ?? latest(rows);
  if (!row) return null;
  const left = row.currentPeriodEnd.getTime() - now.getTime();
  const state =
    row.status === "CANCELLED"
      ? "cancelled"
      : left <= 0 || row.status === "EXPIRED"
        ? "expired"
        : "active";
  const remainingDays = state === "active" ? Math.ceil(left / DAY_MS) : 0;
  return {
    state,
    planId: row.planId,
    planName: row.planName,
    startsAt: row.currentPeriodStart.toISOString(),
    endsAt: row.currentPeriodEnd.toISOString(),
    remainingDays,
    expiringSoon: state === "active" && remainingDays <= RENEWAL_REMINDER_DAYS,
  };
}

/** 把已过期的会员改为到期。条件更新，重复执行结果相同。 */
export const expireSubscriptions = async (
  db: Prisma.TransactionClient,
  now = new Date()
) =>
  (
    await db.subscription.updateMany({
      where: { status: "ACTIVE", currentPeriodEnd: { lte: now } },
      data: { status: "EXPIRED" },
    })
  ).count;

/**
 * 退款时取消对应会员。新订单记有会员编号；历史订单没有，按同一用户、套餐和
 * 到期时间匹配，履约时两处写入的是同一个值。不唯一时不改，交给人工核对。
 */
export async function cancelOrderSubscription(
  tx: Prisma.TransactionClient,
  order: {
    id: string;
    userId: string;
    productId: string;
    subscriptionId: string | null;
    expiresAt: Date | null;
  },
  reason: string,
  now = new Date()
): Promise<"cancelled" | "manual"> {
  const matches = await tx.subscription.findMany({
    where: order.subscriptionId
      ? { id: order.subscriptionId, userId: order.userId }
      : {
          userId: order.userId,
          planId: order.productId,
          // 没有到期时间就无从匹配，用不可能命中的条件。
          currentPeriodEnd: order.expiresAt ?? { in: [] },
          status: { not: "CANCELLED" },
        },
    select: { id: true },
    take: 2,
  });
  if (matches.length !== 1) return "manual";
  await tx.subscription.updateMany({
    where: { id: matches[0].id, status: { not: "CANCELLED" } },
    data: { status: "CANCELLED", cancelledAt: now, cancelReason: reason },
  });
  return "cancelled";
}
