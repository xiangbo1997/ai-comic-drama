"use client";

/** 账单核对页：每次外部调用一行，对照平台积分和供应商账单。规则见 docs/modules/09。 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { adminFetch } from "@/lib/admin-client";
import {
  BILLING_ISSUE_LABEL,
  BILLING_KIND_LABEL,
  BILLING_STATUS_LABEL,
  CREDIT_STATE_LABEL,
  PROVIDER_BILL_LABEL,
  PROVIDER_BILLS,
  UNKNOWN_REVIEW_HOURS,
  type BillingAction,
  type BillingEntry,
  type BillingReport,
  type ProviderBill,
} from "@/lib/billing";

import { AdminPageHeader } from "../components/AdminPageHeader";
import { formatDateTime } from "../orders/types";

const VIEWS = [
  ["attention", "待核对"],
  ["unknown", "全部结果不明"],
  ["all", "全部记录"],
] as const;
type View = (typeof VIEWS)[number][0];
const field =
  "border-border bg-input text-foreground w-full rounded-lg border px-3 py-2 text-sm";
const key = (entry: BillingEntry) => `${entry.kind}:${entry.executionId}`;

export default function AdminBillingPage() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>("attention");
  const [draft, setDraft] = useState("");
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [reviewing, setReviewing] = useState<BillingEntry>();
  const [notice, setNotice] = useState("");

  const report = useQuery({
    queryKey: ["admin-billing", view, q, offset],
    queryFn: () =>
      adminFetch<BillingReport>(
        `/api/admin/billing?${new URLSearchParams({ view, q, offset: String(offset) })}`
      ),
  });
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-billing"] }),
      queryClient.invalidateQueries({ queryKey: ["admin-billing-count"] }),
    ]);
  const act = useMutation({
    mutationFn: (action: BillingAction) =>
      adminFetch<BillingEntry>("/api/admin/billing", {
        method: "POST",
        body: JSON.stringify(action),
      }),
    onSuccess: async (_, action) => {
      setReviewing(undefined);
      setNotice(
        action.action === "requery"
          ? "已重新查询供应商的原任务，没有重新下单。结果出来后会自动更新。"
          : action.action === "record"
            ? "已登记供应商账单。"
            : action.credits === "REFUND"
              ? "已核对为没有生成，积分已退还。"
              : "已核对为没有生成，积分不退还。"
      );
      await refresh();
    },
  });
  const change = (next: { view?: View; q?: string }) => {
    if (next.view) setView(next.view);
    if (next.q !== undefined) setQ(next.q);
    setOffset(0);
    setNotice("");
  };
  const items = report.data?.items ?? [];
  const mismatches = report.data?.balanceMismatches ?? [];

  return (
    <div>
      <AdminPageHeader
        title="账单核对"
        description={`对照平台积分和供应商账单。结果不明超过 ${UNKNOWN_REVIEW_HOURS} 小时会出现在待核对里，核对前不会自动重新下单。`}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {VIEWS.map(([value, label]) => (
          <Button
            key={value}
            size="sm"
            variant={view === value ? "default" : "outline"}
            aria-pressed={view === value}
            onClick={() => change({ view: value })}
          >
            {label}
          </Button>
        ))}
        <form
          className="flex w-full gap-2 sm:w-96"
          onSubmit={(event) => {
            event.preventDefault();
            change({ q: draft.trim() });
          }}
        >
          <input
            className={field}
            aria-label="搜索账单"
            placeholder="邮箱、操作编号、供应商任务编号"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button size="sm" type="submit" variant="outline">
            查询
          </Button>
        </form>
      </div>
      {notice && (
        <p role="status" className="mb-4 text-sm">
          {notice}
        </p>
      )}
      {act.isError && !reviewing && (
        <p role="alert" className="text-destructive mb-4 text-sm">
          {act.error.message}
        </p>
      )}
      {mismatches.length > 0 && (
        <section
          role="alert"
          className="border-destructive/40 mb-4 rounded-lg border p-3 text-sm"
        >
          <h2 className="font-medium">这些用户的余额和流水对不上</h2>
          <ul className="mt-2 space-y-1">
            {mismatches.map((item) => (
              <li key={item.userId}>
                <Link
                  className="text-primary hover:underline"
                  href={`/admin/credits?userId=${item.userId}`}
                >
                  {item.email}
                </Link>
                ：余额 {item.credits}，最近流水记录 {item.balanceAfter}
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.isPending ? (
        <p className="text-muted-foreground text-sm">正在读取账单…</p>
      ) : report.isError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p className="text-destructive">{report.error.message}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void report.refetch()}
          >
            重新读取
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-muted-foreground border-border rounded-lg border p-6 text-center text-sm">
          {view === "attention" && !q
            ? "没有需要核对的账单。"
            : "没有符合条件的记录。"}
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((entry) => (
            <li
              key={key(entry)}
              className="border-border space-y-3 rounded-lg border p-4 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {BILLING_KIND_LABEL[entry.kind]}
                  {entry.model && ` · ${entry.model}`} ·{" "}
                  {BILLING_STATUS_LABEL[entry.status]}
                </p>
                <span className="text-muted-foreground text-xs">
                  {formatDateTime(entry.updatedAt)}
                </span>
              </div>
              {entry.issue && (
                <p className="text-destructive">
                  {BILLING_ISSUE_LABEL[entry.issue]}
                </p>
              )}
              <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                <Item label="用户">
                  <Link
                    className="text-primary hover:underline"
                    href={`/admin/users/${entry.userId}`}
                  >
                    {entry.userEmail}
                  </Link>
                </Item>
                <Item label="平台积分">
                  {entry.cost} · {CREDIT_STATE_LABEL[entry.creditState]}
                </Item>
                <Item label="供应商账单">
                  {PROVIDER_BILL_LABEL[entry.providerBill]}
                  {entry.providerCost && ` · ${entry.providerCost}`}
                </Item>
                <Item label="供应商任务编号">
                  {entry.providerOperationId ?? "没有返回"}
                </Item>
              </dl>
              {entry.note && (
                <p className="text-muted-foreground">核对说明：{entry.note}</p>
              )}
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">对账编号</summary>
                <dl className="mt-2 space-y-1">
                  <Item label="操作编号">{entry.operationId ?? "无"}</Item>
                  <Item label="执行编号">{entry.executionId}</Item>
                  <Item label="扣费流水">
                    {entry.creditTransactionId ?? "无"}
                  </Item>
                  <Item label="退还流水">
                    {entry.refundTransactionId ?? "无"}
                  </Item>
                </dl>
              </details>
              <div className="flex flex-wrap gap-2">
                {entry.kind === "video" && entry.canRequery && (
                  <Button
                    size="sm"
                    disabled={act.isPending}
                    onClick={() =>
                      act.mutate({
                        action: "requery",
                        kind: "video",
                        executionId: entry.executionId,
                      })
                    }
                  >
                    查询原任务
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={act.isPending || entry.status === "RUNNING"}
                  onClick={() => {
                    act.reset();
                    setNotice("");
                    setReviewing(entry);
                  }}
                >
                  {canClose(entry) ? "核对结果" : "登记供应商账单"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {(offset > 0 || report.data?.nextOffset != null) && (
        <div className="mt-4 flex justify-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={offset === 0 || report.isFetching}
            onClick={() => setOffset(Math.max(0, offset - 50))}
          >
            上一页
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={report.data?.nextOffset == null || report.isFetching}
            onClick={() => setOffset(report.data?.nextOffset ?? 0)}
          >
            下一页
          </Button>
        </div>
      )}
      {reviewing && (
        <ReviewDialog
          key={key(reviewing)}
          entry={reviewing}
          pending={act.isPending}
          error={act.error?.message}
          onClose={() => setReviewing(undefined)}
          onSubmit={(action) => act.mutate(action)}
        />
      )}
    </div>
  );
}

/** 结果不明的可以核对；失败后没退成的可以补退。 */
const canClose = (entry: BillingEntry) =>
  entry.status === "UNKNOWN" || entry.creditState === "REFUND_DUE";

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="text-muted-foreground shrink-0">{label}</dt>
      <dd className="min-w-0 break-all">{children}</dd>
    </div>
  );
}

