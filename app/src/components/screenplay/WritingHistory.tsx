"use client";

import { DiffLines } from "./SceneEditCard";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { writingHistoryDiff } from "@/lib/screenplay/history-diff";
import { STORY_BRIEF_FIELDS } from "@/lib/screenplay/story-requirements";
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
  skills?: { id: string; label: string; version: string }[];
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
  held?: boolean;
  skeletonOption?: number;
  isCurrent: boolean;
  requirementsConfirmedAt?: string;
}

const requirementLabels: Record<string, string> = {
  title: "作品名称",
  specification: "作品规格",
  wordsPerUnit: "单集目标字数",
  tags: "题材与类型",
  mustKeep: "必须保留",
  avoid: "禁止与避免",
  expression: "表达要求",
  specialRequirements: "特别要求",
  referenceIds: "参考资料版本",
  referenceIntent: "参考稿使用方式",
  referencePrimaryId: "参考主稿",
  tagStoryPositioning: "创作方向",
  primaryConflictTag: "主冲突标签",
  creationMode: "创作模式",
  technique: "创作策略",
  commerceBrief: "商业口播需求",
  ...STORY_BRIEF_FIELDS,
};

function requirementFields(content: Record<string, unknown>) {
  const settings =
    (content.creativeSettings as Record<string, unknown> | undefined) ?? {};
  const { storyBrief, requirements: _requirements, ...fields } = settings;
  return {
    title: content.title,
    ...fields,
    ...(storyBrief as Record<string, unknown> | undefined),
  } as Record<string, unknown>;
}

const showField = (value: unknown) =>
  typeof value === "string"
    ? value
    : value == null
      ? "未填写"
      : JSON.stringify(value, null, 2);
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
  const [comparisonId, setComparisonId] = useState("");
  const [showChanges, setShowChanges] = useState(false);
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
  const comparison = revisions.find((revision) => revision.id === comparisonId);
  const comparisonText = comparison?.text ?? artifact.text;
  const changes =
    selected && showChanges
      ? writingHistoryDiff(selected.text, comparisonText).filter(
          ({ kind }) => kind !== "same"
        )
      : [];
  const isRequirements = artifact.kind === "idea";
  const beforeFields =
    isRequirements && selected ? requirementFields(selected.content) : {};
  const afterFields =
    isRequirements && selected
      ? requirementFields(comparison?.content ?? artifact.content)
      : {};
  const changedFields =
    showChanges && isRequirements
      ? Array.from(
          new Set([...Object.keys(beforeFields), ...Object.keys(afterFields)])
        ).filter(
          (field) =>
            JSON.stringify(beforeFields[field]) !==
            JSON.stringify(afterFields[field])
        )
      : [];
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
        isRequirements
          ? "已恢复为新的需求草稿。通过审核并重新确认后即可用于下游。"
          : "已恢复为新版本并锁定。请重新解析结构、审核及确认。原版本仍保留。"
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
            {isRequirements
              ? "恢复会创建新的需求草稿，已确认的基准继续供下游使用。"
              : "恢复会创建新的当前版本并锁定。历史保留，原审核与确认需重新完成。"}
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
                        : revision.requirementsConfirmedAt
                          ? revision.id ===
                            snapshot.requirementsBaseline?.revisionId
                            ? "当前基准"
                            : "曾确认的基准"
                          : revision.id === artifact.revisionId
                            ? "当前稿"
                            : revision.held
                              ? "改稿，未采用"
                              : revision.source === "human"
                                ? "人工稿"
                                : revision.source}{" "}
                      · {new Date(revision.createdAt).toLocaleString("zh-CN")}
                    </option>
                  ))}
                </select>
              </label>
              {!!selected?.skills?.length && (
                <p className="text-muted-foreground text-xs">
                  写作技能 ·{" "}
                  {selected.skills
                    .map((s) => s.label + " v" + s.version)
                    .join(" / ")}
                </p>
              )}
              {selected && (
                <label className="block text-sm">
                  与此版本比较
                  <select
                    className={`${WRITING_INPUT} mt-2`}
                    value={comparison?.id ?? ""}
                    onChange={(event) => setComparisonId(event.target.value)}
                  >
                    <option value="">当前稿</option>
                    {revisions
                      .filter(({ id }) => id !== artifact.revisionId)
                      .map((revision) => (
                        <option key={revision.id} value={revision.id}>
                          修订 {revision.version}
                          {revision.candidate ? " · 候选" : ""}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {selected && (
                <div className="grid min-w-0 gap-3 lg:grid-cols-2">
                  <div>
                    <p className="mb-2 text-xs">
                      {comparison
                        ? `对比修订 ${comparison.version} · ${comparison.contentHash.slice(0, 12)}`
                        : `当前稿 · 对象版本 ${artifact.version} · ${artifact.revisionId.slice(0, 12)}`}
                    </p>
                    <pre className="bg-background max-h-80 overflow-auto rounded-lg p-3 text-xs break-words whitespace-pre-wrap">
                      {comparisonText}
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
              {selected && (
                <div className="space-y-2">
                  <button
                    type="button"
                    className={WRITING_BUTTON}
                    aria-expanded={showChanges}
                    onClick={() => setShowChanges(!showChanges)}
                  >
                    {showChanges
                      ? isRequirements
                        ? "收起版本差异"
                        : "收起文字差异"
                      : isRequirements
                        ? "查看版本差异"
                        : "查看文字差异"}
                  </button>
                  {showChanges &&
                    (changes.length ? (
                      <div
                        aria-label="所选版本的文字差异"
                        className="bg-background max-h-80 overflow-auto rounded-lg p-3 font-mono text-xs break-words whitespace-pre-wrap"
                      >
                        <p className="text-muted-foreground mb-2">
                          从所选修订到对比版本，− 删除，+ 新增
                        </p>
                        <DiffLines lines={changes} />
                      </div>
                    ) : (
                      <p className="text-muted-foreground text-sm">
                        两份稿件的文字相同。
                      </p>
                    ))}
                  {changedFields.length > 0 && (
                    <dl aria-label="需求字段差异" className="space-y-2">
                      {changedFields.map((field) => (
                        <div
                          key={field}
                          className="border-border rounded-md border p-2 text-xs"
                        >
                          <dt className="mb-2 font-medium">
                            {requirementLabels[field] ?? field}
                          </dt>
                          <dd className="grid min-w-0 gap-2 sm:grid-cols-2">
                            <pre className="break-words whitespace-pre-wrap">
                              {showField(beforeFields[field])}
                            </pre>
                            <pre className="break-words whitespace-pre-wrap">
                              {showField(afterFields[field])}
                            </pre>
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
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
