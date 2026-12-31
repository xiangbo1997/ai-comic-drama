import { expect, it } from "vitest";
import { currentMembership } from "@/lib/subscription";

const now = new Date("2026-12-31T12:00:00Z");
const row = (days: number, status = "ACTIVE") => ({
  planId: "monthly",
  planName: "月度会员",
  status,
  currentPeriodStart: new Date("2026-12-01T00:00:00Z"),
  currentPeriodEnd: new Date(now.getTime() + days * 86_400_000),
});

it.each([
  [8, "active", 8, false],
  [7, "active", 7, true],
  [0.1, "active", 1, true],
  [0, "expired", 0, false],
  [-3, "expired", 0, false],
] as const)("剩余 %s 天显示为 %s", (days, state, remainingDays, expiringSoon) =>
  expect(currentMembership([row(days)], now)).toMatchObject({
    state,
    remainingDays,
    expiringSoon,
  })
);

it("周期重叠取到期最晚的一条，退款取消的不挡住有效会员", () => {
  expect(currentMembership([], now)).toBeNull();
  expect(currentMembership([row(3), row(20)], now)?.remainingDays).toBe(20);
  expect(currentMembership([row(300, "CANCELLED"), row(5)], now)).toMatchObject(
    { state: "active", remainingDays: 5 }
  );
  expect(currentMembership([row(300, "CANCELLED")], now)?.state).toBe(
    "cancelled"
  );
});
