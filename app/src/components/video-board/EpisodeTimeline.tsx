"use client";

import { VideoBoardImage } from "./VideoBoardImage";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clapperboard,
  Film,
  LoaderCircle,
  Play,
  Square,
} from "lucide-react";
import {
  buildEpisodeTimeline,
  episodeTime,
  nextIssue,
  remainingClips,
  type QueueItem,
  type TimelineInput,
  type TimelineItem,
} from "@/lib/episode-timeline";
import { boardReferenceImageHref } from "./VideoBoardPrompt";

type Props = TimelineInput & {
  activeId: string;
  onActivate: (id: string) => void;
  selected: string[];
  onSelect: (ids: string[]) => void;
  projectId: string;
};

function useTimeline({
  cards,
  savedCards,
  groups,
  submitting,
  unknown,
  chosen,
}: Props) {
  return useMemo(
    () =>
      buildEpisodeTimeline({
        cards,
        savedCards,
        groups,
        submitting,
        unknown,
        chosen,
      }),
    [cards, savedCards, groups, submitting, unknown, chosen]
  );
}

function Status({ item }: { item: TimelineItem }) {
  const tone = item.attention
    ? "text-amber-600 dark:text-amber-300"
    : item.busy
      ? "text-primary"
      : item.result
        ? "text-emerald-700 dark:text-emerald-300"
        : "text-muted-foreground";
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 text-xs ${tone}`}>
      {item.busy ? (
        <LoaderCircle size={12} className="motion-safe:animate-spin" />
      ) : item.attention ? (
        <CircleAlert size={12} />
      ) : (
        <span className="size-1.5 rounded-full bg-current" />
      )}
      {item.label}
    </span>
  );
}

export function EpisodeTimeline(props: Props) {
  const { activeId, onActivate, selected, onSelect, projectId } = props;
  const { items, playable, duration } = useTimeline(props);
  const track = useRef<HTMLDivElement>(null);
  const index = items.findIndex((item) => item.card.id === activeId);
  const issue = nextIssue(items, activeId);
  const count = items.filter((item) => item.attention).length;
  // 只滚动胶片条，连播切片时保留编辑器、播放器在页面中的位置。
  useEffect(() => {
    const row = track.current;
    const item = row?.children[index] as HTMLElement | undefined;
    if (!row || !item) return;
    const bounds = row.getBoundingClientRect();
    const clip = item.getBoundingClientRect();
    if (clip.left < bounds.left) row.scrollLeft += clip.left - bounds.left;
    else if (clip.right > bounds.right)
      row.scrollLeft += clip.right - bounds.right;
  }, [activeId, index]);
  if (!items.length) return null;

  return (
    <section
      aria-label="整集时间线"
      className="border-border bg-card min-w-0 rounded-xl border px-3 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold">
            <Film size={15} className="text-primary" />
            整集时间线
          </h2>
          <span className="text-muted-foreground text-xs tabular-nums">
            计划 {episodeTime(duration)}
          </span>
          <span className="text-xs tabular-nums">
            本版完成 {playable.length}/{items.length}
          </span>
          <div
            role="progressbar"
            aria-label="当前版本完成进度"
            aria-valuenow={playable.length}
            aria-valuemin={0}
            aria-valuemax={items.length}
            className="bg-secondary h-1.5 w-full overflow-hidden rounded-full sm:w-24"
          >
            <div
              className="bg-primary h-full rounded-full"
              style={{ width: (playable.length / items.length) * 100 + "%" }}
            />
          </div>
        </div>
        <div className="flex items-center gap-1 max-sm:w-full">
          <button
            type="button"
            disabled={!issue}
            onClick={() => issue && onActivate(issue.card.id)}
            className="text-primary hover:bg-secondary mr-auto flex min-h-9 items-center gap-1 rounded px-1.5 text-xs disabled:opacity-50"
          >
            <CircleAlert size={14} />
            下一处待处理 · {count}
          </button>
          {[-1, 1].map((step) => (
            <button
              type="button"
              key={step}
              aria-label={step < 0 ? "上一片段" : "下一片段"}
              disabled={!items[index + step]}
              onClick={() => onActivate(items[index + step].card.id)}
              className="hover:bg-secondary grid size-9 place-items-center rounded-md disabled:opacity-30"
            >
              {step < 0 ? (
                <ChevronLeft size={16} />
              ) : (
                <ChevronRight size={16} />
              )}
            </button>
          ))}
        </div>
      </div>
      <div
        ref={track}
        className="flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain py-1 [scrollbar-width:thin]"
      >
        {items.map((item) => {
          const { card, number, image, start, end } = item;
          const active = activeId === card.id;
          const checked = selected.includes(card.id);
          return (
            <div
              key={card.id}
              className={`relative w-40 shrink-0 rounded-lg border ${active ? "border-primary bg-primary/10" : "border-border bg-background/60 hover:border-primary/60"}`}
            >
              <button
                type="button"
                aria-label={`预览片段 ${number} · ${card.title} · ${item.label}`}
                title={card.title}
                aria-current={active ? "step" : undefined}
                onClick={() => onActivate(card.id)}
                className="focus-visible:outline-primary w-full rounded-lg p-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2"
              >
                <span className="flex items-center justify-between gap-1">
                  <span className="flex h-8 min-w-0 items-center gap-1.5">
                    {image?.mediaId ? (
                      <VideoBoardImage
                        loading="lazy"
                        src={boardReferenceImageHref(projectId, image.mediaId)}
                        alt=""
                        className="bg-muted h-8 w-10 shrink-0 rounded object-cover"
                      />
                    ) : (
                      <span className="bg-secondary text-muted-foreground grid h-8 w-10 shrink-0 place-items-center rounded">
                        {item.result ? (
                          <Play size={16} />
                        ) : (
                          <Clapperboard size={16} />
                        )}
                      </span>
                    )}
                    <span className="min-w-0 text-xs">
                      <span className="block font-semibold">片段 {number}</span>
                      <span className="text-muted-foreground block max-w-[66px] truncate">
                        {card.title}
                      </span>
                    </span>
                  </span>
                </span>
                <span className="text-muted-foreground mt-2 flex items-center justify-between text-xs tabular-nums">
                  <span>
                    {episodeTime(start)}–{episodeTime(end)}
                  </span>
                  <span>{card.duration} 秒</span>
                </span>
                <span className="mt-1 flex">
                  <Status item={item} />
                </span>
              </button>
              <label className="absolute top-0 right-0 grid size-9 cursor-pointer place-items-center">
                <input
                  type="checkbox"
                  aria-label={`选择片段 ${number}`}
                  className="accent-primary size-4"
                  checked={checked}
                  onChange={() =>
                    onSelect(
                      checked
                        ? selected.filter((id) => id !== card.id)
                        : [...selected, card.id]
                    )
                  }
                />
              </label>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function EpisodePreview(props: Props) {
  const { activeId, onActivate, projectId } = props;
  const { items, playable } = useTimeline(props);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [feedback, setFeedback] = useState<{
    id: string;
    message: string;
    retry?: boolean;
  }>();
  const player = useRef<HTMLVideoElement>(null);
  const current = items.find((item) => item.card.id === activeId);
  const playing = queue[0];
  const chosen = (item: TimelineItem) =>
    item.candidates.find((r) => r.id === picks[item.card.id]) ?? item.result;
  const result =
    current &&
    (current.candidates.find((r) => r.id === playing?.resultId) ??
      chosen(current));
  // 手动选到别的片段或修改了输入，立刻退出本次连播。旧候选不补位。
  if (
    playing &&
    (activeId !== playing.cardId || result?.id !== playing.resultId)
  )
    setQueue([]);
  useEffect(() => {
    const node = player.current;
    if (!node) return;
    let stopped = false;
    if (playing) {
      node.currentTime = 0;
      void node.play().catch(() => {
        if (stopped || player.current !== node || node.error) return;
        setFeedback({
          id: playing.resultId,
          message: "连播已暂停，请使用播放器继续预览。",
        });
      });
    }
    return () => {
      stopped = true;
      node.pause();
    };
  }, [playing, result?.id]);

  if (!current) return null;
  const { card, image, number } = current;
  function start() {
    const next = playable.flatMap((item) => {
      const video = chosen(item);
      return video ? [{ cardId: item.card.id, resultId: video.id }] : [];
    });
    if (!next.length) return;
    setFeedback(undefined);
    setQueue(next);
    onActivate(next[0].cardId);
  }
  function advance() {
    if (!playing) return;
    const next = remainingClips(queue, playable);
    setQueue(next);
    if (next.length) onActivate(next[0].cardId);
    else setFeedback({ id: playing.resultId, message: "本版可用片段已播完。" });
  }
  return (
    <section
      aria-label="片段预览"
      className="border-border bg-card min-w-0 space-y-3 rounded-xl border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">片段预览 · {number}</h2>
        <Status item={current} />
      </div>
      <div
        className="relative mx-auto grid max-h-[46dvh] w-full min-w-0 place-items-center overflow-hidden rounded-lg bg-black lg:max-h-[max(13rem,calc(100dvh-35rem))]"
        style={{ aspectRatio: card.aspectRatio.replace(":", "/") }}
      >
        {result?.videoUrl ? (
          <video
            ref={player}
            key={result.id}
            src={result.videoUrl}
            aria-label={`片段 ${number} 本版视频`}
            controls
            playsInline
            preload="metadata"
            className="h-full max-h-[46dvh] w-full object-contain lg:max-h-[max(13rem,calc(100dvh-35rem))]"
            onPlaying={() => setFeedback(undefined)}
            onEnded={advance}
            onError={() => {
              setQueue([]);
              setFeedback({
                id: result.id,
                retry: true,
                message: "视频读取失败，请重载本段或选择其他候选。",
              });
            }}
          />
        ) : image?.mediaId ? (
          <>
            <VideoBoardImage
              src={boardReferenceImageHref(projectId, image.mediaId)}
              alt={image.name}
              className="h-full max-h-[46dvh] w-full object-contain lg:max-h-[max(13rem,calc(100dvh-35rem))]"
            />
            <span className="absolute bottom-2 left-2 rounded bg-black/75 px-2 py-1 text-xs text-white">
              {card.startImageReferenceId === image.id ? "起画图" : "素材参考"}
            </span>
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 p-3 text-center text-xs leading-5 text-neutral-300">
            <Clapperboard size={24} />
            {current.busy
              ? "正在等待本段视频"
              : current.label === "待核对"
                ? "请先核对原任务"
                : card.predecessorCardId
                  ? "本段使用前卡尾帧"
                  : "添加素材后可在这里查看参考图"}
          </div>
        )}
        {current.busy && !result && image?.mediaId && (
          <div className="absolute inset-0 grid place-items-center bg-black/25 p-3 text-xs text-white">
            <div className="flex items-center gap-2 rounded-lg bg-black/70 p-3">
              <LoaderCircle
                size={16}
                className="shrink-0 motion-safe:animate-spin"
              />
              <span>{current.label}，完成后自动更新</span>
            </div>
          </div>
        )}
      </div>
      <div className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums">
        <span>计划 {card.duration} 秒</span>
        {result && (
          <span>
            {result.duration ? `实测 ${result.duration} 秒` : "实测时长待核对"}
          </span>
        )}
        {result && <span>输入版本 {card.version}</span>}
        {!result && (
          <span>{current.dirty ? "草稿尚未保存" : "本版暂无成片"}</span>
        )}
      </div>
      {result && current.candidates.length > 1 && (
        <select
          aria-label="切换预览候选"
          className="border-border bg-background min-h-10 w-full rounded border px-2 text-sm"
          value={result.id}
          onChange={(event) => {
            setQueue([]);
            setFeedback(undefined);
            setPicks({ ...picks, [activeId]: event.target.value });
          }}
        >
          {current.candidates.map((r, i) => (
            <option key={r.id} value={r.id}>
              候选 {i + 1}
              {r.duration ? ` · ${r.duration} 秒` : ""}
              {r.id === props.chosen[activeId] ? " · 已选下载" : ""}
            </option>
          ))}
        </select>
      )}
      {feedback && feedback.id === result?.id && (
        <div role="status" className="text-primary text-xs">
          {feedback.message}
          {feedback.retry && (
            <button
              type="button"
              className="ml-1 underline"
              onClick={() => {
                setFeedback(undefined);
                player.current?.load();
              }}
            >
              重载本段
            </button>
          )}
        </div>
      )}
      <button
        type="button"
        className="bg-secondary hover:bg-muted flex min-h-11 w-full items-center justify-center gap-2 rounded-md text-sm font-medium disabled:opacity-50"
        disabled={!playable.length}
        onClick={playing ? () => setQueue([]) : start}
      >
        {playing ? <Square size={15} /> : <Play size={15} />}
        {playing ? "停止连播" : "连续预览"}
      </button>
      <p className="text-muted-foreground text-center text-xs">
        本版可播 {playable.length} 段 · 跳过 {items.length - playable.length} 段
      </p>
    </section>
  );
}
