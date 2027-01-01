"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  hasScreenplayResearchInput,
  SCREENPLAY_RESEARCH_PLATFORMS,
  type ScreenplayDirection,
  type ScreenplayResearchContext,
  type ScreenplayResearchPlatform,
  type ScreenplayResearchTask,
} from "@/lib/screenplay/research";
import { upgradeWritingRequirements } from "@/lib/screenplay/story-requirements";
import type { WritingSettings } from "@/lib/screenplay/types";
import { WECHAT_FAMILY_WRITING_AGENT } from "@/lib/screenplay/writing-agents";
import { WritingActionButton } from "./WritingActionButton";
import { WRITING_BUTTON, WRITING_INPUT, writingRequest } from "./writing-api";

const endpoint = "/api/screenplays/research";
const defaultPlatforms = Object.keys(
  SCREENPLAY_RESEARCH_PLATFORMS
) as ScreenplayResearchPlatform[];

type SearchDraft = {
  keywords: string;
  platforms?: ScreenplayResearchPlatform[];
  operationId?: string;
  requirements?: string;
  basis?: string;
};

function readSearchDraft(key: string): SearchDraft {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      stored &&
      typeof stored.keywords === "string" &&
      (stored.platforms === undefined ||
        (Array.isArray(stored.platforms) &&
          stored.platforms.every((id: ScreenplayResearchPlatform) =>
            defaultPlatforms.includes(id)
          )))
    )
      return stored;
  } catch {
    // 会话存储不可用时，表单仍可在当前页面内使用。
  }
  return { keywords: "" };
}

