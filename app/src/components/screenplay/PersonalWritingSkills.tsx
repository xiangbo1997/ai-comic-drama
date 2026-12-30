"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { WritingSkillSnapshot } from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  WRITING_BUTTON,
  WRITING_INPUT,
  WRITING_PRIMARY,
  writingRequest,
} from "./writing-api";

const url = "/api/writing-skills/personal";
const queryKey = ["personal-writing-skills"];
const blank = { name: "", content: "", id: "", version: 0 };

export function PersonalWritingSkills({
  selected,
  disabled,
  onChange,
}: {
  selected: WritingSkillSnapshot[];
  disabled: boolean;
  onChange: (skills: WritingSkillSnapshot[]) => void;
}) {
  const cache = useQueryClient();
  const library = useQuery({
    queryKey,
    queryFn: async () => {
      const items = await writingRequest<WritingSkillSnapshot[]>(url);
      if (!Array.isArray(items))
        throw new Error("暂时无法读取个人技能，请稍后重试。");
      return items;
    },
    retry: false,
  });
  const entries = library.data ?? [];
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(blank);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"upload" | "save" | "delete" | null>(null);
  const [deleting, setDeleting] = useState<WritingSkillSnapshot | null>(null);
  const [feedback, setFeedback] = useState("");
  const latest = entries.find((entry) => entry.id === draft.id);
  const conflict =
    !!draft.id && library.isSuccess && draft.version !== latest?.version;
  const replace = (skill: WritingSkillSnapshot) => {
    const selection = selected.filter((item) => item.id !== skill.id);
    onChange([...selection, skill]);
  };
  const remove = async () => {
    if (!deleting || busy) return;
    setBusy("delete");
    setError("");
    setFeedback("");
    try {
      const { id, version, name } = deleting;
      await writingRequest(url, { id, expectedVersion: version }, "DELETE");
      await cache.cancelQueries({ queryKey });
      cache.setQueryData<WritingSkillSnapshot[]>(queryKey, (current = []) =>
        current.filter((item) => item.id !== id)
      );
      if (draft.id === id) setDraft(blank);
      setFeedback(`已从个人库删除「${name}」。`);
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "删除 Skill 失败，请重试"
      );
      void library.refetch();
    } finally {
      setDeleting(null);
      setBusy(null);
    }
  };
  const save = async () => {
    setBusy("save");
    setError("");
    setFeedback("");
    try {
      const { id, version, name, content } = draft;
      const result = await writingRequest<WritingSkillSnapshot>(
        url,
        { name, content, ...(id ? { id, expectedVersion: version } : {}) },
        id ? "PATCH" : "POST"
      );
      await cache.cancelQueries({ queryKey });
      cache.setQueryData<WritingSkillSnapshot[]>(queryKey, (current = []) => [
        result,
        ...current.filter((item) => item.id !== result.id),
      ]);
      setDraft(result);
      setFeedback(`已保存「${result.name}」第 ${result.version} 版。`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存 Skill 失败，请重试");
      void library.refetch();
    } finally {
      setBusy(null);
    }
  };
  const readUpload = async (file: File) => {
    setBusy("upload");
    setError("");
    setFeedback("");
    try {
      if (!/\.(md|txt)$/i.test(file.name) || file.size > 65536)
        throw new Error("请选择不超过 64 KiB 的 .md 或 .txt 文件。");
      const content = new TextDecoder("utf-8", { fatal: true })
        .decode(await file.arrayBuffer())
        .trim();
      if (
        !content ||
        content.length > 16000 ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content)
      )
        throw new Error("请选择含有效正文且不超过 16,000 字符的文件。");
      const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(
        content
      )?.[1];
      const name =
        frontmatter?.match(/^name:\s*(.+)$/m)?.[1].trim() ??
        file.name.replace(/\.[^.]+$/, "");
      setDraft({ ...blank, name: name.slice(0, 100), content });
      setFeedback("文件已读取。核对名称和正文后保存。");
    } catch (e) {
      setError(
        e instanceof TypeError
          ? "文件需要使用 UTF-8 编码。"
          : e instanceof Error
            ? e.message
            : "文件读取失败。"
      );
    } finally {
      setBusy(null);
    }
  };
  const options = [
    ...entries,
    ...selected.filter(
      (item) => !entries.some((entry) => entry.id === item.id)
    ),
  ];
  return (
    <fieldset className="border-border space-y-2 rounded-xl border p-4">
      <legend className="px-1 font-medium">我的 Skill</legend>
      <button
        type="button"
        className={WRITING_BUTTON}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        管理我的 Skill
      </button>
      {library.isError && (
        <button
          type="button"
          className={WRITING_BUTTON}
          onClick={() => void library.refetch()}
        >
          重试读取 Skill
        </button>
      )}
      {library.isPending && (
        <p className="text-sm" role="status">
          正在读取我的 Skill…
        </p>
      )}
      {library.isSuccess && !options.length && (
        <p className="text-muted-foreground text-sm">
          在个人库新建或上传后，即可在这里选择。
        </p>
      )}
      {options.map((entry) => {
        const saved = selected.find((item) => item.id === entry.id);
        return (
          <div
            key={entry.id}
            className="border-border flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
          >
            <label className="flex min-w-0 items-start gap-2">
              <input
                type="checkbox"
                className="accent-primary mt-1"
                aria-label={entry.name}
                checked={!!saved}
                disabled={disabled || (!saved && selected.length >= 4)}
                onChange={(event) =>
                  event.target.checked
                    ? replace(entry)
                    : onChange(selected.filter((item) => item.id !== entry.id))
                }
              />
              <span className="break-words">
                {saved?.name ?? entry.name} · 第{" "}
                {saved?.version ?? entry.version} 版
                {library.isSuccess &&
                  !entries.some((item) => item.id === entry.id) &&
                  " · 已从个人库删除"}
              </span>
            </label>
            {!!saved && saved.version < entry.version && (
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={disabled}
                onClick={() => replace(entry)}
              >
                使用第 {entry.version} 版
              </button>
            )}
          </div>
        );
      })}
      {selected.length === 4 && (
        <p className="text-muted-foreground text-xs">
          已选 4 个个人 Skill，取消一项后可继续勾选。
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) {
            setOpen(value);
            if (!value) setDeleting(null);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>管理我的 Skill</DialogTitle>
            <DialogDescription>
              上传 .md、.txt 或直接编辑写作规则。修改后可在作品中采用新版。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {library.isPending && <p role="status">正在读取 Skill…</p>}
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span className="min-w-0 break-words">
                  {entry.name} · 第 {entry.version} 版
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    disabled={!!busy || !!deleting}
                    aria-label={`编辑 ${entry.name}`}
                    onClick={() => {
                      setDraft(entry);
                      setError("");
                      setFeedback("");
                    }}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    disabled={!!busy || !!deleting}
                    aria-label={`删除 ${entry.name}`}
                    onClick={() => {
                      setError("");
                      setFeedback("");
                      setDeleting(entry);
                    }}
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
            {deleting && (
              <div className="border-border space-y-2 rounded-lg border p-3">
                <p className="text-sm">
                  从个人库删除「{deleting.name}
                  」？已保存到作品中的版本仍可使用。
                </p>
                <div className="flex flex-wrap gap-2">
                  <WritingActionButton
                    className={WRITING_BUTTON}
                    pending={busy === "delete"}
                    pendingLabel="删除 Skill 中…"
                    disabled={!!busy}
                    onClick={() => void remove()}
                  >
                    确认删除
                  </WritingActionButton>
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    disabled={!!busy}
                    onClick={() => setDeleting(null)}
                  >
                    取消删除
                  </button>
                </div>
              </div>
            )}
            {draft.id && (
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={!!busy}
                onClick={() => {
                  setDraft(blank);
                  setError("");
                  setFeedback("");
                }}
              >
                新建 Skill
              </button>
            )}
            <label className="block text-sm">
              {busy === "upload" ? "读取 Skill 文件中…" : "上传 Skill 文件"}
              <input
                type="file"
                accept=".md,.txt"
                className={`${WRITING_INPUT} mt-1`}
                disabled={!!busy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void readUpload(file);
                }}
              />
            </label>
            <label className="block text-sm">
              Skill 名称
              <input
                className={`${WRITING_INPUT} mt-1`}
                maxLength={100}
                value={draft.name}
                disabled={!!busy}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
              />
            </label>
            <label className="block text-sm">
              Skill 正文
              <textarea
                className={`${WRITING_INPUT} mt-1 min-h-44`}
                maxLength={16000}
                value={draft.content}
                disabled={!!busy}
                onChange={(event) =>
                  setDraft({ ...draft, content: event.target.value })
                }
              />
            </label>
            {error && (
              <p className="text-destructive text-sm" role="alert">
                {error}
              </p>
            )}
            {conflict && (
              <div className="space-y-2 text-sm" role="status">
                <p>
                  {latest
                    ? "个人库已有新版。当前编辑已保留。"
                    : "该 Skill 已从个人库删除。"}
                </p>
                <button
                  type="button"
                  className={WRITING_BUTTON}
                  disabled={!!busy || !!deleting}
                  onClick={() => {
                    setDraft({
                      ...draft,
                      id: latest?.id ?? "",
                      version: latest?.version ?? 0,
                    });
                    setError("");
                  }}
                >
                  {latest ? "用当前编辑更新新版" : "将当前编辑另存为 Skill"}
                </button>
              </div>
            )}
            {feedback && (
              <p className="text-muted-foreground text-sm" role="status">
                {feedback}
              </p>
            )}
            <WritingActionButton
              pending={busy === "save"}
              pendingLabel="保存 Skill 中…"
              disabled={
                !!busy ||
                !!deleting ||
                conflict ||
                !draft.name.trim() ||
                !draft.content.trim()
              }
              className={WRITING_PRIMARY}
              onClick={() => void save()}
            >
              保存 Skill
            </WritingActionButton>
          </div>
        </DialogContent>
      </Dialog>
    </fieldset>
  );
}
