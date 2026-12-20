"use client";

import {
  type Ref,
  useImperativeHandle,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { inspectVideoBoardContinuity } from "@/lib/video-board-continuity";
import type { VideoBoardCard } from "@/lib/video-board";
import type { VideoEditClip } from "@/lib/video-edit";
import {
  qualityGuidance,
  reviewFields,
  reviewBlocked,
  type QualityData,
  type QualityReview,
} from "@/lib/video-quality";

type Result = { id: string; videoUrl?: string; status: string; cost?: number };
type Group = {
  cardId: string;
  cardVersion: number;
  results: Result[];
  soundStrategy?: string;
  repair?: { reviewId: string; originalId: string; round: number };
};
type Props = {
  projectId: string;
  cards?: VideoBoardCard[];
  groups?: Group[];
  version?: number;
  disabledReason?: string;
  panelRef?: Ref<(id: string) => void>;
  onChange?: () => Promise<unknown>;
  onLocate?: (id: string) => void;
  clips?: VideoEditClip[];
};
type Option = Result & { cardId: string; group?: Group };
const input = "rounded-md border bg-background p-2 min-w-0 max-w-full";
const phase: Record<string, string> = {
  QUEUED: "排队中",
  WAITING: "等待前驱",
  PROCESSING: "生成中",
  COMPLETED: "已生成",
  FAILED: "生成失败",
  UNKNOWN: "生成待核对",
};
const time = (n: number) => (n / 1000).toFixed(2) + " 秒";
const pending = (r?: QualityReview) =>
  r?.status === "queued" || r?.status === "running";
function label(r?: QualityReview) {
  if (!r) return "未审片";
  if (r.status === "failed") return "检测失败";
  if (pending(r)) return "正在检测";
  if (r.decision) return r.decision.approved ? "已通过" : "需修复";
  return r.report && reviewBlocked(r.report) ? "有阻断问题" : "待人工核对";
}
async function send(url: string, payload?: unknown) {
  const res = await fetch(
    url,
    payload
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      : { cache: "no-store" }
  );
  const data = await res.json().catch(() => null);
  if (!res.ok || !data)
    throw Error(data?.error || "读取状态失败，请刷新审核记录后重试");
  return data;
}
export function VideoQualityPanel({
  projectId,
  cards = [],
  groups = [],
  version,
  disabledReason,
  panelRef,
  onChange,
  onLocate,
  clips,
}: Props) {
  const [open, setOpen] = useState(false);
  const [id, select] = useState("");
  const [data, setData] = useState<QualityData>();
  const [busy, setBusy] = useState("");
  const [notice, message] = useState("");
  const [error, fail] = useState("");
  const root = useRef<HTMLElement>(null);
  const epoch = useRef(0);
  const player = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState<{ id: string; at: number }>();
  const [notes, setNotes] = useState<
    Record<string, { at: string; note: string; checks: Record<string, string> }>
  >({});
  const endpoint =
    "/api/projects/" + encodeURIComponent(projectId) + "/video-board";
  const imports = clips?.filter((c) => c.importedMedia) ?? [];
  const items = clips
    ? imports.map((c) => ({ id: c.sceneId, title: c.importedMedia!.name }))
    : cards;
  const versions: Option[] = clips
    ? imports.map((c) => ({
        id: c.sceneId,
        cardId: c.sceneId,
        videoUrl: c.videoUrl,
        status: "COMPLETED",
      }))
    : groups.flatMap((group) =>
        group.results.map((result) => ({
          ...result,
          cardId: group.cardId,
          group,
        }))
      );
  const active =
    versions.find((v) => v.id === id) ??
    versions.find((v) => v.videoUrl) ??
    versions[0];
  const history =
    data?.reviews.filter(
      (r) =>
        r.targetId === active?.id && r.kind === (clips ? "import" : "candidate")
    ) ?? [];
  const review = history[0],
    report = review?.report,
    decision = review?.decision;
  const findings = report?.findings ?? [];
  const draft = notes[review?.id] ?? { at: "0", note: "", checks: {} };
  const guidance = review && qualityGuidance(review);
  const continuity = inspectVideoBoardContinuity(cards);
  const building = versions.some((v) =>
    ["PROCESSING", "WAITING", "QUEUED"].includes(v.status)
  );
  const refresh = useCallback(async () => {
    const key = ++epoch.current;
    try {
      const next = (await send(endpoint + "/quality")) as QualityData;
      if (!Array.isArray(next.reviews) || !Array.isArray(next.clips))
        throw Error("无法确认审核状态，请重新读取");
      if (key === epoch.current) {
        setData(next);
        fail("");
      }
    } catch (e) {
      if (key === epoch.current) fail((e as Error).message);
    }
  }, [endpoint]);
  useImperativeHandle(
    panelRef,
    () => (id: string) => {
      select(id);
      message("");
      setOpen(true);
      root.current?.scrollIntoView({ block: "start" });
    },
    []
  );
  const signature = versions.map((v) => v.id + v.status).join(",");
  useEffect(() => {
    if (!open || busy) return;
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [open, busy, signature, refresh]);
  const waiting = data?.reviews.some(pending) || building;
  useEffect(() => {
    if (!open || busy || !waiting) return;
    const interval = setInterval(() => void refresh(), 4000);
    return () => clearInterval(interval);
  }, [open, busy, waiting, refresh]);
  useEffect(() => {
    if (!open || busy || clips || !active?.videoUrl || review) return;
    const timer = setTimeout(() => void refresh(), 4500);
    return () => clearTimeout(timer);
  }, [open, busy, clips, active?.id, active?.videoUrl, review, refresh]);
  if (!items.length) return null;
  const current = cards.find((c) => c.id === active?.cardId);
  const linked = data?.clips.filter((c) => c.cardId === active?.cardId) ?? [];
  const adopted = linked.some((c) => c.resultId === active?.id);
  const repair = groups.find(
    (g) => g.repair?.reviewId === review?.id && g.repair
  );
  const blocked =
    disabledReason ||
    (current && active?.group && current.version !== active.group.cardVersion
      ? "候选对应旧版分镜，请核对版本。"
      : "");
  const submitting = !!busy;
  function patch(changes: Partial<typeof draft>) {
    setNotes((prev) => ({ ...prev, [review.id]: { ...draft, ...changes } }));
  }
  function show(at: number) {
    const t = Math.max(
      0,
      Math.min(at, Math.floor((report?.duration ?? 0) * 1000) - 50)
    );
    if (player.current) {
      player.current.currentTime = t / 1000;
      player.current.pause();
    }
    setFrame({ id: review.id, at: t });
    patch({ at: String(t / 1000) });
  }
  async function action(
    name: string,
    route: string,
    body: unknown,
    success: string
  ) {
    if (busy) return;
    setBusy(name);
    message("");
    fail("");
    epoch.current++;
    try {
      await send(endpoint + "/" + route, body);
      if (route === "generate") {
        const updated = (await onChange?.()) as Group[] | undefined;
        const v = updated?.find((g) => g.repair?.reviewId === review.id)
          ?.results[0];
        if (v) select(v.id);
      }
      message(success);
    } catch (e) {
      message((e as Error).message + " 请刷新记录核对后再操作。");
      if (route === "generate") void onChange?.().catch(() => {});
    } finally {
      await refresh();
      setBusy("");
    }
  }
  const title = items.find((c) => c.id === active?.cardId)?.title;
  const atMs = Math.round(Number(draft.at) * 1000);
  const ready =
    draft.note.trim() &&
    draft.at !== "" &&
    Number.isSafeInteger(atMs) &&
    atMs >= 0 &&
    atMs < (report?.duration ?? 0) * 1000 &&
    reviewFields.every((f) => draft.checks[f.key]);
  const metrics = report?.metrics;
  return (
    <section
      ref={root}
      className="bg-card mx-3 my-2 min-w-0 rounded-xl border text-sm sm:mx-5"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 px-4 text-left"
        onClick={() => setOpen(!open)}
      >
        <strong>
          {clips ? "导入视频审片" : "全局质量面板"} · {items.length} 个片段
        </strong>
        <span className="text-muted-foreground">
          {continuity.length ? `${continuity.length} 处连戏待核对 · ` : ""}
          {open ? "收起" : "展开审片与修复"}
        </span>
      </button>
      {open && (
        <div className="space-y-4 border-t p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              variant="outline"
              disabled={submitting}
              onClick={async () => {
                setBusy("refresh");
                message("");
                try {
                  await onChange?.();
                  await refresh();
                } catch {
                  message("生成记录读取失败，请稍后重试");
                } finally {
                  setBusy("");
                }
              }}
            >
              {busy === "refresh" ? "正在刷新记录…" : "刷新记录"}
            </Button>
            {data && <span>剪辑 v{data.timelineVersion}</span>}
            {!clips && (
              <a
                className="text-primary underline"
                href={
                  "/editor/" + encodeURIComponent(projectId) + "/video-edit"
                }
              >
                去剪辑台合成整集
              </a>
            )}
            {!clips && data?.undo && (
              <Button
                size="sm"
                variant="outline"
                disabled={submitting || !!error || !!disabledReason}
                onClick={() =>
                  void action(
                    "undo",
                    "adopt",
                    {
                      action: "undo",
                      operationId: crypto.randomUUID(),
                      adoptionId: data.undo,
                      expectedTimelineVersion: data.timelineVersion,
                    },
                    "已恢复上次采用前的时间线。"
                  )
                }
              >
                {busy === "undo" ? "正在回滚…" : "回滚上次采用"}
              </Button>
            )}
          </div>
          {continuity.map((n, i) => (
            <button
              key={i}
              className="block text-left underline"
              onClick={() => onLocate?.(n.cardId)}
            >
              核对 {n.previousShotId ? n.previousShotId + " → " : ""}
              {n.shotId} · {n.message}
            </button>
          ))}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {!data && !error && <p role="status">正在读取审核记录…</p>}
          {data && (
            <div className="max-h-60 overflow-y-auto rounded-md border">
              {items.map((card, i) => {
                const options = versions.filter((v) => v.cardId === card.id);
                const v =
                  options.find((o) => o.id === active?.id) ?? options[0];
                const r = data.reviews.find((x) => x.targetId === v?.id);
                const count = r?.report
                  ? r.report.findings.length +
                    (r.decision?.checks.filter((c) => !c.pass).length ?? 0)
                  : null;
                return (
                  <button
                    key={card.id}
                    type="button"
                    disabled={submitting}
                    aria-pressed={active?.cardId === card.id}
                    onClick={() => {
                      if (v) select(v.id);
                      else onLocate?.(card.id);
                      message("");
                    }}
                    className="hover:bg-muted aria-pressed:bg-muted grid w-full grid-cols-2 gap-2 border-b px-3 py-2 text-left last:border-b-0 md:grid-cols-[2fr_1fr_1fr_1fr_1fr]"
                  >
                    <b className="truncate">
                      {i + 1}. {card.title}
                    </b>
                    <span>
                      {clips
                        ? "已导入"
                        : v
                          ? phase[v.status] || v.status
                          : "未生成"}
                    </span>
                    <span>
                      {label(r)} ·{" "}
                      {r?.decision ? r.decision.score + " 分" : "未评分"}
                    </span>
                    <span>问题 {count ?? "—"}</span>
                    <span>
                      {clips
                        ? "外部素材"
                        : "修复 " +
                          groups.filter((g) => g.cardId === card.id && g.repair)
                            .length +
                          " 次"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {active && data && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="break-all">{title}</strong>
                <select
                  aria-label="审看片段版本"
                  className={input}
                  disabled={submitting}
                  value={active.id}
                  onChange={(e) => {
                    select(e.target.value);
                    message("");
                  }}
                >
                  {versions
                    .filter((v) => v.cardId === active.cardId)
                    .map((v, i) => (
                      <option key={v.id} value={v.id}>
                        {clips
                          ? "导入原片"
                          : `分镜 v${v.group?.cardVersion} · 候选 ${i + 1}`}{" "}
                        {v.group?.repair
                          ? "修复版 " + v.group.repair.round
                          : ""}{" "}
                        {phase[v.status]}{" "}
                        {data.clips.some((c) => c.resultId === v.id)
                          ? "· 已采用"
                          : ""}
                      </option>
                    ))}
                </select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    submitting || !!error || !active.videoUrl || pending(review)
                  }
                  onClick={() =>
                    void action(
                      "inspect",
                      "quality",
                      {
                        action: "inspect",
                        operationId: crypto.randomUUID(),
                        kind: clips ? "import" : "candidate",
                        targetId: active.id,
                      },
                      "已交给后台检测，结果会自动更新。"
                    )
                  }
                >
                  {busy === "inspect" || pending(review)
                    ? "正在检测视频…"
                    : review
                      ? "新建复审"
                      : "检测原片"}
                </Button>
              </div>
              {notice && (
                <p role="status" className="break-words">
                  {notice}
                </p>
              )}
              {review?.error && <p role="alert">{review.error}</p>}
              {blocked && <p className="text-destructive">{blocked}</p>}
              {report && metrics && (
                <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,2fr)]">
                  <div className="min-w-0 space-y-2">
                    <video
                      key={active.id}
                      ref={player}
                      src={active.videoUrl}
                      aria-label="审片播放器"
                      className="max-h-96 w-full rounded bg-black"
                      controls
                      playsInline
                      preload="metadata"
                    />
                    {frame?.id === review.id && (
                      <a
                        className="block underline"
                        target="_blank"
                        rel="noreferrer"
                        href={
                          endpoint +
                          "/quality?frame=" +
                          encodeURIComponent(review.id) +
                          "&atMs=" +
                          frame.at
                        }
                      >
                        <img
                          className="max-h-48 w-full rounded object-contain"
                          src={
                            endpoint +
                            "/quality?frame=" +
                            encodeURIComponent(review.id) +
                            "&atMs=" +
                            frame.at
                          }
                          alt="该时刻无法取帧，请换一个位置重试"
                        />
                        查看 {time(frame.at)} 证据原图
                      </a>
                    )}
                    <div>
                      {report.duration.toFixed(2)} 秒 · {metrics.width ?? "—"} ×{" "}
                      {metrics.height ?? "—"} · {metrics.frameRate ?? "—"} fps
                    </div>
                    <div>
                      {report.hasAudio
                        ? `${metrics.integratedLufs ?? "—"} LUFS · ${metrics.truePeakDbtp ?? "—"} dBTP`
                        : "无音轨"}
                    </div>
                    <div>
                      解码
                      {metrics.decodeStatus === "passed"
                        ? "通过"
                        : metrics.decodeStatus === "failed"
                          ? "失败"
                          : "待核实"}{" "}
                      · 画面统计 {metrics.analysisFps} fps
                    </div>
                  </div>
                  <div className="min-w-0 space-y-3">
                    <b>
                      {label(review)} ·{" "}
                      {decision
                        ? "人工核对 " + decision.score + "/100"
                        : "未评分"}
                    </b>
                    <p className="text-muted-foreground">
                      技术检测无法确认身份、对白逐字准确性和口型。逐项核对后按通过项计分，技术阻断问题须另行解决。
                    </p>
                    {findings.map((f, i) => (
                      <div key={i} className="space-y-1 rounded-md border p-3">
                        <button
                          className="text-primary text-left underline"
                          disabled={!report.duration}
                          onClick={() => show(f.startMs)}
                        >
                          #{i + 1} · {f.severity} · {time(f.startMs)} –{" "}
                          {time(f.endMs)} · 定位画面
                        </button>
                        <p>{f.description}</p>
                        <p>
                          {f.suggestion} ·{" "}
                          {f.needsRegeneration === null
                            ? "需判断是否重拍"
                            : f.needsRegeneration
                              ? "建议重拍"
                              : "可先后期处理"}
                        </p>
                      </div>
                    ))}
                    {!findings.length &&
                      [...report.issues, ...report.warnings].map((s, i) => (
                        <p key={i}>{s}</p>
                      ))}
                    {decision ? (
                      <div className="space-y-1">
                        <button
                          className="text-primary underline"
                          onClick={() => show(decision.atMs)}
                        >
                          人工记录 · {time(decision.atMs)}
                        </button>
                        <p className="break-words">{decision.note}</p>
                        <p>
                          {reviewFields
                            .map(
                              (f) =>
                                f.title +
                                (decision.checks.find((c) => c.key === f.key)
                                  ?.pass
                                  ? " ✓"
                                  : " ×")
                            )
                            .join(" · ")}
                        </p>
                      </div>
                    ) : (
                      report.duration > 0 && (
                        <fieldset
                          disabled={submitting || !!error}
                          className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2"
                        >
                          {reviewFields.map((f) => (
                            <label
                              key={f.key}
                              className="flex flex-wrap items-center justify-between gap-1"
                            >
                              {f.title} · {f.weight}
                              <select
                                className={input}
                                aria-label={f.title}
                                value={draft.checks[f.key] ?? ""}
                                onChange={(e) =>
                                  patch({
                                    checks: {
                                      ...draft.checks,
                                      [f.key]: e.target.value,
                                    },
                                  })
                                }
                              >
                                <option value="">待核对</option>
                                <option value="pass">通过</option>
                                <option value="fail">需改</option>
                              </select>
                            </label>
                          ))}
                          <label className="flex items-center gap-2">
                            证据秒数
                            <input
                              type="number"
                              className={input + " w-24"}
                              step=".001"
                              min="0"
                              value={draft.at}
                              onChange={(e) => patch({ at: e.target.value })}
                            />
                          </label>
                          <button
                            type="button"
                            className="text-primary text-left underline"
                            onClick={() =>
                              show(
                                Math.round(
                                  (player.current?.currentTime ?? 0) * 1000
                                )
                              )
                            }
                          >
                            记录当前帧
                          </button>
                          <textarea
                            className={input + " sm:col-span-2"}
                            placeholder="填写具体表现、判断依据和修正要求"
                            maxLength={500}
                            value={draft.note}
                            onChange={(e) => patch({ note: e.target.value })}
                          />
                          <Button
                            size="sm"
                            disabled={!ready}
                            onClick={() =>
                              void action(
                                "decide",
                                "quality",
                                {
                                  action: "decide",
                                  reviewId: review.id,
                                  atMs,
                                  note: draft.note,
                                  checks: reviewFields.map((f) => ({
                                    key: f.key,
                                    pass: draft.checks[f.key] === "pass",
                                  })),
                                },
                                "核对记录已保存。"
                              )
                            }
                          >
                            {busy === "decide"
                              ? "正在保存审核…"
                              : "保存七项审核"}
                          </Button>
                          {!ready && (
                            <small>需七项判断、片内秒数和依据。</small>
                          )}
                        </fieldset>
                      )
                    )}
                  </div>
                </div>
              )}

              {!clips && review && active.group && (
                <>
                  {decision?.approved ? (
                    adopted ? (
                      <p>当前候选已在时间线中。</p>
                    ) : (
                      (linked.length ? linked : [undefined]).map((c) => (
                        <Button
                          key={c?.clipId ?? "new"}
                          disabled={submitting || !!error || !!blocked}
                          onClick={() =>
                            void action(
                              "adopt",
                              "adopt",
                              {
                                operationId: crypto.randomUUID(),
                                resultId: active.id,
                                expectedTimelineVersion: data.timelineVersion,
                                reviewId: review.id,
                                replaceClipId: c?.clipId,
                              },
                              "已采用此候选，可去剪辑台合成。"
                            )
                          }
                        >
                          {busy === "adopt"
                            ? "正在采用片段…"
                            : c
                              ? "原位替换片段 " + (data.clips.indexOf(c) + 1)
                              : "采用到时间线"}
                        </Button>
                      ))
                    )
                  ) : (
                    guidance && (
                      <div className="space-y-2">
                        <details>
                          <summary className="cursor-pointer">
                            查看修复指令
                          </summary>
                          <p className="break-words whitespace-pre-wrap">
                            {guidance}
                          </p>
                        </details>
                        {repair ? (
                          <button
                            className="text-primary underline"
                            onClick={() => select(repair.results[0].id)}
                          >
                            查看已提交的修复版
                          </button>
                        ) : active.group.soundStrategy === "post-production" ? (
                          <p>请先更换配音或选择原画面候选修复。</p>
                        ) : (active.group.repair?.round ?? 0) >= 2 ? (
                          <p>已连续修复两次，请调整分镜后重新生成。</p>
                        ) : (
                          <>
                            <p>
                              本次只生成这一张卡的一个候选，卡内多个镜头将一起生成。原片保留，新片复审后再采用。
                            </p>
                            <Button
                              disabled={
                                submitting ||
                                !!blocked ||
                                !!error ||
                                active.cost == null ||
                                groups.some(
                                  (g) =>
                                    g.cardId === active.cardId &&
                                    g.results.some((r) =>
                                      [
                                        "UNKNOWN",
                                        "WAITING",
                                        "QUEUED",
                                        "PROCESSING",
                                      ].includes(r.status)
                                    )
                                )
                              }
                              onClick={() =>
                                void action(
                                  "repair",
                                  "generate",
                                  {
                                    expectedVersion: version,
                                    operationId: "repair-" + review.id,
                                    cardIds: [active.cardId],
                                    repair: {
                                      reviewId: review.id,
                                      maxCost: active.cost,
                                    },
                                  },
                                  "修复已提交，原片与时间线已保留。"
                                )
                              }
                            >
                              {busy === "repair"
                                ? "正在提交修复…"
                                : "修复此片段 · 至多 " +
                                  (active.cost ?? "—") +
                                  " 积分"}
                            </Button>
                          </>
                        )}
                      </div>
                    )
                  )}
                  {active.group.repair && (
                    <button
                      className="text-primary underline"
                      onClick={() => select(active.group!.repair!.originalId)}
                    >
                      对照修复前版本
                    </button>
                  )}
                </>
              )}
              {history.length > 1 && (
                <details>
                  <summary className="cursor-pointer">
                    历史审核 · {history.length - 1} 份
                  </summary>
                  {history.slice(1).map((r) => (
                    <div className="my-2 border-t py-2" key={r.id}>
                      {new Date(r.createdAt).toLocaleString()} · {label(r)} ·{" "}
                      {r.decision
                        ? r.decision.score + " 分 · " + r.decision.note
                        : "未评分"}
                      {r.report?.findings.map((f, i) => (
                        <p key={i}>
                          {time(f.startMs)} – {time(f.endMs)} · {f.description}
                        </p>
                      ))}
                    </div>
                  ))}
                </details>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
