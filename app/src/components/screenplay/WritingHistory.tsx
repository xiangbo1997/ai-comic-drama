"use client";

import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type {
  WritingArtifactSnapshot,
  WritingReview,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import {
  writingRequest,
  writingUrl,
  WRITING_BUTTON,
  WRITING_INPUT,
} from "./writing-api";
import { WritingReviewPanel } from "./WritingReviewPanel";

interface HistoryRevision {
  id: string;
  version: number;
  text: string;
  content: Record<string, unknown>;
  createdAt: string;
  source: string;
  contentHash: string;
  dependenciesHash?: string;
  review?: WritingReview;
  candidate: boolean;
  skeletonOption?: number;
  isCurrent: boolean;
}
interface HistoryPage {
  revisions: HistoryRevision[];
  nextCursor: string | null;
}

export function WritingHistory({
  initiallyOpen = false,
  snapshot,
  artifact,
  label,
  blocked,
  onSnapshot,
  onError,
}: {
  initiallyOpen?: boolean;
  snapshot: WritingSnapshot;
  artifact: WritingArtifactSnapshot;
  label: string;
  blocked: boolean;
  onSnapshot: (snapshot: WritingSnapshot) => void;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [selectedId, setSelectedId] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState("");
  const history = useInfiniteQuery({
    queryKey: ["writing-history", snapshot.id, artifact.id],
    enabled: open,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({
        artifactId: artifact.id,
        limit: "10",
      });
      if (pageParam) params.set("cursor", pageParam);
      return writingRequest<HistoryPage>(
        `${writingUrl(snapshot.id)}/history?${params}`
      );
    },
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const revisions = history.data?.pages.flatMap((page) => page.revisions) ?? [];
  const selected =
    revisions.find((revision) => revision.id === selectedId) ??
    revisions.find((revision) => !revision.isCurrent && !revision.candidate) ??
    revisions[0];
  const restore = async () => {
    if (
      !selected ||
      blocked ||
      restoring ||
      selected.candidate ||
      selected.id === artifact.revisionId
    )
      return;
    setRestoring(true);
    try {
      const next = await writingRequest<WritingSnapshot>(
        `${writingUrl(snapshot.id)}/restore`,
        {
          artifactId: artifact.id,
          revisionId: selected.id,
          expectedVersion: snapshot.version,
        }
      );
      onSnapshot(next);
      onError("");
      setNotice(
        "已恢复为新版本并锁定；请重新解析结构、审核及确认。原版本仍保留。"
      );
      await history.refetch();
    } catch (error) {
      onError(
        error instanceof Error ? error.message : "恢复未完成，当前稿保留"
      );
    } finally {
      setRestoring(false);
    }
  };
  const adopt = async () => {
    if (
      !selected?.candidate ||
      !selected.skeletonOption ||
      artifact.locked ||
      blocked ||
      restoring
    )
      return;
    setRestoring(true);
    try {
      const next = await writingRequest<WritingSnapshot>(
        `${writingUrl(snapshot.id)}/artifacts`,
        {
          artifactId: artifact.id,
          applyCandidateRevisionId: selected.id,
          expectedVersion: snapshot.version,
        },
        "PATCH"
      );
      onSnapshot(next);
      onError("");
      setNotice("已采用选中的骨架方案，请审核当前稿。");
      await history.refetch();
    } catch (error) {
      onError(
        error instanceof Error ? error.message : "采用未完成，当前稿保留"
      );
    } finally {
      setRestoring(false);
    }
  };
  return (
    <section
      aria-label={`${label}历史版本`}
      className="border-border space-y-3 rounded-xl border p-3"
    >
      <button
        className={WRITING_BUTTON}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        {open ? "收起历史版本" : "历史版本"}
      </button>
      {open && (
        <>
          <p className="text-muted-foreground text-xs">
            恢复会创建新的当前版本并锁定，不覆盖历史；原审核与人工确认不沿用。候选请通过候选对比采用。
          </p>
          {notice && (
            <p role="status" className="text-xs text-amber-200">
              {notice}
            </p>
          )}
          {history.isPending ? (
            <p className="text-sm">正在读取历史版本…</p>
          ) : history.error ? (
            <div role="alert" className="text-sm text-amber-200">
              {history.error.message}{" "}
              <button
                className={WRITING_BUTTON}
                onClick={() => void history.refetch()}
              >
                重新读取历史
              </button>
            </div>
          ) : revisions.length ? (
            <>
              <label className="block text-sm">
                选择历史版本
                <select
                  aria-label="选择历史版本"
                  className={`${WRITING_INPUT} mt-2`}
                  value={selected?.id ?? ""}
                  onChange={(event) => {
                    setSelectedId(event.target.value);
                    setNotice("");
                  }}
                >
                  {revisions.map((revision) => (
                    <option key={revision.id} value={revision.id}>
                      修订 {revision.version} ·{" "}
                      {revision.candidate
                        ? revision.skeletonOption
                          ? `骨架方案 ${revision.skeletonOption}`
                          : "候选"
                        : revision.id === artifact.revisionId
                          ? "当前稿"
                          : revision.source === "human"
                            ? "人工稿"
                            : revision.source}{" "}
                      · {new Date(revision.createdAt).toLocaleString("zh-CN")}
                    </option>
                  ))}
                </select>
              </label>
              {selected && (
                <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                  <div>
                    <p className="mb-2 text-xs">
                      当前稿 · 对象版本 {artifact.version} ·{" "}
                      {artifact.revisionId.slice(0, 12)}
                    </p>
                    <pre className="bg-background max-h-80 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
                      {artifact.text}
                    </pre>
                  </div>
                  <div>
                    <p className="mb-2 text-xs">
                      所选修订 {selected.version} ·{" "}
                      {selected.contentHash.slice(0, 12)}
                    </p>
                    <pre className="bg-background max-h-80 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
                      {selected.text}
                    </pre>
                  </div>
                </div>
              )}
              {selected?.review && (
                <details className="space-y-2">
                  <summary className="cursor-pointer text-sm">
                    所选版本的审核报告
                  </summary>
                  <WritingReviewPanel
                    label="历史审核报告"
                    artifact={{
                      ...artifact,
                      revisionId: selected.id,
                      version: selected.version,
                      text: selected.text,
                      content: selected.content,
                      contentHash: selected.contentHash,
                      dependenciesHash: selected.dependenciesHash ?? "",
                      stale: false,
                      review: selected.review,
                    }}
                  />
                </details>
              )}
              <div className="flex flex-wrap gap-2">
                {selected?.candidate && !!selected.skeletonOption && (
                  <button
                    className={WRITING_BUTTON}
                    disabled={artifact.locked || blocked || restoring}
                    onClick={() => void adopt()}
                  >
                    采用所选骨架方案
                  </button>
                )}
                <button
                  className={WRITING_BUTTON}
                  disabled={
                    !selected ||
                    blocked ||
                    restoring ||
                    selected.candidate ||
                    selected.id === artifact.revisionId
                  }
                  onClick={() => void restore()}
                >
                  {restoring ? "恢复中…" : "恢复为新版本并锁定"}
                </button>
                {history.hasNextPage && (
                  <button
                    className={WRITING_BUTTON}
                    disabled={history.isFetchingNextPage}
                    onClick={() => void history.fetchNextPage()}
                  >
                    加载更多版本
                  </button>
                )}
              </div>
              {blocked && (
                <p className="text-muted-foreground text-xs">
                  请先保存未提交修改，并等待当前任务结束后恢复。
                </p>
              )}
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              还没有可读取的版本记录。
            </p>
          )}
        </>
      )}
    </section>
  );
}
