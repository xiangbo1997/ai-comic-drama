"use client";

import { WRITING_INPUT as input } from "@/components/screenplay/writing-api";
import {
  CLIP_LIMIT_LABEL,
  clipLimitChoices,
  clipLimitHelp,
  type VideoClipLimit,
} from "@/lib/segment-planning";

/** 一次生成的整段视频最长几秒。分镜设置和“做分镜”旁边用同一个。 */
export function ClipSecondsField({
  value,
  limit,
  disabled,
  onChange,
}: {
  value: number;
  limit?: VideoClipLimit;
  disabled?: boolean;
  onChange: (seconds: number) => void;
}) {
  return (
    <label>
      {CLIP_LIMIT_LABEL}
      <select
        className={input}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      >
        {clipLimitChoices(value, limit).map(({ seconds, text }) => (
          <option key={seconds} value={seconds}>
            {text}
          </option>
        ))}
      </select>
      <span className="text-muted-foreground mt-1 block text-xs">
        {clipLimitHelp(value, limit)}
      </span>
    </label>
  );
}
