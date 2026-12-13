"use client";
import { useRef, useState } from "react";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import {
  MAX_WRITING_REFERENCE_BYTES,
  MAX_WRITING_REFERENCE_CHARS,
  validateWritingReferenceText,
} from "@/lib/screenplay/contracts";
import { readWritingReferenceImport } from "@/lib/screenplay/reference-import";
import {
  WRITING_REFERENCE_PURPOSES,
  writingReferencePurpose,
} from "@/lib/screenplay/reference-purpose";
import {
  writingRequest,
  writingUrl,
  WRITING_BUTTON,
  WRITING_INPUT,
} from "./writing-api";

const emptyDraft = {
  title: "",
  text: "",
  replaceId: "",
  purpose: writingReferencePurpose("other"),
  notes: "",
};
const hasDraft = (draft: typeof emptyDraft) =>
  !!(
    draft.title ||
    draft.text ||
    draft.replaceId ||
    draft.notes ||
    draft.purpose !== "other"
  );

export function WritingReferences({
  snapshot,
  onReload,
  onError,
  onDirtyChange,
  blocked = false,
}: {
  snapshot: WritingSnapshot;
  onReload: () => Promise<unknown>;
  onError: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  blocked?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState(emptyDraft);
  const [preview, setPreview] = useState<{
    title: string;
    text: string;
  } | null>(null);
  const editing = loading || blocked || !!snapshot.activeJob;
  const dirty = hasDraft(draft);
  const noSlot = !draft.replaceId && snapshot.references.length >= 3;
  const changeDraft = (next: typeof emptyDraft) => {
    setDraft(next);
    onDirtyChange?.(hasDraft(next));
  };
  const upload = async (file: File) => {
    setLoading(true);
    try {
      const text = await readWritingReferenceImport(file);
      changeDraft({ ...draft, title: file.name.slice(0, 200), text });
      onError("");
    } catch (e) {
      onError(e instanceof Error ? e.message : "参考资料导入失败");
    } finally {
      setLoading(false);
      if (input.current) input.current.value = "";
    }
  };
  const save = async () => {
    setLoading(true);
    try {
      const text = validateWritingReferenceText(draft.text);
      if (
        new TextEncoder().encode(text).byteLength > MAX_WRITING_REFERENCE_BYTES
      )
        throw new Error("参考资料正文最大 512 KiB，请分章导入");
      await writingRequest(`${writingUrl(snapshot.id)}/references`, {
        title: draft.title.trim() || "参考原文",
        text,
        purpose: draft.purpose,
        notes: draft.notes,
        expectedVersion: snapshot.version,
        ...(draft.replaceId ? { replaceId: draft.replaceId } : {}),
      });
      changeDraft(emptyDraft);
      if (draft.replaceId) setPreview(null);
      await onReload();
      onError("");
    } catch (e) {
      onError(e instanceof Error ? e.message : "参考资料保存失败");
    } finally {
      setLoading(false);
    }
  };
  const remove = async (id: string) => {
    setLoading(true);
    try {
      await writingRequest(
        `${writingUrl(snapshot.id)}/references/${id}`,
        {},
        "DELETE"
      );
      await onReload();
      setPreview(null);
      onError("");
    } catch (e) {
      onError(e instanceof Error ? e.message : "移除未完成");
    } finally {
      setLoading(false);
    }
  };
  const show = async (id: string, title: string, replace = false) => {
    setLoading(true);
    try {
      const reference = await writingRequest<{
        text: string;
        purpose: string;
        notes: string;
      }>(`${writingUrl(snapshot.id)}/references/${id}`);
      if (replace)
        changeDraft({
          title,
          text: reference.text,
          replaceId: id,
          purpose: writingReferencePurpose(reference.purpose),
          notes: reference.notes ?? "",
        });
      else setPreview({ title, text: reference.text });
      onError("");
    } catch (e) {
      onError(e instanceof Error ? e.message : "读取失败");
    } finally {
      setLoading(false);
    }
  };
  return (
    <section
      className="border-border space-y-3 rounded-xl border p-4"
      aria-label="参考资料"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-medium">参考资料 · 原文</h3>
          <p className="text-muted-foreground mt-1 text-xs">
            可粘贴原文或导入 UTF-8 TXT、MD、DOCX。DOCX 文件最大 20
            MiB，单本正文最大 512 KiB、20 万字符。
          </p>
        </div>
        <label className={`${WRITING_BUTTON} cursor-pointer`}>
          {loading ? "处理中…" : "导入参考书"}
          <input
            ref={input}
            aria-label="导入参考书"
            type="file"
            accept=".txt,.md,.docx"
            className="sr-only"
            disabled={editing || noSlot}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
          />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">
            资料用途
            <select
              className={`${WRITING_INPUT} mt-1`}
              value={draft.purpose}
              disabled={editing || noSlot}
              onChange={(event) =>
                changeDraft({
                  ...draft,
                  purpose: writingReferencePurpose(event.target.value),
                })
              }
            >
              {Object.entries(WRITING_REFERENCE_PURPOSES).map(
                ([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                )
              )}
            </select>
          </label>
          <label className="block text-sm">
            资料备注（可选）
            <input
              className={`${WRITING_INPUT} mt-1`}
              value={draft.notes}
              disabled={editing || noSlot}
              maxLength={500}
              onChange={(event) =>
                changeDraft({ ...draft, notes: event.target.value })
              }
            />
          </label>
        </div>
      </div>
      <div className="space-y-2">
        <label className="block text-sm">
          参考资料名称（可选）
          <input
            className={`${WRITING_INPUT} mt-1`}
            value={draft.title}
            disabled={editing || noSlot}
            maxLength={200}
            placeholder="参考原文"
            onChange={(event) =>
              changeDraft({ ...draft, title: event.target.value })
            }
          />
        </label>
        <label className="block text-sm">
          参考资料原文
          <textarea
            className={`${WRITING_INPUT} mt-1`}
            rows={5}
            value={draft.text}
            disabled={editing || noSlot}
            maxLength={MAX_WRITING_REFERENCE_CHARS}
            placeholder="粘贴原文，或导入文件后在这里检查和编辑。"
            onChange={(event) =>
              changeDraft({ ...draft, text: event.target.value })
            }
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <button
            className={WRITING_BUTTON}
            disabled={editing || noSlot || !draft.text.trim()}
            onClick={() => void save()}
          >
            {draft.replaceId ? "保存替换" : "保存参考资料"}
          </button>
          {dirty && (
            <button
              className={WRITING_BUTTON}
              disabled={loading}
              onClick={() => changeDraft(emptyDraft)}
            >
              放弃参考资料编辑
            </button>
          )}
          {noSlot && (
            <p className="text-muted-foreground text-xs">
              最多保存 3 本，请选择替换或移除。
            </p>
          )}
        </div>
      </div>
      {snapshot.references.length ? (
        <div className="space-y-2">
          {snapshot.references.map((ref) => (
            <div
              key={ref.id}
              className="bg-background flex flex-wrap items-center justify-between gap-2 rounded-lg p-3"
            >
              <div>
                <p className="text-sm">{ref.title}</p>
                <p className="text-muted-foreground text-xs break-words">
                  {WRITING_REFERENCE_PURPOSES[ref.purpose ?? "other"]}
                  {ref.notes ? ` · ${ref.notes}` : ""}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {ref.length.toLocaleString()} 字符 · {ref.blocks} 个索引片段 ·{" "}
                  {ref.hash.slice(0, 12)}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  className={WRITING_BUTTON}
                  disabled={loading}
                  onClick={() => void show(ref.id, ref.title)}
                >
                  查看原文
                </button>
                <button
                  className={WRITING_BUTTON}
                  disabled={editing || dirty}
                  onClick={() => void show(ref.id, ref.title, true)}
                >
                  编辑或替换
                </button>
                <button
                  className={WRITING_BUTTON}
                  disabled={editing || dirty}
                  onClick={() => void remove(ref.id)}
                >
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">
          尚未导入。参考书与故事需求、已生成正文分别保存。
        </p>
      )}
      {preview && (
        <details open>
          <summary className="cursor-pointer text-sm">
            {preview.title} · 原文
          </summary>
          <pre className="bg-background mt-2 max-h-80 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
            {preview.text}
          </pre>
          <button
            className={`${WRITING_BUTTON} mt-2`}
            onClick={() => setPreview(null)}
          >
            关闭原文
          </button>
        </details>
      )}
      <p className="text-muted-foreground text-xs leading-relaxed">
        模型按资料用途读取相关片段。替换或移除资料会使需求草稿的审核过时，已确认基准仍引用原资料。
      </p>
    </section>
  );
}
