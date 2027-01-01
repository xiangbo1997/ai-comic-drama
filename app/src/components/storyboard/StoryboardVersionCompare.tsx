"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  WRITING_BUTTON as button,
  WRITING_INPUT as input,
} from "@/components/screenplay/writing-api";
import {
  compareTimedDocuments,
  type ShotChange,
} from "@/lib/timed-storyboard-compare";
import type { TimedDocument } from "@/lib/timed-storyboard";
import { storyboardRequest, withQuery } from "./storyboard-request";

type Version = {
  version: number;
  createdAt: string;
  episodes: number;
  shots: number;
  durationMs: number;
};
const kindLabels = { added: "新增", removed: "删除", changed: "修改" };
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;
const difference = (before: number, after: number) =>
  before === after
    ? "不变"
    : `${after > before ? "增加" : "减少"} ${seconds(Math.abs(after - before))}`;

export function StoryboardVersionCompare({
  endpoint,
  version,
  current,
  dirty,
  busy,
  onRestore,
}: {
  endpoint: string;
  version: number;
  current: TimedDocument;
  dirty: boolean;
  busy: boolean;
  onRestore: (version: number) => void;
}) {
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("current");
  const versions = useQuery({
    queryKey: ["timed-storyboard-versions", endpoint, version],
    queryFn: () =>
      storyboardRequest<{ versions: Version[] }>(
        withQuery(endpoint, { versions: "1" })
      ),
    retry: false,
  });
  const items = versions.data?.versions ?? [];
  // 默认和上一次保存的内容比较，有未保存修改时就是和当前版本比较。
  const before =
    left ||
    String(
      items.find((item) => (dirty ? true : item.version < version))?.version ??
        ""
    );
  const versionQuery = (value: string) => ({
    queryKey: ["timed-storyboard-version", endpoint, value],
    queryFn: () =>
      storyboardRequest<{ document: TimedDocument }>(
        withQuery(endpoint, { version: value })
      ),
    enabled: !!value && value !== "current",
    // 已保存的版本不会再变。
    staleTime: Infinity,
    retry: false,
  });
  const beforeQuery = useQuery(versionQuery(before));
  const afterQuery = useQuery(versionQuery(right));
  const beforeDocument = beforeQuery.data?.document;
  const afterDocument =
    right === "current" ? current : afterQuery.data?.document;
  const result = useMemo(
    () =>
      beforeDocument && afterDocument
        ? compareTimedDocuments(beforeDocument, afterDocument)
        : undefined,
    [beforeDocument, afterDocument]
  );
  const failed = [versions, beforeQuery, afterQuery].find(
    ({ isError }) => isError
  );
  const options = items.map((item) => (
    <option key={item.version} value={item.version}>
      版本 {item.version} · {new Date(item.createdAt).toLocaleString("zh-CN")} ·{" "}
      {item.episodes} 集 · {seconds(item.durationMs)}
    </option>
  ));

  return (
    <section className="space-y-3" aria-label="版本对比">
      <ul
        className="divide-border border-border max-h-72 divide-y overflow-y-auto rounded-lg border text-sm"
        aria-label="历史版本"
      >
        {items
          .filter((item) => item.version !== version)
          .map((item) => (
            <li
              key={item.version}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2"
            >
              <span className="min-w-0 flex-1 basis-48">
                第 {item.version} 版
                <span className="text-muted-foreground block text-xs">
                  {new Date(item.createdAt).toLocaleString("zh-CN")} ·{" "}
                  {item.episodes
                    ? `${item.shots} 镜，${seconds(item.durationMs)}`
                    : "还没拆镜头"}
                </span>
              </span>
              <button
                type="button"
                className="text-primary min-h-9 underline"
                aria-label={`看第 ${item.version} 版改了什么`}
                onClick={() => {
                  setLeft(String(item.version));
                  setRight("current");
                }}
              >
                和现在比
              </button>
              <button
                type="button"
                className={button}
                disabled={busy}
                aria-label={`换回第 ${item.version} 版`}
                onClick={() => onRestore(item.version)}
              >
                换回
              </button>
            </li>
          ))}
        {versions.isSuccess && items.length < 2 && (
          <li className="text-muted-foreground px-3 py-2">还没有旧版本。</li>
        )}
      </ul>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="min-w-0">
          对比前
          <select
            className={input}
            value={before}
            disabled={!items.length}
            onChange={(event) => setLeft(event.target.value)}
          >
            {options}
          </select>
        </label>
        <label className="min-w-0">
          对比后
          <select
            className={input}
            value={right}
            onChange={(event) => setRight(event.target.value)}
          >
            <option value="current">
              {dirty ? "当前未保存内容" : `当前版本 ${version}`}
            </option>
            {options}
          </select>
        </label>
      </div>
      {failed ? (
        <p role="alert">
          {failed.error?.message}{" "}
          <button
            type="button"
            className="text-primary underline"
            onClick={() => void failed.refetch()}
          >
            重新读取
          </button>
        </p>
      ) : !result ? (
        <p role="status">正在读取版本…</p>
      ) : (
        <>
          <p role="status">
            {result.episodes.length || result.sourceChanged
              ? `总时长 ${seconds(result.beforeMs)} 变为 ${seconds(result.afterMs)}，${difference(result.beforeMs, result.afterMs)}`
              : "分镜内容相同"}
            {result.sourceChanged && "。剧本原文有改动"}
          </p>
          <div className="max-h-[32rem] space-y-2 overflow-y-auto">
            {result.episodes.map((episode) => (
              <details
                key={episode.episodeId}
                className="border-border rounded-lg border px-3 py-2"
                open={result.episodes.length === 1 || undefined}
              >
                <summary className="cursor-pointer break-words">
                  {kindLabels[episode.kind]} · {episode.title}
                  {episode.kind === "changed" &&
                    ` · ${episode.shots.length} 镜 · 时长${difference(episode.beforeMs, episode.afterMs)}`}
                </summary>
                {episode.notes.map((note) => (
                  <p key={note} className="mt-2 break-words">
                    {note}
                  </p>
                ))}
                <ul className="mt-2 space-y-3">
                  {episode.shots.map((shot) => (
                    <ShotDifference
                      key={`${shot.kind}/${shot.shotId}`}
                      shot={shot}
                    />
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function ShotDifference({ shot }: { shot: ShotChange }) {
  return (
    <li className="break-words">
      <p className="font-medium">
        {kindLabels[shot.kind]} · {shot.shotId}
      </p>
      {shot.kind !== "changed" && (
        <p className="text-muted-foreground">{shot.summary}</p>
      )}
      {shot.fields.map(({ label, before, after }) => (
        <div key={label} className="mt-1 grid gap-1 sm:grid-cols-2 sm:gap-3">
          <p className="whitespace-pre-wrap">
            <span className="text-muted-foreground">{label}，修改前：</span>
            {before || "空"}
          </p>
          <p className="whitespace-pre-wrap">
            <span className="text-muted-foreground">修改后：</span>
            {after || "空"}
          </p>
        </div>
      ))}
    </li>
  );
}
