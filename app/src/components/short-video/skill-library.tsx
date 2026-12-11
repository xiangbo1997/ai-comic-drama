"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ExternalLink, LoaderCircle, Pencil, Play, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  SKILL_DESCRIPTION_MAX,
  SKILL_INSTRUCTIONS_MAX,
  SKILL_MARKDOWN_MAX_BYTES,
  SKILL_NAME_MAX,
  SKILL_RENDERERS,
  type SkillItem,
  type SkillRenderer,
} from "@/lib/short-video/skills";
import { SkillMotion } from "./skill-motion";

const api = "/api/short-videos/skills";
const rendererName: Record<SkillRenderer, string> = {
  handdrawn: "手绘流程",
  teardown: "立体拆解",
  factory: "工厂流水线",
  machine: "机械运动",
  blueprint: "蓝图流程",
  anatomy: "结构剖面",
  experiment: "实验对照",
};

class SkillRequestError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

async function responseData<T>(
  response: Response,
  fallback: string
): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new SkillRequestError(
      typeof data?.error?.message === "string" ? data.error.message : fallback,
      response.status
    );
  }
  return data as T;
}

function requestMessage(error: unknown, fallback: string) {
  return error instanceof SkillRequestError ? error.message : fallback;
}

function isConflict(error: unknown) {
  return error instanceof SkillRequestError && error.status === 409;
}

async function listSkills(signal?: AbortSignal) {
  const response = await fetch(api, { cache: "no-store", signal });
  return (
    await responseData<{ items: SkillItem[] }>(response, "Skill 列表读取失败")
  ).items;
}

type Editable = Pick<
  SkillItem,
  "name" | "description" | "instructions" | "renderer"
>;

