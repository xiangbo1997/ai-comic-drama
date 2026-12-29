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
          const { title, licenseNo, approvalNo, programNo } = data;
          onVerified?.(
            filmOpening.safeParse({ title, licenseNo, approvalNo, programNo })
              .success
          );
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
  const parsed =
    form &&
    filmOpening.safeParse({
      title: form.title,
      licenseNo: form.licenseNo,
      approvalNo: form.approvalNo,
      programNo: form.programNo,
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
        许可证号和批准文件编号至少填一项，均由你提供。合成时自动添加 AI
        生成提示和文件标识。
      </p>
      {form ? (
        <>
          {fields.map(([field, name]) => (
            <label key={field} className="block">
              {name}
              <input
                value={form[field] ?? ""}
                maxLength={64}
                disabled={saving}
                className="mt-1 block min-h-10 w-full rounded bg-zinc-800 p-2 text-zinc-100"
                onChange={(e) => {
                  setForm({ ...form, [field]: e.target.value });
                  setError("");
                  setSaved(false);
                  onVerified?.(false);
                }}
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
