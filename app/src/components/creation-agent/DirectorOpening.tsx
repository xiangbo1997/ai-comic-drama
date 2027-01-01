"use client";
import { useEffect, useState } from "react";
import {
  filmOpening,
  missingOpening,
  type OpeningForm,
} from "@/lib/director-film";

const endpoint = "/api/creation-agent/delivery/film";
const fields = [
  ["title", "剧名（同步本集标题）"],
  ["licenseNo", "许可证号"],
  ["approvalNo", "批准文件编号"],
  ["programNo", "节目编号"],
] as const;
export async function filmRequest<T>(body: unknown): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "尚未保存，请刷新进度后重试。");
  return data;
}

export function DirectorOpening({
  projectId,
  offline,
  refresh,
  resume,
  onVerified,
}: {
  projectId: string;
  offline: boolean;
  refresh: () => void;
  resume?: { id: string; sequence: number };
  onVerified?: (value: boolean) => void;
}) {
  const [form, setForm] = useState<OpeningForm>();
  const [read, setRead] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let ignore = false;
    const controller = new AbortController();
    fetch(endpoint + "?projectId=" + encodeURIComponent(projectId), {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (!ignore) {
          setForm(data);
          const { version: _, ...opening } = data;
          onVerified?.(filmOpening.safeParse(opening).success);
          // 没选过版本也没有编号时先选中普通视频，作者核对后保存才生效。
          if (!opening.programNo && !opening.edition)
            setForm({ ...data, edition: "plain" });
        }
      })
      .catch(() => {
        if (!ignore) setError("暂时无法读取本集片头，请重新读取。");
      });
    return () => {
      ignore = true;
      controller.abort();
    };
  }, [projectId, read, onVerified]);
  const plain = form?.edition === "plain";
  function change(patch: Partial<OpeningForm>) {
    if (!form) return;
    setForm({ ...form, ...patch });
    setError("");
    setSaved(false);
    onVerified?.(false);
  }
  const parsed =
    form &&
    filmOpening.safeParse({
      title: form.title,
      // 普通视频的片头不显示编号。
      ...(!plain && {
        licenseNo: form.licenseNo,
        approvalNo: form.approvalNo,
        programNo: form.programNo,
      }),
      ...(form.edition && { edition: form.edition }),
    });
  async function save() {
    if (!form || !parsed?.success || offline || saving) return;
    setSaving(true);
    setError("");
    try {
      const updated = await filmRequest<OpeningForm>({
        action: "opening",
        projectId,
        opening: parsed.data,
        version: form.version,
        resume,
      });
      setForm(updated);
      onVerified?.(true);
      setSaved(true);
      refresh();
    } catch (e) {
      setError(
        e instanceof Error && e.name === "Error"
          ? e.message
          : "连接中断，输入已保留，请核对进度后重试。"
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="my-3 space-y-2 rounded-lg border border-zinc-700 p-3 text-sm">
      <strong>本集片头</strong>
      <p className="text-xs text-zinc-300">
        {plain
          ? "合成时自动添加 AI 生成提示和文件标识。发布时请在平台选择“含 AI 生成内容”。"
          : "编号均由你提供，系统不会代填。合成时自动添加 AI 生成提示和文件标识。"}
      </p>
      {form ? (
        <>
          <fieldset disabled={saving} className="grid gap-2 sm:grid-cols-3">
            <legend className="mb-1">成片版本</legend>
            {(
              [
                ["plain", "普通视频", "一两集直接发布，不用编号"],
                [
                  "review",
                  "送审版",
                  "按短剧提交平台审核，还没有节目编号时使用",
                ],
                [undefined, "发布版", "审核通过后使用，须填写节目编号"],
              ] as const
            ).map(([edition, name, hint]) => (
              <label
                key={name}
                className="flex min-h-11 items-start gap-2 rounded border border-zinc-700 p-2"
              >
                <input
                  type="radio"
                  name={`opening-edition-${projectId}`}
                  aria-label={name}
                  className="mt-1"
                  checked={form.edition === edition}
                  onChange={() => change({ edition })}
                />
                <span>
                  {name}
                  <span className="block text-xs text-zinc-300">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {(plain ? fields.slice(0, 1) : fields).map(([field, name]) => (
            <label key={field} className="block">
              {name}
              {field !== "title" && (field !== "programNo" || form.edition)
                ? "（没有可不填）"
                : ""}
              <input
                aria-label={name}
                value={form[field] ?? ""}
                maxLength={64}
                disabled={saving}
                className="mt-1 block min-h-10 w-full rounded bg-zinc-800 p-2 text-zinc-100"
                onChange={(e) => change({ [field]: e.target.value })}
              />
            </label>
          ))}
          {!parsed?.success && (
            <p className="text-amber-200">{missingOpening}</p>
          )}
          <button
            type="button"
            className="min-h-11 rounded border border-sky-700 px-3 text-sky-200 disabled:opacity-60"
            aria-busy={saving}
            disabled={offline || saving || saved || !parsed?.success}
            onClick={save}
          >
            {saving
              ? resume
                ? "正在保存并恢复合成…"
                : "正在保存片头信息…"
              : resume
                ? "保存片头并继续合成"
                : "保存本集片头"}
          </button>
          {saved && (
            <p role="status">
              {resume
                ? "已保存片头，正在恢复合成。"
                : onVerified
                  ? "已保存，可开始导出。"
                  : "已保存，请在对话中重新提交本集合成。"}
            </p>
          )}
        </>
      ) : (
        !error && <p role="status">正在读取本集片头…</p>
      )}
      {error && (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      )}
      {error && (
        <button
          type="button"
          className="min-h-11 text-sky-200"
          onClick={() => {
            setError("");
            setForm(undefined);
            setRead((v) => v + 1);
          }}
        >
          {form ? "放弃本次修改，重新读取片头" : "重新读取片头"}
        </button>
      )}
      {offline && <p role="alert">连接恢复后可保存，输入已保留。</p>}
    </section>
  );
}
