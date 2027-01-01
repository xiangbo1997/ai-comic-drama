"use client";
import { useRef, useState } from "react";
import type { ProductionBatches } from "@/lib/creation-conversation";
import { writingRequest } from "@/components/screenplay/writing-api";

const labels: Record<string, string> = {
  planning: "正在算价",
  waiting_script: "等待剧本",
  awaiting_confirmation: "待确认",
  stopping: "正在停止",
  stopped: "已停止",
  blocked: "制作受阻",
  failed: "未完成",
  completed: "已完成",
};

export function ProductionBatchesPanel({
  plan,
  blocked,
  reading,
  refresh,
}: {
  plan: ProductionBatches;
  blocked: boolean;
  reading: boolean;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sending = useRef(false);
  const { sourceId, total, credits, quote } = plan;
  async function confirm() {
    if (!quote || blocked || reading || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await writingRequest<{ started: number }>(
        "/api/creation-agent/production-batches",
        { sourceId, total, budget: credits, quote },
        "POST",
        AbortSignal.timeout(25000)
      );
      if (result?.started !== total) throw Error("未能核对开拍回执。");
      // 成功后保持禁用，直至会话读到新状态，旧报价按钮随之卸载。
    } catch (cause) {
      setError(
        cause instanceof Error && cause.name === "Error"
          ? cause.message
          : "未收到开拍回执。请先核对进度。"
      );
      sending.current = false;
      setBusy(false);
    } finally {
      refresh();
    }
  }
  return (
    <section
      aria-label="分批制作计划"
      className="space-y-2 rounded-xl border border-sky-800 bg-sky-950/30 p-3 text-sm leading-6"
    >
      <h3 className="font-semibold text-sky-100">{plan.title}</h3>
      <p>
        共 {total} 集，分 {plan.batches.length} 批制作，合计最多 {credits}{" "}
        积分。
      </p>
      {plan.batches.map((b) => (
        <a
          key={b.workspaceId}
          className="flex min-h-11 flex-wrap items-center justify-between gap-x-2 rounded-md bg-zinc-900 px-2 py-1 hover:bg-zinc-800"
          target="_blank"
          rel="noopener noreferrer"
          href={"/screenplays/" + encodeURIComponent(b.workspaceId) + "/series"}
        >
          <span className="text-sky-200 underline underline-offset-4">
            第 {b.first}–{b.last} 集的进度 ↗
          </span>
          <span>
            {b.status === "running"
              ? "制作中 · 已交付 " + b.completed + " 集"
              : (labels[b.status] ?? "请核对进度")}{" "}
            · {b.credits} 积分
          </span>
        </a>
      ))}
      {quote && (
        <p className="text-xs leading-5 text-zinc-300">
          按当前分镜生成素材、视频并逐集导出。
          {plan.missingProps > 0 &&
            `${plan.missingProps} 项道具缺少已审图，将按分镜描述生成。`}
        </p>
      )}
      {error && (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      )}
      {quote && (
        <button
          type="button"
          className="min-h-11 w-full rounded-md bg-sky-300 px-2 font-medium text-zinc-950 disabled:opacity-60"
          onClick={
            error
              ? () => {
                  setError("");
                  refresh();
                }
              : () => void confirm()
          }
          disabled={blocked || reading || busy}
          aria-busy={busy || reading}
        >
          {busy
            ? "正在确认分批制作…"
            : reading
              ? "正在核对各批进度…"
              : error
                ? "重新核对分批制作计划"
                : `确认制作全部 ${total} 集（最多 ${credits} 积分）`}
        </button>
      )}
      {!quote &&
        plan.batches.some((b) => b.status === "awaiting_confirmation") && (
          <p>请分别打开制作台，核对尚未启动的集数和费用。</p>
        )}
    </section>
  );
}
