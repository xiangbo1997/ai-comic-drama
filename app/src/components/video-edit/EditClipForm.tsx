"use client";

import { useState, type RefObject } from "react";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { MAX_SUBTITLE_TEXT_LENGTH } from "@/lib/subtitle-overrides";
import { buildSubtitleSourceText } from "@/lib/subtitle-segments";
import { videoEditDuration, type VideoEditClip } from "@/lib/video-edit";
import { FILTERS } from "./edit-api";

export type ClipChange = Partial<
  Pick<
    VideoEditClip,
    "startMs" | "endMs" | "speed" | "filter" | "speechStartMs"
  >
> & { subtitleText?: string | null };

const seconds = (ms: number) => String(Number((ms / 1_000).toFixed(2)));
/** 正在改、还没存上的内容。存上或撤销以后，跟着存下来的走。 */
function useDraft(saved: string) {
  const [draft, setDraft] = useState<string>();
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setDraft(undefined);
  }
  return [draft, setDraft] as const;
}
const SPEEDS = [0.75, 1, 1.25, 1.5];

/** 填秒数，离开输入框就保存。填错了回到原来的。 */
function Seconds({
  label,
  hint,
  ms,
  max,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  ms: number;
  max: number;
  disabled: boolean;
  onChange: (ms: number) => void;
}) {
  const [draft, setDraft] = useDraft(seconds(ms));
  return (
    <label className="block space-y-1 text-sm">
      <span>{label}</span>
      <span className="flex items-center gap-2">
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step={0.1}
          disabled={disabled}
          className={`${ASSET_INPUT} min-h-11 max-w-28`}
          value={draft ?? seconds(ms)}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (draft === undefined) return;
            const next = Math.min(
              Math.max(0, Math.round(Number(draft) * 1_000)),
              max
            );
            if (Number.isFinite(next) && next !== ms) onChange(next);
            else setDraft(undefined);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
        秒
      </span>
      {hint && (
        <span className="text-muted-foreground block text-xs">{hint}</span>
      )}
    </label>
  );
}

