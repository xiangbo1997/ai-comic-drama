"use client";
import { useState } from "react";
import { shotDetails, type ShotCard } from "@/lib/storyboard-edit";
import { DiffLines } from "../screenplay/SceneEditCard";
import { writingRequest } from "../screenplay/writing-api";

export function ShotEditCard({
  card,
  dirty,
  onDone,
  jump,
}: {
  card: ShotCard;
  dirty?: boolean;
  onDone: (card: ShotCard) => void;
  jump?: (id: string) => void;
}) {
  const [accepted, setAccepted] = useState(() => card.changes.map((_, i) => i));
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<ShotCard["preview"]>();
  const [error, setError] = useState("");
  const candidate = card.status === "candidate";
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const result = await writingRequest<ShotCard>(
        "/api/creation-agent/conversation",
        {
          jobId: card.jobId,
          ...(candidate
            ? { action: "choose", accept: accepted }
            : { action: "undo", preview: preview?.token }),
        },
        "PATCH"
      );
      if (result.preview) {
        setPreview(result.preview);
        return;
      }
      setPreview(undefined);
      await onDone(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : "请刷新后重新核对。");
    } finally {
      setBusy(false);
    }
  };
  const action = candidate
    ? accepted.length
      ? "接受所选 " + accepted.length + " 镜"
      : "拒绝全部修改"
    : preview
      ? "确认退回上述镜头"
      : "退回这次修改";
  return (
    <div
      className="my-3 space-y-3 rounded-xl border p-3 text-sm"
      aria-label="分镜差异"
    >
      <strong>
        第 {card.episode} 集 · 分镜 v{card.version} ·{" "}
        {
          {
            candidate: "待选择",
            applied: "已接受",
            rejected: "已拒绝",
            restored: "已退回",
          }[card.status]
        }
      </strong>
      {preview && (
        <p role="alert">
          分镜已有新版。请核对下方将被替换的内容，其他镜头保留。
        </p>
      )}
      {(preview?.changes ?? card.changes).map(({ label, before, after }, i) => {
        const a = shotDetails(before),
          b = shotDetails(after);
        return (
          <div className="space-y-1 border-t pt-2" key={before.id}>
            <div className="flex items-center justify-between gap-2">
              {jump ? (
                <button className="underline" onClick={() => jump(before.id)}>
                  {label}
                </button>
              ) : (
                <a
                  className="underline"
                  href={
                    "/storyboards?board=script-" +
                    card.revisionId +
                    "&episodeId=" +
                    card.episode +
                    "#timed-" +
                    before.id
                  }
                >
                  {label}
                </a>
              )}
              {candidate ? (
                <label className="flex min-h-10 items-center gap-1">
                  <input
                    type="checkbox"
                    checked={accepted.includes(i)}
                    disabled={busy}
                    onChange={(e) =>
                      setAccepted(
                        e.target.checked
                          ? [...accepted, i]
                          : accepted.filter((n) => n !== i)
                      )
                    }
                  />
                  接受此镜
                </label>
              ) : card.accepted?.includes(i) ? (
                "已选"
              ) : (
                "未采用"
              )}
            </div>
            {(Object.keys(a) as (keyof typeof a)[]).map((k) =>
              a[k] === b[k] ? null : (
                <div key={k}>
                  <strong>{k}</strong>
                  <DiffLines
                    lines={[
                      { kind: "removed", text: a[k] ?? "未写" },
                      { kind: "added", text: b[k] ?? "未写" },
                    ]}
                  />
                </div>
              )
            )}
            <details className="text-xs">
              <summary className="cursor-pointer">核对台词、时长和持物</summary>
              {Object.entries(b).map(([k, v]) => (
                <p key={k}>
                  {k} · {v || "无"}
                </p>
              ))}
            </details>
          </div>
        );
      })}
      {card.neighbors.map((v, i) => (
        <p key={i}>建议核对邻镜 · {v}</p>
      ))}
      {card.status !== "rejected" &&
        card.impacts.map((s) => (
          <p className="text-xs" key={s}>
            {s}
          </p>
        ))}
      <p role="status" className="text-xs">
        {card.current
          ? "已保存 v" + card.current + "，原版本保留。"
          : "当前分镜未变。"}
        未重拍、未提交图片或视频。
      </p>
      {dirty && <p>请先保存未提交的编辑。</p>}
      {error && <p role="alert">{error}</p>}
      {(candidate || card.status === "applied") && (
        <button
          className="bg-primary text-primary-foreground min-h-10 w-full rounded-lg px-2 disabled:opacity-50"
          disabled={busy || dirty}
          onClick={() => void submit()}
        >
          {busy ? "正在" + action + "…" : action}
        </button>
      )}
    </div>
  );
}
