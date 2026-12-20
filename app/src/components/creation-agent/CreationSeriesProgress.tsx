"use client";

import { Film, Loader2 } from "lucide-react";
import type {
  CreationReceipt,
  CreationShotReceipt,
} from "@/lib/creation-conversation";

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

const shotSources = {
  still: "分镜首帧",
  references: "按资产构图",
  previous: "上段尾帧",
};
const shotStates = {
  planned: { label: "待提交", color: "text-zinc-300" },
  submitted: { label: "已取得回执", color: "text-sky-200" },
  completed: { label: "已完成", color: "text-emerald-300" },
  failed: { label: "失败", color: "text-red-300" },
};
const referenceKinds = { character: "角色", location: "场景", prop: "道具" };

// 导入资产可能以媒体地址命名，回执只展示名称、类型和实际提交图号。
function referenceName(value: string) {
  const name = value.trim();
  return !name ||
    /(?:\/\/|data:|blob:|file:|^\/|[?&](?:token|signature)=)/iu.test(name)
    ? "名称已隐藏"
    : name;
}

function EpisodeShots({
  episode,
  shots,
}: {
  episode: number;
  shots: CreationShotReceipt[];
}) {
  const label = `第 ${episode} 集逐镜来源与参考图`;
  return (
    <details>
      <summary
        aria-label={label}
        className="min-h-9 cursor-pointer py-2 text-sky-200 hover:underline"
      >
        逐镜来源与参考图（{shots.length} 镜）
      </summary>
      <ol
        aria-label={label}
        className="divide-y divide-zinc-700 rounded-md bg-black/20 px-2 leading-5"
      >
        {shots.map((shot) => {
          const state = shotStates[shot.status];
          const refs = shot.status === "planned" ? undefined : shot.references;
          return (
            <li key={shot.order} className="py-1.5">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium tabular-nums">
                  第 {shot.order} 镜
                </span>
                <span>{shotSources[shot.source]}</span>
                <span className={`ml-auto ${state.color}`}>{state.label}</span>
              </div>
              {refs?.length ? (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-zinc-300">
                  {refs.map((ref) => (
                    <span key={ref.slot} className="min-w-0 wrap-anywhere">
                      图 {ref.slot} {referenceKinds[ref.kind]}{" "}
                      {referenceName(ref.name)}
                    </span>
                  ))}
                </div>
              ) : (
                shot.status !== "planned" && (
                  <p className="text-zinc-400">暂无参考图记录</p>
                )
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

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
          className="max-h-32 divide-y divide-zinc-700 overflow-y-auto overscroll-contain text-xs has-[details[open]]:max-h-none"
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
              {!!item.shots?.length && (
                <EpisodeShots episode={item.episode} shots={item.shots} />
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
