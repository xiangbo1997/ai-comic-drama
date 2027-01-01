"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, Loader2, RefreshCw } from "lucide-react";
import {
  gateStates,
  roles,
  type DirectorReport,
  type Gate,
  type DirectorDispatch,
} from "@/lib/director-stages";

export function DirectorDecision({
  decision,
}: {
  decision?: DirectorDispatch;
}) {
  if (!decision) return null;
  return (
    <details className="mt-2 text-xs leading-relaxed">
      <summary className="cursor-pointer">
        {roles[decision.focus].agent}的本轮判断
      </summary>
      <p className="mt-1">{decision.reason}</p>
      <p>参与核对 · {decision.agents.map((k) => roles[k].agent).join("、")}</p>
      {!!decision.affected.length && (
        <p>改动后要重看 {names(decision.affected)}</p>
      )}
      {decision.conflicts.map((s, i) => (
        <p key={i}>{s}</p>
      ))}
      {decision.truncated && <p>本轮只读取了部分资料。</p>}
    </details>
  );
}

const names = (gates: Gate[]) => gates.map((g) => roles[g].label).join("、");

const sourceNames = {
  user: "用户确认",
  revision: "版本",
  project: "项目",
  task: "任务",
  review: "审核",
  skill: "专业参考",
};
const statusNames = {
  active: "当前",
  superseded: "冲突待核",
  rejected: "已驳回",
  stale: "过期",
};
const confidenceNames = {
  confirmed: "已确认",
  reviewed: "已审",
  inferred: "建议",
  unknown: "待核",
};
const button =
  "rounded-md border border-current/25 px-2 py-1.5 disabled:opacity-50 hover:bg-sky-500/10";
