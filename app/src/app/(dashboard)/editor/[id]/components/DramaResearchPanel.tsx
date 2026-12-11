"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import type {
  DramaMarketResearch,
  DramaResearchInput,
} from "@/lib/drama-market-research";
import { researchDramaMarket } from "../hooks/use-drama-script";

function SourceLink({
  url,
  children,
}: {
  url: string;
  children: React.ReactNode;
}) {
  let safe = false;
  try {
    const value = new URL(url);
    safe =
      ["https:", "http:"].includes(value.protocol) &&
      !value.username &&
      !value.password;
  } catch {
    /* 无效链接只显示文字。 */
  }
  return safe ? (
    <a
      className="text-agent break-all underline"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

export function DramaResearchReport({
  report,
}: {
  report: DramaMarketResearch;
}) {
  const { ranking, analysis } = report;
  return (
    <div className="min-w-0 space-y-3 text-xs break-words">
      <div className="space-y-1 rounded bg-black/10 p-2">
        <p className="font-medium">
          {ranking.status === "AVAILABLE"
            ? "已取得榜单数据"
            : ranking.status === "AUTH_REQUIRED"
              ? "官方榜单需授权"
              : "官方榜单暂不可用"}
        </p>
        <p>{ranking.reason}</p>
        <p>{ranking.metric}</p>
        <p>
          请求日期：{ranking.requestedDate} · 来源更新：
          {ranking.updatedAt || "未知"}
        </p>
        <p>采集时间：{report.retrievedAt}</p>
        <SourceLink url={ranking.url}>官方榜单入口</SourceLink>
        {ranking.status === "AVAILABLE" && ranking.entries.length > 0 && (
          <ol className="space-y-1">
            {ranking.entries.map((entry) => (
              <li key={`${entry.rank}:${entry.title}`}>
                {entry.rank}.{" "}
                {entry.url ? (
                  <SourceLink url={entry.url}>{entry.title}</SourceLink>
                ) : (
                  entry.title
                )}{" "}
                · 热力值 {entry.heat ?? "未知"}
                {entry.genres.length ? ` · ${entry.genres.join("、")}` : ""}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="space-y-2">
        <p className="font-medium">
          {analysis.status === "READY"
            ? "研究分析"
            : analysis.status === "PARTIAL"
              ? "部分证据可用"
              : "研究分析未知"}
        </p>
        <p>{analysis.summary}</p>
        <p className="text-muted-foreground">
          以下钩子和兑现机制是分析推断；文字资料不代表已观看原剧。
        </p>
        {analysis.works.map((work, at) => {
          const source = report.sources.find(
            (item) => item.id === work.sourceId
          );
          return (
            <article
              key={`${work.title}:${at}`}
              className="border-border space-y-1 rounded border p-2"
            >
              <p className="font-medium">{work.title}</p>
              <blockquote className="border-agent/40 border-l-2 pl-2">
                来源摘录：{work.evidenceQuote}
              </blockquote>
              {source && (
                <SourceLink url={source.url}>
                  引用来源：{source.title}
                </SourceLink>
              )}
              <p>已见文字：{work.premiseObserved || "未知"}</p>
              <p>{work.hookHypothesis}</p>
              <p>{work.payoffHypothesis || "兑现机制未知"}</p>
              <p>原创应用：{work.originalApplication}</p>
              <p className="text-muted-foreground">边界：{work.limitations}</p>
            </article>
          );
        })}
        {analysis.recommendations.length > 0 && (
          <div>
            <p className="font-medium">创作建议</p>
            <ul className="list-inside list-disc">
              {analysis.recommendations.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        )}
        {analysis.unknowns.length > 0 && (
          <div>
            <p className="font-medium">仍待核对</p>
            <ul className="list-inside list-disc">
              {analysis.unknowns.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <details className="border-border rounded border p-2">
        <summary className="cursor-pointer font-medium">
          来源证据（{report.sources.length}项）
        </summary>
        <div className="mt-2 space-y-3">
          {report.sources.map((source) => (
            <article className="space-y-1" key={source.id}>
              <SourceLink url={source.url}>{source.title}</SourceLink>
              <p className="font-medium">
                {source.scope === "SEARCH_SNIPPET"
                  ? "搜索摘要（未读取原文）"
                  : source.scope === "ARTICLE_TEXT"
                    ? "已读取网页原文（未观看原剧）"
                    : "榜单数据"}
              </p>
              <p>
                发布时间：{source.publishedAt || "未知"} · 读取时间：
                {source.accessedAt}
              </p>
              <p className="max-h-48 overflow-y-auto whitespace-pre-wrap">
                {source.text}
              </p>
            </article>
          ))}
        </div>
      </details>
    </div>
  );
}

/** key由父组件绑定创作输入；输入变化后取消旧轮询，迟到回包不能重新选中旧研究。 */
export function DramaResearchPanel({
  projectId,
  input,
  disabled,
  initialTaskId,
  onReady,
}: {
  projectId: string;
  input: DramaResearchInput;
  disabled?: boolean;
  initialTaskId?: string;
  onReady: (result: { taskId: string; report: DramaMarketResearch }) => void;
}) {
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DramaMarketResearch | null>(null);
  const restored = useQuery({
    queryKey: ["drama-research-report", initialTaskId],
    queryFn: async () => {
      const response = await fetch(
        `/api/script/parse/${encodeURIComponent(initialTaskId ?? "")}`
      );
      if (!response.ok) throw new Error("无法读取已保存的研究报告");
      const data = (await response.json()) as {
        status: string;
        result?: DramaMarketResearch;
      };
      return data.status === "COMPLETED" ? (data.result ?? null) : null;
    },
    enabled: !!initialTaskId && !report,
    retry: false,
  });
  const savedReport = restored.data;
  const displayedReport =
    report ??
    (savedReport &&
    savedReport.input.worldview === input.worldview.trim() &&
    savedReport.input.genre === input.genre &&
    savedReport.input.style === input.style
      ? savedReport
      : null);
  useEffect(() => () => controller.current?.abort(), []);
  const search = async () => {
    if (busy || !input.worldview.trim()) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError(null);
    try {
      const result = await researchDramaMarket(
        projectId,
        input,
        request.signal
      );
      if (request.signal.aborted) return;
      if (
        result.report.input.worldview !== input.worldview.trim() ||
        result.report.input.genre !== input.genre ||
        result.report.input.style !== input.style
      )
        throw new Error("研究结果与当前设定不一致，请重新搜索");
      setReport(result.report);
      onReady(result);
    } catch (failure) {
      if (!request.signal.aborted)
        setError(
          failure instanceof Error ? failure.message : "研究未完成，请重试"
        );
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  };
  return (
    <section
      aria-label="短剧市场研究"
      className="border-border min-w-0 space-y-2 rounded-lg border p-3"
    >
      <h4 className="text-sm font-medium">热剧研究与原创取舍</h4>
      <p className="text-muted-foreground text-xs">
        检索公开来源并调用共用文字模型分析；榜单需授权时如实显示，可继续依据已取得资料创作。
      </p>
      <button
        type="button"
        onClick={search}
        disabled={disabled || busy || !input.worldview.trim()}
        className="border-agent/40 text-agent flex w-full items-center justify-center gap-2 rounded border p-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? (
          <Loader2 size={14} className="animate-spin" />
        ) : (
          <Search size={14} />
        )}
        {busy ? "正在检索与分析…" : "搜索剧查查与公开榜单"}
      </button>
      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}
      {initialTaskId && restored.isFetching && !displayedReport && (
        <p role="status" className="text-muted-foreground text-xs">
          正在读取已保存的研究…
        </p>
      )}
      {initialTaskId && !restored.isFetching && !displayedReport && (
        <p role="status" className="text-muted-foreground text-xs">
          已保存的研究不可用，可在此重新搜索。
        </p>
      )}
      {displayedReport && <DramaResearchReport report={displayedReport} />}
    </section>
  );
}
