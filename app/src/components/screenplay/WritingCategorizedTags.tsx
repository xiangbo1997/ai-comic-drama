"use client";

import { useState } from "react";
import {
  categorizedWritingTag,
  STORY_TAG_CATEGORIES,
  writingStoryTagCategory,
  writingStoryTagLabel,
  type StoryTagCategory,
} from "@/lib/screenplay/tags";
import { WRITING_BUTTON, WRITING_INPUT } from "./writing-api";

export function WritingCategorizedTags({
  tags,
  recommended,
  disabled,
  onAdd,
  onRemove,
}: {
  tags: string[];
  recommended: string[];
  disabled: boolean;
  onAdd: (id: string) => void;
  onRemove: (id: string) => void;
}) {
  const [custom, setCustom] = useState<
    Partial<Record<StoryTagCategory, string>>
  >({});
  return (
    <div className="grid gap-3 sm:grid-cols-2" aria-label="故事标签">
      {(Object.keys(STORY_TAG_CATEGORIES) as StoryTagCategory[]).map(
        (category) => {
          const { label, options } = STORY_TAG_CATEGORIES[category];
          const selected = tags.filter(
            (tag) => writingStoryTagCategory(tag) === category
          );
          const suggestions = [...new Set(recommended)].filter(
            (tag) =>
              writingStoryTagCategory(tag) === category && !tags.includes(tag)
          );
          const customLabel = custom[category]?.trim() ?? "";
          const addCustom = () => {
            if (!customLabel || tags.length >= 50) return;
            onAdd(categorizedWritingTag(category, customLabel));
            setCustom({ ...custom, [category]: "" });
          };
          return (
            <fieldset
              key={category}
              disabled={disabled}
              className="border-border space-y-2 rounded-lg border p-3"
            >
              <legend className="px-1 text-sm font-medium">{label}</legend>
              <div className="flex flex-wrap gap-1.5">
                {[
                  ...new Set([
                    ...selected,
                    ...options.map((option) =>
                      categorizedWritingTag(category, option)
                    ),
                  ]),
                ].map((id) => (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={tags.includes(id)}
                    disabled={!tags.includes(id) && tags.length >= 50}
                    className={`${WRITING_BUTTON} min-w-0 text-xs break-all ${tags.includes(id) ? "border-primary bg-primary/10 text-primary" : ""}`}
                    onClick={() =>
                      tags.includes(id) ? onRemove(id) : onAdd(id)
                    }
                  >
                    {writingStoryTagLabel(id)}
                  </button>
                ))}
              </div>
              {!!suggestions.length && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted-foreground">AI 推荐</span>
                  {suggestions.map((id) => (
                    <button
                      type="button"
                      className={WRITING_BUTTON}
                      key={id}
                      disabled={tags.length >= 50}
                      onClick={() => onAdd(id)}
                    >
                      添加{writingStoryTagLabel(id)}
                    </button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <input
                  aria-label={`自定义${label}`}
                  placeholder={`自定义${label}`}
                  className={`${WRITING_INPUT} min-w-24 flex-1`}
                  maxLength={60}
                  value={custom[category] ?? ""}
                  onChange={(event) =>
                    setCustom({ ...custom, [category]: event.target.value })
                  }
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      addCustom();
                    }
                  }}
                />
                <button
                  type="button"
                  className={WRITING_BUTTON}
                  disabled={!customLabel || tags.length >= 50}
                  onClick={addCustom}
                >
                  添加
                </button>
              </div>
            </fieldset>
          );
        }
      )}
      {tags.length >= 50 && (
        <p role="status" className="text-sm">
          最多保存 50 个标签，请先移除一项。
        </p>
      )}
    </div>
  );
}
