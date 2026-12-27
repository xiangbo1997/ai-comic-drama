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
}: {
  plan: MusePerformancePreview;
  candidates?: CreationReceipt["episodeImages"];
}) {
  return (
    <section
      aria-label="Muse 表演编排预览"
      className="mt-3 min-w-0 space-y-2 text-sm leading-6 break-words"
    >
      <p className="text-zinc-300">Muse V2.1 · 仅预览 · 尚无实拍结果</p>
      {plan.missingProps.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-800/60 p-2 text-amber-200">
          {plan.missingProps.map((p) => (
            <p key={p.instanceId}>
              {p.name} · {p.required ? "待补已核准的参考图" : "沿用文字描述"} ·{" "}
              {p.shots.map((id) => id.split("/").at(-1)).join("、")}
            </p>
          ))}
          {candidates?.map((c) => (
            <a
              key={c.image}
              href={c.image}
              className={link}
              target="_blank"
              rel="noreferrer"
            >
              查看{c.name}候选图（未绑定）
            </a>
          ))}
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