export function WritingResearch({
  storageKey,
  settings,
  disabled,
  onAdopt,
}: {
  storageKey: string;
  settings: WritingSettings;
  disabled: boolean;
  onAdopt: (direction: ScreenplayDirection) => boolean;
}) {
  const [draft, setDraft] = useState(() => readSearchDraft(storageKey));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const activeSubmission = useRef(false);
  const queryClient = useQueryClient();
  const current = upgradeWritingRequirements(settings);
  const context: ScreenplayResearchContext = {
    specification: current.specification,
    writingAgentId: current.writingAgentId,
    technique: current.technique,
    aspectRatio: current.aspectRatio,
    storyBrief: current.storyBrief,
    tags: current.tags,
    primaryConflictTag: current.primaryConflictTag,
    mustKeep: current.mustKeep,
    avoid: current.avoid,
    minimize: current.minimize,
    expression: current.expression,
    specialRequirements: current.specialRequirements,
  };
  const platforms =
    draft.platforms ??
    (current.writingAgentId === WECHAT_FAMILY_WRITING_AGENT
      ? ["wechat_channels" as const]
      : defaultPlatforms);
  const input = {
    keywords: draft.keywords.trim(),
    requirements: current.requirements.trim(),
    context,
    platforms,
  };
  const inputReady = hasScreenplayResearchInput(input);
  const basis = JSON.stringify(input);
  const operationId = draft.operationId;
  const queryKey = ["screenplay-research", operationId];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      writingRequest<ScreenplayResearchTask>(
        `${endpoint}?operationId=${encodeURIComponent(operationId ?? "")}`,
        undefined,
        "GET",
        signal
      ),
    enabled: !!operationId && !submitting,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.error
        ? 5000
        : query.state.data?.status === "processing"
          ? 2000
          : false,
  });
  const task = query.data;
  const busy =
    submitting ||
    task?.status === "processing" ||
    (!!operationId && !task && !query.error);
  const report =
    task?.status === "completed" &&
    (draft.basis
      ? draft.basis === basis
      : draft.requirements === input.requirements)
      ? task.report
      : null;
  function change(next: SearchDraft) {
    setDraft(next);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // 会话存储不可用时，当前页面继续保留搜索状态。
    }
  }
  async function search() {
    if (
      activeSubmission.current ||
      busy ||
      disabled ||
      !inputReady ||
      !platforms.length
    )
      return;
    const next = {
      ...draft,
      basis,
      operationId: crypto.randomUUID(),
    };
    activeSubmission.current = true;
    setSubmitting(true);
    setError("");
    change(next);
    try {
      const task = await writingRequest<ScreenplayResearchTask>(endpoint, {
        ...input,
        operationId: next.operationId,
      });
      queryClient.setQueryData(["screenplay-research", next.operationId], task);
    } catch (error) {
      setError(error instanceof Error ? error.message : "搜索未提交，请重试");
    } finally {
      activeSubmission.current = false;
      setSubmitting(false);
    }
  }

  const statusError =
    (task ? "" : error) ||
    (query.error ? "暂时无法读取搜索进度，页面会继续查询。" : "") ||
    (task?.status === "failed" ? task.error : "");
  return (
    <section
      aria-label="找选题"
      ref={(node) => node?.scrollIntoView({ block: "nearest" })}
      className="border-border space-y-3 rounded-xl border p-4"
    >
      <h3 className="font-semibold">找选题</h3>
      <p className="text-muted-foreground text-sm">
        写几个关键词，导演去公开平台看看大家在看什么，再结合你填的内容给选题。
      </p>
      <label className="block space-y-1 text-sm">
        <span>关键词</span>
        <input
          className={WRITING_INPUT}
          value={draft.keywords}
          disabled={disabled || busy}
          placeholder="如「家庭伦理 养老」；留空可从创作需求提取"
          maxLength={120}
          onChange={(e) =>
            change({ keywords: e.target.value, platforms: draft.platforms })
          }
        />
      </label>
      <fieldset
        disabled={disabled || busy}
        className="flex flex-wrap gap-x-4 gap-y-2 text-sm"
      >
        <legend className="mb-2">搜索平台</legend>
        {defaultPlatforms.map((key) => (
          <label key={key} className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={platforms.includes(key)}
              onChange={(e) =>
                change({
                  keywords: draft.keywords,
                  platforms: e.target.checked
                    ? [...platforms, key]
                    : platforms.filter((id) => id !== key),
                })
              }
            />
            {SCREENPLAY_RESEARCH_PLATFORMS[key].label}
          </label>
        ))}
      </fieldset>
      <WritingActionButton
        className={WRITING_BUTTON}
        disabled={disabled || busy || !inputReady || !platforms.length}
        pending={busy}
        pendingLabel="正在搜索平台并生成选题建议…"
        onClick={() => void search()}
      >
        搜索平台并推荐选题
      </WritingActionButton>
      {!inputReady && (
        <p className="text-muted-foreground text-xs">
          填一组公开关键词或补充故事梗概，即可开始搜索。
        </p>
      )}
      {!platforms.length && (
        <p className="text-muted-foreground text-xs">
          请至少选择一个搜索平台。
        </p>
      )}
      {statusError && (
        <p role="alert" className="text-destructive text-sm">
          {statusError}
        </p>
      )}
      {task?.status === "completed" && !report && (
        <p role="status" className="text-muted-foreground text-sm">
          选题条件已更新，请重新搜索以获取当前建议。
        </p>
      )}
      {report && (
        <div className="space-y-3">
          <p role="status" className="text-sm">
            已生成 {report.directions.length} 个原创方向
          </p>
          <p className="text-muted-foreground text-sm break-words">
            搜索关键词 · {report.keywords}
          </p>
          {report.directions.map((direction, index) => (
            <article
              key={index}
              className="border-border space-y-2 rounded-lg border p-3 text-sm break-words"
            >
              <h4 className="font-semibold">{direction.title}</h4>
              <p>{direction.premise}</p>
              <dl className="space-y-2">
                <div>
                  <dt className="font-medium">开场钩子</dt>
                  <dd>{direction.opening}</dd>
                </div>
                <div>
                  <dt className="font-medium">推进与兑现</dt>
                  <dd>{direction.progression}</dd>
                </div>
                <div>
                  <dt className="font-medium">推荐理由</dt>
                  <dd>{direction.rationale}</dd>
                </div>
              </dl>
              {direction.sourceIds.length ? (
                <ul className="space-y-1">
                  {report.platforms.flatMap((entry) =>
                    entry.sources
                      .filter((source) =>
                        direction.sourceIds.includes(source.id)
                      )
                      .map((source) => (
                        <li key={source.id}>
                          <a
                            className="text-primary underline"
                            href={source.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {
                              SCREENPLAY_RESEARCH_PLATFORMS[entry.platform]
                                .label
                            }
                            {source.kind === "news" ? "（媒体报道）" : ""} ·{" "}
                            {source.title} · 日期{" "}
                            {source.publishedAt
                              ? new Date(source.publishedAt).toLocaleDateString(
                                  "zh-CN"
                                )
                              : report.retrievedAt
                                ? new Date(
                                    report.retrievedAt
                                  ).toLocaleDateString("zh-CN")
                                : "未提供"}
                          </a>
                        </li>
                      ))
                  )}
                </ul>
              ) : (
                <p className="text-muted-foreground text-xs">
                  依据关键词与创作条件独立构思
                </p>
              )}
              <button
                type="button"
                className={WRITING_BUTTON}
                disabled={disabled}
                onClick={() => {
                  if (onAdopt(direction))
                    change({
                      keywords: draft.keywords,
                      platforms: draft.platforms,
                    });
                }}
              >
                采用此方向
              </button>
            </article>
          ))}
          <details className="text-muted-foreground space-y-2 text-sm">
            <summary className="cursor-pointer">查看各平台公开搜索结果</summary>
            {report.platforms.map((entry) => (
              <div key={entry.platform} className="space-y-1">
                <p>
                  {SCREENPLAY_RESEARCH_PLATFORMS[entry.platform].label} ·{" "}
                  {entry.status === "found"
                    ? `找到 ${entry.sources.length} 条公开结果`
                    : entry.status === "empty"
                      ? "未找到公开结果"
                      : "搜索暂不可用"}
                </p>
                {entry.sources.map((source) => (
                  <a
                    key={source.id}
                    className="text-primary block break-words underline"
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {source.title}
                    {source.kind === "news" ? "（媒体报道）" : ""} · 日期{" "}
                    {source.publishedAt
                      ? new Date(source.publishedAt).toLocaleDateString("zh-CN")
                      : report.retrievedAt
                        ? new Date(report.retrievedAt).toLocaleDateString(
                            "zh-CN"
                          )
                        : "未提供"}
                  </a>
                ))}
              </div>
            ))}
          </details>
        </div>
      )}
    </section>
  );
}
