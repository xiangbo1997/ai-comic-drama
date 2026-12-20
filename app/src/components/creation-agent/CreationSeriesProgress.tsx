"use client";

import { Film, Loader2 } from "lucide-react";
import type { CreationReceipt } from "@/lib/creation-conversation";

const states: Record<string, string> = {
  waiting_script: "等待剧本与分镜",
  planning: "正在核对全剧制作计划",
  awaiting_confirmation: "等待确认全剧制作",
  running: "正在制作全剧成片",
  stopping: "正在停止全剧制作",
  stopped: "已停止全剧制作",
  blocked: "全剧制作受阻",
  failed: "全剧制作失败",
  completed: "全剧成片已完成",
};

type Props = {
  receipt: CreationReceipt;
  activeMessage: string;
  stale: boolean;
  refreshing: boolean;
  refresh: () => void;
  send: (message: string) => void;
};

export function CreationSeriesProgress({
  receipt,
  activeMessage,
  stale,
  refreshing,
  refresh,
  send,
}: Props) {
  const { series, pending } = receipt;
  if (!series) return null;
  const { status, total, completed, episodes } = series;
  const canConfirm =
    status === "awaiting_confirmation" &&
    pending?.command === "series" &&
    !!series.id &&
    pending.seriesId === series.id;
  const working = [
    "waiting_script",
    "planning",
    "running",
    "stopping",
  ].includes(status);
  const canResume = ["stopped", "failed", "blocked"].includes(status);
  const canStop = working || status === "awaiting_confirmation";
  const control = (action: string, busyLabel: string, ongoing = false) => {
    const busy = activeMessage === action || ongoing;
    return (
      <button
        key={action}
        type="button"
        className="inline-flex min-h-9 items-center gap-1 rounded-md border border-sky-800 px-2 text-sm text-sky-200 hover:bg-sky-950 disabled:opacity-60"
        disabled={!!activeMessage || stale || refreshing || ongoing}
        aria-busy={busy || undefined}
        onClick={() => send(action)}
      >
        {busy && (
          <Loader2
            aria-hidden="true"
            size={14}
            className="motion-safe:animate-spin"
          />
        )}
        {busy ? busyLabel : action}
      </button>
    );
  };
  return (
    <section
      aria-label="全剧成片进度"
      className="space-y-2 rounded-lg border border-sky-900 bg-[#17212d] px-3 py-2 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-2">
        <h3 className="flex items-center gap-1 font-medium text-sky-200">
          <Film aria-hidden="true" size={15} /> 全剧成片
        </h3>
        <span className="text-xs text-zinc-300">每集一个 MP4</span>
        <button
          type="button"
          aria-busy={refreshing || undefined}
          disabled={refreshing || !!activeMessage}
          className="ml-auto min-h-8 text-xs text-sky-200 underline underline-offset-2 disabled:opacity-60"
          onClick={refresh}
        >
          {refreshing ? "正在刷新…" : "刷新成片进度"}
        </button>
      </div>
      <div role="status" className="flex items-center gap-2">
        {working && !stale && (
          <Loader2
            aria-hidden="true"
            size={14}
            className="shrink-0 motion-safe:animate-spin"
          />
        )}
        <span>
          {stale ? "进度暂未更新" : (states[status] ?? "状态待核对，请刷新")}
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums">
          已成片 {completed}/{total} 集
        </span>
      </div>
      {status !== "waiting_script" && status !== "planning" && (
        <p className="text-xs text-zinc-300">全剧预计 {series.credits} 积分</p>
      )}
      {canConfirm && receipt.text && (
        <details className="text-xs leading-5 text-zinc-300">
          <summary className="cursor-pointer text-sky-200">
            核对本次计划与制作范围
          </summary>
          <p className="mt-1 break-words whitespace-pre-wrap">{receipt.text}</p>
        </details>
      )}
      {status === "awaiting_confirmation" && !canConfirm && (
        <p className="text-xs text-amber-200">
          当前计划尚未核实，请刷新成片进度后再确认。
        </p>
      )}
      {(canResume || working) && receipt.text && (
        <p
          className={`max-h-16 overflow-auto text-xs break-words whitespace-pre-wrap ${canResume ? "text-amber-200" : "text-zinc-300"}`}
        >
          {receipt.text}
        </p>
      )}
      {(canConfirm || canResume || canStop) && (
        <div className="flex flex-wrap gap-2">
          {canConfirm && control("确认全剧制作", "正在确认全剧制作…")}
          {canResume && control("继续全剧制作", "正在继续全剧制作…")}
          {canStop &&
            control("停止全剧制作", "正在停止全剧制作…", status === "stopping")}
        </div>
      )}
      {episodes.length > 0 && (
        <ol
          aria-label="分集成片"
          className="max-h-32 divide-y divide-zinc-700 overflow-y-auto overscroll-contain text-xs"
        >
          {episodes.map((item) => (
            <li key={item.episode} className="py-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="shrink-0">第 {item.episode} 集</span>
                <span className="min-w-0 flex-1 break-words text-zinc-300">
                  {item.status}
                </span>
                {item.href && (
                  <a
                    href={item.href}
                    className="py-1.5 text-sky-200 underline"
                    aria-label={`打开第 ${item.episode} 集`}
                  >
                    打开
                  </a>
                )}
                {item.download && (
                  <a
                    href={item.download}
                    className="py-1.5 text-sky-200 underline"
                    aria-label={`下载第 ${item.episode} 集 MP4`}
                  >
                    下载 MP4
                  </a>
                )}
              </div>
              {item.detail && (
                <p className="mt-1 break-words text-zinc-300">{item.detail}</p>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
