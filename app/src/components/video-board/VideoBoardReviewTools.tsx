"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Columns2, ListChecks, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CandidateTimeline } from "@/lib/video-candidate-status";
import type { VideoCompositionPreflight } from "@/lib/video-composition-preflight";
import { VideoCandidateStatusSummary } from "./VideoCandidateStatusSummary";
import { VideoCompositionPreflightPanel } from "./VideoCompositionPreflightPanel";

async function readPreflight(
  projectId: string
): Promise<VideoCompositionPreflight> {
  const response = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/video-board/preflight`,
    { cache: "no-store" }
  );
  const data = await response.json().catch(() => null);
  const result = data?.preflight;
  if (
    !response.ok ||
    !result?.summary ||
    !result.sources ||
    typeof result.status !== "string" ||
    !Array.isArray(result.blockers)
  )
    throw new Error(data?.error || "预检状态暂时无法读取。");
  return result;
}

export function VideoBoardReviewTools({
  timeline,
  boardVersion,
  disabledReason,
  taskError,
  onLocate,
  onReview,
}: {
  timeline: CandidateTimeline & { activeId: string; projectId: string };
  boardVersion: number;
  disabledReason?: string;
  taskError: string;
  onLocate: (cardId: string) => void;
  onReview: (resultId: string) => void;
}) {
  const [panel, setPanel] = useState<"preflight" | "compare">();
  const [refreshing, setRefreshing] = useState(false);
  const { projectId, activeId, cards, groups } = timeline;
  const checking = panel === "preflight";
  const comparing = panel === "compare";
  // 只在展开时读取，画板保存和任务状态变化都要重新核对。
  const statuses = checking
    ? groups.map((g) => [
        g.cardId,
        g.cardVersion,
        g.status,
        g.results.map((r) => [r.id, r.status]),
      ])
    : [];
  const query = useQuery({
    queryKey: ["video-board-preflight", projectId, boardVersion, statuses],
    enabled: checking && !disabledReason,
    retry: false,
    queryFn: () => readPreflight(projectId),
  });
  const loading =
    checking && !disabledReason && (query.isFetching || query.isPending);
  const result =
    checking && !disabledReason && !loading && !query.isError
      ? query.data
      : undefined;

  function locate(id: string) {
    setPanel(undefined);
    onLocate(id);
  }

  return (
    <div className="bg-card mx-3 my-2 min-w-0 rounded-xl border text-sm sm:mx-5">
      <div className="flex flex-wrap items-center gap-1 px-2 py-1">
        <Button
          type="button"
          variant={checking ? "secondary" : "ghost"}
          aria-expanded={checking}
          aria-busy={loading && !refreshing}
          disabled={loading}
          onClick={() => setPanel(checking ? undefined : "preflight")}
        >
          <ListChecks aria-hidden="true" />
          {loading && !refreshing
            ? "正在读取预检…"
            : checking
              ? "收起制作预检"
              : "制作预检"}
        </Button>
        <Button
          type="button"
          variant={comparing ? "secondary" : "ghost"}
          aria-expanded={comparing}
          onClick={() => setPanel(comparing ? undefined : "compare")}
        >
          <Columns2 aria-hidden="true" />
          {comparing ? "收起候选比较" : "比较视频候选"}
        </Button>
        {checking && !disabledReason && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto"
            aria-busy={refreshing}
            disabled={loading}
            onClick={async () => {
              setRefreshing(true);
              try {
                await query.refetch();
              } finally {
                setRefreshing(false);
              }
            }}
          >
            <RefreshCw
              aria-hidden="true"
              className={refreshing ? "animate-spin" : ""}
            />
            {refreshing ? "正在重新读取预检…" : "重新读取预检"}
          </Button>
        )}
      </div>
      {checking && (
        <section
          aria-label="制作预检"
          className="space-y-3 border-t p-3 sm:p-4"
        >
          {disabledReason ? (
            <p role="status">{disabledReason}</p>
          ) : loading ? (
            <p role="status">正在核对镜头、素材和任务状态…</p>
          ) : query.isError ? (
            <p role="status" className="text-destructive">
              {query.error.message} 请重新读取预检，仍可继续编辑画板。
            </p>
          ) : (
            result &&
            (result.sources.boardVersion === boardVersion ? (
              <VideoCompositionPreflightPanel
                preflight={result}
                cards={cards}
                onLocate={locate}
              />
            ) : (
              <p role="status">
                预检对应画板 v{result.sources.boardVersion}，本地为 v
                {boardVersion}。请先保留草稿，刷新画板后重新核对。
              </p>
            ))
          )}
        </section>
      )}
      {comparing &&
        (taskError ? (
          <p role="status" className="px-4 pb-3">
            生成记录暂时无法读取，请先在画板顶部重新读取任务。
          </p>
        ) : (
          <VideoCandidateStatusSummary
            timeline={timeline}
            activeId={activeId}
            onLocate={locate}
            onReview={(id) => {
              setPanel(undefined);
              onReview(id);
            }}
          />
        ))}
    </div>
  );
}
