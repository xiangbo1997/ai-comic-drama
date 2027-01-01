import { Check, Coins, Gift, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface CheckinStatus {
  streak?: number;
  monthlyCheckins?: string[];
  checkedInToday?: boolean;
  creditsPerCheckin?: number;
}

interface BalanceCardProps {
  credits: number | undefined;
  isLoading: boolean;
  isError: boolean;
  checkin: CheckinStatus | undefined;
  checkingIn: boolean;
  onCheckin: () => void;
  canBuy: boolean;
}

/** 剩余积分和两个最常用的操作：充值、签到。 */
export function BalanceCard({
  credits,
  isLoading,
  isError,
  checkin,
  checkingIn,
  onCheckin,
  canBuy,
}: BalanceCardProps) {
  const done = checkin?.checkedInToday;
  const days = checkin?.monthlyCheckins?.length ?? 0;
  return (
    <section
      aria-label="剩余积分"
      className="bg-card flex flex-col gap-4 rounded-xl p-5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <p className="text-muted-foreground text-sm">剩余积分</p>
        <div className="mt-1 flex items-center gap-2">
          <Coins size={26} className="text-primary" aria-hidden />
          {isLoading ? (
            <Loader2
              size={28}
              className="animate-spin"
              aria-label="正在读取余额"
            />
          ) : (
            // 读取失败不能显示 0，会让人以为积分被清空
            <span className="text-3xl font-bold tabular-nums">
              {isError ? "暂时读不到" : (credits ?? 0)}
            </span>
          )}
        </div>
        {days > 0 && (
          <p className="text-muted-foreground mt-2 text-sm">
            {(checkin?.streak ?? 0) > 1 && `已连续签到 ${checkin?.streak} 天，`}
            本月签到 {days} 天
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-11 flex-1 sm:flex-none"
          disabled={!checkin || done || checkingIn}
          onClick={onCheckin}
        >
          {checkingIn ? (
            <Loader2 className="animate-spin" />
          ) : done ? (
            <Check />
          ) : (
            <Gift />
          )}
          {done
            ? "今天已签到"
            : checkin?.creditsPerCheckin === undefined
              ? "签到"
              : `签到领 ${checkin.creditsPerCheckin} 积分`}
        </Button>
        {canBuy && (
          <Button asChild className="h-11 flex-1 px-6 sm:flex-none">
            <a href="#buy">充值</a>
          </Button>
        )}
      </div>
    </section>
  );
}
