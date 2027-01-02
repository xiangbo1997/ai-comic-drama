"use client";
import { useState } from "react";
import { clipLimits, paceGuide } from "@/lib/segment-planning";

export function ClipLimit({
  initial,
  episode,
  disabled,
  busy,
  onApply,
  retained,
  confirmUsage,
  max = 30,
}: {
  /** 现在的视频模型一次最多拍几秒。 */
  max?: number;
  initial: number;
  episode: number;
  retained?: number;
  confirmUsage?: boolean;
  disabled: boolean;
  busy?: boolean;
  onApply: (seconds: number) => Promise<void>;
}) {
  const [seconds, setSeconds] = useState(initial);
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);
  const waiting = busy || saving;
  const [checked, setChecked] = useState(false);
  const changed = !!retained && seconds !== initial;

  const label = "第 " + episode + " 集每段视频最长";
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-xs text-zinc-200">
      <p className="pb-2 leading-5 text-zinc-300">
        复杂段落会拆小处理，补正也可能计费。本轮文字请求上限为剩余原分段数的两倍。
      </p>
      {confirmUsage && (
        <label className="flex items-center gap-2 pb-2">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled || waiting}
            onChange={(event) => setChecked(event.target.checked)}
          />
          已核对上次调用和用量，确认继续可能产生费用
        </label>
      )}
      {changed && (
        <p className="pb-2 text-amber-200">
          更改上限将从头生成，不会复用已核对的 {retained} 镜。
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          {label}
          <select
            className="rounded border border-zinc-600 bg-zinc-800 px-2 py-2"
            disabled={disabled || waiting}
            value={seconds}
            onChange={(e) => {
              setSeconds(Number(e.target.value));
              setFeedback("");
            }}
          >
            {clipLimits
              .filter((s) => s <= max || s === seconds)
              .map((s) => (
                <option key={s} value={s}>
                  {s} 秒
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          className="rounded bg-sky-700 px-3 py-2 text-white hover:bg-sky-600 disabled:opacity-60"
          disabled={disabled || waiting || (confirmUsage && !checked)}
          onClick={async () => {
            setFeedback("");
            setSaving(true);
            try {
              await onApply(seconds);
            } catch (error) {
              setFeedback(
                error instanceof Error ? error.message : "保存失败，请重试。"
              );
            } finally {
              setSaving(false);
            }
          }}
        >
          {waiting
            ? "正在生成第 " + episode + " 集分镜…"
            : retained
              ? (changed ? "重新生成第 " : "接续第 ") + episode + " 集分镜"
              : "按此上限生成第 " + episode + " 集分镜"}
        </button>
      </div>
      {feedback && <p role="status">{feedback}</p>}
    </div>
  );
}

/** 作品名下面的每段视频最长几秒。选了就保存，只管以后拆的分镜。 */
export function ClipDefault({
  value,
  disabled,
  onApply,
}: {
  value: number;
  disabled: boolean;
  onApply: (seconds: number) => Promise<void>;
}) {
  const [saving, setSaving] = useState<number>();
  const [feedback, setFeedback] = useState("");
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <label className="inline-flex items-center gap-1">
        每段视频最长
        <select
          className="min-h-9 rounded border border-zinc-700 bg-[#181c23] px-1.5"
          title={paceGuide}
          disabled={disabled || saving !== undefined}
          value={saving ?? value}
          onChange={async (event) => {
            const seconds = Number(event.target.value);
            setSaving(seconds);
            setFeedback("");
            try {
              await onApply(seconds);
              setFeedback("已保存，下次拆分镜时用。");
            } catch (error) {
              setFeedback(
                error instanceof Error ? error.message : "没存上，请再选一次。"
              );
            } finally {
              setSaving(undefined);
            }
          }}
        >
          {clipLimits.map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds} 秒
            </option>
          ))}
        </select>
      </label>
      {feedback && <span role="status">{feedback}</span>}
    </span>
  );
}
