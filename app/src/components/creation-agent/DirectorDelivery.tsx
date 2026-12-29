"use client";
import { useState } from "react";
import { DirectorOpening } from "./DirectorOpening";
import { DirectorFilm } from "./DirectorFilm";
import type { DeliveryReceipt } from "@/lib/director-delivery";
export function DirectorDelivery({
  run,
  refresh,
  offline,
}: {
  run: DeliveryReceipt;
  refresh: () => void;
  offline: boolean;
}) {
  // 仅让提交中的操作绑定进度版本。后台推进时，作者未提交的额度仍保留。
  const [submitting, setSubmitting] = useState<number>();
  const busy = submitting === run.sequence;
  const [error, setError] = useState("");
  const [extra, setExtra] = useState("0");
  const [authorizing, setAuthorizing] = useState(false);
  const maxExtra = (run.limit ?? 0) * 2;
  const invalid = !/^\d+$/u.test(extra) || Number(extra) > maxExtra;
  async function update(authorize = false) {
    if (busy || offline || (authorize && invalid)) return;
    setAuthorizing(authorize);
    setSubmitting(run.sequence);
    setError("");
    try {
      const response = await fetch("/api/creation-agent/delivery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: run.id,
          sequence: run.sequence,
          action: authorize ? "authorize" : run.active ? "pause" : "resume",
          ...(authorize && { extra: Number(extra) }),
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        setError((await response.json()).error || "请刷新进度后重试。");
        setSubmitting(undefined);
      }
    } catch {
      setError("连接中断，请核对最新进度后重试。");
      setSubmitting(undefined);
    } finally {
      refresh();
    }
  }
  return (
    <section className="my-3 rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>导演跟进</strong>
        <span>
          已生成 {run.completed}/{run.total} · 已确认 {run.approved} 段
        </span>
      </div>
      <progress
        className="mt-2 w-full accent-sky-400"
        value={run.completed}
        max={run.total}
        aria-label="已生成片段"
      />
      <p role="status" className="my-2">
        {run.message}
      </p>
      <p className="text-xs text-zinc-400">
        本批已扣 {run.spent} / 上限 {run.limit} 积分
      </p>
      {run.automated && <p>已授权导演按看片证据采用。人工决定优先。</p>}
      {run.active && run.canAuthorize && (
        <details className="my-2">
          <summary className="cursor-pointer py-2 text-sky-200">
            设置自动采用和重拍上限
          </summary>
          <p>
            仅采用技术检测、画面核对和所需对白检查全部通过的片段。仅重拍有明确画面问题的单镜，每段最多两次。填
            0 不允许付费重拍。
          </p>
          <label>
            额外重拍上限（积分）
            <input
              className="my-2 w-full rounded bg-zinc-800 p-2"
              type="number"
              min={0}
              max={maxExtra}
              aria-invalid={invalid}
              disabled={busy}
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
            />
          </label>
          {invalid && (
            <p role="alert" className="text-amber-200">
              请输入 0 至 {maxExtra} 的整数。填 0 只授权自动采用。
            </p>
          )}
          <button
            type="button"
            className="min-h-10 rounded border px-3 disabled:opacity-60"
            disabled={busy || offline || invalid}
            aria-busy={busy && authorizing}
            onClick={() => update(true)}
          >
            {busy && authorizing
              ? "正在保存授权…"
              : invalid
                ? "授权自动采用"
                : "授权自动采用，整集最多 " +
                  ((run.limit ?? 0) + Number(extra)) +
                  " 积分"}
          </button>
        </details>
      )}
      {run.openingProjectId && !run.active && (
        <DirectorOpening
          key={run.openingProjectId}
          projectId={run.openingProjectId}
          resume={{ id: run.id, sequence: run.sequence }}
          refresh={refresh}
          offline={offline}
        />
      )}
      {run.samples?.map((media) => (
        <DirectorFilm
          key={media.id}
          media={media}
          run={run}
          offline={offline}
          refresh={refresh}
        />
      ))}
      {run.film && run.download && (
        <DirectorFilm
          key={run.film.id}
          media={run.film}
          run={run}
          offline={offline}
          refresh={refresh}
        />
      )}
      {run.download && (
        <a
          className="inline-block py-3 text-sky-200"
          href={run.download}
          rel="noopener noreferrer"
          target="_blank"
        >
          查看整集成片
        </a>
      )}
      {run.download && run.film?.decision === "approved" && (
        <a
          href={
            run.download.startsWith("/")
              ? run.download
              : "/api/download?url=" + encodeURIComponent(run.download)
          }
          download
          className="ml-4 inline-block py-3 text-sky-200"
        >
          下载已确认的成片
        </a>
      )}
      {run.status !== "done" && !run.film && !run.openingProjectId && (
        <button
          type="button"
          aria-busy={busy && !authorizing}
          className="my-2 min-h-10 rounded-lg border border-zinc-600 px-3 text-sky-200 disabled:opacity-60"
          disabled={busy || offline}
          onClick={() => update()}
        >
          {run.active
            ? busy && !authorizing
              ? "正在暂停后续交付…"
              : "暂停后续交付"
            : busy
              ? "正在恢复跟进…"
              : "恢复跟进原任务"}
        </button>
      )}
      {(error || offline) && (
        <p role="alert" className="text-amber-200">
          {offline ? "尚未读到最新状态，连接恢复后可继续。" : error}
        </p>
      )}
      <details>
        <summary className="cursor-pointer py-2 text-zinc-300">
          最近进度
        </summary>
        <ol>
          {run.events.map((e) => (
            <li key={e.sequence}>
              {e.sequence} · {e.message}
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
