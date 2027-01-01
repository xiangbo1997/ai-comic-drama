"use client";

import { useState } from "react";
import { clipShotTexts, editClipShot } from "@/lib/video-clip-view";

/** 一个镜头一个框，只改画面、动作和台词。 */
export function ClipShotEditor({
  prompt,
  titles,
  disabled,
  onChange,
}: {
  prompt: string;
  titles: string[];
  disabled: boolean;
  onChange: (prompt: string) => void;
}) {
  // 输入时保留作者打的空行，离开后再按整理好的显示。
  const [draft, setDraft] = useState<{ index: number; text: string }>();
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {clipShotTexts(prompt).map((text, index) => (
        <label key={index} className="block min-w-0 text-sm">
          <span className="text-muted-foreground text-xs">
            {titles[index] ?? `镜头 ${index + 1}`}
          </span>
          <textarea
            aria-label={`镜头 ${index + 1} 拍什么`}
            className="border-border bg-background mt-1 block min-h-32 w-full resize-y rounded-lg border p-3 leading-6"
            disabled={disabled}
            value={draft?.index === index ? draft.text : text}
            onChange={(event) => {
              setDraft({ index, text: event.target.value });
              onChange(editClipShot(prompt, index, event.target.value));
            }}
            onBlur={() => setDraft(undefined)}
          />
        </label>
      ))}
    </div>
  );
}
