"use client";

import { useEffect, useRef, useState } from "react";
import { WritingTagTemplateInputZ } from "@/lib/screenplay/contracts";
import { BUILTIN_WRITING_TAG_TEMPLATES } from "@/lib/screenplay/tag-presets";
import {
  classifyWritingTags,
  resolveWritingTagLabels,
} from "@/lib/screenplay/tags";
import { WRITING_TECHNIQUES } from "@/lib/screenplay/techniques";
import type { WritingTagTemplate } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import { WRITING_BUTTON, WRITING_INPUT, writingRequest } from "./writing-api";

const templateUrl = "/api/writing-tag-templates";
type TemplateContent = Omit<
  WritingTagTemplate,
  "id" | "createdAt" | "updatedAt" | "name" | "description"
>;

function templateInput(template: WritingTagTemplate) {
  return {
    name: template.name,
    description: template.description,
    tags: template.tags,
    primaryConflictTag: template.primaryConflictTag,
    technique: template.technique,
    storyPositioning: template.storyPositioning,
  };
}

function exportTemplate(template: WritingTagTemplate) {
  const file = new Blob(
    [JSON.stringify({ version: 1, ...templateInput(template) }, null, 2)],
    { type: "application/json" }
  );
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${template.name.replace(/[\\/:*?"<>|]/g, "_")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function selectedTemplateDetails(template: WritingTagTemplate) {
  const selection = classifyWritingTags(
    template.tags,
    template.primaryConflictTag
  );
  return [
    ["世界观", selection.worlds],
    ["背景设定", selection.background],
    ["主冲突", selection.primaryConflict ? [selection.primaryConflict] : []],
    [
      selection.primaryConflict ? "辅助冲突" : "冲突标签",
      selection.auxiliaryConflicts,
    ],
    ["情绪体验", selection.emotions],
  ] as const;
}

export function WritingTagTemplates({
  current,
  disabled,
  onApply,
}: {
  current: TemplateContent;
  disabled: boolean;
  onApply: (template: WritingTagTemplate) => void;
}) {
  const [templates, setTemplates] = useState<WritingTagTemplate[]>([]);
  const [selection, setSelection] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [mode, setMode] = useState<"new" | "edit" | "copy">("new");
  const [useCurrent, setUseCurrent] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement | null>(null);
  const selected = [...BUILTIN_WRITING_TAG_TEMPLATES, ...templates].find(
    (item) => item.id === selection
  );
  const custom = !!selected && !selected.id.startsWith("builtin:");
  const source =
    mode === "new" || useCurrent || !selected
      ? current
      : templateInput(selected);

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

  async function mutate(label: string, action: () => Promise<void>) {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "模板操作未完成");
    } finally {
      setBusy("");
    }
  }

  function choose(id: string) {
    setSelection(id);
    setConfirmDelete(false);
    setMode("new");
    setName("");
    setDescription("");
    setUseCurrent(false);
    setError("");
    setNotice("");
  }

  function saved(template: WritingTagTemplate, message: string) {
    setTemplates((items) => [
      template,
      ...items.filter((item) => item.id !== template.id),
    ]);
    choose(template.id);
    setNotice(message);
  }

  function saveTemplate() {
    const editing = mode === "edit" && custom && !!selected?.updatedAt;
    const label = editing
      ? "保存模板修改"
      : mode === "copy"
        ? "保存模板副本"
        : "保存为模板";
    void mutate(label, async () => {
      const parsed = WritingTagTemplateInputZ.safeParse({
        ...source,
        name,
        description,
      });
      if (!parsed.success)
        throw new Error("请核对模板名称、已选标签和主辅冲突");
      const result = editing
        ? await writingRequest<WritingTagTemplate>(
            `${templateUrl}/${encodeURIComponent(selected!.id)}`,
            { template: parsed.data, expectedUpdatedAt: selected!.updatedAt },
            "PATCH"
          )
        : await writingRequest<WritingTagTemplate>(templateUrl, parsed.data);
      saved(
        result,
        editing
          ? "标签模板已更新"
          : mode === "copy"
            ? "标签模板副本已保存"
            : "标签模板已保存"
      );
    });
  }

  function importTemplate(file: File) {
    void mutate("导入模板", async () => {
      if (file.size > 48 * 1024)
        throw new Error("请选择 48 KiB 以内的模板 JSON 文件");
      const raw: unknown = JSON.parse(await file.text());
      if (
        !raw ||
        typeof raw !== "object" ||
        !("version" in raw) ||
        raw.version !== 1
      )
        throw new Error("模板文件版本不受支持");
      const parsed = WritingTagTemplateInputZ.safeParse(raw);
      if (!parsed.success)
        throw new Error("模板文件中的名称、标签或主辅冲突无效");
      saved(
        await writingRequest<WritingTagTemplate>(templateUrl, parsed.data),
        "标签模板已导入"
      );
    });
  }

  const blocked = disabled || !!busy;
  const saveLabel =
    mode === "edit"
      ? "保存模板修改"
      : mode === "copy"
        ? "保存模板副本"
        : "保存为模板";
  return (
    <div className="border-border space-y-3 rounded-lg border p-3">
      <label className="block space-y-1 text-sm">
        <span>选择标签模板</span>
        <select
          value={selection}
          onChange={(e) => choose(e.target.value)}
          disabled={blocked}
          className={WRITING_INPUT}
        >
          <option value="">选择模板</option>
          <optgroup label="内置模板">
            {BUILTIN_WRITING_TAG_TEMPLATES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {item.id === "builtin:rural-family-drama" ? "（内置）" : ""}
              </option>
            ))}
          </optgroup>
          {templates.length > 0 && (
            <optgroup label="我的模板">
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {selected && (
        <>
          {selected.description && (
            <p className="text-muted-foreground text-sm">
              {selected.description}
            </p>
          )}
          <details className="text-sm">
            <summary className="cursor-pointer">查看模板标签与策略</summary>
            <dl className="mt-2 space-y-2">
              {selectedTemplateDetails(selected).map(
                ([label, ids]) =>
                  ids.length > 0 && (
                    <div key={label}>
                      <dt className="font-medium">{label}</dt>
                      <dd>{resolveWritingTagLabels([...ids]).join("、")}</dd>
                    </div>
                  )
              )}
              {selected.technique && (
                <div>
                  <dt className="font-medium">创作策略</dt>
                  <dd>{WRITING_TECHNIQUES[selected.technique].label}</dd>
                </div>
              )}
              {selected.storyPositioning && (
                <div>
                  <dt className="font-medium">故事定位</dt>
                  <dd>{selected.storyPositioning}</dd>
                </div>
              )}
            </dl>
          </details>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {selected && (
          <>
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={blocked}
              onClick={() => {
                onApply(selected);
                setNotice("标签已套用，请保存故事需求或创建草稿");
              }}
            >
              套用模板
            </button>
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={blocked}
              onClick={() => {
                setMode("copy");
                setName(`${selected.name.slice(0, 76)} 副本`);
                setDescription(selected.description ?? "");
                setUseCurrent(false);
              }}
            >
              复制模板
            </button>
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={blocked}
              onClick={() => exportTemplate(selected)}
            >
              导出模板
            </button>
          </>
        )}
        {custom && selected && (
          <>
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={blocked}
              onClick={() => {
                setMode("edit");
                setName(selected.name);
                setDescription(selected.description ?? "");
                setUseCurrent(false);
              }}
            >
              编辑模板
            </button>
            <button
              type="button"
              className={WRITING_BUTTON}
              disabled={blocked}
              onClick={() => setConfirmDelete(!confirmDelete)}
            >
              {confirmDelete ? "取消删除" : "删除模板"}
            </button>
          </>
        )}
        {custom && confirmDelete && (
          <WritingActionButton
            className={WRITING_BUTTON}
            disabled={blocked}
            pending={busy === "删除模板"}
            pendingLabel="正在删除模板…"
            onClick={() =>
              void mutate("删除模板", async () => {
                await writingRequest(
                  `${templateUrl}/${encodeURIComponent(selection)}`,
                  undefined,
                  "DELETE"
                );
                setTemplates((items) =>
                  items.filter((item) => item.id !== selection)
                );
                choose("");
                setNotice("标签模板已删除");
              })
            }
          >
            确认删除
          </WritingActionButton>
        )}
        <WritingActionButton
          className={WRITING_BUTTON}
          disabled={blocked}
          pending={busy === "导入模板"}
          pendingLabel="正在导入模板…"
          onClick={() => fileInput.current?.click()}
        >
          导入模板
        </WritingActionButton>
        <input
          ref={fileInput}
          className="hidden"
          type="file"
          accept=".json,application/json"
          aria-label="选择模板 JSON 文件"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) importTemplate(file);
            event.target.value = "";
          }}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        套用模板会替换当前体裁标签。
      </p>
      <div className="border-border space-y-2 border-t pt-3">
        <label className="block space-y-1 text-sm">
          <span>模板名称</span>
          <input
            className={WRITING_INPUT}
            value={name}
            maxLength={80}
            disabled={blocked}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span>模板描述</span>
          <textarea
            className={WRITING_INPUT}
            value={description}
            maxLength={500}
            disabled={blocked}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {mode === "edit" && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={useCurrent}
              disabled={blocked}
              onChange={(e) => setUseCurrent(e.target.checked)}
            />
            用当前已选标签和策略更新模板
          </label>
        )}
        {mode !== "new" && (
          <button
            type="button"
            className={WRITING_BUTTON}
            disabled={blocked}
            onClick={() => choose(selection)}
          >
            取消
          </button>
        )}
        <WritingActionButton
          className={WRITING_BUTTON}
          disabled={
            blocked ||
            loading ||
            !name.trim() ||
            !source.tags.length ||
            (mode === "edit" && !selected?.updatedAt)
          }
          pending={busy === saveLabel}
          pendingLabel="正在保存模板…"
          onClick={saveTemplate}
        >
          {saveLabel}
        </WritingActionButton>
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
