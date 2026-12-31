import { z } from "zod";

/** 积分与供应商账单对账的共用定义，前后端都引用。规则见 docs/modules/09。 */

export const BILLING_KINDS = ["video", "voice", "asset"] as const;
export type BillingKind = (typeof BILLING_KINDS)[number];
export const BILLING_KIND_LABEL: Record<BillingKind, string> = {
  video: "画板视频",
  voice: "画板配音",
  asset: "资产生图",
};

/** 结果不明超过这个时间转人工核对。 */
export const UNKNOWN_REVIEW_HOURS = 2;
/** 失败后积分通常在几秒内退还，超过这个时间算异常。 */
export const REFUND_GRACE_MINUTES = 10;

export type BillingStatus = "RUNNING" | "UNKNOWN" | "COMPLETED" | "FAILED";
export const BILLING_STATUS_LABEL: Record<BillingStatus, string> = {
  RUNNING: "执行中",
  UNKNOWN: "结果不明",
  COMPLETED: "已完成",
  FAILED: "已失败",
};

export type CreditState =
  | "NONE"
  | "HELD"
  | "SETTLED"
  | "REFUND_DUE"
  | "REFUNDED";
export const CREDIT_STATE_LABEL: Record<CreditState, string> = {
  NONE: "未扣费",
  HELD: "预留中",
  SETTLED: "已结算",
  REFUND_DUE: "待退还",
  REFUNDED: "已退还",
};

export const PROVIDER_BILLS = [
  "UNVERIFIED",
  "NOT_CHARGED",
  "CHARGED",
  "REFUNDED",
] as const;
export type ProviderBill = (typeof PROVIDER_BILLS)[number];
export const PROVIDER_BILL_LABEL: Record<ProviderBill, string> = {
  UNVERIFIED: "未核对",
  NOT_CHARGED: "未扣费",
  CHARGED: "已扣费",
  REFUNDED: "已退款",
};

export type BillingIssue =
  | "UNKNOWN_OVERDUE"
  | "MISSING_REFUND"
  | "MISSING_CHARGE"
  | "REFUNDED_OUTPUT";
export const BILLING_ISSUE_LABEL: Record<BillingIssue, string> = {
  UNKNOWN_OVERDUE: `结果不明超过 ${UNKNOWN_REVIEW_HOURS} 小时`,
  MISSING_REFUND: "失败后没有退还积分",
  MISSING_CHARGE: "已完成但没有扣费流水",
  REFUNDED_OUTPUT: "已完成却退还了积分",
};

export interface BillingFacts {
  status: BillingStatus;
  cost: number;
  charged: boolean;
  refunded: boolean;
  /** 管理员决定不退 */
  keptByReview: boolean;
  /** 最近一次状态变化 */
  updatedAt: Date;
}

export function creditState(facts: BillingFacts): CreditState {
  if (!facts.charged) return "NONE";
  if (facts.refunded) return "REFUNDED";
  if (facts.status === "RUNNING" || facts.status === "UNKNOWN") return "HELD";
  if (facts.status === "FAILED" && !facts.keptByReview) return "REFUND_DUE";
  return "SETTLED";
}

export function billingIssue(
  facts: BillingFacts,
  now = new Date()
): BillingIssue | null {
  const minutes = (now.getTime() - facts.updatedAt.getTime()) / 60_000;
  if (facts.status === "UNKNOWN")
    return minutes >= UNKNOWN_REVIEW_HOURS * 60 ? "UNKNOWN_OVERDUE" : null;
  if (facts.status === "COMPLETED") {
    if (facts.refunded) return "REFUNDED_OUTPUT";
    return !facts.charged && facts.cost > 0 ? "MISSING_CHARGE" : null;
  }
  return creditState(facts) === "REFUND_DUE" && minutes >= REFUND_GRACE_MINUTES
    ? "MISSING_REFUND"
    : null;
}

/** 给作者看的说明，告诉他现在归谁处理、积分怎样。 */
export function unknownResultNotice(updatedAt: Date, now = new Date()): string {
  const overdue =
    now.getTime() - updatedAt.getTime() >= UNKNOWN_REVIEW_HOURS * 3_600_000;
  return overdue
    ? "已转人工核对。确认没有生成后会退回积分，之后可以重新生成。"
    : `积分先保留，没有重复扣费。${UNKNOWN_REVIEW_HOURS} 小时内仍查不到结果会转人工核对。`;
}

export const billingActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("requery"),
    kind: z.literal("video"),
    executionId: z.string().min(1).max(200),
  }),
  z.object({
    action: z.literal("record"),
    kind: z.enum(BILLING_KINDS),
    executionId: z.string().min(1).max(200),
    providerBill: z.enum(PROVIDER_BILLS),
    providerCost: z.string().trim().max(40).optional(),
    note: z.string().trim().min(1, "请填写理由").max(500, "理由最长 500 字"),
  }),
  z.object({
    action: z.literal("close"),
    kind: z.enum(BILLING_KINDS),
    executionId: z.string().min(1).max(200),
    providerBill: z.enum(PROVIDER_BILLS),
    providerCost: z.string().trim().max(40).optional(),
    credits: z.enum(["REFUND", "KEEP"]),
    note: z.string().trim().min(1, "请填写理由").max(500, "理由最长 500 字"),
  }),
]);
export type BillingAction = z.infer<typeof billingActionSchema>;

export interface BillingEntry {
  kind: BillingKind;
  executionId: string;
  userId: string;
  userEmail: string;
  projectId: string | null;
  operationId: string | null;
  providerOperationId: string | null;
  model: string | null;
  status: BillingStatus;
  cost: number;
  creditTransactionId: string | null;
  refundTransactionId: string | null;
  creditState: CreditState;
  providerBill: ProviderBill;
  providerCost: string | null;
  note: string | null;
  issue: BillingIssue | null;
  canRequery: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BillingReport {
  items: BillingEntry[];
  nextOffset: number | null;
  /** 余额与最近流水对不上的用户 */
  balanceMismatches: Array<{
    userId: string;
    email: string;
    credits: number;
    balanceAfter: number;
  }>;
}
