"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  candidateStatusLabels,
  summarizeVideoCandidates,
  type CandidateItem,
  type CandidateTimeline,
} from "@/lib/video-candidate-status";

type Candidate = CandidateItem["candidates"][number];

function candidateLabel(candidate: Candidate) {
  return `第 ${candidate.ordinal} 条${candidate.current ? "" : "（旧内容）"}`;
}

function CandidatePreview({
  candidate,
  label,
  onReview,
}: {
  candidate: Candidate;
  label: string;
  onReview: (id: string) => void;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <article className="min-w-0 space-y-2">
      <h3 className="text-sm font-medium">{label}</h3>
      <video
        controls
        playsInline
        preload="metadata"
        aria-label={label}
        src={candidate.videoUrl}
        className="h-[min(36vh,22rem)] w-full rounded-lg bg-black object-contain"
        onError={() => setFailed(true)}
        onLoadedMetadata={() => setFailed(false)}
      />
      {failed && (
        <p role="status" className="text-destructive text-xs">
          没放出来，请取消勾选再勾一次。
        </p>
      )}
      <p className="text-muted-foreground text-xs">
        {candidate.duration ? candidate.duration + " 秒" : "时长未知"} ·{" "}
        {candidate.cost != null ? candidate.cost + " 积分" : "积分未知"}
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`查看${label}的核对记录`}
        onClick={() => onReview(candidate.id)}
      >
        核对这一条
      </Button>
    </article>
  );
}

function CandidateComparison({
  item,
  onReview,
}: {
  item: CandidateItem;
  onReview: (id: string) => void;
}) {
  const { candidates } = item;
  const [selection, setSelection] = useState<string[]>();
  // 默认比较前两个结果。用户选择后按回执 ID 固定，轮询插入新结果时不会串片。
  const selected =
    selection?.filter((id) => candidates.some((c) => c.id === id)) ??
    candidates.slice(0, 2).map((c) => c.id);
  if (!candidates.length) {
    return (
      <p className="text-muted-foreground text-sm" role="status">
        {item.status === "unknown"
          ? "还没收到结果，请先核对。"
          : item.status === "processing"
            ? "正在拍，拍好能在这里看。"
            : "还没有拍好的。"}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <fieldset className="min-w-0">
        <legend className="text-muted-foreground text-xs">
          {candidates.length === 1
            ? "只拍了一条，可以先看。"
            : "勾 2 到 3 条放在一起看。"}
          看好了，回到那一段点“就用这条”。
        </legend>
        <div className="mt-2 flex max-h-32 flex-wrap gap-2 overflow-auto">
          {candidates.map((candidate) => {
            const checked = selected.includes(candidate.id);
            return (
              <label
                key={candidate.id}
                className="has-checked:border-primary has-checked:bg-primary/5 flex min-h-10 items-center gap-2 rounded-md border px-2 text-xs"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && selected.length >= 3}
                  onChange={() =>
                    setSelection(
                      checked
                        ? selected.filter((id) => id !== candidate.id)
                        : [...selected, candidate.id]
                    )
                  }
                />
                {candidateLabel(candidate)}
              </label>
            );
          })}
        </div>
      </fieldset>
      {!selected.length && (
        <p role="status" className="text-sm">
          勾上就能看。
        </p>
      )}
      <div
        className={`grid min-w-0 gap-3 ${selected.length === 3 ? "grid-cols-2 md:grid-cols-3" : selected.length === 2 ? "grid-cols-2" : "sm:grid-cols-2"}`}
      >
        {candidates.map(
          (candidate) =>
            selected.includes(candidate.id) && (
              <CandidatePreview
                key={candidate.id}
                candidate={candidate}
                label={candidateLabel(candidate)}
                onReview={onReview}
              />
            )
        )}
      </div>
    </div>
  );
}

export function VideoCandidateStatusSummary({
  timeline,
  activeId,
  onLocate,
  onReview,
}: {
  timeline: CandidateTimeline;
  activeId: string;
  onLocate: (id: string) => void;
  onReview: (id: string) => void;
}) {
  const summary = summarizeVideoCandidates(timeline);
  const [cardId, setCardId] = useState(activeId);
  const current =
    summary.items.find((item) => item.card.id === cardId) ?? summary.items[0];
  if (!current)
    return <p className="text-muted-foreground text-sm">还没有片段。</p>;
  return (
    <section
      aria-label="几条放一起对比"
      className="min-w-0 space-y-3 border-t p-3 sm:p-4"
    >
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {(
          Object.keys(candidateStatusLabels) as Array<
            keyof typeof candidateStatusLabels
          >
        ).map((status) => (
          <span key={status}>
            {candidateStatusLabels[status]} <strong>{summary[status]}</strong>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="选哪一段"
          className="bg-background min-h-10 max-w-full min-w-0 flex-1 rounded-md border px-2 text-sm"
          value={current.card.id}
          onChange={(event) => setCardId(event.target.value)}
        >
          {summary.items.map((item) => (
            <option key={item.card.id} value={item.card.id}>
              {item.number} · {item.card.title || "没起名"} ·{" "}
              {candidateStatusLabels[item.status]} · {item.candidates.length}{" "}
              条能看
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          onClick={() => onLocate(current.card.id)}
        >
          去这一段
        </Button>
      </div>
      {current.dirty && (
        <p role="status" className="text-sm">
          这一段刚改过还没保存，下面是改之前拍的。
        </p>
      )}
      <CandidateComparison
        key={current.card.id}
        item={current}
        onReview={onReview}
      />
    </section>
  );
}
