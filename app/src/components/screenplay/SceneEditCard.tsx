"use client";
import { useState } from "react";
import { Undo2, MapPin } from "lucide-react";
import type {
  SceneEditCard as Card,
  EditChoice,
} from "@/lib/screenplay/scene-edit";
import { writingRequest } from "./writing-api";

type Line = { kind: string; text: string };
export function DiffLines({ lines }: { lines: Line[] }) {
  return (
    <div className="space-y-1 break-words whitespace-pre-wrap">
      {lines.map(({ kind, text }, i) => (
        <div
          key={i}
          className={
            kind === "removed"
              ? "rounded bg-rose-500/10 px-2 py-1 text-rose-800 dark:text-rose-300"
              : "rounded bg-emerald-500/10 px-2 py-1 text-emerald-800 dark:text-emerald-300"
          }
        >
          {kind === "removed" ? "− " : "+ "}
          {text}
        </div>
      ))}
    </div>
  );
}

export function SceneEditCard({
  edit,
  onDone,
  jump,
  dirty,
}: {
  edit: Card;
  onDone: () => void;
  jump?: (episode: number, scene: number) => void;
  dirty?: boolean;
}) {
  const { selection: s, jobId, status, changes, impacts } = edit;
  const [accepted, setAccepted] = useState<number[]>(() =>
    changes.map((_, i) => i)
  );
  const [preview, setPreview] = useState<{
    preview: string;
    changes: Line[];
  }>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState<EditChoice["action"]>();
  const saving = !!pending;
  const submit = async (input: EditChoice) => {
    setPending(input.action);
    setError("");
    try {
      const result = await writingRequest<
        { preview: string; changes: Line[] } | { saved: true }
      >("/api/creation-agent/conversation", input, "PATCH");
      if ("preview" in result) setPreview(result);
      else {
        setPreview(undefined);
        onDone();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "请刷新后重试。");
    } finally {
      setPending(undefined);
    }
  };
  const candidate = status === "candidate";
  const label = (
    <>
      <MapPin size={14} />第 {s.episode} 集 ·{" "}
      {s.wholeEpisode ? "整集" : "第 " + s.scene + " 场"}
    </>
  );
  return (
    <section
      aria-label="场次差异"
      className="my-3 space-y-3 rounded-xl border border-current/15 p-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {jump ? (
          <button
            type="button"
            className="flex items-center gap-1 font-medium underline underline-offset-4"
            onClick={() => jump(s.episode, s.scene)}
          >
            {label}
          </button>
        ) : (
          <a
            className="flex items-center gap-1 underline"
            href={
              "/screenplays/" +
              encodeURIComponent(s.workspaceId) +
              "?stage=script&unit=" +
              encodeURIComponent(edit.unitKey ?? "episode-" + s.episode) +
              "&scene=" +
              s.scene
            }
          >
            {label}
          </a>
        )}
        <span className="text-xs opacity-75">
          {candidate
            ? "待选择"
            : status === "applied"
              ? "已保存"
              : status === "restored"
                ? "已退回"
                : "已拒绝"}{" "}
          · {changes.length} 处
        </span>
      </div>
      {changes.map((c, i) => (
        <div className="space-y-1" key={i}>
          {candidate ? (
            <label className="flex cursor-pointer items-center gap-2 py-1 text-xs">
              <input
                type="checkbox"
                checked={accepted.includes(i)}
                disabled={saving}
                onChange={(e) =>
                  setAccepted(
                    e.target.checked
                      ? [...accepted, i]
                      : accepted.filter((n) => n !== i)
                  )
                }
              />
              接受第 {i + 1} 处
            </label>
          ) : edit.accepted && !edit.accepted.includes(i) ? (
            <span className="text-xs">未采用</span>
          ) : null}
          <DiffLines
            lines={[
              ...c.before.map((text) => ({ text, kind: "removed" })),
              ...c.after.map((text) => ({ text, kind: "added" })),
            ]}
          />
        </div>
      ))}
      {impacts.length > 0 && (
        <div className="text-xs leading-5">
          <strong>其他场次尚未改动</strong>
          {impacts.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
        </div>
      )}
      {preview && (
        <div className="space-y-2">
          <p>此后正文又有修改。退回会将整集恢复到改前版本，请核对以下差异。</p>
          <DiffLines lines={preview.changes} />
          <button
            type="button"
            className="underline"
            onClick={() => setPreview(undefined)}
          >
            取消退回
          </button>
        </div>
      )}
      {(status === "applied" || candidate) && (
        <button
          type="button"
          disabled={saving || dirty}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-current/25 px-3 text-sm font-medium disabled:opacity-50"
          onClick={() =>
            void submit(
              candidate
                ? { action: "choose", jobId, accept: accepted }
                : { action: "undo", jobId, preview: preview?.preview }
            )
          }
        >
          {candidate ? (
            saving ? (
              "正在保存选择…"
            ) : accepted.length ? (
              "采用选中 " + accepted.length + " 处，拒绝其余"
            ) : (
              "拒绝全部改动"
            )
          ) : (
            <>
              <Undo2 size={15} />
              {pending === "undo"
                ? "正在退回…"
                : preview
                  ? "确认退回整集"
                  : "退回这次修改"}
            </>
          )}
        </button>
      )}
      {status === "applied" && !edit.reviewJobId && !preview && (
        <button
          type="button"
          disabled={saving || dirty}
          className="ml-1 min-h-10 rounded-lg border border-current/25 px-3 disabled:opacity-50"
          onClick={() => void submit({ action: "review", jobId })}
        >
          {pending === "review" ? "正在提交本集审核…" : "重新审核这一集"}
        </button>
      )}
      {dirty && <p>请先保存本集的本地修改。</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
