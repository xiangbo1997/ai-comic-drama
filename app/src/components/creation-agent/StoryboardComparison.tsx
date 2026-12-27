"use client";
import { useRef, useState } from "react";
import type { CreationReceipt } from "@/lib/creation-conversation";
import type { readCandidate } from "@/services/creation-storyboard-revision";

type Preview = NonNullable<Awaited<ReturnType<typeof readCandidate>>>;
export function StoryboardComparison({
  candidate,
}: {
  candidate: NonNullable<CreationReceipt["candidate"]>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function open() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        "/api/creation-agent/storyboard-candidate?id=" +
          encodeURIComponent(candidate.id),
        { cache: "no-store" }
      );
      if (!response.ok) throw Error();
      const preview: Preview = await response.json();
      if (!preview.rows?.length) throw Error();
      setData(preview);
      dialog.current?.showModal();
    } catch {
      setError("暂时无法读取对照稿，请重试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-3">
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        onClick={open}
        className="min-h-11 w-full rounded-lg border border-sky-600 bg-sky-950 px-3 font-medium text-sky-100 hover:bg-sky-900"
      >
        {busy
          ? "正在读取逐镜对照…"
          : error
            ? "重新读取分镜对照"
            : `核对 ${candidate.count} 镜 · 原版 v${candidate.sourceVersion} 与${candidate.repair ? "导演修复候选" : candidate.muse ? " Muse 执行稿" : "修订稿"}`}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-amber-200">
          {error}
        </p>
      )}
      <dialog
        ref={dialog}
        aria-label="逐镜对照"
        className="fixed inset-0 m-auto max-h-[92dvh] w-[96vw] max-w-6xl overflow-y-auto rounded-xl border border-zinc-700 bg-[#101318] text-left text-sm leading-relaxed text-zinc-100 backdrop:bg-black/75"
      >
        <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-zinc-700 bg-[#171d25] px-4 py-2">
          <h2 className="min-w-0 flex-1 font-semibold">
            第 {candidate.episode} 集 · {candidate.count} 镜
            <span className="ml-2 text-sky-200">
              {data?.status === "adopted"
                ? "已采用 v" + data.adoptedVersion
                : data?.status === "discarded"
                  ? "已放弃"
                  : "候选待核对"}
            </span>
          </h2>
          {data && (
            <a
              download={`storyboard-e${candidate.episode}-v${candidate.sourceVersion}-comparison.json`}
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(JSON.stringify(data, null, 2))
              }
              className="py-3 text-sky-200"
            >
              下载对照稿
            </a>
          )}
          <button
            type="button"
            className="min-h-11 rounded-lg border border-zinc-600 px-3"
            onClick={() => dialog.current?.close()}
          >
            关闭
          </button>
        </header>
        <div className="space-y-5 p-4 [overflow-wrap:anywhere]">
          <p className="text-zinc-300">
            {data?.hasSupplement ? "已用同源导演副本补充缺失的首尾状态。" : ""}
            请核对人物、机位、动作、原句、声源、主图和接镜。镜长为导演时码，分组仅为建议。未生成视频。
          </p>
          {data?.rows.map(({ original: a, candidate: b, execution: e }) => (
            <section
              key={a.id}
              className="space-y-2 border-t border-zinc-700 pt-3"
            >
              <h3 className="font-semibold text-sky-200">
                {a.id} · {(a.endMs - a.startMs) / 1000} 秒{" "}
                {e &&
                  (e.mode === "single-shot"
                    ? "· 建议单镜独立生成"
                    : "· 建议连续生成 · 同组 " + e.groupId)}
              </h3>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="min-w-0 space-y-2 rounded-lg bg-zinc-900 p-3">
                  <h4 className="font-semibold">
                    A · 原导演分镜 v{data.sourceVersion}
                  </h4>
                  <p>
                    {[a.shotSize, a.camera, a.lighting]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p>{a.visual}</p>
                  {a.direction && <p>{a.direction.performance}</p>}
                  <p>
                    {a.dialogue
                      ? a.speaker + "「" + a.dialogue + "」"
                      : a.dialogueLines
                          ?.map((l) => l.originalLabel + "「" + l.text + "」")
                          .join(" ") || "无人说话"}{" "}
                    · {a.direction?.audio?.delivery}
                  </p>
                  <p>
                    {a.direction?.intent} {a.direction?.cutReason}
                  </p>
                  <details>
                    <summary className="cursor-pointer py-2 text-zinc-300">
                      查看完整原镜
                    </summary>
                    <pre className="whitespace-pre-wrap">
                      {JSON.stringify(a, null, 2)}
                    </pre>
                  </details>
                </div>
                <div className="min-w-0 space-y-2 rounded-lg bg-sky-950/40 p-3">
                  <h4 className="font-semibold text-sky-100">
                    B ·{" "}
                    {e
                      ? "Muse 执行提示词"
                      : candidate.repair
                        ? "导演修复字段"
                        : "候选画面描述"}
                  </h4>
                  {e ? (
                    <>
                      <p className="text-xs text-sky-200">
                        {e.reason} · 组内 {e.offsetMs / 1000}–
                        {(e.offsetMs + e.durationMs) / 1000} 秒
                      </p>
                      {e.layers.map((layer, i) => (
                        <p key={i}>
                          <span className="mr-2 font-medium text-sky-200">
                            {
                              [
                                "场景",
                                "身份与参考",
                                "摄影",
                                "动作与对白",
                                "声音与落点",
                              ][i]
                            }
                          </span>
                          {layer}
                        </p>
                      ))}
                      {!!e.notes.length && (
                        <ul className="list-disc pl-4 text-amber-200">
                          {e.notes.map((n, i) => (
                            <li key={i}>{n}</li>
                          ))}
                        </ul>
                      )}
                      <details>
                        <summary className="cursor-pointer py-2 text-sky-200">
                          核对档案、主图编号和状态
                        </summary>
                        <pre className="whitespace-pre-wrap">
                          {JSON.stringify(
                            {
                              references: e.references,
                              speakerId: e.speakerId,
                              stateBefore: e.stateBefore,
                              stateAfter: e.stateAfter,
                            },
                            null,
                            2
                          )}
                        </pre>
                      </details>
                    </>
                  ) : candidate.repair ? (
                    <>
                      <p>
                        {[
                          b.shotSize,
                          b.direction?.lens,
                          b.direction?.composition,
                          b.direction?.cameraPosition,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p>
                        原画面与剧本内容保持不变，仅补导演字段。请核对视线、朝向、持物手和机位后再决定是否采用。
                      </p>
                      <details>
                        <summary className="cursor-pointer py-2 text-sky-200">
                          查看完整导演修复
                        </summary>
                        <pre className="whitespace-pre-wrap">
                          {JSON.stringify(
                            {
                              shotSize: b.shotSize,
                              direction: b.direction,
                              stateBefore: b.stateBefore,
                              stateAfter: b.stateAfter,
                            },
                            null,
                            2
                          )}
                        </pre>
                      </details>
                    </>
                  ) : (
                    <p>{b.visual}</p>
                  )}
                </div>
              </div>
            </section>
          ))}
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            className="min-h-11 w-full rounded-lg bg-sky-300 text-zinc-950"
          >
            返回对话
          </button>
        </div>
      </dialog>
    </div>
  );
}
