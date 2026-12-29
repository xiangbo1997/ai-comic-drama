"use client";
import { useRef, useState } from "react";
import type { DeliveryReceipt, ScreeningMedia } from "@/lib/director-delivery";
import { filmRequest } from "./DirectorOpening";

const labels = {
  passed: "通过",
  failed: "不通过",
  uncertain: "不确定",
  not_run: "未运行",
};
type Action = "comment" | "approve" | "changes";
export function DirectorFilm({
  run,
  media,
  offline,
  refresh,
}: {
  run: DeliveryReceipt;
  media: ScreeningMedia;
  offline: boolean;
  refresh: () => void;
}) {
  const player = useRef<HTMLVideoElement>(null);
  const [at, setAt] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<Action>();
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const film = run.film?.id === media.id ? run.film : undefined;
  const review = film?.review;
  const needsOverride = review?.status !== "passed";
  const title = film ? "整集成片" : "样片 " + media.index;
  const blocked = offline || !!busy;
  const url = film
    ? run.download
    : "/api/video-board-results/" + encodeURIComponent(media.id) + "/content";
  const actionStyle =
    "min-h-11 rounded border border-sky-800 px-3 text-sky-200 disabled:opacity-60";
  function seek(ms: number) {
    if (player.current) {
      player.current.pause();
      player.current.currentTime = ms / 1000;
    }
    setAt(ms);
  }
  async function submit(action: Action) {
    if (blocked) return;
    setBusy(action);
    setError("");
    setSaved("");
    const body = {
      id: run.id,
      sequence: run.sequence,
      targetId: media.id,
      hash: media.hash,
    };
    try {
      await filmRequest(
        action === "comment"
          ? { ...body, action, note, atMs: at }
          : {
              ...body,
              action: "decision",
              approve: action === "approve",
              acceptRisk: action === "approve" && needsOverride,
            }
      );
      if (action === "comment") {
        setNote("");
        setSaved("已记录 " + (at / 1000).toFixed(2) + " 秒的意见。");
      } else
        setSaved(
          action === "approve"
            ? "已确认此版成片，没有对外发布。"
            : "已记录修改决定，请调整剪辑后重新合成。"
        );
    } catch (e) {
      setError(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "连接中断，请核对最新进度。未提交的意见已保留。"
      );
    } finally {
      setBusy(undefined);
      refresh();
    }
  }
  return (
    <section className="my-3 min-w-0 space-y-2">
      <strong>{title}</strong>
      <video
        aria-label={title}
        src={url}
        className="max-h-80 w-full rounded-md bg-black"
        controls
        preload="metadata"
        playsInline
        ref={player}
        onPause={(e) =>
          setAt(
            Math.min(
              media.durationMs - 1,
              Math.round(e.currentTarget.currentTime * 1000)
            )
          )
        }
        onSeeked={(e) =>
          setAt(
            Math.min(
              media.durationMs - 1,
              Math.round(e.currentTarget.currentTime * 1000)
            )
          )
        }
        onError={() => setError("视频暂时无法播放，请刷新进度或核对原订单。")}
      />
      {review && (
        <div className="rounded-md bg-zinc-800 p-2">
          <p>独立审查 · {labels[review.status]}</p>
          {review.story && <p>从成片看懂的故事 · {review.story}</p>}
          <p>{review.weakest}</p>
          {review.atMs != null && (
            <button
              type="button"
              className="min-h-10 text-sky-200"
              onClick={() => seek(review.atMs!)}
            >
              定位到 {(review.atMs / 1000).toFixed(2)} 秒
            </button>
          )}
          <p className="text-xs text-zinc-400">
            技术检测覆盖全片。内容审查仅参考采样和可用转写，请完整观看后决定。
          </p>
        </div>
      )}
      <label className="block">
        暂停或拖动视频，在 {(at / 1000).toFixed(2)} 秒留意见
        <textarea
          className="mt-1 w-full rounded bg-zinc-800 p-2"
          value={note}
          onChange={(e) => {
            setNote(e.target.value);
            setSaved("");
          }}
          disabled={!!busy}
          maxLength={500}
          rows={2}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={actionStyle}
          aria-busy={busy === "comment"}
          disabled={blocked || !note.trim()}
          onClick={() => submit("comment")}
        >
          {busy === "comment" ? "正在记录意见…" : "记录时间点意见"}
        </button>
        {film && !film.decision && (
          <>
            <button
              type="button"
              className={actionStyle}
              aria-busy={busy === "approve"}
              disabled={blocked}
              onClick={() => submit("approve")}
            >
              {busy === "approve"
                ? "正在确认成片…"
                : needsOverride
                  ? "我已完整复核，接受风险并定稿"
                  : "确认本集成片"}
            </button>
            <button
              type="button"
              className={actionStyle}
              aria-busy={busy === "changes"}
              disabled={blocked}
              onClick={() => submit("changes")}
            >
              {busy === "changes" ? "正在记录修改决定…" : "保留原片，继续修改"}
            </button>
          </>
        )}
      </div>
      {film && !film.decision && (
        <p className="text-xs text-zinc-400">
          确认仅记录本版决定，不会对外发布。
        </p>
      )}
      {saved && <p role="status">{saved}</p>}
      {error && (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      )}
    </section>
  );
}
