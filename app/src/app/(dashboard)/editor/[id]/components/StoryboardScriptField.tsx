"use client";

import { useId, useRef, useState } from "react";
import { referenceQueryAt } from "@/lib/storyboard-reference-query";
import type { ProjectStoryboardContext } from "@/lib/video-storyboard";

type Member = NonNullable<
  ProjectStoryboardContext["assetSet"]
>["members"][number];

const kindLabel = { character: "角色", location: "场景", prop: "道具" };

export function StoryboardScriptField({
  value,
  onChange,
  members,
  selectedIds,
  onAdd,
}: {
  value: string;
  onChange: (value: string) => void;
  members: Member[];
  selectedIds: string[];
  onAdd: (assetId: string) => Promise<void>;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const id = useId();
  const [match, setMatch] = useState<ReturnType<typeof referenceQueryAt>>(null);
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const candidates = match
    ? members
        .filter(({ name }) =>
          name
            .normalize("NFKC")
            .toLowerCase()
            .includes(match.query.normalize("NFKC").toLowerCase())
        )
        .slice(0, 10)
    : [];

  function updateLookup(element: HTMLTextAreaElement) {
    setMatch(referenceQueryAt(element.value, element.selectionStart));
    setActive(0);
  }

  async function choose(member: Member) {
    if (!match || !input.current || saving) return;
    const end = input.current.selectionStart;
    const insert = `@${member.name} `;
    const next = value.slice(0, match.start) + insert + value.slice(end);
    const caret = match.start + insert.length;
    setSaving(true);
    setError("");
    try {
      if (!selectedIds.includes(member.assetId)) await onAdd(member.assetId);
      onChange(next);
      setMatch(null);
      requestAnimationFrame(() => {
        input.current?.focus();
        input.current?.setSelectionRange(caret, caret);
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "引用保存失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="relative">
      <textarea
        ref={input}
        aria-label="画面描述"
        aria-controls={match ? id : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className="border-border bg-card focus:ring-primary block w-full resize-y rounded-lg border p-3 text-sm leading-relaxed focus:ring-2 focus:outline-none"
        placeholder="写下场景、动作和构图。输入 @ 引用资产"
        rows={10}
        value={value}
        readOnly={saving}
        onChange={(event) => {
          onChange(event.target.value);
          if (!composing.current) updateLookup(event.target);
        }}
        onCompositionStart={() => {
          composing.current = true;
          setMatch(null);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          updateLookup(event.currentTarget);
        }}
        onSelect={(event) => {
          if (!composing.current && !saving) updateLookup(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (!match || composing.current || event.nativeEvent.isComposing)
            return;
          if (event.key === "Escape") {
            setMatch(null);
          } else if (candidates.length && event.key === "ArrowDown") {
            event.preventDefault();
            setActive((index) => (index + 1) % candidates.length);
          } else if (candidates.length && event.key === "ArrowUp") {
            event.preventDefault();
            setActive(
              (index) => (index + candidates.length - 1) % candidates.length
            );
          } else if (event.key === "Enter" && candidates[active]) {
            event.preventDefault();
            void choose(candidates[active]);
          }
        }}
      />
      {match && (
        <div
          id={id}
          className="bg-background border-border mt-1 max-h-56 overflow-y-auto rounded-lg border p-1"
        >
          {candidates.map((member, index) => (
            <button
              type="button"
              key={member.assetId}
              disabled={saving}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void choose(member)}
              className={`block min-h-10 w-full rounded px-2 text-left text-sm ${index === active ? "bg-secondary" : "hover:bg-secondary"}`}
            >
              @{member.name} · {kindLabel[member.kind]}
              {selectedIds.includes(member.assetId) ? " · 已引用" : ""}
            </button>
          ))}
          {!candidates.length && (
            <p className="text-muted-foreground p-2 text-sm">
              {members.length ? "没有匹配的资产" : "请先关联项目资产套装"}
            </p>
          )}
        </div>
      )}
      {saving && (
        <p role="status" className="text-sm">
          正在添加资产引用…
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </div>
  );
}
