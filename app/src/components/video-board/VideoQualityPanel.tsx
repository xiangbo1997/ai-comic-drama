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
import {
  shotChecks,
  shotEvidenceError,
  routeQuality,
  repairShotIds,
} from "@/lib/video-quality-shots";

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
  onRepairShots?: (cardId: string, shotIds: string[], reviewId: string) => void;
  onEdit?: () => void;
  editing?: boolean;
  onDubCandidate?: (resultId: string) => void;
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
  onRepairShots,
  onEdit,
  editing,
  onDubCandidate,
  clips,
}: Props) {
  const [open, setOpen] = useState(!!onEdit);
  const [id, select] = useState("");
  const [compareId, setCompareId] = useState("");
  const [data, setData] = useState<QualityData>();
  const [busy, setBusy] = useState("");
  const [notice, message] = useState("");
  const [error, fail] = useState("");
  const root = useRef<HTMLElement>(null);
  const epoch = useRef(0);
  const player = useRef<HTMLVideoElement>(null);
  const [frame, setFrame] = useState<{ id: string; at: number }>();
  const [notes, setNotes] = useState<
    Record<
      string,
      {
        at: string;
        note: string;
        checks: Record<string, string>;
        shots: Record<
          string,
          {
            start: string;
            end: string;
            stateBefore: string;
            stateAfter: string;
            checks: Record<string, string>;
          }
        >;
      }
    >
  >({});
  const endpoint =
    "/api/projects/" + encodeURIComponent(projectId) + "/video-board";
  // 副本和原片段是同一个文件，只审核一次。
  const imports =
    clips?.filter(
      (c, index) =>
        c.importedMedia &&
        clips.findIndex((other) => other.videoUrl === c.videoUrl) === index
    ) ?? [];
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
  const draft = notes[review?.id ?? ""] ?? {
    at: "",
    note: "",
    checks: {},
    shots: {},
  };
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
    if (!open || busy || editing) return;
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [open, busy, signature, refresh, editing]);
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
  const outcome = review ? routeQuality(review) : "pending";
  const affected = review ? repairShotIds(review) : [];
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
  const plan = report?.plan;
  const shotPayload = plan?.shots.flatMap(({ shotId }) => {
    const value = Object.hasOwn(draft.shots, shotId)
      ? draft.shots[shotId]
      : undefined;
    if (
      !value ||
      !value.start.trim() ||
      !value.end.trim() ||
      !shotChecks.every((check) => value.checks[check.key])
    )
      return [];
    return [
      {
        shotId,
        startMs: Math.round(Number(value.start) * 1000),
        endMs: Math.round(Number(value.end) * 1000),
        stateBefore: value.stateBefore,
        stateAfter: value.stateAfter,
        checks: shotChecks.map(({ key }) => ({
          key,
          pass: value.checks[key] === "pass",
        })),
      },
    ];
  });
  const evidenceError = plan?.shots.length
    ? shotEvidenceError(
        plan,
        shotPayload,
        Math.round((report?.duration ?? 0) * 1000)
      )
    : null;
  const ready =
    draft.note.trim() &&
    draft.at !== "" &&
    Number.isSafeInteger(atMs) &&
    atMs >= 0 &&
    atMs < (report?.duration ?? 0) * 1000 &&
    reviewFields.every((f) => draft.checks[f.key]) &&
    !evidenceError;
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
            {data?.evidence?.version && (
              <span>拍摄依据 · 分镜 v{data.evidence.version}</span>
            )}
            {data?.sourceIssue && (
              <p role="status">
                {data.sourceIssue}
                {!!data.changedShots?.length &&
                  " 有变化或相接的镜头：" + data.changedShots.join("、")}
              </p>
            )}
            {data && <span>剪辑 v{data.timelineVersion}</span>}
            {!clips && onEdit && (
              <Button
                size="sm"
                variant="outline"
                disabled={submitting || !!disabledReason}
                onClick={onEdit}
              >
                剪辑与导出
              </Button>
            )}
            {!clips && !onEdit && (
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
                    (r.decision?.checks.filter((c) => !c.pass).length ?? 0) +
                    (r.decision?.shots?.flatMap((s) =>
                      s.checks.filter((c) => !c.pass)
                    ).length ?? 0)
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
                      {r?.decision && !r.decision.by
                        ? r.decision.score + " 分"
                        : "未评分"}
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
                {!clips &&
                  versions.filter(
                    (v) =>
                      v.cardId === active.cardId &&
                      v.videoUrl &&
                      v.id !== active.id
                  ).length > 0 && (
                    <select
                      aria-label="对比候选视频"
                      className={input}
                      disabled={submitting}
                      value={compareId}
                      onChange={(e) => setCompareId(e.target.value)}
                    >
                      <option value="">选择另一候选对比</option>
                      {versions
                        .filter(
                          (v) =>
                            v.cardId === active.cardId &&
                            v.videoUrl &&
                            v.id !== active.id
                        )
                        .map((v, i) => (
                          <option key={v.id} value={v.id}>
                            候选 {i + 1}
                          </option>
                        ))}
                    </select>
                  )}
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
                    <div
                      className={compareId ? "grid gap-3 sm:grid-cols-2" : ""}
                    >
                      <div>
                        <p className="text-muted-foreground mb-1 text-xs">
                          {compareId ? "候选 A" : "当前候选"}
                        </p>
                        <video
                          key={active.id}
                          ref={player}
                          src={active.videoUrl}
                          aria-label={compareId ? "对比候选 A" : "审片播放器"}
                          className="max-h-96 w-full rounded bg-black"
                          controls
                          playsInline
                          preload="metadata"
                        />
                      </div>
                      {compareId &&
                        versions.find((v) => v.id === compareId)?.videoUrl && (
                          <div>
                            <p className="text-muted-foreground mb-1 text-xs">
                              候选 B · 仅供对比
                            </p>
                            <video
                              key={compareId}
                              src={
                                versions.find((v) => v.id === compareId)!
                                  .videoUrl
                              }
                              aria-label="对比候选 B"
                              className="max-h-96 w-full rounded bg-black"
                              controls
                              playsInline
                              preload="metadata"
                            />
                          </div>
                        )}
                    </div>
                    {report.directorReview && (
                      <div className="space-y-1 rounded border p-3 text-sm">
                        <strong>
                          导演看片 ·{" "}
                          {
                            {
                              passed: "画面通过",
                              failed: "画面有问题",
                              uncertain: "待复核",
                              not_run: "未执行",
                            }[report.directorReview.status]
                          }
                        </strong>
                        <p>{report.directorReview.note}</p>
                        {report.reusedReview && (
                          <p>
                            原片和拍摄输入未变，已沿用上次看片意见，没有再次调用模型。
                          </p>
                        )}
                        {report.directorReview.intent && (
                          <p>
                            本镜意图 ·{" "}
                            {
                              {
                                passed: "画面有对应证据",
                                failed: "画面未体现意图",
                                uncertain: "请对照意图卡复核",
                              }[report.directorReview.intent]
                            }
                          </p>
                        )}
                        {report.directorReview.speaker === "uncertain" && (
                          <p>嘴部活动证据不足，请听审原声。</p>
                        )}
                        {report.directorReview.mouthEvidence?.map((e, i) => (
                          <button
                            key={i}
                            type="button"
                            className="block min-h-11 text-left underline"
                            onClick={() => show(e.atMs)}
                          >
                            {time(e.atMs)} 应为{e.expected ?? "画外声"}，
                            {e.status === "uncertain"
                              ? "嘴部活动待核对"
                              : "观测到" +
                                (e.observed
                                  .filter((x) => x.moving)
                                  .map((x) => x.name)
                                  .join("、") || "无人") +
                                "动嘴"}
                          </button>
                        ))}
                        {report.directorReview.atMs != null && (
                          <button
                            type="button"
                            className="min-h-10 underline"
                            onClick={() => show(report.directorReview!.atMs!)}
                          >
                            查看 {time(report.directorReview.atMs)} 证据帧
                          </button>
                        )}
                        {report.directorReview.speech && (
                          <p>
                            {
                              {
                                matched:
                                  "识别对白与原文一致，请复核说话人和口型。",
                                different:
                                  "对白与原文不同，建议保留画面并核对配音。",
                                not_required: "本段无需核对对白。",
                                not_run: "未能核对对白，请听审原声。",
                              }[report.directorReview.speech]
                            }
                          </p>
                        )}
                        <p className="text-muted-foreground">
                          自动意见供参考，确认候选仍以你的审片决定为准。
                        </p>
                      </div>
                    )}
                    {report.sampledAtMs?.length ? (
                      <div className="flex flex-wrap gap-2">
                        {report.sampledAtMs.map((ms) => (
                          <button
                            type="button"
                            className="text-primary underline"
                            key={ms}
                            onClick={() => show(ms)}
                          >
                            查看 {time(ms)} 采样帧
                          </button>
                        ))}
                      </div>
                    ) : null}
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
                        ? decision.by
                          ? decision.by === "author"
                            ? "你看过，直接选用"
                            : "导演按你的同意采用"
                          : "人工核对 " + decision.score + "/100"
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
                    {!decision && report.plan?.shots.length ? (
                      <fieldset
                        disabled={submitting || !!error}
                        className="min-w-0 space-y-3 rounded-md border p-3"
                      >
                        <legend className="font-medium">
                          逐镜实测与连戏核对
                        </legend>
                        <p>
                          计划 {(report.plan.durationMs / 1000).toFixed(3)}{" "}
                          秒，实测 {Math.round(report.duration * 1000) / 1000}{" "}
                          秒。按原片从 0
                          秒起逐镜填写，相邻镜头共用切点。请记录站位、视线、持物手、道具和光线，核对末帧能否接下一镜。无对白时核对是否意外出声或跟读。
                        </p>
                        {report.plan.shots.map((shot, index) => {
                          const id = shot.shotId;
                          const value = Object.hasOwn(draft.shots, id)
                            ? draft.shots[id]
                            : {
                                start: "",
                                end: "",
                                stateBefore: "",
                                stateAfter: "",
                                checks: {} as Record<string, string>,
                              };
                          const update = (changes: Partial<typeof value>) =>
                            patch({
                              shots: {
                                ...draft.shots,
                                [id]: { ...value, ...changes },
                              },
                            });
                          return (
                            <details
                              key={id}
                              open={index === 0}
                              className="space-y-2 rounded border p-2"
                            >
                              <summary className="cursor-pointer break-words">
                                镜头 {id} · 计划 {time(shot.startMs)} –{" "}
                                {time(shot.endMs)} · 已核{" "}
                                {
                                  shotChecks.filter((c) => value.checks[c.key])
                                    .length
                                }
                                /{shotChecks.length}
                              </summary>
                              <div className="grid min-w-0 gap-2 sm:grid-cols-2">
                                {(["start", "end"] as const).map((k) => (
                                  <label key={k}>
                                    实测{k === "start" ? "起始" : "结束"}秒数
                                    <input
                                      className={input + " mt-1 w-full"}
                                      type="number"
                                      min="0"
                                      step=".001"
                                      value={value[k]}
                                      onChange={(event) =>
                                        update({ [k]: event.target.value })
                                      }
                                    />
                                  </label>
                                ))}
                                {(["stateBefore", "stateAfter"] as const).map(
                                  (k) => (
                                    <label key={k}>
                                      实测
                                      {k === "stateBefore" ? "起始" : "结束"}
                                      状态
                                      <textarea
                                        maxLength={4000}
                                        className={input + " mt-1 w-full"}
                                        value={value[k]}
                                        onChange={(event) =>
                                          update({ [k]: event.target.value })
                                        }
                                      />
                                    </label>
                                  )
                                )}
                                {shotChecks.map((check) => (
                                  <label
                                    key={check.key}
                                    className="flex flex-wrap items-center justify-between gap-2"
                                  >
                                    {check.title}
                                    <select
                                      className={input}
                                      aria-label={`镜头 ${id} ${check.title}`}
                                      value={value.checks[check.key] ?? ""}
                                      onChange={(event) =>
                                        update({
                                          checks: {
                                            ...value.checks,
                                            [check.key]: event.target.value,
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
                              </div>
                            </details>
                          );
                        })}
                        {evidenceError && <p role="status">{evidenceError}</p>}
                      </fieldset>
                    ) : null}
                    {decision ? (
                      <div className="space-y-1">
                        <button
                          className="text-primary underline"
                          onClick={() => show(decision.atMs)}
                        >
                          {decision.by
                            ? decision.by === "author"
                              ? "选用记录"
                              : "导演记录"
                            : "人工记录 · " + time(decision.atMs)}
                        </button>
                        <p className="break-words">{decision.note}</p>
                        {decision.shots?.map((shot) => {
                          const failed = shotChecks.filter(
                            (c) =>
                              !shot.checks.find((item) => item.key === c.key)
                                ?.pass
                          );
                          return (
                            <div
                              key={shot.shotId}
                              className="space-y-1 rounded border p-2 break-words"
                            >
                              <button
                                className="text-primary underline"
                                onClick={() => show(shot.startMs)}
                              >
                                镜头 {shot.shotId} · 实测 {time(shot.startMs)} –{" "}
                                {time(shot.endMs)}
                              </button>
                              <p>
                                {shot.stateBefore} → {shot.stateAfter}
                              </p>
                              <p>
                                {failed.length
                                  ? "需改 · " +
                                    failed.map((c) => c.title).join("、")
                                  : "逐项通过"}
                              </p>
                            </div>
                          );
                        })}
                        {!decision.by && (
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
                        )}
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
                          {reviewFields.some((f) => !draft.checks[f.key]) && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="sm:col-span-2 sm:justify-self-start"
                              onClick={() =>
                                patch({
                                  checks: Object.fromEntries(
                                    reviewFields.map((f) => [
                                      f.key,
                                      draft.checks[f.key] || "pass",
                                    ])
                                  ),
                                  at:
                                    draft.at ||
                                    (player.current?.currentTime ?? 0).toFixed(
                                      3
                                    ),
                                  note:
                                    draft.note ||
                                    "已完整看片，未发现其他问题。",
                                })
                              }
                            >
                              我已看完整段，其余项填“通过”
                            </Button>
                          )}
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
                                  ...(shotPayload?.length
                                    ? { shots: shotPayload }
                                    : {}),
                                },
                                "核对记录已保存。"
                              )
                            }
                          >
                            {busy === "decide"
                              ? "正在保存审核…"
                              : plan?.shots.length
                                ? "保存逐镜审核"
                                : "保存七项审核"}
                          </Button>
                          {!ready && (
                            <small>
                              {evidenceError || "需七项判断、片内秒数和依据。"}
                            </small>
                          )}
                        </fieldset>
                      )
                    )}
                  </div>
                </div>
              )}

              {!clips && review && active.group && (
                <>
                  {decision?.approved && outcome === "pass" ? (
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
                  ) : outcome === "dub" ? (
                    <div className="space-y-2">
                      <p>
                        保留当前画面，原声不合格。请逐句核对说话人、音色和起点，配音后重新审片。
                      </p>
                      {onDubCandidate ? (
                        <Button
                          disabled={submitting || !!error || !!blocked}
                          onClick={() => onDubCandidate(active.id)}
                        >
                          保留画面，转后期配音
                        </Button>
                      ) : (
                        <p>请打开当前候选的多角色配音。</p>
                      )}
                    </div>
                  ) : outcome === "repair" &&
                    Math.max(
                      current?.shotSources?.length ?? 0,
                      current?.direction?.shots.length ?? 0
                    ) > 1 ? (
                    <p>旧审核无法定位具体镜头，请新建复审后仅返工问题镜头。</p>
                  ) : outcome === "split" ? (
                    <div className="space-y-2">
                      <p>
                        仅返工有画面问题的镜头 {affected.join("、")}
                        。保留其余镜头和原片，新候选须复核首尾衔接。
                      </p>
                      {onRepairShots && affected.length ? (
                        <Button
                          disabled={submitting || !!error || !!blocked}
                          onClick={() =>
                            onRepairShots(active.cardId, affected, review.id)
                          }
                        >
                          准备返工 {affected.length} 个问题镜头
                        </Button>
                      ) : (
                        <p>请在分镜中单独处理上述镜头。</p>
                      )}
                    </div>
                  ) : outcome === "pending" && decision ? (
                    <p>检测或逐镜证据不足，请核对原片后新建复审。</p>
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
                            <p>仅修复当前片段，原片保留，新片复审后再采用。</p>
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
                        ? (r.decision.by ? "" : r.decision.score + " 分 · ") +
                          r.decision.note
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