/** 这一段怎么剪。每改一处就保存，不用点保存。 */
export function EditClipForm({
  clip,
  disabled,
  recognizing,
  positionRef,
  onChange,
  onRecognize,
}: {
  clip: VideoEditClip;
  disabled: boolean;
  recognizing: boolean;
  /** 播放器正停在原片的第几毫秒。 */
  positionRef: RefObject<number>;
  onChange: (change: ClipChange) => void;
  onRecognize: () => void;
}) {
  const saved = buildSubtitleSourceText(clip);
  const [words, setWords] = useDraft(saved);
  const [hint, setHint] = useState("");
  const [fast, setFast] = useState("");
  const tail = clip.sourceDurationMs - clip.endMs;
  const sound = !!clip.audioUrl || clip.hasEmbeddedAudio;
  const trim = (change: { startMs?: number; endMs?: number }) => {
    const startMs = change.startMs ?? clip.startMs;
    const endMs = change.endMs ?? clip.endMs;
    if (endMs - startMs < 200) {
      setHint("剩下的太短了，没有改。至少留 0.2 秒。");
      return;
    }
    setHint("");
    onChange({ startMs, endMs });
  };
  return (
    <div className="space-y-5">
      <fieldset className="space-y-3" disabled={disabled}>
        <legend className="mb-2 font-medium">
          掐头去尾
          <span className="text-muted-foreground ml-2 text-xs font-normal">
            原片 {seconds(clip.sourceDurationMs)} 秒，现在放{" "}
            {videoEditDuration(clip).toFixed(1)} 秒
          </span>
        </legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <Seconds
              label="开头掐掉"
              ms={clip.startMs}
              max={clip.sourceDurationMs}
              disabled={disabled}
              onChange={(startMs) => trim({ startMs })}
            />
            <button
              type="button"
              className={`${button} min-h-10`}
              onClick={() => trim({ startMs: Math.round(positionRef.current) })}
            >
              从现在看到的地方开始
            </button>
          </div>
          <div className="space-y-2">
            <Seconds
              label="结尾掐掉"
              ms={tail}
              max={clip.sourceDurationMs}
              disabled={disabled}
              onChange={(cut) => trim({ endMs: clip.sourceDurationMs - cut })}
            />
            <button
              type="button"
              className={`${button} min-h-10`}
              onClick={() => trim({ endMs: Math.round(positionRef.current) })}
            >
              到现在看到的地方结束
            </button>
          </div>
        </div>
        {(clip.startMs > 0 || tail > 0) && (
          <button
            type="button"
            className="text-sm underline"
            onClick={() => trim({ startMs: 0, endMs: clip.sourceDurationMs })}
          >
            掐掉的都放回来
          </button>
        )}
        {hint && (
          <p
            role="alert"
            className="text-sm text-amber-700 dark:text-amber-300"
          >
            {hint}
          </p>
        )}
      </fieldset>
      <fieldset disabled={disabled}>
        <legend className="mb-2 font-medium">快慢</legend>
        <div className="flex flex-wrap items-center gap-2">
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              aria-pressed={clip.speed === speed}
              className={`${button} aria-pressed:border-primary aria-pressed:bg-primary/10 min-h-11`}
              onClick={() => {
                setFast("");
                onChange({ speed });
              }}
            >
              {speed === 1 ? "正常" : `${speed} 倍`}
            </button>
          ))}
          <label className="flex items-center gap-2 text-sm">
            别的
            <input
              key={clip.speed}
              type="number"
              inputMode="decimal"
              aria-label="放几倍快，0.25 到 4"
              min={0.25}
              max={4}
              step={0.05}
              className={`${ASSET_INPUT} min-h-11 max-w-20`}
              defaultValue={SPEEDS.includes(clip.speed) ? "" : clip.speed}
              onBlur={(event) => {
                const speed = Number(event.target.value);
                const text = event.target.value;
                if (!text || speed === clip.speed) return setFast("");
                if (speed >= 0.25 && speed <= 4) {
                  setFast("");
                  return onChange({ speed });
                }
                setFast("没有改。只能填 0.25 到 4。");
                event.target.value = SPEEDS.includes(clip.speed)
                  ? ""
                  : String(clip.speed);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
            倍
          </label>
        </div>
        {fast && (
          <p
            role="alert"
            className="mt-2 text-sm text-amber-700 dark:text-amber-300"
          >
            {fast}
          </p>
        )}
      </fieldset>
      <div className="space-y-2">
        <label className="block space-y-2">
          <span className="font-medium">字幕</span>
          <textarea
            aria-label="字幕"
            className={ASSET_INPUT}
            rows={3}
            maxLength={MAX_SUBTITLE_TEXT_LENGTH}
            disabled={disabled}
            value={words ?? saved}
            onChange={(event) => setWords(event.target.value)}
            onBlur={() => {
              if (words === undefined) return;
              if (words.trim() === saved) setWords(undefined);
              else onChange({ subtitleText: words.trim() });
            }}
          />
        </label>
        <p className="text-muted-foreground text-xs">
          只改这一段显示的字，不改台词的声音。清空就不显示字幕。
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`${button} min-h-10`}
            disabled={disabled || !sound}
            title={sound ? undefined : "这一段没有声音"}
            onClick={onRecognize}
          >
            {recognizing ? "正在听…" : "听声音写字幕"}
          </button>
          {clip.subtitleText !== undefined &&
            !!(clip.dialogue || clip.narration) && (
              <button
                type="button"
                className={`${button} min-h-10`}
                disabled={disabled}
                onClick={() => onChange({ subtitleText: null })}
              >
                换回台词
              </button>
            )}
        </div>
        {sound && (
          <p className="text-muted-foreground text-xs">
            听声音写字幕用你自己的文字模型，按它的价钱收费。
          </p>
        )}
      </div>
      {clip.audioUrl && (
        <Seconds
          label="台词晚一点开始"
          hint="从这一段开头算，配音和字幕一起往后挪。"
          ms={clip.speechStartMs ?? 0}
          max={clip.sourceDurationMs}
          disabled={disabled}
          onChange={(speechStartMs) => onChange({ speechStartMs })}
        />
      )}
      <label className="block space-y-2">
        <span className="font-medium">滤镜</span>
        <select
          className={`${ASSET_INPUT} min-h-11`}
          disabled={disabled}
          value={clip.filter ?? ""}
          onChange={(event) =>
            onChange({
              filter:
                FILTERS.find(([name]) => name === event.target.value)?.[0] ??
                null,
            })
          }
        >
          <option value="">不加</option>
          {FILTERS.map(([name, label]) => (
            <option key={name} value={name}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