function ReviewDialog({
  entry,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  entry: BillingEntry;
  pending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (action: BillingAction) => void;
}) {
  const closing = canClose(entry);
  const retryRefund = closing && entry.status !== "UNKNOWN";
  const [bill, setBill] = useState<ProviderBill>(entry.providerBill);
  const [cost, setCost] = useState(entry.providerCost ?? "");
  const [credits, setCredits] = useState<"REFUND" | "KEEP">("REFUND");
  const [note, setNote] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{closing ? "核对结果" : "登记供应商账单"}</DialogTitle>
          <DialogDescription>
            {closing
              ? "先在供应商后台确认这次任务没有生成成片。提交后任务标为失败，作者可以重新生成。供应商那边已经有成片时不要提交，改用“查询原任务”。"
              : "只登记供应商那边的账单，不改动积分和任务结果。"}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const shared = {
              kind: entry.kind,
              executionId: entry.executionId,
              providerBill: bill,
              providerCost: cost.trim() || undefined,
              note: note.trim(),
            };
            onSubmit(
              closing
                ? { action: "close", credits, ...shared }
                : { action: "record", ...shared }
            );
          }}
        >
          <label className="block space-y-1 text-sm">
            <span>供应商账单</span>
            <select
              className={field}
              value={bill}
              onChange={(event) => setBill(event.target.value as ProviderBill)}
            >
              {PROVIDER_BILLS.map((value) => (
                <option key={value} value={value}>
                  {PROVIDER_BILL_LABEL[value]}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-sm">
            <span>供应商金额（可选）</span>
            <input
              className={field}
              maxLength={40}
              placeholder="例如 0.35 美元"
              value={cost}
              onChange={(event) => setCost(event.target.value)}
            />
          </label>
          {closing && !retryRefund && (
            <fieldset className="space-y-2 text-sm">
              <legend>平台积分（{entry.cost}）</legend>
              {(
                [
                  ["REFUND", "退回给用户（没有成片时的默认做法）"],
                  ["KEEP", "不退回"],
                ] as const
              ).map(([value, label]) => (
                <label key={value} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="credits"
                    checked={credits === value}
                    onChange={() => setCredits(value)}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          )}
          <label className="block space-y-1 text-sm">
            <span>理由</span>
            <textarea
              className={field}
              required
              rows={3}
              maxLength={500}
              placeholder="写明在供应商后台看到了什么"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={onClose}
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={pending || !note.trim()}
              aria-busy={pending}
            >
              {pending
                ? "正在提交…"
                : retryRefund
                  ? "补退积分"
                  : closing
                    ? "确认没有生成"
                    : "保存登记"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
