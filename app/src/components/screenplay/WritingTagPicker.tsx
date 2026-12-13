"use client";

import { useState } from "react";
import {
  classifyWritingTags,
  isWritingTagDescendant,
  normalizeWritingTags,
  recommendWritingTags,
  WRITING_TAG_GROUPS,
  WRITING_TAG_OPTIONS,
  WRITING_TAG_RULES,
  type WritingTagOption,
} from "@/lib/screenplay/tags";
import type { WritingTagTemplate } from "@/lib/screenplay/types";
import { WRITING_BUTTON, WRITING_INPUT } from "./writing-api";
import { WritingTagTemplates } from "./WritingTagTemplates";

function matchOptions(
  options: WritingTagOption[],
  search: string
): WritingTagOption[] {
  if (!search) return options;
  return options.flatMap((option) => {
    if (WRITING_TAG_OPTIONS.get(option.id)?.path.toLowerCase().includes(search))
      return [option];
    const tags = matchOptions(option.tags, search);
    return tags.length ? [{ ...option, tags }] : [];
  });
}

export function WritingTagPicker({
  tags,
  primaryConflictTag,
  currentTemplate,
  onChange,
  onApplyTemplate,
  disabled,
}: {
  tags: string[];
  primaryConflictTag?: string | null;
  currentTemplate: Pick<WritingTagTemplate, "technique" | "storyPositioning">;
  onChange: (tags: string[], primaryConflictTag?: string | null) => void;
  onApplyTemplate: (template: WritingTagTemplate) => void;
  disabled: boolean;
}) {
  const [showLibrary, setShowLibrary] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const selected = normalizeWritingTags(tags);
  const selection = classifyWritingTags(selected, primaryConflictTag);
  const query = search.trim().toLowerCase();
  const recommendations = recommendWritingTags(selected);
  const { worldCategories, auxiliaryConflicts, background, emotion } =
    WRITING_TAG_RULES;

  function update(next: string[], primary = primaryConflictTag) {
    setNotice("");
    onChange(next, primary);
  }
  function remove(id: string) {
    update(
      selected.filter((tag) => tag !== id),
      selection.primaryConflict === id ? null : primaryConflictTag
    );
  }
  function toggle(id: string) {
    if (selected.includes(id)) return remove(id);
    const option = WRITING_TAG_OPTIONS.get(id);
    if (!option) return;
    // 同一作品的一级世界观默认单选。切换一级时只替换世界观分支。
    const next = normalizeWritingTags([
      ...selected.filter((tag) => {
        const node = WRITING_TAG_OPTIONS.get(tag);
        return (
          option.type !== "world" ||
          node?.type !== "world" ||
          selection.worlds.includes(option.categoryId) ||
          selection.worlds.length < worldCategories ||
          node.categoryId === option.categoryId
        );
      }),
      id,
    ]);
    if (!next.includes(id)) return;
    let primary = primaryConflictTag;
    if (option.type === "conflict") {
      if (
        !selection.conflicts.length ||
        primary === null ||
        (primary && isWritingTagDescendant(id, primary))
      )
        primary = id;
      if (
        primary &&
        classifyWritingTags(next, primary).auxiliaryConflicts.length >
          auxiliaryConflicts
      ) {
        setNotice(
          `辅助冲突最多选择 ${auxiliaryConflicts} 个。可在已选标签中移除一个辅助冲突。`
        );
        return;
      }
    }
    update(next, primary);
  }

  const choices = (options: WritingTagOption[]) => (
    <div className="flex flex-wrap items-start gap-2">
      {options.map(({ id, label, tags: children }) => {
        const branch = children.length > 0;
        const open = branch && (expanded.includes(id) || !!query);
        const active =
          selected.includes(id) ||
          selected.some((tag) => isWritingTagDescendant(tag, id));
        const path = WRITING_TAG_OPTIONS.get(id)?.path;
        return (
          <div
            key={id}
            className={open || query ? "w-full space-y-2" : undefined}
          >
            <div className="inline-flex max-w-full items-stretch">
              <button
                type="button"
                disabled={disabled}
                aria-pressed={selected.includes(id)}
                className={`${WRITING_BUTTON} min-w-0 text-left text-xs ${active ? "border-primary text-primary" : ""}`}
                title={path}
                onClick={() => {
                  if (branch && !open)
                    setExpanded((current) => [...current, id]);
                  toggle(id);
                }}
              >
                {label}
                {query && (
                  <span className="text-muted-foreground block break-words">
                    {path}
                  </span>
                )}
              </button>
              {branch && (
                <button
                  type="button"
                  aria-label={`${open ? "收起" : "展开"}${label}`}
                  aria-expanded={open}
                  disabled={!!query}
                  className={`${WRITING_BUTTON} ml-1 text-xs`}
                  onClick={() =>
                    setExpanded((current) =>
                      open
                        ? current.filter((tag) => tag !== id)
                        : [...current, id]
                    )
                  }
                >
                  {open ? "−" : "+"}
                </button>
              )}
            </div>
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

  const chip = (id: string) => {
    const option = WRITING_TAG_OPTIONS.get(id);
    return (
      <button
        key={id}
        type="button"
        title={option?.path}
        disabled={disabled}
        className="border-primary/30 bg-primary/10 text-primary rounded-full border px-3 py-1 text-xs"
        onClick={() => remove(id)}
      >
        {option?.label ?? id}
        {selection.primaryConflict === id ? " · 主冲突" : ""} ×
      </button>
    );
  };

  const groups = WRITING_TAG_GROUPS.map((group) => ({
    ...group,
    options: matchOptions(group.categories, query),
  })).filter((group) => group.options.length);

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
            onClick={() =>
              update([], primaryConflictTag === undefined ? undefined : null)
            }
          >
            清空标签
          </button>
        </div>
      </div>
      {WRITING_TAG_GROUPS.map((group) => {
        const ids = selected.filter(
          (id) => WRITING_TAG_OPTIONS.get(id)?.type === group.id
        );
        return (
          ids.length > 0 && (
            <div key={group.id} className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs">
                {group.label}
              </span>
              {ids.map(chip)}
            </div>
          )
        );
      })}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {selected.filter((id) => !WRITING_TAG_OPTIONS.has(id)).map(chip)}
      </div>
      {selected.length > 0 && (
        <details className="text-muted-foreground text-xs">
          <summary className="cursor-pointer">查看已选标签路径</summary>
          <ul className="mt-2 space-y-1">
            {selected.map((id) => (
              <li key={id} className="break-words">
                {WRITING_TAG_OPTIONS.get(id)?.path ?? id}
              </li>
            ))}
          </ul>
        </details>
      )}
      {(selection.conflicts.length > 0 || primaryConflictTag === null) && (
        <label className="block max-w-md space-y-1 text-sm">
          <span>主冲突</span>
          <select
            className={WRITING_INPUT}
            aria-label="主冲突"
            value={selection.primaryConflict ?? ""}
            disabled={disabled || !selection.conflicts.length}
            onChange={(event) => update(selected, event.target.value || null)}
          >
            <option value="">先从标签库或模板选择冲突</option>
            {selection.conflicts.map((id) => (
              <option key={id} value={id}>
                {WRITING_TAG_OPTIONS.get(id)?.path}
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="text-muted-foreground text-xs">
        背景 {selection.background.length} 项，建议 {background.min}–
        {background.max} 项。情绪 {selection.emotions.length} 项，建议{" "}
        {emotion.min}–{emotion.max} 项。
      </p>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {showTemplates && (
        <WritingTagTemplates
          current={{
            ...currentTemplate,
            tags: selected,
            primaryConflictTag: selection.primaryConflict,
          }}
          disabled={disabled}
          onApply={onApplyTemplate}
        />
      )}
      {!!recommendations.length && (
        <div className="space-y-1">
          <p className="text-sm font-medium">推荐搭配</p>
          <div className="flex flex-wrap gap-2">
            {recommendations.map((id) => {
              const option = WRITING_TAG_OPTIONS.get(id);
              return (
                <button
                  type="button"
                  key={id}
                  disabled={disabled}
                  title={option?.path}
                  className={`${WRITING_BUTTON} text-xs`}
                  onClick={() => toggle(id)}
                >
                  {option?.label}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {showLibrary && (
        <div className="space-y-4">
          <input
            aria-label="搜索标签"
            placeholder="搜索标签或分类"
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
