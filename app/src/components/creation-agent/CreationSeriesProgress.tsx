"use client";

import { reextractSeriesMessage } from "@/lib/creation-conversation";
import { assetLibraryHref } from "@/lib/assets/library";
import { AssetDecisions } from "@/components/assets/AssetDecisions";
import { productionAdvice, specialists } from "@/lib/creation-production";
import { Film, Loader2 } from "lucide-react";
import type { CreationRun } from "@/lib/creation-agent";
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

const controls = {
  reextract: reextractSeriesMessage,
  confirm: "确认全剧制作",
  resume: "继续全剧制作",
  stop: "停止全剧制作",
} as const;
type SeriesAction = keyof typeof controls;

type Props = {
  receipt: CreationReceipt;
  activeMessage?: string;
  activeAction?: SeriesAction | null;
  onAction?: (action: SeriesAction) => void;
  stale: boolean;
  refreshing: boolean;
  refresh: () => void;
  send?: (message: string) => void;
  creationRunStatus?: CreationRun["status"];
};

export function CreationSeriesProgress({
  receipt,
  activeMessage,
  onAction,
  activeAction,
  stale,
  refreshing,
  refresh,
  send,
  creationRunStatus,
}: Props) {
  const { series, pending } = receipt;
  if (!series) return null;
  const { status, total, completed, episodes } = series;
  const scriptProcessing = ["queued", "writing", "saving", "unknown"].includes(
    creationRunStatus ?? ""
  );
  const resumeStatuses = ["stopped", "failed", "blocked"];
  const supersededResume = scriptProcessing && resumeStatuses.includes(status);
  const displayedStatus = supersededResume ? "waiting_script" : status;
  const canConfirm =
    status === "awaiting_confirmation" &&
    pending?.command === "series" &&
    !!series.id &&
    pending.seriesId === series.id;
  const seriesWorking = [
    "waiting_script",
    "planning",
    "running",
    "stopping",
  ].includes(status);
  const working = supersededResume || seriesWorking;
  const canResume = resumeStatuses.includes(status) && !scriptProcessing;
  const canStop = seriesWorking || status === "awaiting_confirmation";
  const advice = productionAdvice(receipt);
  const submitting = !!activeMessage || !!activeAction;
  const control = (key: SeriesAction, busyLabel: string, ongoing = false) => {
    const action = controls[key];
    const busy = activeAction === key || activeMessage === action || ongoing;
    return (
      <button
        key={action}
        type="button"
        className="inline-flex min-h-9 items-center gap-1 rounded-md border border-sky-800 px-2 text-sm text-sky-200 hover:bg-sky-950 disabled:opacity-60"
        disabled={
          submitting || stale || refreshing || ongoing || (!send && !onAction)
        }
        aria-busy={busy || undefined}
        onClick={() => (onAction ? onAction(key) : send?.(action))}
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
      className="space-y-2 rounded-lg border border-sky-900 bg-[#17212d] px-3 py-2 text-sm text-zinc-100"
    >
      <div className="flex flex-wrap items-center gap-x-2">
        <h3 className="flex items-center gap-1 font-medium text-sky-200">
          <Film aria-hidden="true" size={15} /> 全剧成片
        </h3>
        <span className="text-xs text-zinc-300">每集一个 MP4</span>
        <button
          type="button"
          aria-busy={refreshing || undefined}
          disabled={refreshing || submitting}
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
          {stale
            ? "进度暂未更新"
            : supersededResume
              ? "剧本创作处理中，完成后自动核对全剧制作计划"
              : (states[displayedStatus] ?? "状态待核对，请刷新")}
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums">
          已成片 {completed}/{total} 集
        </span>
      </div>
      {displayedStatus !== "waiting_script" &&
        displayedStatus !== "planning" && (
          <p className="text-xs text-zinc-300">
            全剧预计 {series.credits} 积分
          </p>
        )}
      {series.assetPlanSummary && (
        <p className="text-xs leading-5 text-zinc-300">
          {series.assetPlanSummary}
        </p>
      )}
      <AssetDecisions decisions={series.assetDecisions} />
      {!!series.missingPropImages?.length && canConfirm && (
        <details className="rounded-md bg-amber-950/40 px-3 py-2 text-xs text-amber-100">
          <summary className="cursor-pointer leading-6">
            {series.missingPropImages.length}{" "}
            项关键道具缺已审主图，直接制作将按分镜描述呈现
          </summary>
          <p className="my-1 leading-5">
            点击道具补图，选定并审核后刷新成片进度。未通过审核的图不会交给模型。
          </p>
          <div className="flex flex-wrap gap-2">
            {series.missingPropImages.map(({ id, name }) => (
              <a
                key={id}
                className="inline-flex min-h-9 items-center rounded border border-amber-800 px-2 break-all underline"
                href={assetLibraryHref("prop", { assetId: id })}
                target="_blank"
                rel="noopener noreferrer"
              >
                核对{referenceName(name)}
              </a>
            ))}
          </div>
        </details>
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
      {(canResume || working) && receipt.text && !supersededResume && (
        <p
          className={`max-h-16 overflow-auto text-xs break-words whitespace-pre-wrap ${canResume ? "text-amber-200" : "text-zinc-300"}`}
        >
          {receipt.text}
        </p>
      )}
      {!stale && !supersededResume && advice && (
        <p className="text-xs leading-5 text-sky-200">{advice}</p>
      )}
      {canConfirm && (
        <p className="text-xs leading-5 text-zinc-300">
          重新提取会更新制作清单和报价，保留原资产库及手工绑定，不会自动扣费。
        </p>
      )}
      {(canConfirm || canResume || canStop) && (
        <div className="flex flex-wrap gap-2">
          {canConfirm && control("confirm", "正在确认全剧制作…")}
          {(canConfirm || series.reextracting) &&
            control(
              "reextract",
              "正在重新提取资产并核价…",
              !!series.reextracting
            )}
          {canResume && control("resume", "正在继续全剧制作…")}
          {canStop &&
            control("stop", "正在停止全剧制作…", status === "stopping")}
        </div>
      )}
      {episodes.length > 0 && (
        <ol
          aria-label="分集成片"
          className="max-h-52 divide-y divide-zinc-700 overflow-y-auto overscroll-contain text-xs has-[details[open]]:max-h-none"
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
              {item.stage && (
                <p className="flex flex-wrap gap-x-2 text-xs leading-5 text-zinc-300">
                  <span>{specialists[item.stage]?.role}</span>
                  {item.sceneCount !== undefined && (
                    <span>
                      已核验 {item.checked ?? 0}/{item.sceneCount} 镜
                    </span>
                  )}
                  {!!item.repairRounds && (
                    <span>已修复 {item.repairRounds} 轮</span>
                  )}
                  {!!item.retries && <span>已重试 {item.retries} 次</span>}
                  {item.spent !== undefined && (
                    <span>已用 {item.spent} 积分</span>
                  )}
                  {!!item.reserved && <span>预留 {item.reserved} 积分</span>}
                </p>
              )}
              {item.parked && (
                <p className="text-amber-200">本集暂停，已保留当前素材。</p>
              )}
              {item.warnings?.map((warning) => (
                <p key={warning} className="mt-1 break-words text-amber-200">
                  {warning}
                </p>
              ))}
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
