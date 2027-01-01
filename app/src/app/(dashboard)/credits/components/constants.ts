import { formatApiError } from "@/lib/error-copy";

export interface PaymentMethod {
  id: string;
  name: string;
  icon: string;
}

export interface PaymentInfo {
  methods: PaymentMethod[];
  packages: Array<{
    id: string;
    name: string;
    price: number;
    credits: number;
  }>;
  plans: Array<{
    id: string;
    name: string;
    price: number;
    credits: number;
    period: string;
  }>;
}

export interface Prices {
  pricing: Record<string, number>;
  credits: Record<string, number>;
}

export async function fetchPrices(): Promise<Prices> {
  const res = await fetch("/api/config/pricing");
  if (!res.ok) throw new Error("读取单价失败");
  return res.json();
}

export async function fetchCredits() {
  const res = await fetch("/api/user/credits");
  if (!res.ok) throw new Error("Failed to fetch credits");
  return res.json();
}

export async function fetchCheckinStatus() {
  const res = await fetch("/api/user/checkin");
  if (!res.ok) throw new Error("Failed to fetch checkin status");
  return res.json();
}

export async function fetchInviteInfo() {
  const res = await fetch("/api/user/invite");
  if (!res.ok) throw new Error("Failed to fetch invite info");
  return res.json();
}

export async function doCheckin() {
  const res = await fetch("/api/user/checkin", { method: "POST" });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(formatApiError(data, "签到失败，请稍后重试"));
  }
  return res.json();
}

export interface CreditTransactionItem {
  id: string;
  delta: number;
  balanceAfter: number;
  type: string;
  note: string | null;
  createdAt: string;
}

/** 积分流水类型 → 中文标签（与 lib/credits.ts 的 ChargeType/GrantType 对齐） */
export const TX_TYPE_LABELS: Record<string, string> = {
  GENERATE_IMAGE: "图片生成",
  GENERATE_VIDEO: "视频生成",
  GENERATE_TTS: "语音合成",
  GENERATE_REFERENCE: "素材图片",
  GENERATE_SCRIPT: "文字整理",
  PAYMENT: "充值",
  SUBSCRIPTION: "会员订阅",
  REFUND: "失败退款",
  CHECKIN: "每日签到",
  INVITE: "邀请奖励",
  ADMIN_GRANT: "管理员发放",
  ADMIN_DEDUCT: "管理员扣减",
};

export async function fetchCreditTransactions(cursor: string | null): Promise<{
  transactions: CreditTransactionItem[];
  nextCursor: string | null;
}> {
  const res = await fetch(
    `/api/user/credit-transactions${cursor ? `?cursor=${cursor}` : ""}`
  );
  if (!res.ok) throw new Error("获取积分明细失败");
  return res.json();
}

/** 订单状态 → 中文文案（覆盖 OrderStatus enum 全部取值） */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: "待支付",
  PAID: "已支付",
  CANCELLED: "已取消",
  REFUNDED: "已退款",
  EXPIRED: "已过期",
};

/** 支付方式 → 中文文案 */
export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  WECHAT: "微信支付",
  ALIPAY: "支付宝",
  STRIPE: "Stripe",
};

/** 最近订单项（与 /api/orders 返回字段对齐；amount 为字符串化 Decimal） */
export interface OrderItem {
  id: string;
  orderNo: string;
  type: string;
  productName: string;
  amount: string;
  credits: number;
  status: string;
  paymentMethod: string | null;
  paidAt: string | null;
  createdAt: string;
}

export async function fetchRecentOrders(): Promise<{ orders: OrderItem[] }> {
  const res = await fetch("/api/orders");
  if (!res.ok) throw new Error("获取订单列表失败");
  return res.json();
}

export async function fetchPaymentMethods(): Promise<PaymentInfo> {
  const res = await fetch("/api/payment/create");
  if (!res.ok) throw new Error("Failed to fetch payment methods");
  return res.json();
}

export async function createPayment(params: {
  type: "credits" | "subscription";
  productId: string;
  paymentMethod: string;
}) {
  const res = await fetch("/api/payment/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(formatApiError(data, "创建订单失败，请重试"));
  }
  return res.json();
}

export async function checkOrderStatus(orderNo: string) {
  const res = await fetch(`/api/payment/order/${orderNo}`);
  if (!res.ok) throw new Error("Failed to check order");
  return res.json();
}

/** 购买/订阅商品的统一形态（弹窗与 handlePurchase 共享） */
export interface SelectedProduct {
  type: "credits" | "subscription";
  id: string;
  name: string;
  price: number;
  credits: number;
}

/** 创建订单成功后的支付结果（二维码 / 跳转链接） */
export interface PaymentResult {
  orderNo: string;
  qrCode?: string;
  paymentUrl?: string;
}
