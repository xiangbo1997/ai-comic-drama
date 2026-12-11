"use client";

import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ManagedWritingSkill,
  WritingSkillModule,
} from "@/lib/screenplay/skills";
import { WritingActionButton } from "@/components/screenplay/WritingActionButton";
import {
  writingRequest,
  WRITING_BUTTON,
  WRITING_INPUT,
  WRITING_PRIMARY,
} from "@/components/screenplay/writing-api";
import { AdminPageHeader } from "../components/AdminPageHeader";

const endpoint = "/api/admin/writing-skills";
const queryKey = ["admin", "writing-skills"];
const scopeLabels: Record<WritingSkillModule, string> = {
  story: "故事需求",
  skeletonReview: "骨架审核",
  planning: "全剧规划",
  screenplay: "分集写作与审核",
  finalReview: "全剧终审",
};
const blank = {
  label: "",
  description: "",
  content: "",
  scope: "story" as WritingSkillModule,
  shortDrama: true,
};
type Editor = typeof blank & {
  skill?: ManagedWritingSkill;
  revisionContent?: string;
};
type Operation = "save" | "delete" | "restore";

function focusEditor(form: HTMLFormElement | null) {
  form?.focus();
}

export default function AdminWritingSkills() {
  const client = useQueryClient();
  const catalog = useQuery({
    queryKey,
    queryFn: () => writingRequest<ManagedWritingSkill[]>(endpoint),
  });
  const [editor, setEditor] = useState<Editor | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState<Operation | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const skill = editor?.skill;
  const latest = catalog.data?.find(({ id }) => id === skill?.id);
  const conflict = !!skill && !!latest && skill.version !== latest.version;

  function select(next: Editor | null) {
    setEditor(next);
    setConfirmDelete(false);
    setError("");
    setMessage("");
  }

  async function mutate(operation: Operation) {
    if (!editor || pending || conflict) return;
    setPending(operation);
    setMessage("");
    setError("");
    const { skill, ...fields } = editor;
    const version = skill
      ? { id: skill.id, expectedVersion: skill.version }
      : {};
    const body =
      operation === "save"
        ? { ...fields, ...version }
        : operation === "restore"
          ? { ...version, restore: true }
          : version;
    const method = operation === "delete" ? "DELETE" : skill ? "PATCH" : "POST";
    try {
      const result = await writingRequest<ManagedWritingSkill>(
        endpoint,
        body,
        method
      );
      client.setQueryData<ManagedWritingSkill[]>(queryKey, (current = []) =>
        current.some(({ id }) => id === result.id)
          ? current.map((item) => (item.id === result.id ? result : item))
          : [...current, result]
      );
      void client.invalidateQueries({ queryKey: ["builtin-writing-skills"] });
      select(null);
      const action =
        operation === "delete"
          ? "删除"
          : operation === "restore"
            ? "恢复"
            : skill
              ? "发布"
              : "新增";
      setMessage(`已${action}「${result.label}」。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
      void catalog.refetch();
    } finally {
      setPending(null);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmDelete && !skill?.removed) void mutate("save");
  }

  function edit(item: ManagedWritingSkill) {
    const { label, description, content, scope, shortDrama, revisionContent } =
      item;
    select({
      label,
      description,
      content,
      scope,
      shortDrama,
      revisionContent,
      skill: item,
    });
  }

  return (
    <>
      <AdminPageHeader
        title="剧本内置 Skill"
        description="管理编剧工作台各模块可选用的内置 Skill。"
      />
      <button
        type="button"
        className={WRITING_PRIMARY}
        disabled={!!editor || catalog.isPending}
        onClick={() => select(blank)}
      >
        新增内置 Skill
      </button>
      {catalog.isPending && <p role="status">正在读取内置 Skill…</p>}
      {catalog.isError && (
        <p role="alert">
          读取内置 Skill 失败。{" "}
          <button
            className={WRITING_BUTTON}
            onClick={() => void catalog.refetch()}
          >
            重试读取
          </button>
        </p>
      )}
      {message && (
        <p role="status" className="mt-3 text-sm">
          {message}
        </p>
      )}
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(12rem,1fr)_minmax(0,2fr)]">
        <ul className="space-y-2">
          {catalog.data?.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                aria-current={skill?.id === item.id ? "true" : undefined}
                disabled={!!editor}
                className={`${WRITING_BUTTON} w-full text-left`}
                onClick={() => edit(item)}
              >
                <span className="block font-medium">{item.label}</span>
                <span className="text-muted-foreground text-xs">
                  {scopeLabels[item.scope]} · {item.version}
                  {item.removed ? " · 已删除" : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {editor && (
          <form
            ref={focusEditor}
            tabIndex={-1}
            onSubmit={submit}
            aria-label={
              skill ? `内置 Skill · ${skill.label}` : "新增内置 Skill"
            }
            className="border-border order-first space-y-4 rounded-xl border p-4 xl:order-none"
          >
            <h2 className="font-semibold">
              {skill ? skill.label : "新增内置 Skill"}
            </h2>
            <fieldset
              disabled={!!pending || !!skill?.removed || confirmDelete}
              className="space-y-4"
            >
              <label className="block text-sm">
                显示名称
                <input
                  className={WRITING_INPUT}
                  required
                  maxLength={100}
                  value={editor.label}
                  onChange={(e) =>
                    setEditor({ ...editor, label: e.target.value })
                  }
                />
              </label>
              {!skill && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm">
                    使用模块
                    <select
                      className={WRITING_INPUT}
                      value={editor.scope}
                      onChange={(e) =>
                        setEditor({
                          ...editor,
                          scope: e.target.value as WritingSkillModule,
                        })
                      }
                    >
                      {Object.entries(scopeLabels).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={editor.shortDrama}
                      onChange={(e) =>
                        setEditor({ ...editor, shortDrama: e.target.checked })
                      }
                    />
                    仅用于短剧
                  </label>
                </div>
              )}
              <label className="block text-sm">
                说明
                <textarea
                  className={WRITING_INPUT}
                  required
                  maxLength={500}
                  value={editor.description}
                  onChange={(e) =>
                    setEditor({ ...editor, description: e.target.value })
                  }
                />
              </label>
              <label className="block text-sm">
                执行指令
                <textarea
                  className={`${WRITING_INPUT} min-h-56`}
                  required
                  maxLength={16000}
                  value={editor.content}
                  onChange={(e) =>
                    setEditor({ ...editor, content: e.target.value })
                  }
                />
              </label>
              {editor.revisionContent !== undefined && (
                <label className="block text-sm">
                  按审核修订指令
                  <textarea
                    className={`${WRITING_INPUT} min-h-32`}
                    required
                    maxLength={8000}
                    value={editor.revisionContent}
                    onChange={(e) =>
                      setEditor({ ...editor, revisionContent: e.target.value })
                    }
                  />
                </label>
              )}
            </fieldset>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}。当前编辑已保留。
              </p>
            )}
            {conflict && (
              <div role="alert" className="space-y-2 text-sm">
                <p>此 Skill 已更新。请读取最新版，或保留当前编辑后重新发布。</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    onClick={() => edit(latest)}
                  >
                    读取最新版
                  </button>
                  {!latest.removed && (
                    <button
                      type="button"
                      className={WRITING_BUTTON}
                      onClick={() => select({ ...editor, skill: latest })}
                    >
                      保留当前编辑
                    </button>
                  )}
                </div>
              </div>
            )}
            {confirmDelete && (
              <p role="status" className="text-sm">
                删除后将从工作台下架，已排队任务继续使用入队时的版本。
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {!skill?.removed && !confirmDelete && (
                <WritingActionButton
                  type="submit"
                  className={WRITING_PRIMARY}
                  disabled={!!pending || conflict}
                  pending={pending === "save"}
                  pendingLabel={skill ? "发布 Skill 中…" : "新增 Skill 中…"}
                >
                  {skill ? "发布 Skill" : "新增 Skill"}
                </WritingActionButton>
              )}
              {skill && !skill.removed && (
                <WritingActionButton
                  type="button"
                  className={WRITING_BUTTON}
                  disabled={!!pending || conflict}
                  pending={pending === "delete"}
                  pendingLabel="删除 Skill 中…"
                  onClick={() =>
                    confirmDelete
                      ? void mutate("delete")
                      : setConfirmDelete(true)
                  }
                >
                  {confirmDelete ? "确认删除 Skill" : "删除 Skill"}
                </WritingActionButton>
              )}
              {skill?.removed && (
                <WritingActionButton
                  type="button"
                  className={WRITING_PRIMARY}
                  disabled={!!pending || conflict}
                  pending={pending === "restore"}
                  pendingLabel="恢复 Skill 中…"
                  onClick={() => void mutate("restore")}
                >
                  恢复 Skill
                </WritingActionButton>
              )}
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={!!pending}
                onClick={() =>
                  confirmDelete ? setConfirmDelete(false) : select(null)
                }
              >
                {confirmDelete ? "取消删除" : "关闭"}
              </button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}
