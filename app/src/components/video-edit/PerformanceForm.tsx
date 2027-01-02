"use client";

import { useEffect, useRef, useState } from "react";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import {
  PERFORMANCE_METRICS,
  performanceLine,
  type PerformanceReview,
} from "@/lib/performance-review";

const field = `${ASSET_INPUT} mt-1 min-h-11`;
const url = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}/performance`;

/** 发布后的播放数据，按集填（文档 03）。写下一集时会参考。 */
export function PerformanceForm({
  projectId,
  episode,
}: {
  projectId: string;
  episode?: number;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [reviews, setReviews] = useState<PerformanceReview[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean }>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch(url(projectId), { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then((data) => live && setReviews(data.reviews ?? []))
      .catch(() => live && setLoadError(true));
    return () => {
      live = false;
    };
  }, [projectId]);

  async function remove(id: string) {
    const response = await fetch(
      `${url(projectId)}?id=${encodeURIComponent(id)}`,
      { method: "DELETE" }
    ).catch(() => undefined);
    if (!response?.ok)
      return setMessage({ text: "没删掉，请再试一次。", bad: true });
    setReviews((items) => items.filter((item) => item.id !== id));
    setMessage({ text: "删掉了，写下一集时不再参考这条。" });
  }

  async function submit(data: FormData) {
    const read = (key: string) => String(data.get(key) ?? "").trim();
    const points = read("points")
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => line.trim().split(/[,，\s]+/u))
      .map(([second, percent, ...rest]) => ({
        second: Number(second),
        percent: percent && !rest.length ? Number(percent) : NaN,
      }));
    if (
      points.length === 1 ||
      points.some(
        ({ second, percent }) =>
          !Number.isInteger(second) ||
          second < 0 ||
          !(percent >= 0 && percent <= 100)
      )
    )
      return setMessage({
        text: "留存曲线每行写“第几秒，还剩百分之几”，至少两行，不填就全空着。",
        bad: true,
      });
    const filled: Record<string, number> = {};
    for (const { key, label, max } of PERFORMANCE_METRICS) {
      const text = read(key).replace(/[%％秒]$/u, "");
      if (!text) continue;
      const number = Number(text);
      if (!(number >= 0 && number <= max))
        return setMessage({
          text: `${label}填 0 到 ${max} 之间的数字。`,
          bad: true,
        });
      filled[key] = number;
    }
    if (!points.length && !Object.keys(filled).length)
      return setMessage({ text: "至少填一样。", bad: true });
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(url(projectId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          points,
          ...filled,
          episode,
          change: read("change") || undefined,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setReviews((items) => [...items, result.review].slice(-30));
      setMessage({ text: `存好了。${result.review.recommendation}` });
      form.current?.reset();
    } catch (error) {
      setMessage({
        text:
          (error instanceof Error && error.message) ||
          "没存上，填的内容还在，请再点一次。",
        bad: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-2xl space-y-3 text-sm">
      <p className="text-muted-foreground">
        照平台后台显示的数填，没有的空着。会指出哪里掉人最多，写下一集时也会参考。
      </p>
      <form
        ref={form}
        aria-label={`${episode ? `第 ${episode} 集` : ""}播放数据`}
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(new FormData(event.currentTarget));
        }}
      >
        <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-3">
          {PERFORMANCE_METRICS.map(({ key, label, unit }) => (
            <label className="block" key={key}>
              {label}（{unit}）
              <input name={key} className={field} inputMode="decimal" />
            </label>
          ))}
        </div>
        <label className="block">
          留存曲线，平台后台里每个时间点还剩多少人在看
          <textarea
            name="points"
            className={`${field} min-h-24 py-2`}
            placeholder={"每行写第几秒、还剩百分之几\n3，80\n15，52"}
          />
        </label>
        <label className="block">
          这次发布前改了什么
          <input name="change" className={field} maxLength={500} />
        </label>
        <button type="submit" className={`${primary} min-h-11`} disabled={busy}>
          {busy ? "正在保存" : "保存，看看哪里该改"}
        </button>
      </form>
      {message && (
        <p
          role={message.bad ? "alert" : "status"}
          className={message.bad ? "text-destructive" : "text-primary"}
        >
          {message.text}
        </p>
      )}
      {loadError && (
        <p role="alert" className="text-destructive">
          以前填的没有读出来，刷新页面再看。现在填的仍能保存。
        </p>
      )}
      {!!reviews.length && (
        <ul aria-label="以前填的" className="divide-border divide-y">
          {reviews
            .slice(-5)
            .reverse()
            .map((item) => (
              <li key={item.id} className="flex items-start gap-2 py-2">
                <p className="min-w-0 flex-1">
                  {new Date(item.createdAt).toLocaleDateString("zh-CN")}，
                  {performanceLine(item)}
                  <span className="text-muted-foreground block text-xs">
                    {item.recommendation}
                    {item.change && `当时改了：${item.change}`}
                  </span>
                </p>
                <button
                  type="button"
                  className={`${button} min-h-10 shrink-0`}
                  aria-label={`删除 ${performanceLine(item)}`}
                  onClick={() => void remove(item.id)}
                >
                  删除
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
