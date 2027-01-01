"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  PERFORMANCE_METRICS,
  type PerformanceMetricKey,
  type PerformanceReview,
} from "@/lib/performance-review";

export function PerformanceReviewPanel({ projectId }: { projectId: string }) {
  const [value, setValue] = useState("");
  const [metrics, setMetrics] = useState<
    Partial<Record<PerformanceMetricKey, string>>
  >({});
  const [episode, setEpisode] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [change, setChange] = useState("");
  const [reviews, setReviews] = useState<PerformanceReview[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void fetch(`/api/projects/${encodeURIComponent(projectId)}/performance`, {
      cache: "no-store",
    })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data) => setReviews(data.reviews ?? []))
      .catch(() => setLoadError(true));
  }, [projectId]);

  async function submit() {
    const points = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.split(/[,，\s]+/u).map(Number))
      .map(([second, percent, ...rest]) => ({
        second,
        percent: rest.length ? NaN : percent,
      }));
    if (
      points.length === 1 ||
      points.some(
        ({ second, percent }) =>
          !Number.isInteger(second) ||
          second < 0 ||
          !(percent >= 0 && percent <= 100)
      )
    ) {
      setMessage(
        "留存时间点请每行填写“秒数,留存百分比”，至少两行，或全部留空。"
      );
      return;
    }
    const filled: Partial<Record<PerformanceMetricKey, number>> = {};
    for (const { key, label, max } of PERFORMANCE_METRICS) {
      const text = metrics[key]?.trim();
      if (!text) continue;
      const number = Number(text);
      if (!(number >= 0 && number <= max)) {
        setMessage(`${label}请填 0 到 ${max} 之间的数字，不用带单位。`);
        return;
      }
      filled[key] = number;
    }
    if (!points.length && !Object.keys(filled).length) {
      setMessage("请填写留存时间点，或至少一项后台数据。");
      return;
    }
    if (
      episode.trim() &&
      !(
        Number.isInteger(Number(episode)) &&
        Number(episode) >= 1 &&
        Number(episode) <= 300
      )
    ) {
      setMessage("集数请填 1 到 300 之间的整数。");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/performance`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            points,
            ...filled,
            episode: episode.trim() ? Number(episode) : undefined,
            change: change.trim() || undefined,
          }),
        }
      );
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "保存复盘失败");
      setReviews((items) => [...items, data.review].slice(-30));
      setMessage(data.review.recommendation);
      setChange("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存复盘失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="border-border bg-card rounded-xl border p-4"
      aria-label="发布后数据复盘"
    >
      <h2 className="font-medium">发布后数据复盘</h2>
      <p className="text-muted-foreground mt-1 text-sm">
        照平台后台显示的数填写，没有的可以留空。系统只给一处修改建议，不会自动登录平台或发布作品。
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          留存时间点
          <textarea
            className="border-border bg-background mt-1 min-h-24 w-full rounded-md border p-2 font-mono text-sm"
            value={value}
            placeholder={"每行填：秒数,留存百分比\n例如 3,80"}
            onChange={(event) => setValue(event.target.value)}
            aria-label="留存时间点"
          />
        </label>
        <div className="space-y-3 text-sm">
          <label className="block">
            第几集（可选）
            <input
              className="border-border bg-background mt-1 w-full rounded-md border p-2"
              value={episode}
              onChange={(event) => setEpisode(event.target.value)}
              inputMode="numeric"
              aria-label="第几集"
            />
          </label>
          <div className="grid grid-cols-2 items-end gap-3">
            {PERFORMANCE_METRICS.map(({ key, label, unit }) => (
              <label className="block" key={key}>
                {label}（{unit}）
                <input
                  className="border-border bg-background mt-1 w-full rounded-md border p-2"
                  value={metrics[key] ?? ""}
                  onChange={(event) =>
                    setMetrics((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                  inputMode="decimal"
                  aria-label={label}
                />
              </label>
            ))}
          </div>
          <label className="block">
            这次实际改了什么（可选）
            <input
              className="border-border bg-background mt-1 w-full rounded-md border p-2"
              value={change}
              onChange={(event) => setChange(event.target.value)}
              aria-label="本次改动"
            />
          </label>
        </div>
      </div>
      <Button className="mt-3" onClick={() => void submit()} disabled={busy}>
        {busy ? "正在保存复盘…" : "保存数据并给出一处建议"}
      </Button>
      {message && (
        <p
          className="mt-3 rounded-md bg-amber-500/10 p-3 text-sm"
          role="status"
        >
          {message}
        </p>
      )}
      {loadError && (
        <p className="text-destructive mt-3 text-sm" role="alert">
          历史复盘没有读取成功，请刷新页面重试。新数据仍可以保存。
        </p>
      )}
      {reviews.length > 0 && (
        <div className="mt-4 space-y-2">
          <h3 className="text-sm font-medium">历史复盘</h3>
          {reviews
            .slice()
            .reverse()
            .slice(0, 5)
            .map((item) => (
              <article
                className="border-border rounded-md border p-3 text-sm"
                key={item.id}
              >
                <p>{item.recommendation}</p>
                <p className="text-muted-foreground mt-1">
                  {item.episode ? `第 ${item.episode} 集 · ` : ""}
                  {PERFORMANCE_METRICS.filter(
                    ({ key }) => item[key] !== undefined
                  ).map(
                    ({ key, label, unit }) => `${label} ${item[key]}${unit} · `
                  )}
                  {new Date(item.createdAt).toLocaleString("zh-CN")}
                  {item.change ? ` · 已记录改动：${item.change}` : ""}
                </p>
              </article>
            ))}
        </div>
      )}
    </section>
  );
}
