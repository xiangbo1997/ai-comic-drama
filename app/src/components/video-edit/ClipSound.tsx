"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { getSfxById, SFX_CATEGORIES, SFX_LIBRARY } from "@/lib/sfx-library";
import { canEmphasize } from "@/lib/subtitle-segments";
import { MAX_SFX_PER_CLIP, type VideoEditClip } from "@/lib/video-edit";
import type { GenerationParams } from "@/types/project";

/** 这一段的音效和花字。选了就保存，预览里马上听得到、看得到。 */
export function ClipSound({
  clip,
  params,
  disabled,
  positionRef,
  onSave,
}: {
  clip: VideoEditClip;
  params?: Partial<GenerationParams>;
  disabled: boolean;
  /** 播放器正停在原片的第几毫秒。 */
  positionRef: RefObject<number>;
  onSave: (patch: Partial<GenerationParams>, label: string) => void;
}) {
  const all = params?.sfx ?? [];
  const mine = all.filter(({ sceneId }) => sceneId === clip.sceneId);
  const big = params?.emphasis ?? [];
  const [picked, pick] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const listen = (id: string) => {
    const entry = getSfxById(id);
    if (!entry) return;
    audio.current?.pause();
    audio.current = new Audio(entry.file);
    audio.current.volume = entry.defaultVolume;
    void audio.current.play().catch(() => undefined);
  };
  const add = () => {
    const at = Math.max(0, positionRef.current - clip.startMs);
    onSave(
      {
        sfx: [
          ...all,
          {
            sceneId: clip.sceneId,
            sfxId: picked,
            offsetSec: Number((at / 1_000 / clip.speed).toFixed(1)),
          },
        ],
      },
      "音效"
    );
    pick("");
  };
  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="mb-2 font-medium">
        音效
        <span className="text-muted-foreground ml-2 text-xs font-normal">
          关门、心跳、转场这类声音，一段最多 {MAX_SFX_PER_CLIP}{" "}
          个。加了以后，有转场的地方也会带一声
        </span>
      </legend>
      {mine.map((item) => (
        <div
          key={`${item.sfxId}:${item.offsetSec}:${all.indexOf(item)}`}
          className="flex flex-wrap items-center gap-2 text-sm"
        >
          <span className="min-w-0 flex-1">
            {getSfxById(item.sfxId)?.label ?? "找不到的音效"}
            <span className="text-muted-foreground ml-2 text-xs">
              第 {item.offsetSec} 秒响
            </span>
          </span>
          <button
            type="button"
            className={`${button} min-h-10`}
            onClick={() => listen(item.sfxId)}
          >
            听一下
          </button>
          <button
            type="button"
            className={`${button} min-h-10`}
            aria-label={`去掉音效${getSfxById(item.sfxId)?.label ?? ""}`}
            onClick={() =>
              onSave({ sfx: all.filter((other) => other !== item) }, "音效")
            }
          >
            去掉
          </button>
        </div>
      ))}
      {mine.length < MAX_SFX_PER_CLIP && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="选一个音效"
            className={`${ASSET_INPUT} min-h-11 w-auto min-w-0 flex-1`}
            value={picked}
            onChange={(event) => {
              pick(event.target.value);
              listen(event.target.value);
            }}
          >
            <option value="">选一个音效</option>
            {SFX_CATEGORIES.map(({ id, label }) => (
              <optgroup key={id} label={label}>
                {SFX_LIBRARY.filter(({ category }) => category === id).map(
                  (item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}，{item.durationSec} 秒
                    </option>
                  )
                )}
              </optgroup>
            ))}
          </select>
          <button
            type="button"
            className={`${button} min-h-11`}
            disabled={disabled || !picked}
            onClick={add}
          >
            放在现在看到的地方
          </button>
        </div>
      )}
      {canEmphasize(clip) && (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={big.includes(clip.sceneId)}
            onChange={(event) =>
              onSave(
                {
                  emphasis: event.target.checked
                    ? [...big, clip.sceneId]
                    : big.filter((id) => id !== clip.sceneId),
                },
                "花字"
              )
            }
          />
          这句做成花字，字更大、更显眼
        </label>
      )}
    </fieldset>
  );
}
