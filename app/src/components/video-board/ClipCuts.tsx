"use client";

import { useState } from "react";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { CUT_LABELS, cutName, type CutIssue } from "@/lib/stage-cuts";

const SHOWN = 2;

/** 开拍前的镜头衔接：哪两镜接不上、怎么改。只提醒，不挡着拍。 */
export function ClipCuts({
  issues,
  shot,
  busy,
  onFix,
  onOpen,
}: {
  issues: CutIssue[];
  /** 已经拍好的段，从 0 数。改了要重拍，不跟着一起改。 */
  shot: ReadonlySet<number>;
  /** 正在拍的段，不能改。 */
  busy: ReadonlySet<number>;
  onFix: (ids: string[]) => void;
  onOpen: (issue: CutIssue) => void;
}) {
  const [all, setAll] = useState(false);
  if (!issues.length) return null;
  const open = issues.filter(({ to }) => !shot.has(to.clip));
  const done = issues.filter(({ to }) => shot.has(to.clip));
  const able = open.filter(({ fixable, to }) => fixable && !busy.has(to.clip));
  const row = (issue: CutIssue) => (
    <li key={issue.id} className="space-y-1">
      <p>
        <span className="mr-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs">
          {CUT_LABELS[issue.kind]}
        </span>
        <span className="text-muted-foreground text-xs">{cutName(issue)}</span>
      </p>
      <p>{issue.message}</p>
      <p className="text-muted-foreground text-xs">{issue.advice}</p>
      <div className="flex gap-4">
        {issue.fixable && !busy.has(issue.to.clip) && (
          <button
            type="button"
            className="text-primary min-h-9 text-sm underline"
            onClick={() => onFix([issue.id])}
          >
            {shot.has(issue.to.clip) ? "帮我改，改完要重拍" : "帮我改"}
          </button>
        )}
        <button
          type="button"
          className="text-muted-foreground min-h-9 text-sm underline"
          onClick={() => onOpen(issue)}
        >
          自己改
        </button>
      </div>
    </li>
  );
  return (
    <section
      aria-label="镜头衔接"
      className="rounded-xl border border-amber-500/50 bg-amber-500/5 p-4 text-sm"
    >
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 basis-56">
          <span className="font-semibold">
            {open.length
              ? `开拍前看一下：${open.length} 处前后两镜接不上`
              : "拍好的片段里有接不上的地方"}
          </span>
          <span className="text-muted-foreground block text-xs">
            不改也能拍，只是剪在一起会觉得跳。
          </span>
        </p>
        {able.length > 1 && (
          <button
            type="button"
            className={`${button} min-h-11`}
            onClick={() => onFix(able.map(({ id }) => id))}
          >
            {able.length === open.length
              ? "都帮我改好"
              : `能改的 ${able.length} 处都改好`}
          </button>
        )}
      </div>
      {open.length > 0 && (
        <ul className="mt-3 grid gap-x-8 gap-y-3 lg:grid-cols-2">
          {(all ? open : open.slice(0, SHOWN)).map(row)}
        </ul>
      )}
      {open.length > SHOWN && (
        <button
          type="button"
          className="min-h-9 text-sm underline"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "收起" : `看全部 ${open.length} 处`}
        </button>
      )}
      {done.length > 0 && (
        <details className="mt-2">
          <summary className="text-muted-foreground cursor-pointer py-1 text-xs">
            拍好的片段里还有 {done.length} 处，改了要重拍
          </summary>
          <ul className="mt-2 grid gap-x-8 gap-y-3 lg:grid-cols-2">
            {done.map(row)}
          </ul>
        </details>
      )}
    </section>
  );
}
