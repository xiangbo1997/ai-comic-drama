"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { PerformanceReview } from "@/lib/performance-review";

export function PerformanceReviewPanel({ projectId }: { projectId: string }) {
  const [value, setValue] = useState("0,100\n3,80\n10,65");
  const [completed, setCompleted] = useState("");
  const [shared, setShared] = useState("");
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
      .trim()
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .split(/[,，\s]+/u)
          .map(Number)
      )
      .filter((parts) => parts.length === 2 && parts.every(Number.isFinite))
      .map(([second, percent]) => ({ second, percent }));
    if (
      points.length < 2 ||
      points.some((point) => point.percent < 0 || point.percent > 100)
    ) {
      setMessage("请每行填写“秒数,留存百分比”，至少两行。");
      return;
    }
    const optional = [completed, shared].filter((text) => text.trim());
    if (
      optional.some((text) => {
        const number = Number(text);
        return !Number.isFinite(number) || number < 0 || number > 100;
      })
    ) {
      setMessage("看完比例和转发率请填 0 到 100 之间的数字，不用带百分号。");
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
            completedPercent: completed.trim() ? Number(completed) : undefined,
            sharePercent: shared.trim() ? Number(shared) : undefined,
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
        手动填写后台数据。系统只给一处修改建议，不会自动登录平台或发布作品。
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          留存时间点
          <textarea
            className="border-border bg-background mt-1 min-h-24 w-full rounded-md border p-2 font-mono text-sm"
            value={value}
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
          <label className="block">
            看完比例 %（可选）
            <input
              className="border-border bg-background mt-1 w-full rounded-md border p-2"
              value={completed}
              onChange={(event) => setCompleted(event.target.value)}
              inputMode="decimal"
              aria-label="看完比例"
            />
          </label>
          <label className="block">
            转发率 %（可选，转发数除以播放数）
            <input
              className="border-border bg-background mt-1 w-full rounded-md border p-2"
              value={shared}
              onChange={(event) => setShared(event.target.value)}
              inputMode="decimal"
              aria-label="转发率"
            />
          </label>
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
                  {item.completedPercent !== undefined
                    ? `看完 ${item.completedPercent}% · `
                    : ""}
                  {item.sharePercent !== undefined
                    ? `转发 ${item.sharePercent}% · `
                    : ""}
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
