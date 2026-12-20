"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ScreenplaySeries,
  ScreenplaySeriesAction,
} from "@/lib/screenplay/series";
import { CreationSeriesProgress } from "@/components/creation-agent/CreationSeriesProgress";
import { writingRequest, WRITING_BUTTON, WRITING_PRIMARY } from "./writing-api";

type Action = ScreenplaySeriesAction["action"];

export function ScreenplaySeriesWorkspace({
  workspaceId,
  accountId,
}: {
  workspaceId: string;
  accountId: string;
}) {
  const client = useQueryClient();
  const queryKey = ["screenplay-series", accountId, workspaceId];
  const endpoint = "/api/screenplay-series/" + encodeURIComponent(workspaceId);
  const [active, setActive] = useState<Action>();
  const [error, setError] = useState("");
  const sending = useRef(false);
  const status = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      writingRequest<ScreenplaySeries>(endpoint, undefined, "GET", signal),
    retry: false,
    enabled: !active,
    refetchInterval: ({ state }) => {
      const phase = state.data?.receipt?.series?.status;
      return phase &&
        ["planning", "running", "waiting_script", "stopping"].includes(phase)
        ? 3000
        : false;
    },
  });
  const data = status.data;
  const receipt = data?.receipt;
  const series = receipt?.series;
  const planning =
    active === "plan" ||
    series?.status === "planning" ||
    series?.status === "waiting_script";
  const stale = !!status.error || !!error;
  function refresh() {
    if (sending.current) return;
    setError("");
    void status.refetch();
  }
  async function submit(action: Action) {
    if (!data || sending.current || stale || status.isFetching) return;
    const expectedVersion = data.version;
    let input: ScreenplaySeriesAction;
    if (action === "plan") input = { action, expectedVersion };
    else if (!series) return;
    else if (action === "confirm")
      input = { action, seriesId: series.id, budget: series.credits };
    else if (action === "resume")
      input = { action, seriesId: series.id, expectedVersion };
    else input = { action, seriesId: series.id };
    sending.current = true;
    setActive(action);
    try {
      await client.cancelQueries({ queryKey });
      const next = await writingRequest<ScreenplaySeries>(endpoint, input);
      if (!next?.receipt?.series) throw new Error("制作回执尚未返回。");
      client.setQueryData(queryKey, next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "无法确认制作进度。");
    } finally {
      setActive(undefined);
      sending.current = false;
    }
  }
  const writing = "/screenplays/" + encodeURIComponent(workspaceId);
  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-8 sm:px-6">
      <nav aria-label="作品操作" className="flex flex-wrap gap-2">
        <Link className={WRITING_BUTTON} href="/screenplays">
          剧本列表
        </Link>
        <Link className={WRITING_BUTTON} href={writing + "?stage=script"}>
          核对剧本正文
        </Link>
        {data?.thread && (
          <Link
            className={WRITING_BUTTON}
            href={"/creation-agent?project=" + encodeURIComponent(data.thread)}
          >
            向主 Agent 提问
          </Link>
        )}
      </nav>
      <header>
        <h1 className="text-xl font-semibold break-words">
          {data?.title || "全剧成片"}
        </h1>
        {data && (
          <p className="text-muted-foreground mt-2 text-sm">
            共 {data.episodeCount} 集 · 剧本工作区版本 {data.version}
          </p>
        )}
      </header>
      {status.isPending && <p role="status">正在读取全剧制作进度…</p>}
      {stale && (
        <div className="space-y-2 text-sm">
          <p role="alert" className="break-words text-amber-300">
            {error || status.error?.message} 请刷新进度，核对后再操作。
          </p>
          {!series && (
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={status.isFetching}
              onClick={refresh}
            >
              {status.isFetching ? "正在刷新制作进度…" : "刷新制作进度"}
            </button>
          )}
        </div>
      )}
      {data && (!series || planning || series.status === "completed") && (
        <section
          aria-label="全剧制作计划"
          className="bg-card space-y-3 rounded-xl border p-4"
        >
          <h2 className="font-medium">全剧制作计划</h2>
          <p className="text-muted-foreground text-sm leading-6">
            手工稿需逐集审核并确认。核对时将关联制作项目，优先使用当前正文的分镜，缺少分镜时自动拆镜。确认积分上限后才开始生成素材、视频和分集
            MP4。
          </p>
          <button
            type="button"
            className={
              WRITING_PRIMARY + " inline-flex min-h-11 items-center gap-2"
            }
            aria-busy={planning || undefined}
            disabled={!!active || planning || stale || status.isFetching}
            onClick={() => void submit(series ? "resume" : "plan")}
          >
            {(planning || active === "resume") && (
              <Loader2
                size={15}
                aria-hidden="true"
                className="motion-safe:animate-spin"
              />
            )}
            {planning || active === "resume"
              ? "正在核对全剧计划…"
              : series
                ? "按当前剧本重新核对计划"
                : "核对全剧制作计划"}
          </button>
        </section>
      )}
      {receipt && series && (
        <CreationSeriesProgress
          receipt={receipt}
          stale={stale}
          refreshing={status.isFetching}
          activeAction={active === "plan" ? undefined : active}
          onAction={(action) => void submit(action)}
          refresh={refresh}
        />
      )}
    </div>
  );
}