async function updateSkill(
  item: SkillItem,
  change: Partial<Editable> & { enabled?: boolean }
) {
  const response = await fetch(`${api}/${encodeURIComponent(item.id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: item.version, ...change }),
  });
  return (await responseData<{ item: SkillItem }>(response, "Skill 保存失败"))
    .item;
}

function Spinner() {
  return <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />;
}

function SkillUpload({
  disabled,
  onUpload,
}: {
  disabled: boolean;
  onUpload: (item: SkillItem) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const uploadRequest = useRef<{ file: File; id: string } | null>(null);

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || pending.current) return;
    setError("");
    if (
      !/\.md$/i.test(file.name) ||
      !file.size ||
      file.size > SKILL_MARKDOWN_MAX_BYTES
    ) {
      setError("请选择不超过 16 KB 且有内容的 .md 文件。");
      return;
    }
    pending.current = true;
    setBusy(true);
    setNotice("");
    try {
      if (uploadRequest.current?.file !== file) {
        uploadRequest.current = { file, id: crypto.randomUUID() };
      }
      const response = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          markdown: await file.text(),
          requestId: uploadRequest.current.id,
        }),
      });
      const { item } = await responseData<{ item: SkillItem }>(
        response,
        "Skill 上传失败"
      );
      uploadRequest.current = null;
      setFile(null);
      if (input.current) input.current.value = "";
      onUpload(item);
      setNotice(`已上传「${item.name}」。在列表中勾选即可启用。`);
    } catch (error) {
      setError(
        `${requestMessage(error, "Skill 上传失败")}。修改文件或重试上传。`
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void upload(event)}
      className="bg-card space-y-3 rounded-xl border p-4"
    >
      <h3 className="font-semibold">上传 Skill</h3>
      <p id="skill-upload-help" className="text-muted-foreground text-sm">
        选择带 name 和 description 的 SKILL.md，限 16
        KB。上传后可编辑说明、选择动画样例并启用。
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          ref={input}
          type="file"
          accept=".md,text/markdown"
          aria-label="选择 SKILL.md 文件"
          aria-describedby="skill-upload-help"
          className="min-w-0 sm:max-w-md"
          disabled={busy || disabled}
          onChange={(event) => {
            setError("");
            setNotice("");
            setFile(event.target.files?.[0] ?? null);
          }}
        />
        <Button type="submit" disabled={!file || busy || disabled}>
          {busy ? <Spinner /> : <Upload aria-hidden="true" />}
          {busy ? "正在上传 Skill…" : "上传 Skill 文件"}
        </Button>
      </div>
      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="text-sm" role="status">
          {notice}
        </p>
      )}
    </form>
  );
}

function editFields({
  name,
  description,
  instructions,
  renderer,
}: SkillItem): Editable {
  return { name, description, instructions, renderer };
}

function editChanges(draft: Editable, base: Editable): Partial<Editable> {
  const changes: Partial<Editable> = {};
  if (draft.name !== base.name) changes.name = draft.name;
  if (draft.description !== base.description)
    changes.description = draft.description;
  if (draft.instructions !== base.instructions)
    changes.instructions = draft.instructions;
  if (draft.renderer !== base.renderer) changes.renderer = draft.renderer;
  return changes;
}

function SkillEditor({
  item,
  onClose,
  onSaved,
}: {
  item: SkillItem;
  onClose: () => void;
  onSaved: (item: SkillItem) => void;
}) {
  const id = useId();
  const [base, setBase] = useState(item);
  const [draft, setDraft] = useState(() => editFields(item));
  const [action, setAction] = useState<"save" | "refresh" | null>(null);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const changes = editChanges(draft, base);
  const changed = Object.keys(changes).length > 0;
  const valid =
    draft.name.trim() && draft.description.trim() && draft.instructions.trim();

  function change(next: Partial<Editable>) {
    setDraft((previous) => ({ ...previous, ...next }));
    setNotice("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !changed || !valid || conflict) return;
    pending.current = true;
    setAction("save");
    setNotice("");
    setError("");
    try {
      const saved = await updateSkill(base, changes);
      setBase(saved);
      setDraft(editFields(saved));
      onSaved(saved);
      setNotice("Skill 已保存。");
    } catch (error) {
      if (isConflict(error)) {
        setConflict(true);
        setError(
          "Skill 已在其他页面更新。读取最新版本后可继续保存，当前输入会保留。"
        );
      } else {
        setError(
          `${requestMessage(error, "Skill 保存失败")}。输入已保留，可重新保存。`
        );
      }
    } finally {
      pending.current = false;
      setAction(null);
    }
  }

  async function refreshVersion() {
    if (pending.current) return;
    pending.current = true;
    setAction("refresh");
    setError("");
    try {
      const latest = (await listSkills()).find(
        (candidate) => candidate.id === item.id
      );
      if (!latest) throw new SkillRequestError("此 Skill 已不可用", 404);
      setDraft({ ...editFields(latest), ...changes });
      setBase(latest);
      onSaved(latest);
      setConflict(false);
      setNotice("已读取最新版本并保留你修改的字段。核对后可重新保存。");
    } catch (error) {
      setError(
        `${requestMessage(error, "最新版本读取失败")}。请重试读取最新版本。`
      );
    } finally {
      pending.current = false;
      setAction(null);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) onClose();
      }}
    >
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:max-w-xl sm:p-6"
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>编辑 Skill</DialogTitle>
          <DialogDescription>
            更新脚本参考说明，或选择对应的动画样例。
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => void save(event)}
          aria-busy={action !== null}
        >
          <div className="space-y-2">
            <label htmlFor={id + "-name"} className="text-sm font-medium">
              名称
            </label>
            <Input
              id={id + "-name"}
              value={draft.name}
              required
              maxLength={SKILL_NAME_MAX}
              disabled={action !== null}
              onChange={(event) => change({ name: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor={id + "-description"}
              className="text-sm font-medium"
            >
              用途说明
            </label>
            <Textarea
              id={id + "-description"}
              value={draft.description}
              required
              maxLength={SKILL_DESCRIPTION_MAX}
              rows={2}
              disabled={action !== null}
              onChange={(event) => change({ description: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <label
              htmlFor={id + "-instructions"}
              className="text-sm font-medium"
            >
              脚本参考指引
            </label>
            <Textarea
              id={id + "-instructions"}
              value={draft.instructions}
              required
              maxLength={SKILL_INSTRUCTIONS_MAX}
              rows={5}
              disabled={action !== null}
              onChange={(event) => change({ instructions: event.target.value })}
            />
          </div>
          <div className="space-y-2">
            <label htmlFor={id + "-renderer"} className="text-sm font-medium">
              动画样例
            </label>
            <select
              id={id + "-renderer"}
              value={draft.renderer ?? ""}
              disabled={action !== null}
              className="bg-background border-input focus-visible:ring-ring min-h-10 w-full rounded-md border px-3 text-sm focus-visible:ring-2"
              onChange={(event) => {
                const renderer = SKILL_RENDERERS.find(
                  (key) => key === event.target.value
                );
                change({ renderer: renderer ?? null });
              }}
            >
              <option value="">仅使用脚本指引</option>
              {SKILL_RENDERERS.map((renderer) => (
                <option key={renderer} value={renderer}>
                  {rendererName[renderer]}
                </option>
              ))}
            </select>
          </div>
          {error && (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="text-sm" role="status">
              {notice}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={action !== null}
              onClick={onClose}
            >
              {changed ? "取消编辑" : "关闭"}
            </Button>
            {conflict && (
              <Button
                type="button"
                variant="secondary"
                disabled={action !== null}
                onClick={() => void refreshVersion()}
              >
                {action === "refresh" && <Spinner />}
                {action === "refresh" ? "正在读取最新版本…" : "读取最新版本"}
              </Button>
            )}
            <Button
              type="submit"
              disabled={action !== null || !changed || !valid || conflict}
            >
              {action === "save" && <Spinner />}
              {action === "save" ? "正在保存 Skill…" : "保存 Skill"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SkillCard({
  item,
  onUpdate,
}: {
  item: SkillItem;
  onUpdate: (item: SkillItem) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const pending = useRef(false);
  const editButton = useRef<HTMLButtonElement>(null);

  async function toggle(enabled: boolean) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      onUpdate(await updateSkill(item, { enabled }));
      setNotice(enabled ? "已启用" : "已停用");
    } catch (error) {
      if (isConflict(error)) {
        try {
          const latest = (await listSkills()).find(
            (candidate) => candidate.id === item.id
          );
          if (latest) onUpdate(latest);
          setError("Skill 已在其他页面更新。请核对当前状态后再勾选。");
        } catch {
          setError("Skill 状态读取失败。请刷新页面后再勾选。");
        }
      } else {
        setError(`${requestMessage(error, "勾选状态保存失败")}。请重新勾选。`);
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return (
    <article
      className="bg-card flex min-w-0 flex-col gap-3 rounded-xl border p-4"
      aria-labelledby={id + "-title"}
    >
      <div>
        <h3 id={id + "-title"} className="font-semibold break-words">
          {item.name}
        </h3>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed break-words">
          {item.description}
        </p>
      </div>
      {item.source && (
        <a
          href={item.source.url}
          target="_blank"
          rel="noreferrer"
          className="text-muted-foreground hover:text-foreground flex w-fit max-w-full flex-wrap items-center gap-1.5 text-xs"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" />
          <span className="break-all">{item.source.label}</span>
          <span>· {item.source.license}</span>
        </a>
      )}
      {preview && item.renderer && (
        <div
          id={id + "-preview"}
          className="min-w-0 overflow-hidden rounded-lg border"
        >
          <SkillMotion renderer={item.renderer} />
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={item.enabled}
            disabled={busy || open}
            aria-label={`启用 ${item.name}`}
            onChange={(event) => void toggle(event.target.checked)}
          />
          {busy ? <Spinner /> : null}
          {busy ? (item.enabled ? "正在停用…" : "正在启用…") : "启用"}
        </label>
        {item.renderer && (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            aria-expanded={preview}
            aria-controls={preview ? id + "-preview" : undefined}
            onClick={() => setPreview((value) => !value)}
          >
            <Play aria-hidden="true" />
            {preview ? "收起动画" : "预览动画"}
          </Button>
        )}
        <Button
          ref={editButton}
          type="button"
          variant="ghost"
          className="min-h-11"
          disabled={busy}
          aria-label={`编辑 ${item.name}`}
          onClick={() => setOpen(true)}
        >
          <Pencil aria-hidden="true" /> 编辑
        </Button>
      </div>
      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="sr-only" role="status">
          {notice}
        </p>
      )}
      {open && (
        <SkillEditor
          item={item}
          onSaved={onUpdate}
          onClose={() => {
            setOpen(false);
            requestAnimationFrame(() => editButton.current?.focus());
          }}
        />
      )}
    </article>
  );
}

export function ShortVideoSkillLibrary() {
  const [items, setItems] = useState<SkillItem[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void listSkills(controller.signal)
      .then(setItems)
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setError(requestMessage(error, "Skill 列表读取失败"));
      });
    return () => controller.abort();
  }, [retry]);

  function store(item: SkillItem) {
    setItems((previous) => {
      const list = previous ?? [];
      if (!list.some((current) => current.id === item.id))
        return [...list, item];
      return list.map((current) => (current.id === item.id ? item : current));
    });
  }

  return (
    <section className="space-y-5" aria-labelledby="short-video-skill-library">
      <header>
        <h2 id="short-video-skill-library" className="text-xl font-semibold">
          动画 Skill 库
        </h2>
        <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
          勾选后，可在抽象短视频作品生成脚本时使用这些指引。
        </p>
      </header>
      <SkillUpload disabled={items === null} onUpload={store} />
      {error && (
        <div className="bg-card flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
          <p className="text-destructive text-sm" role="alert">
            {error}。请重新读取 Skill 列表。
          </p>
          <Button
            variant="outline"
            onClick={() => {
              setError("");
              setRetry((count) => count + 1);
            }}
          >
            重新读取 Skill 列表
          </Button>
        </div>
      )}
      {items === null && !error && (
        <p role="status" className="text-muted-foreground text-sm">
          正在读取 Skill 列表…
        </p>
      )}
      {items?.length === 0 && (
        <p className="text-muted-foreground text-sm">
          还没有 Skill，可以先上传一个 SKILL.md。
        </p>
      )}
      {items && (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((item) => (
            <SkillCard key={item.id} item={item} onUpdate={store} />
          ))}
        </div>
      )}
    </section>
  );
}
