"use client";

import type { VideoClipLimit } from "@/lib/segment-planning";
import { ClipSecondsField } from "./ClipSecondsField";
import { WRITING_INPUT as input } from "@/components/screenplay/writing-api";
import { ASPECT_LABELS, type TimedOptions } from "@/lib/timed-storyboard";

export const RHYTHMS = {
  standard: "标准",
  quick: "紧凑",
  hold: "留白",
} as const;

/** 每次拆分镜前都要看的三样。别的设置在“更多”的分镜设置里。 */
export function StoryboardBasics({
  options,
  videoLimit,
  disabled,
  onChange,
}: {
  options: TimedOptions;
  videoLimit?: VideoClipLimit;
  disabled?: boolean;
  onChange: (patch: Partial<TimedOptions>) => void;
}) {
  return (
    <fieldset
      disabled={disabled}
      className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3"
    >
      <ClipSecondsField
        value={options.clipSec}
        limit={videoLimit}
        disabled={options.skill === "seedance_15"}
        onChange={(clipSec) => onChange({ clipSec })}
      />
      <label>
        节奏
        <select
          className={input}
          value={options.rhythm}
          onChange={(event) =>
            onChange({ rhythm: event.target.value as TimedOptions["rhythm"] })
          }
        >
          {Object.entries(RHYTHMS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        画幅
        <select
          className={input}
          value={options.aspect}
          onChange={(event) =>
            onChange({ aspect: event.target.value as TimedOptions["aspect"] })
          }
        >
          {Object.entries(ASPECT_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label} {key}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}
