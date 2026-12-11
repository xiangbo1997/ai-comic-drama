"use client";

import { useQuery } from "@tanstack/react-query";
import {
  DEFAULT_WRITING_SKILL_OPTIONS,
  type CatalogWritingSkillId,
  type WritingSkillOption,
  type WritingSkillModule,
  writingSkillOptionAvailable,
} from "@/lib/screenplay/skills";
import type { WritingMedium } from "@/lib/screenplay/types";
import { writingRequest, WRITING_BUTTON } from "./writing-api";

export function useWritingSkillCatalog() {
  return useQuery({
    queryKey: ["builtin-writing-skills"],
    queryFn: () => writingRequest<WritingSkillOption[]>("/api/writing-skills"),
    staleTime: 30_000,
  });
}

export function WritingSkillPicker({
  scope,
  selected,
  medium,
  disabled,
  onChange,
}: {
  scope: WritingSkillModule;
  selected: CatalogWritingSkillId[];
  medium: WritingMedium;
  disabled: boolean;
  onChange?: (id: CatalogWritingSkillId, checked: boolean) => void;
}) {
  const catalog = useWritingSkillCatalog();
  const options = (catalog.data ?? DEFAULT_WRITING_SKILL_OPTIONS).filter(
    (option) => writingSkillOptionAvailable(option, scope, medium)
  );
  return (
    <fieldset
      className="border-border space-y-3 rounded-xl border p-4"
      disabled={disabled}
    >
      <legend className="px-1 font-medium">内置 Skill</legend>
      {catalog.data && !options.length && (
        <p className="text-sm">当前模块暂无可用内置 Skill。</p>
      )}
      {catalog.isError && (
        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          role="status"
        >
          <span>暂时无法读取最新 Skill 目录。</span>
          <button
            type="button"
            className={WRITING_BUTTON}
            onClick={() => void catalog.refetch()}
          >
            刷新目录
          </button>
        </div>
      )}
      {options.map((option) => (
        <label
          key={option.id}
          className="border-border has-checked:border-primary/40 has-checked:bg-primary/10 flex min-h-11 gap-3 rounded-lg border p-3 text-sm"
        >
          <input
            type={scope === "planning" ? "radio" : "checkbox"}
            name={scope === "planning" ? "planning-skill" : undefined}
            aria-label={option.label}
            checked={selected.includes(option.id)}
            disabled={!onChange}
            onChange={(event) => onChange?.(option.id, event.target.checked)}
            className="accent-primary mt-1 self-start"
          />
          <span>
            <span className="block font-medium">{option.label}</span>
            <span className="text-muted-foreground mt-1 block text-xs leading-relaxed">
              {option.description}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
