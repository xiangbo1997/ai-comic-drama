"use client";

import {
  STORY_CARD_FIELDS,
  STORY_CARD_KEYS,
  type StoryCardField,
} from "@/lib/screenplay/story-card";

/** 故事卡的四句话。每句都能直接改，新建页和写作页共用。 */
export function StoryCardFields({
  value,
  disabled,
  placeholder,
  onChange,
}: {
  value: Record<StoryCardField, string>;
  disabled?: boolean;
  placeholder?: Partial<Record<StoryCardField, string>>;
  onChange: (field: StoryCardField, text: string) => void;
}) {
  return (
    <div className="divide-border divide-y">
      {STORY_CARD_KEYS.map((key) => (
        <label
          key={key}
          className="grid gap-1 py-3 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-4"
        >
          <span className="text-primary pt-2 text-sm font-medium">
            {STORY_CARD_FIELDS[key].label}
          </span>
          <textarea
            value={value[key]}
            disabled={disabled}
            placeholder={placeholder?.[key]}
            maxLength={2000}
            rows={2}
            onChange={(event) => onChange(key, event.target.value)}
            className="hover:border-border focus:border-border focus:ring-primary field-sizing-content w-full resize-none rounded-lg border border-transparent bg-transparent px-3 py-2 text-base leading-7 focus:ring-2 focus:outline-none disabled:opacity-60"
          />
        </label>
      ))}
    </div>
  );
}
