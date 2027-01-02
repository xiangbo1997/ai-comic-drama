"use client";

import { useQuery } from "@tanstack/react-query";
import { BadgeCheck } from "lucide-react";
import type { Membership } from "@/lib/subscription";
import { Button } from "@/components/ui/button";

const stateLabels = {
  active: "有效",
  expired: "已到期",
  cancelled: "已取消",
};

/** canRenew：没有可用的支付方式时不给续费按钮，点了也没有地方付款。 */
export function MembershipCard({ canRenew = true }: { canRenew?: boolean }) {
  const query = useQuery({
    queryKey: ["membership"],
    queryFn: async () => {
      const response = await fetch("/api/user/subscription");
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "暂时无法读取会员状态");
      return body as { membership: Membership | null };
    },
  });
  const membership = query.data?.membership;
  // 从未购买过会员时不占位置，下方已有购买入口。
  if (query.isPending || (query.isSuccess && !membership)) return null;
  return (
    <section
      aria-label="会员状态"
      className="bg-card flex flex-wrap items-center justify-between gap-4 rounded-xl p-5"
    >
      <div className="flex min-w-0 items-start gap-3">
        <BadgeCheck size={24} className="text-primary shrink-0" />
        {!membership ? (
          <p role="alert">{query.error?.message}</p>
        ) : (
          <div>
            <h2 className="text-lg font-semibold">
              {membership.planName} · {stateLabels[membership.state]}
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">
              {membership.state === "cancelled"
                ? "对应订单已退款，会员已取消。"
                : `${membership.state === "active" ? "有效期至" : "到期时间"} ${new Date(membership.endsAt).toLocaleString("zh-CN", { dateStyle: "long", timeStyle: "short" })}`}
              {membership.state === "active" &&
                ` · 剩余 ${membership.remainingDays} 天`}
            </p>
            {membership.expiringSoon && (
              <p className="mt-1 text-sm">会员即将到期，不会自动续费。</p>
            )}
            {membership.state === "expired" && (
              <p className="text-muted-foreground mt-1 text-sm">
                已发放的积分仍可继续使用。
              </p>
            )}
          </div>
        )}
      </div>
      {!membership ? (
        <Button
          type="button"
          variant="outline"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? "正在读取…" : "重新读取"}
        </Button>
      ) : (
        canRenew &&
        (membership.state !== "active" || membership.expiringSoon) && (
          <Button
            type="button"
            onClick={() =>
              document
                .getElementById("membership-plans")
                ?.scrollIntoView({ behavior: "smooth" })
            }
          >
            {membership.state === "active" ? "续费会员" : "重新购买"}
          </Button>
        )
      )}
    </section>
  );
}
