"use client";

import { useEffect, useState } from "react";
import { RURAL_FAMILY_DRAMA_TEMPLATE } from "@/lib/screenplay/tags";
import type { WritingTagTemplate } from "@/lib/screenplay/types";
import { WRITING_BUTTON, WRITING_INPUT, writingRequest } from "./writing-api";

const templateUrl = "/api/writing-tag-templates";

export function WritingTagTemplates({
  tags,
  disabled,
  onApply,
}: {
  tags: string[];
  disabled: boolean;
  onApply: (tags: string[]) => void;
}) {
  const [templates, setTemplates] = useState<WritingTagTemplate[]>([]);
  const [selection, setSelection] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const selected = [RURAL_FAMILY_DRAMA_TEMPLATE, ...templates].find(
    (template) => template.id === selection
  );
  const custom = !!selected && selected.id !== RURAL_FAMILY_DRAMA_TEMPLATE.id;

  useEffect(() => {
    let active = true;
    void writingRequest<WritingTagTemplate[]>(templateUrl)
      .then((items) => {
        if (active) setTemplates(items);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function mutate(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "模板操作未完成");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="border-border space-y-3 rounded-lg border p-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1 text-sm">
          选择标签模板
          <select
            value={selection}
            onChange={(e) => {
              setSelection(e.target.value);
              setConfirmDelete(false);
            }}
            disabled={disabled || busy}
            className={WRITING_INPUT}
          >
            <option value="">选择模板</option>
            <option value={RURAL_FAMILY_DRAMA_TEMPLATE.id}>
              {RURAL_FAMILY_DRAMA_TEMPLATE.name}（内置）
            </option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={WRITING_BUTTON}
          disabled={disabled || busy || !selected}
          onClick={() => {
            if (!selected) return;
            onApply([...selected.tags]);
            setNotice("标签已套用，请保存故事需求或创建草稿");
          }}
        >
          套用模板
        </button>
        {custom && (
          <button
            type="button"
            className={WRITING_BUTTON}
            disabled={disabled || busy}
            onClick={() => setConfirmDelete(!confirmDelete)}
          >
            {confirmDelete ? "取消删除" : "删除模板"}
          </button>
        )}
        {custom && confirmDelete && (
          <button
            type="button"
            className={WRITING_BUTTON}
            disabled={disabled || busy}
            onClick={() =>
              void mutate(async () => {
                await writingRequest(
                  `${templateUrl}/${encodeURIComponent(selection)}`,
                  undefined,
                  "DELETE"
                );
                setTemplates((items) =>
                  items.filter((item) => item.id !== selection)
                );
                setSelection("");
                setConfirmDelete(false);
                setNotice("标签模板已删除");
              })
            }
          >
            确认删除
          </button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        套用模板会替换当前体裁标签。
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1 text-sm">
          模板名称
          <input
            className={WRITING_INPUT}
            value={name}
            maxLength={80}
            disabled={disabled || busy}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <button
          type="button"
          className={WRITING_BUTTON}
          disabled={disabled || busy || loading || !name.trim() || !tags.length}
          onClick={() =>
            void mutate(async () => {
              const saved = await writingRequest<WritingTagTemplate>(
                templateUrl,
                { name, tags }
              );
              setTemplates((items) => [
                saved,
                ...items.filter((item) => item.id !== saved.id),
              ]);
              setSelection(saved.id);
              setName("");
              setConfirmDelete(false);
              setNotice("标签模板已保存");
            })
          }
        >
          保存为模板
        </button>
      </div>
      {loadFailed && (
        <p className="text-destructive text-sm" role="alert">
          个人模板读取失败，请重新打开标签模板。
        </p>
      )}
      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-muted-foreground text-sm" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