type Props = {
  query: string;
  revision?: string;
  disabled: boolean;
  onCommand?: (message: string) => void;
  onProduction?: (projectId: string) => void;
  activeMessage?: string;
  /** 只核对依据。下一步由页面的进度卡给出，这里不再给写作和分镜按钮。 */
  inspectOnly?: boolean;
};
export function DirectorPanel({
  query,
  revision,
  disabled,
  onCommand,
  onProduction,
  activeMessage,
  inspectOnly,
}: Props) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<DirectorReport>();
  const [episode, setEpisode] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [confirm, setConfirm] = useState("");
  const active = useRef(false);
  const url =
    "/api/assistant/knowledge?" +
    query +
    (episode ? "&episode=" + episode : "");
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function read(poll = false) {
      if (!poll) setLoading(true);
      try {
        const res = await fetch(url, {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
          cache: "no-store",
        });
        const value = await res.json();
        if (!res.ok || !Array.isArray(value.stages))
          throw new Error(value.error || "暂时无法核对，请刷新导演依据。");
        if (abort.signal.aborted) return;
        const report: DirectorReport = value;
        setData(report);
        setError("");
        if (report.stages.some((s) => s.state === "running"))
          timer = setTimeout(() => void read(true), 5000);
      } catch (cause) {
        if (!abort.signal.aborted)
          setError(
            cause instanceof Error && cause.name === "Error"
              ? cause.message
              : "暂时无法核对，请刷新导演依据。"
          );
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }
    void read();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [url, revision, open, refresh]);
  async function submit() {
    if (
      active.current ||
      !data?.action ||
      confirm !== data.action.id ||
      disabled ||
      loading ||
      error
    )
      return;
    active.current = true;
    setSubmitting(data.action.label);
    setConfirm("");
    setNotice("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmActionId: data.action.id }),
        signal: AbortSignal.timeout(20000),
      });
      const json = await res.json();
      setNotice(
        res.ok
          ? "已提交" + data.action.label + "，请按后台状态核对结果。"
          : json.error || "未提交，请刷新核对条件。"
      );
    } catch {
      setNotice("提交回执未收到，先核对任务状态，请勿重复提交。");
    } finally {
      setRefresh((x) => x + 1);
      active.current = false;
      setSubmitting("");
    }
  }
  const busy = disabled || loading || !!submitting || !!error;
  const filtered =
    data?.knowledge.filter((k) =>
      [
        roles[k.gate].label,
        k.subject,
        k.value,
        k.sourceId,
        k.revisionId,
        sourceNames[k.source],
      ]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    ) ?? [];
  const current = data?.stages.find((s) => s.id === data.next);
  const underway = data?.stages.find((s) => s.state === "running");
  const boardMessage = "第" + data?.episode + "集分镜";
  const statusMessage = "查看第" + data?.episode + "集制作状态";
  const blocked = !!data?.stages.some(
    (s) => s.state === "unknown" || s.state === "stale" || s.state === "running"
  );
  const action = data?.action;
  return (
    <section
      aria-label="总导演工作台"
      className="min-w-0 shrink-0 border-b border-current/15 text-xs leading-relaxed"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-2 text-left font-medium hover:bg-sky-500/10"
        onClick={() => {
          setOpen((v) => !v);
          setConfirm("");
        }}
      >
        <ChevronDown size={15} className={open ? "rotate-180" : ""} />
        依据核对
        <span className="ml-auto truncate opacity-80">
          {inspectOnly || !open || !current || error || loading
            ? "排查问题时用"
            : current.label + " · " + gateStates[current.state]}
        </span>
      </button>
      {open && (
        <div className="max-h-[min(30dvh,248px)] space-y-2 overflow-y-auto overscroll-contain px-4 pb-3 break-words">
          <div className="flex flex-wrap items-center gap-2">
            {!!data?.episodes.length && data.episodes.length > 1 && (
              <select
                aria-label="核对分集"
                className="rounded border border-current/30 bg-transparent px-2 py-1.5"
                value={episode}
                disabled={loading || !!submitting}
                onChange={(e) => {
                  setEpisode(e.target.value);
                  setConfirm("");
                  setNotice("");
                  setLoading(true);
                  setError("");
                }}
              >
                <option value="">全剧概览</option>
                {data.episodes.map((n) => (
                  <option key={n} value={n}>
                    第 {n} 集
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className={button + " flex items-center gap-1"}
              disabled={loading || !!submitting}
              onClick={() => {
                setRefresh((x) => x + 1);
                setConfirm("");
              }}
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              {loading ? "正在核对版本…" : "重新核对"}
            </button>
          </div>
          {error && <p role="alert">{error} 请刷新后继续。</p>}
          {notice && <p role="status">{notice}</p>}
          {data && !error && !loading && (
            <>
              {(!inspectOnly || blocked) && (
                <p className="rounded-md bg-sky-500/10 p-2" role="status">
                  {data.reason}
                </p>
              )}
              {data.conflicts.map((s, i) => (
                <p key={i} className="rounded bg-amber-500/10 p-2">
                  依据冲突 · {s}
                </p>
              ))}
              {data.job && <p role="status">{data.job}</p>}
              {underway && (
                <button
                  className={button + " flex items-center gap-2"}
                  type="button"
                  disabled
                >
                  <Loader2 className="animate-spin" size={14} />
                  {underway.label}处理中，自动刷新进度…
                </button>
              )}
              <div className="flex flex-wrap gap-2">
                {data.workspaceId && (
                  <a
                    className={button}
                    href={
                      "/screenplays/" + encodeURIComponent(data.workspaceId)
                    }
                  >
                    打开剧本核对原稿
                  </a>
                )}
                {onCommand &&
                  !inspectOnly &&
                  !blocked &&
                  data.episode &&
                  data.stages.find((s) => s.id === "G5")?.state === "ready" &&
                  data.stages.find((s) => s.id === "G6")?.state === "ready" &&
                  data.stages.find((s) => s.id === "G7")?.state ===
                    "missing" && (
                    <button
                      type="button"
                      className={button}
                      disabled={busy}
                      aria-busy={activeMessage === boardMessage}
                      onClick={() => onCommand(boardMessage)}
                    >
                      {activeMessage === boardMessage
                        ? "正在生成第" + data.episode + "集分镜…"
                        : "生成第" + data.episode + "集分镜"}
                    </button>
                  )}
                {onCommand && data.projectId && data.episode && (
                  <button
                    type="button"
                    className={button}
                    disabled={busy}
                    aria-busy={activeMessage === statusMessage}
                    onClick={() => onCommand(statusMessage)}
                  >
                    {activeMessage === statusMessage
                      ? "正在读取第" + data.episode + "集进度…"
                      : "查看第" + data.episode + "集制作状态"}
                  </button>
                )}
                {onProduction && data.projectId && (
                  <button
                    className={button}
                    type="button"
                    onClick={() => onProduction(data.projectId!)}
                  >
                    查看制作计划与费用
                  </button>
                )}
                {data.projectId && (
                  <a
                    className={button}
                    href={
                      "/editor/" +
                      encodeURIComponent(data.projectId) +
                      "/video-edit"
                    }
                  >
                    核对剪辑与导出
                  </a>
                )}
              </div>
              {action && !inspectOnly && !blocked && (
                <div className="space-y-1 rounded-md border border-current/20 p-2">
                  <p>
                    工作区版本 {action.version} · {action.model} ·
                    仅提交当前一步，模型调用可能产生费用。
                  </p>
                  {confirm === action.id ? (
                    <div className="flex gap-2">
                      <button
                        className={button}
                        type="button"
                        disabled={busy}
                        onClick={() => void submit()}
                      >
                        确认{action.label}
                      </button>
                      <button
                        className={button}
                        type="button"
                        onClick={() => setConfirm("")}
                      >
                        取消
                      </button>
                    </div>
                  ) : (
                    <button
                      className={button}
                      disabled={busy}
                      type="button"
                      onClick={() => setConfirm(action.id)}
                    >
                      {submitting
                        ? "正在提交" + submitting + "…"
                        : action.label}
                    </button>
                  )}
                </div>
              )}
              {data.stages.map((s) => (
                <details key={s.id} className="border-t border-current/10 pt-1">
                  <summary className="cursor-pointer py-1">
                    <span className="float-right">{gateStates[s.state]}</span>
                    {s.label}
                    {s.locked ? " · 人工锁定" : ""}
                  </summary>
                  <p>
                    {s.agent} · {s.check}
                  </p>
                  <p>{s.detail}</p>
                  {s.dependsOn.length > 0 && (
                    <p className="opacity-75">依据来自 {names(s.dependsOn)}</p>
                  )}
                  {s.affected.length > 0 && (
                    <p className="opacity-75">
                      改动后要重看 {names(s.affected)}
                    </p>
                  )}
                </details>
              ))}
              <details className="border-t border-current/10 pt-1">
                <summary className="cursor-pointer py-1 font-medium">
                  知识依据 · {data.knowledge.length} 条
                  {data.truncated ? "（节选）" : ""}
                </summary>
                <input
                  aria-label="筛选知识依据"
                  placeholder="按阶段、内容或版本筛选"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="my-2 w-full rounded border border-current/25 p-2"
                />
                {!filtered.length && <p>没有匹配的依据。</p>}
                {filtered.map((k) => (
                  <div
                    className="space-y-1 border-t border-current/10 py-2"
                    key={k.id}
                  >
                    <p>
                      {roles[k.gate].label} · {k.subject} ·{" "}
                      {statusNames[k.status]}
                      {k.locked ? " · 人工锁定" : ""}
                    </p>
                    <p>{k.value}</p>
                    <p className="break-all opacity-75">
                      {sourceNames[k.source]} ·{" "}
                      {confidenceNames[k.confidence]}{" "}
                    </p>
                    {k.evidence.map(
                      (e, i) =>
                        e.location !== k.subject && (
                          <p key={i}>
                            {e.location} · {e.quote}
                          </p>
                        )
                    )}
                  </div>
                ))}
              </details>
            </>
          )}
          {submitting && (
            <p role="status" className="flex gap-2">
              <Loader2 className="animate-spin" size={14} />
              正在提交{submitting}…
            </p>
          )}
        </div>
      )}
    </section>
  );
}
