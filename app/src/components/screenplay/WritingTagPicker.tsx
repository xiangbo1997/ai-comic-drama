"use client";

import { useState } from "react";
import {
  normalizeWritingTags,
  WRITING_TAG_GROUPS,
  WRITING_TAG_OPTIONS,
  type WritingTagOption,
} from "@/lib/screenplay/tags";
import { WRITING_BUTTON, WRITING_INPUT } from "./writing-api";
import { WritingTagTemplates } from "./WritingTagTemplates";

function matchOptions(
  options: WritingTagOption[],
  search: string
): WritingTagOption[] {
  if (!search) return options;
  return options.flatMap((option) => {
    if (option.label.includes(search)) return [option];
    const tags = matchOptions(option.tags, search);
    return tags.length ? [{ ...option, tags }] : [];
  });
}

export function WritingTagPicker({
  tags,
  onChange,
  disabled,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  disabled: boolean;
}) {
  const [showLibrary, setShowLibrary] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const selected = normalizeWritingTags(tags);
  const remove = (id: string) => onChange(selected.filter((tag) => tag !== id));
  const selectOption = (id: string, isBranch: boolean) => {
    const open = expanded.includes(id) || !!search.trim();
    if (isBranch)
      setExpanded((current) =>
        current.includes(id)
          ? current.filter((tag) => tag !== id)
          : [...current, id]
      );
    if (selected.some((tag) => tag.startsWith(`${id}:`))) return;
    if (selected.includes(id)) {
      if (!isBranch || open) remove(id);
    } else {
      onChange(normalizeWritingTags([...selected, id]));
    }
  };

  const choices = (options: WritingTagOption[]) => (
    <div className="flex flex-wrap items-start gap-2">
      {options.map(({ id, label, tags: children }) => {
        const isBranch = children.length > 0;
        const open = isBranch && (expanded.includes(id) || !!search.trim());
        const active = selected.some(
          (tag) => tag === id || tag.startsWith(`${id}:`)
        );
        return (
          <div key={id} className={open ? "w-full space-y-2" : undefined}>
            <button
              type="button"
              disabled={disabled}
              aria-expanded={isBranch ? open : undefined}
              aria-pressed={selected.includes(id)}
              className={`${WRITING_BUTTON} text-xs ${active ? "border-primary text-primary" : ""}`}
              onClick={() => selectOption(id, isBranch)}
            >
              {label}
            </button>
            {open && (
              <div className="border-border border-l pl-3">
                {choices(children)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const selectedChip = (id: string) => {
    const option = WRITING_TAG_OPTIONS.get(id);
    const label =
      option && id.split(":").length === 2
        ? `${option.label} · 大类`
        : (option?.label ?? id);
    return (
      <button
        key={id}
        type="button"
        title={option?.path}
        disabled={disabled}
        className="border-primary/30 bg-primary/10 text-primary rounded-full border px-3 py-1 text-xs"
        onClick={() => remove(id)}
      >
        {label} ×
      </button>
    );
  };
  const groups = WRITING_TAG_GROUPS.map((group) => ({
    ...group,
    options: matchOptions(group.categories, search.trim()),
  })).filter((group) => group.options.length > 0);

  return (
    <section
      className="border-border space-y-3 rounded-xl border p-4"
      aria-label="标签库"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">体裁标签</h3>
        <div className="flex flex-wrap gap-3 text-xs">
          <button
            type="button"
            className="text-primary underline"
            aria-expanded={showLibrary}
            onClick={() => setShowLibrary(!showLibrary)}
          >
            {showLibrary ? "收起标签库" : "展开标签库"}
          </button>
          <button
            type="button"
            className="text-primary underline"
            aria-expanded={showTemplates}
            onClick={() => setShowTemplates(!showTemplates)}
          >
            标签模板
          </button>
          <button
            type="button"
            disabled={disabled || !selected.length}
            className="text-muted-foreground underline disabled:opacity-50"
            onClick={() => onChange([])}
          >
            清空标签
          </button>
        </div>
      </div>
      {WRITING_TAG_GROUPS.map((group) => {
        const ids = selected.filter((id) => id.startsWith(`${group.id}:`));
        return (
          ids.length > 0 && (
            <div key={group.id} className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">
                {group.label}
              </span>
              {ids.map(selectedChip)}
            </div>
          )
        );
      })}
      {selected.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {selected
            .filter(
              (id) =>
                !WRITING_TAG_GROUPS.some((group) =>
                  id.startsWith(`${group.id}:`)
                )
            )
            .map(selectedChip)}
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          可不选，由 AI 结合故事需求判断。
        </p>
      )}
      {showTemplates && (
        <WritingTagTemplates
          tags={selected}
          disabled={disabled}
          onApply={onChange}
        />
      )}
      {showLibrary && (
        <div className="space-y-4">
          <input
            aria-label="搜索标签"
            placeholder="搜索标签"
            className={WRITING_INPUT}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!groups.length && (
            <p className="text-muted-foreground text-sm">没有匹配的标签</p>
          )}
          {groups.map((group) => (
            <div key={group.id}>
              <h4 className="mb-2 text-sm font-medium">{group.label}</h4>
              {choices(group.options)}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
