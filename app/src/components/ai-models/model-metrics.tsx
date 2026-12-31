"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { providerFailureLabels } from "@/lib/provider-health";
import type { ProviderMetric } from "@/services/provider-metrics";

type Metrics = { days: number; truncated: boolean; models: ProviderMetric[] };

export function useModelMetrics(days = 30, enabled = true) {
  return useQuery({
    queryKey: ["ai-model-metrics", days],
    queryFn: async () => {
      const response = await fetch(`/api/ai-models/metrics?days=${days}`);
      const body = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(body?.models))
        throw new Error(body?.error || "暂时无法读取模型表现");
      return body as Metrics;
    },
    enabled,
    staleTime: 60_000,
    retry: false,
  });
}

export function durationText(ms: number | null) {
  if (ms === null) return "未记录";
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} 秒`;
  // 先取整再拆分，避免出现“1 分 60 秒”。
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)} 分${total % 60 ? ` ${total % 60} 秒` : ""}`;
}

export const metricSummary = (metric: ProviderMetric) =>
  metric.enough
    ? `成功率 ${Math.round(metric.successRate! * 100)}%（${metric.samples} 次）`
    : `样本不足（成功 ${metric.succeeded}，失败 ${metric.failed}）`;

export function ModelMetrics({ category }: { category: string }) {
  const [days, setDays] = useState(30);
  const query = useModelMetrics(days);
  const models =
    query.data?.models.filter((metric) => metric.category === category) ?? [];
  return (
    <section
      aria-label="模型实际表现"
      className="border-border bg-card mt-6 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-medium">实际表现</h2>
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          统计范围
          <select
            className="bg-secondary text-foreground min-h-10 rounded-lg px-3"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            <option value={7}>最近 7 天</option>
            <option value={30}>最近 30 天</option>
            <option value={90}>最近 90 天</option>
          </select>
        </label>
      </div>
      {query.isPending ? (
        <p role="status" className="text-muted-foreground mt-3 text-sm">
          正在读取模型表现…
        </p>
      ) : query.isError ? (
        <p role="alert" className="mt-3 text-sm">
          {query.error.message}{" "}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => void query.refetch()}
          >
            重新读取
          </button>
        </p>
      ) : models.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-sm">
          所选范围内没有已结束的生成记录。
        </p>
      ) : (
        <ul className="mt-3 divide-y">
          {models.map((metric) => (
            <li key={metric.model} className="space-y-1 py-3 text-sm">
              <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <p className="min-w-0 font-medium break-all">{metric.model}</p>
                <p>{metricSummary(metric)}</p>
              </div>
              <p className="text-muted-foreground">
                耗时中位数 {durationText(metric.medianMs)} · 95% 在{" "}
                {durationText(metric.p95Ms)}内
                {!!metric.unknown && ` · 结果待核对 ${metric.unknown} 次`}
              </p>
              {!!metric.failures.length && (
                <p className="text-muted-foreground">
                  失败原因：
                  {metric.failures
                    .map(
                      ({ reason, count }) =>
                        `${providerFailureLabels[reason]} ${count}`
                    )
                    .join("、")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground mt-3 text-xs">
        来自本账号的真实任务，画板耗时包含排队。
        {days === 90 && "逐镜任务只保留最近 30 天。"}
        {query.data?.truncated && "记录过多，只统计最近的部分。"}
        没有画质评分。
      </p>
    </section>
  );
}
