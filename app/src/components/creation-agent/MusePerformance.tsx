import { useState } from "react";
import Image from "next/image";
import { confirmMusePropsMessage } from "@/lib/creation-conversation";
import type { CreationReceipt } from "@/lib/creation-conversation";
import type { MusePerformancePreview } from "@/lib/muse-performance";
import type { VideoBoardShot } from "@/lib/video-board-direction";

function boundary(state: VideoBoardShot["stateBefore"]) {
  if (!state) return "未记录";
  return [
    ...state.characters.map((c) =>
      [c.name, c.position, c.pose, "看向" + c.gaze].join(" · ")
    ),
    ...state.props.map((p) =>
      [
        p.name,
        p.holder,
        p.hand === "right"
          ? "右手"
          : p.hand === "left"
            ? "左手"
            : p.hand === "both"
              ? "双手"
              : "",
        p.position,
        p.state,
      ]
        .filter(Boolean)
        .join(" · ")
    ),
  ].join("。");
}
const span = (start: number, length: number) =>
  start / 1000 + "–" + (start + length) / 1000 + " 秒";
const link =
  "inline-flex min-h-10 items-center rounded border border-sky-900 px-2 text-sky-200";
const toggle = "cursor-pointer py-2 text-sky-200";
export function MusePerformance({
  plan,
  candidates,
  confirmation,
}: {
  confirmation?: { busy: boolean; disabled: boolean; submit: () => void };
  plan: MusePerformancePreview;
  candidates?: CreationReceipt["episodeImages"];
}) {
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const ready =
    !!candidates?.length && candidates.every((c) => loaded[c.image]);
  const failed = candidates?.some((c) => loaded[c.image] === false);
  return (
    <section
      aria-label="Muse 表演编排预览"
      className="mt-3 min-w-0 space-y-2 text-sm leading-6 break-words"
    >
      <p className="text-zinc-300">Muse V2.1 · 分段预览 · 不提交视频</p>
      {plan.missingProps.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-800/60 p-2 text-amber-200">
          {plan.missingProps.map((p) => (
            <p key={p.instanceId}>
              {p.name} · {p.required ? "待补已核准的参考图" : "沿用文字描述"} ·{" "}
              {p.shots.map((id) => id.split("/").at(-1)).join("、")}
            </p>
          ))}
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {candidates?.map((c) => (
              <a
                key={c.image}
                href={c.image}
                className="min-w-0 rounded border border-amber-800/50 p-1 text-sm text-sky-200"
                target="_blank"
                rel="noreferrer"
              >
                {confirmation && (
                  <Image
                    unoptimized
                    width={220}
                    height={134}
                    src={c.image}
                    alt={c.name + "候选图"}
                    className="h-28 w-full object-contain"
                    onLoad={() => setLoaded((l) => ({ ...l, [c.image]: true }))}
                    onError={() =>
                      setLoaded((l) => ({ ...l, [c.image]: false }))
                    }
                  />
                )}
                查看{c.name}候选图（未绑定）
              </a>
            ))}
          </div>
          {!confirmation &&
            !candidates?.length &&
            plan.missingProps.some((p) => p.required) && (
              <p>
                还缺少可唯一匹配的已审核道具图。可在对话里告诉我需要核对或补图的道具名称。
              </p>
            )}
          {confirmation && (
            <>
              <p>
                请核对上面的道具图片和用途。确认后会将未选定的图片设为素材库主图，按所列用途通过审核并关联本场预览。原画板保持不变，不扣费。
              </p>
              {candidates?.map((c) => (
                <p className="text-xs" key={c.image}>
                  {c.name} · {c.purpose}
                </p>
              ))}
              {failed && <p role="alert">候选图加载失败，请刷新后重新核对。</p>}
              <button
                className="min-h-11 rounded-lg border border-amber-700 px-3 py-1 disabled:opacity-60"
                type="button"
                disabled={!ready || confirmation.disabled || confirmation.busy}
                aria-busy={confirmation.busy || undefined}
                onClick={confirmation.submit}
              >
                {confirmation.busy
                  ? "正在核对并关联道具图…"
                  : confirmMusePropsMessage}
              </button>
            </>
          )}
        </div>
      )}
      {plan.segments.map((s, i) => (
        <details
          key={s.taskId}
          className="rounded-lg border border-zinc-700 px-3"
        >
          <summary className={toggle}>
            第 {i + 1} 段 ·{" "}
            {s.shots.map((b) => b.shotId.split("/").at(-1)).join(" + ")} ·{" "}
            {s.seconds} 秒
          </summary>
          <p>{s.reason}</p>
          <div className="my-2 flex flex-wrap gap-1">
            {s.references.map((r) => (
              <a
                key={r.slot}
                className={link}
                href={
                  "/api/asset-media/" +
                  encodeURIComponent(r.mediaId) +
                  "/content"
                }
                target="_blank"
                rel="noreferrer"
              >
                图 {r.slot} · {r.name}
                {r.purposes.includes("costume")
                  ? r.purposes.includes("identity")
                    ? "（身份与服装）"
                    : "（服装）"
                  : ""}
              </a>
            ))}
          </div>
          <details>
            <summary className={toggle}>查看本段 Muse 提示词与对白时间</summary>
            <p className="whitespace-pre-wrap">{s.prompt}</p>
          </details>
          {s.shots.map((b) => {
            const d = b.director;
            const issues = b.checks.filter((c) => c.status !== "PASS");
            return (
              <details key={b.shotId} className="mb-2 border-t border-zinc-800">
                <summary className={toggle}>
                  {b.shotId} · 模式 {b.mode} ·{" "}
                  {issues.length ? "待核对" : "复核通过"}
                </summary>
                <p>导演 {span(b.directorStartMs, b.directorMs)}</p>
                <p>
                  计划素材 {span(b.generationStartMs, b.durationMs)} · 建议剪辑{" "}
                  {span(b.editStartMs, b.editMs)}
                </p>
                {b.speech.map((l) => (
                  <p key={l.id}>
                    段内发声 {span(l.startMs, l.endMs - l.startMs)} ·{" "}
                    {l.speakerName}
                  </p>
                ))}
                <p>本镜参考图 {b.referenceSlots.join("、")}</p>
                <details>
                  <summary className={toggle}>对照原导演分镜</summary>
                  {[
                    d.intent,
                    d.continuityPlan?.visual,
                    d.size,
                    d.lens,
                    d.position,
                    d.composition,
                    d.blocking,
                    d.movement,
                    d.light,
                    d.focus,
                    d.performance,
                    d.continuityPlan?.action,
                    d.continuityPlan?.dialogue,
                    d.cut,
                    d.cues?.cutReason,
                  ].map((v, i) =>
                    v ? (
                      <p className="whitespace-pre-wrap" key={i}>
                        {v}
                      </p>
                    ) : null
                  )}
                </details>
                <p>预期起镜 · {boundary(d.stateBefore)}</p>
                <p>预期落镜 · {boundary(d.stateAfter)}</p>
                <p>{b.riskTags.join(" · ")}</p>
                {issues.map((c) => (
                  <p className="text-amber-200" key={c.reason}>
                    {c.reason}
                  </p>
                ))}
                <details>
                  <summary className={toggle}>
                    核对明细 · 通过 {b.checks.length - issues.length}/
                    {b.checks.length} 项
                  </summary>
                  {b.checks.map((c) => (
                    <p key={c.field + c.reason}>
                      {c.status === "PASS" ? "通过" : "待核对"} · {c.reason}
                    </p>
                  ))}
                </details>
              </details>
            );
          })}
        </details>
      ))}
    </section>
  );
}
