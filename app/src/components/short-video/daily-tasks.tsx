"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarClock, Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ShortVideoAutomations } from "./automations";
import type { ScienceTask } from "@/services/short-video/science-task";
const status: Record<string, string> = {
  COMPLETED: "已完成",
  NEEDS_ATTENTION: "制作中断，待核对恢复",
  PREPARING: "正在制作",
  STARTING: "正在启动",
  NOT_STARTED: "尚未开始",
  APPROVED: "已审稿，待制作",
  SPEECH: "正在配音",
  RENDER: "正在合成动画",
  DELIVERING: "正在上传发布包",
  READY: "完整发布包已就绪",
};
export function DailyTasks() {
  const [task, setTask] = useState<ScienceTask | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const request = ++seq.current;
    setBusy(true);
    try {
      const response = await fetch("/api/short-videos/science-daily", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) throw Error("任务状态读取失败，请刷新重试");
      const result = (await response.json()) as { task: ScienceTask | null };
      if (request !== seq.current) return;
      setTask(result.task);
      setLoaded(true);
      setError("");
    } catch (e) {
      if (request === seq.current && !signal?.aborted)
        setError(e instanceof Error ? e.message : "任务状态读取失败");
    } finally {
      if (request === seq.current && !signal?.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const initial = setTimeout(() => void refresh(controller.signal), 0);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible")
        void refresh(controller.signal);
    }, 30000);
    return () => {
      controller.abort();
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [refresh]);
  if (loaded && !task) return <ShortVideoAutomations />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <CalendarClock className="size-5" />
          每日任务
        </h2>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void refresh()}
        >
          <RefreshCw className="size-4" />
          刷新记录
        </Button>
      </div>
      {error && (
        <p
          role="alert"
          className="text-destructive rounded-lg border p-3 text-sm"
        >
          {error}
        </p>
      )}
      {!loaded && !error && <p role="status">正在读取真实任务状态…</p>}
      {task && (
        <>
          <article className="bg-card space-y-4 rounded-xl border p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold">
                《{task.series}》科普日更
              </h3>
              <span className="bg-muted rounded px-3 py-1 text-sm">
                {task.enabled
                  ? "已启用"
                  : task.schedulerStatus === "UNKNOWN"
                    ? "定时状态待核对"
                    : task.schedulerStatus === "PAUSED"
                      ? "已暂停"
                      : "定时器未运行"}
              </span>
            </div>
            <p className="text-sm">
              每天 {task.runAt} 开始制作 · 北京时间（{task.timeZone}） · 每天{" "}
              {task.videosPerDay} 条
            </p>
            <p className="text-muted-foreground text-sm">
              身边物品与日常物理，一个问题讲清一个机制。先提问、再预测、用动画解释，配统一系列封面与普通话男声。
            </p>
            <p className="text-sm">
              下一次：
              {task.nextRunAt
                ? new Date(task.nextRunAt).toLocaleString("zh-CN", {
                    timeZone: task.timeZone,
                    hour12: false,
                  })
                : "暂未确认"}
            </p>
            <p className="text-muted-foreground text-sm">
              09:00 是开始制作时间。每个完整 ZIP
              包含成片、专用封面、标题文案、话题、字幕、脚本及科学来源。下载检查后由你自行发布。
            </p>
            {task.collectionUrl && (
              <Link
                className="text-primary inline-flex min-h-10 items-center underline underline-offset-4"
                href={task.collectionUrl}
              >
                打开系列合集与全部下载
              </Link>
            )}
          </article>
          <ShortVideoAutomations legacy />
          <section className="space-y-4" aria-label="最近14天制作记录">
            <h3 className="font-semibold">最近制作记录（14 天内）</h3>
            {task.days.map((day) => (
              <article
                key={day.date}
                className="bg-card space-y-4 rounded-xl border p-4 sm:p-6"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <h4 className="font-semibold">
                    {day.date}
                    {day.date === task.today ? " · 今天" : ""}
                  </h4>
                  <p className="text-sm">
                    {status[day.status] || "状态待核对"} · 已完成 {day.ready}/
                    {task.videosPerDay} 条
                  </p>
                </div>
                {day.errorSummary && (
                  <p className="text-destructive text-sm">{day.errorSummary}</p>
                )}
                {day.status === "NEEDS_ATTENTION" && (
                  <p className="text-muted-foreground text-sm">
                    当天尚未全部完成；已有素材和请求记录已保留。
                  </p>
                )}
                <div className="space-y-4">
                  {day.items.map((item) => (
                    <div key={item.episode} className="space-y-2 border-t pt-4">
                      <p className="font-medium break-words">
                        第 {String(item.episode).padStart(3, "0")} 集 ·{" "}
                        {item.title}
                      </p>
                      <p className="text-muted-foreground text-sm">
                        {status[item.status] || "状态待核对"}
                      </p>
                      <div className="flex flex-wrap gap-3">
                        {item.publicationError && (
                          <p className="text-destructive text-xs">
                            {item.publicationError}
                          </p>
                        )}
                        {item.publicationId && (
                          <Link
                            className="text-primary text-sm underline"
                            href="/short-videos/publications"
                          >
                            进入发布中心审核与排期
                          </Link>
                        )}
                        {item.url && (
                          <Link
                            className="text-primary inline-flex min-h-10 items-center text-sm underline underline-offset-4"
                            href={item.url}
                          >
                            打开作品 {String(item.episode).padStart(3, "0")}
                          </Link>
                        )}
                        {item.packageUrl && (
                          <a
                            className="bg-primary text-primary-foreground inline-flex min-h-10 items-center gap-2 rounded-md px-3 text-sm"
                            href={item.packageUrl}
                          >
                            <Download className="size-4" />
                            下载完整发布包{" "}
                            {String(item.episode).padStart(3, "0")}
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
