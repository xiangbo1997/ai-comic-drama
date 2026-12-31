"use client";

import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import type { TimedEpisode } from "@/lib/timed-storyboard";
import { storyboardRequest, withQuery } from "./storyboard-request";

type BatchItem = {
  episodeId: string;
  title: string;
  status: "pending" | "running" | "ready" | "failed" | "unknown" | "skipped";
  error?: string;
  checkpoint?: string;
  board?: TimedEpisode;
  adopted?: boolean;
  stale?: boolean;
};
type Batch = {
  id: string;
  state: "running" | "paused" | "stopped" | "done";
  model: string;
  note?: string;
  items: BatchItem[];
};
const statusLabels = {
  pending: "等待",
  running: "正在生成",
  ready: "候选已完成",
  failed: "未完成",
  unknown: "结果待核对",
  skipped: "已跳过",
};
const stateLabels = {
  running: "正在执行",
  paused: "已暂停",
  stopped: "已停止",
  done: "已结束",
};

export const directorBatchKey = (endpoint: string) => [
  "timed-storyboard-director-batch",
  endpoint,
];

export function DirectorBatchPanel({
  endpoint,
  enabled,
  unit,
  episodes,
  model,
  hasModel,
  block,
  reviewBlock,
  busy,
  onSubmit,
  onReview,
}: {
  endpoint: string;
  /** 从未保存过的工作区没有批次，不用查询。 */
  enabled: boolean;
  unit: string;
  episodes: Array<{ id: string; title: string; disabledReason?: string }>;
  model: ReactNode;
  hasModel: boolean;
  block?: string;
  reviewBlock?: string;
  busy: boolean;
  /** 先保存当前改动，再提交批次。 */
  onSubmit: (episodeIds: string[]) => Promise<void>;
  onReview: (boards: TimedEpisode[]) => void;
}) {
  const client = useQueryClient();
  const key = directorBatchKey(endpoint);
  const [open, setOpen] = useState(false);
  /** 只记录取消勾选的集，新增的集默认选中。 */
  const [excluded, setExcluded] = useState<string[]>([]);
  const [choice, setChoice] = useState<Record<string, boolean>>({});
  const [pending, setPending] = useState<
    "" | "submit" | "stop" | "resume" | "review"
  >("");
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: key,
    queryFn: () =>
      storyboardRequest<{ batch: Batch | null }>(
        withQuery(endpoint, { directorBatch: "1" })
      ),
    enabled,
    retry: false,
    refetchInterval: ({ state }) => {
      const batch = state.data?.batch;
      return batch &&
        (batch.state === "running" ||
          batch.items.some(({ status }) => status === "running"))
        ? 2500
        : false;
    },
  });
  const batch = query.data?.batch;
  const active =
    !!batch &&
    (batch.state === "running" ||
      batch.items.some(({ status }) => status === "running"));
  const ready = batch?.items.filter(({ status }) => status === "ready") ?? [];
  const finished =
    batch?.items.filter(
      ({ status }) => status !== "pending" && status !== "running"
    ).length ?? 0;
  // 完成的集数变化时才重新读取候选内容。
  const boards = useQuery({
    queryKey: [...key, "boards", batch?.id, ready.length],
    queryFn: () =>
      storyboardRequest<{ batch: Batch | null }>(
        withQuery(endpoint, { directorBatch: "1", boards: "1" })
      ),
    enabled: enabled && open && !!ready.length,
    retry: false,
  });
  const results = new Map(
    boards.data?.batch?.id === batch?.id
      ? boards.data?.batch?.items.map((item) => [item.episodeId, item])
      : []
  );
  const wanted = (item: BatchItem) =>
    choice[`${batch?.id}/${item.episodeId}`] ?? (!item.stale && !item.adopted);
  const reviewable = [...results.values()].filter(
    (item) => item.board && wanted(item)
  );
  const available = episodes.filter(({ disabledReason }) => !disabledReason);
  const chosen = available.filter(({ id }) => !excluded.includes(id));
  const resumable =
    !active &&
    batch?.items.some(
      ({ status }) => status === "pending" || status === "failed"
    );
  const run = async (
    action: Exclude<typeof pending, "">,
    task: () => Promise<void>
  ) => {
    setPending(action);
    setError("");
    try {
      await task();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作没有完成");
    } finally {
      setPending("");
    }
  };
  const control = (command: "stop" | "resume") =>
    run(command, async () => {
      client.setQueryData(
        key,
        await storyboardRequest(endpoint, {
          action: "control-batch",
          batchId: batch!.id,
          command,
        })
      );
    });
  const locked = busy || !!pending;

  return (
    <details
      className="border-border bg-card rounded-xl border p-4 text-sm"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        AI 导演细化多{unit}
        {batch &&
          ` · ${stateLabels[batch.state]} ${finished}/${batch.items.length}`}
      </summary>
      <div className="mt-3 space-y-4">
        {query.isError && (
          <p role="alert">
            {query.error.message}{" "}
            <button
              type="button"
              className="text-primary underline"
              onClick={() => void query.refetch()}
            >
              重新读取进度
            </button>
          </p>
        )}
        {batch && (
          <section className="space-y-2" aria-label="整批导演进度">
            <p role="status">
              {stateLabels[batch.state]} · {finished}/{batch.items.length} ·{" "}
              {batch.model}
            </p>
            {batch.note && <p>{batch.note}</p>}
            {batch.state === "stopped" && active && (
              <p>已发出的调用会等它结束，后面的{unit}不再提交。</p>
            )}
            <ul className="border-border max-h-72 divide-y overflow-y-auto rounded-lg border">
              {batch.items.map((item) => {
                const result = results.get(item.episodeId);
                const label = (
                  <span className="min-w-0 flex-1 break-words">
                    {item.title}
                    <span className="text-muted-foreground block text-xs">
                      {result?.adopted
                        ? "已采用"
                        : result?.stale
                          ? "候选已完成，本集已有新修改"
                          : statusLabels[item.status]}
                      {item.checkpoint && ` · ${item.checkpoint}`}
                      {item.error && ` · ${item.error}`}
                    </span>
                  </span>
                );
                return (
                  <li key={item.episodeId}>
                    {result?.board ? (
                      <label className="flex min-h-11 items-start gap-3 px-3 py-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={wanted(result)}
                          onChange={(event) => {
                            const { checked } = event.currentTarget;
                            setChoice((previous) => ({
                              ...previous,
                              [`${batch.id}/${item.episodeId}`]: checked,
                            }));
                          }}
                        />
                        {label}
                      </label>
                    ) : (
                      <div className="flex min-h-11 px-3 py-2">{label}</div>
                    )}
                  </li>
                );
              })}
            </ul>
            {boards.isError && (
              <p role="alert">
                {boards.error.message}{" "}
                <button
                  type="button"
                  className="text-primary underline"
                  onClick={() => void boards.refetch()}
                >
                  重新读取候选
                </button>
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {!!ready.length && (
                <button
                  type="button"
                  className={primary}
                  disabled={locked || !!reviewBlock || !reviewable.length}
                  aria-busy={boards.isFetching || undefined}
                  onClick={() =>
                    onReview(reviewable.map(({ board }) => board!))
                  }
                >
                  {boards.isPending
                    ? "正在读取候选…"
                    : `查看整批候选（${reviewable.length}）`}
                </button>
              )}
              {batch.state === "running" && (
                <button
                  type="button"
                  className={button}
                  disabled={!!pending}
                  aria-busy={pending === "stop" || undefined}
                  onClick={() => void control("stop")}
                >
                  {pending === "stop" ? "正在停止…" : "停止后续生成"}
                </button>
              )}
              {resumable && (
                <button
                  type="button"
                  className={button}
                  disabled={locked}
                  aria-busy={pending === "resume" || undefined}
                  onClick={() => void control("resume")}
                >
                  {pending === "resume" ? "正在继续…" : `继续未完成的${unit}`}
                </button>
              )}
            </div>
            {!!ready.length && reviewBlock && (
              <p className="text-muted-foreground text-xs">{reviewBlock}</p>
            )}
          </section>
        )}
        {!active && (
          <fieldset className="space-y-2" disabled={locked}>
            <legend className="font-medium">选择要细化的{unit}</legend>
            <ul className="border-border max-h-60 divide-y overflow-y-auto rounded-lg border">
              {episodes.map(({ id, title, disabledReason }) => (
                <li key={id}>
                  <label className="flex min-h-11 items-center gap-3 px-3 py-2">
                    <input
                      type="checkbox"
                      disabled={!!disabledReason}
                      checked={!disabledReason && !excluded.includes(id)}
                      onChange={(event) => {
                        const { checked } = event.currentTarget;
                        setExcluded((previous) =>
                          checked
                            ? previous.filter((item) => item !== id)
                            : [...previous, id]
                        );
                      }}
                    />
                    <span className="min-w-0 flex-1 break-words">
                      {title}
                      {disabledReason && (
                        <span className="text-muted-foreground block text-xs">
                          {disabledReason}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <span>文字模型</span>
              {model}
              <button
                type="button"
                className={ready.length ? button : primary}
                disabled={!!block || !hasModel || !chosen.length}
                aria-busy={pending === "submit" || undefined}
                onClick={() =>
                  void run("submit", async () => {
                    await onSubmit(chosen.map(({ id }) => id));
                    await query.refetch();
                  })
                }
              >
                {pending === "submit"
                  ? "正在提交…"
                  : `细化所选 ${chosen.length} ${unit}`}
              </button>
            </div>
            <p className="text-muted-foreground text-xs">
              {block ??
                (hasModel
                  ? `每${unit}至少调用一次文字模型，按所选模型计费。关闭页面后继续，结果先作为候选。`
                  : "请选择已通过连通性测试的文字模型。")}
            </p>
          </fieldset>
        )}
        {error && (
          <p role="alert" className="text-destructive break-words">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}
