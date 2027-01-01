"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import {
  episodeTime,
  remainingClips,
  type QueueItem,
  type TimelineItem,
} from "@/lib/episode-timeline";
import { VideoBoardImage } from "./VideoBoardImage";
import { boardReferenceImageHref } from "./VideoBoardPrompt";

export type Take = { id: string; videoUrl?: string; duration?: number };

/** 看这一段，也能把拍好的几段连着看。 */
export function ClipPlayer({
  projectId,
  item,
  playable,
  take,
  takes,
  numbers,
  usedId,
  takeOf,
  onTake,
  onActivate,
  children,
}: {
  projectId: string;
  item: TimelineItem;
  playable: TimelineItem[];
  take?: Take;
  takes: Take[];
  /** 每条的编号，和“逐项核对”“拍摄记录”里一致。 */
  numbers: Map<string, number>;
  usedId?: string;
  takeOf: (item: TimelineItem) => Take | undefined;
  onTake: (id: string) => void;
  onActivate: (id: string) => void;
  children?: ReactNode;
}) {
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [broken, setBroken] = useState("");
  const player = useRef<HTMLVideoElement>(null);
  const playing = queue[0];
  // 手动去看别的段，就停下连播。
  if (
    playing &&
    (playing.cardId !== item.card.id || playing.resultId !== take?.id)
  )
    setQueue([]);
  useEffect(() => {
    const node = player.current;
    if (!node) return;
    if (playing) {
      node.currentTime = 0;
      void node.play().catch(() => undefined);
    }
    return () => node.pause();
  }, [playing, take?.id]);
  const start = () => {
    const next = playable.flatMap((entry) => {
      const found = takeOf(entry);
      return found ? [{ cardId: entry.card.id, resultId: found.id }] : [];
    });
    if (!next.length) return;
    setQueue(next);
    onActivate(next[0].cardId);
  };
  const advance = () => {
    if (!playing) return;
    const next = remainingClips(queue, playable);
    setQueue(next);
    if (next.length) onActivate(next[0].cardId);
  };
  const { card, image, number } = item;
  return (
    <section
      id="video-clip"
      aria-label="看这一段"
      className="border-border bg-card space-y-3 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          第 {Number(number)} 段
          <span className="text-muted-foreground ml-2 text-sm font-normal">
            {episodeTime(item.start)} 到 {episodeTime(item.end)}，
            {card.duration} 秒
          </span>
        </h2>
        {playable.length > 1 && (
          <button
            type="button"
            className={`${button} min-h-10`}
            onClick={playing ? () => setQueue([]) : start}
          >
            {playing ? "停下" : `连着看拍好的 ${playable.length} 段`}
          </button>
        )}
      </div>
      <div
        className="relative mx-auto grid max-h-[52dvh] w-full max-w-full place-items-center overflow-hidden rounded-lg bg-black"
        // 没有画面可看时不占一整屏。
        style={
          take?.videoUrl || image?.mediaId
            ? { aspectRatio: card.aspectRatio.replace(":", "/") }
            : { height: "9rem" }
        }
      >
        {take?.videoUrl ? (
          <video
            key={take.id}
            ref={player}
            src={take.videoUrl}
            aria-label={`第 ${Number(number)} 段视频`}
            controls
            playsInline
            preload="metadata"
            className="h-full max-h-[52dvh] w-full object-contain"
            onEnded={advance}
            onPlaying={() => setBroken("")}
            onError={() => {
              setQueue([]);
              setBroken(take.id);
            }}
          />
        ) : image?.mediaId ? (
          <>
            <VideoBoardImage
              src={boardReferenceImageHref(projectId, image.mediaId)}
              alt={image.name}
              className="h-full max-h-[52dvh] w-full object-contain opacity-60"
            />
            <span className="absolute bottom-3 rounded bg-black/75 px-3 py-1.5 text-sm text-white">
              {item.busy ? "正在拍这一段" : "还没拍，这是参考图"}
            </span>
          </>
        ) : (
          <p className="p-6 text-center text-sm text-neutral-300">
            {item.busy ? "正在拍这一段" : "还没拍"}
          </p>
        )}
        {item.busy && (
          <span className="absolute top-3 right-3 flex items-center gap-2 rounded bg-black/75 px-3 py-1.5 text-sm text-white">
            <LoaderCircle
              size={14}
              className="motion-safe:animate-spin"
              aria-hidden
            />
            正在拍
          </span>
        )}
      </div>
      {broken && broken === take?.id && (
        <p role="alert" className="text-destructive text-sm">
          这条视频没放出来。{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setBroken("");
              player.current?.load();
            }}
          >
            再加载一次
          </button>
        </p>
      )}
      {takes.length > 1 && (
        <div
          role="group"
          aria-label="这一段拍过的"
          className="flex flex-wrap gap-2"
        >
          {takes.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={entry.id === take?.id}
              className="border-border aria-pressed:border-primary aria-pressed:bg-primary/10 min-h-10 rounded-lg border px-3 text-sm"
              onClick={() => {
                setQueue([]);
                onTake(entry.id);
              }}
            >
              第 {numbers.get(entry.id)} 条
              {entry.duration ? `，${entry.duration} 秒` : ""}
              {item.older.some(({ id }) => id === entry.id) && "，改之前拍的"}
              {entry.id === usedId && "，在用"}
            </button>
          ))}
        </div>
      )}
      {children}
    </section>
  );
}
