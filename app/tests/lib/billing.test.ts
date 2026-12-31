import { describe, expect, it } from "vitest";
import {
  billingActionSchema,
  billingIssue,
  creditState,
  unknownResultNotice,
  type BillingFacts,
} from "@/lib/billing";

const now = new Date("2026-12-31T12:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const facts = (patch: Partial<BillingFacts>): BillingFacts => ({
  status: "COMPLETED",
  cost: 10,
  charged: true,
  refunded: false,
  keptByReview: false,
  updatedAt: ago(0),
  ...patch,
});

describe("账单对账", () => {
  it("结果不明先预留积分，满两小时才转人工", () => {
    const unknown = facts({ status: "UNKNOWN", updatedAt: ago(119) });
    expect(creditState(unknown)).toBe("HELD");
    expect(billingIssue(unknown, now)).toBeNull();
    expect(billingIssue({ ...unknown, updatedAt: ago(120) }, now)).toBe(
      "UNKNOWN_OVERDUE"
    );
    expect(unknownResultNotice(ago(119), now)).toContain("积分先保留");
    expect(unknownResultNotice(ago(120), now)).toContain("已转人工核对");
  });

  it("失败后没有退还、管理员决定不退、已退还三种情况分开", () => {
    const failed = facts({ status: "FAILED", updatedAt: ago(11) });
    expect(creditState(failed)).toBe("REFUND_DUE");
    expect(billingIssue(failed, now)).toBe("MISSING_REFUND");
    expect(billingIssue({ ...failed, updatedAt: ago(9) }, now)).toBeNull();
    expect(billingIssue({ ...failed, keptByReview: true }, now)).toBeNull();
    expect(billingIssue({ ...failed, refunded: true }, now)).toBeNull();
  });

  it("已完成却没扣费，或又退了积分，都列为差异；免费操作不算", () => {
    expect(billingIssue(facts({ charged: false }), now)).toBe("MISSING_CHARGE");
    expect(billingIssue(facts({ charged: false, cost: 0 }), now)).toBeNull();
    expect(billingIssue(facts({ refunded: true }), now)).toBe(
      "REFUNDED_OUTPUT"
    );
  });

  it("核对必须写理由，只有视频能查询原任务", () => {
    const close = {
      action: "close",
      kind: "voice",
      executionId: "job",
      providerBill: "CHARGED",
      credits: "REFUND",
    };
    expect(billingActionSchema.safeParse(close).success).toBe(false);
    expect(
      billingActionSchema.safeParse({ ...close, note: "后台没有这单" }).success
    ).toBe(true);
    expect(
      billingActionSchema.safeParse({
        action: "requery",
        kind: "voice",
        executionId: "job",
      }).success
    ).toBe(false);
  });
});
