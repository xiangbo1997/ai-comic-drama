"use client";

import { useState } from "react";
import { reviewHighlight, scriptCheck } from "@/lib/screenplay/desk";
import type {
  WritingArtifactSnapshot,
  WritingReview,
  WritingSnapshot,
} from "@/lib/screenplay/types";
import { WritingActionButton } from "./WritingActionButton";
import {
  unitLabel,
  WRITING_BUTTON,
  WRITING_INPUT,
  WRITING_PRIMARY,
  writingRequest,
  writingUrl,
} from "./writing-api";

/** 先说最弱的一处和怎么改，十项明细点开才看。 */
function Verdict({ review, note }: { review: WritingReview; note?: string }) {
  const { weakest, issue } = reviewHighlight(review);
  return (
    <div className="space-y-3">
      {issue && note && <p className="leading-7">{note}</p>}
      {issue ? (
        <dl className="space-y-3 leading-7">
          <div>
            <dt className="text-muted-foreground text-sm">最弱的地方</dt>
            <dd>
              {weakest && <strong>{weakest.label}。</strong>}
              {issue.message}
            </dd>
          </div>
          {issue.proposedChange && (
            <div>
              <dt className="text-muted-foreground text-sm">怎么改</dt>
              <dd>{issue.proposedChange}</dd>
            </div>
          )}
        </dl>
      ) : (
        <p className="leading-7">
          没有必须改的地方。
          {weakest && `相对弱一点的是${weakest.label}：${weakest.reason}`}
        </p>
      )}
      {review.dimensions.length > 0 && (
        <details className="border-border rounded-xl border">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm">
            看全部 {review.dimensions.length} 项评分
          </summary>
          <ul className="divide-border divide-y px-4">
            {review.dimensions.map((item) => (
              <li
                key={item.key}
                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-3 text-sm leading-6"
              >
                <strong>{item.label}</strong>
                <span>{item.score === null ? "没打分" : item.score}</span>
                <p className="text-muted-foreground col-span-2">
                  {item.reason}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** 一个下载按钮，点开再选内容和格式。 */
export function DownloadMenu({
  snapshot,
  script,
}: {
  snapshot: WritingSnapshot;
  script?: WritingArtifactSnapshot;
}) {
  const unit = unitLabel(snapshot.settings);
  const many = snapshot.units.length > 1;
  const order = snapshot.units.find(
    ({ key }) => key === script?.unitKey
  )?.order;
  const [picked, setContent] = useState("script");
  const [format, setFormat] = useState("docx");
  const saved = (kind: string, unitKey?: string) =>
    snapshot.artifacts.some(
      (a) =>
        a.kind === kind && a.text.trim() && (!unitKey || a.unitKey === unitKey)
    );
  const current = many ? `第 ${order} ${unit}` : "";
  const contents = [
    ...(script?.text.trim()
      ? [{ value: "script", label: `${current}剧本` }]
      : []),
    ...(many && saved("script")
      ? [{ value: "all", label: "已写好的全部剧本" }]
      : []),
    ...(saved("skeleton") ? [{ value: "skeleton", label: "故事和人物" }] : []),
    ...(saved("plan") ? [{ value: "plan", label: `每${unit}安排` }] : []),
    ...(script && saved("outline", script.unitKey)
      ? [{ value: "outline", label: `${current}大纲` }]
      : []),
    ...(script && saved("beats", script.unitKey)
      ? [{ value: "beats", label: `${current}场面` }]
      : []),
  ];
  if (!contents.length) return null;
  const content = contents.some(({ value }) => value === picked)
    ? picked
    : contents[0].value;
  const draft = content !== "script" && content !== "all";
  const query = new URLSearchParams({
    format: draft ? "txt" : format,
    ...(draft ? { kind: content } : {}),
    ...(script && ["script", "outline", "beats"].includes(content)
      ? { unitKey: script.unitKey }
      : {}),
  });
  return (
    <details className="border-border rounded-xl border">
      <summary className="min-h-11 cursor-pointer px-4 py-3 font-medium">
        下载
      </summary>
      <div className="grid gap-4 p-4 pt-0 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="text-sm">
          下载什么
          <select
            className={`${WRITING_INPUT} mt-2 min-h-11`}
            value={content}
            onChange={(event) => setContent(event.target.value)}
          >
            {contents.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          文件格式
          <select
            className={`${WRITING_INPUT} mt-2 min-h-11`}
            value={draft ? "txt" : format}
            disabled={draft}
            onChange={(event) => setFormat(event.target.value)}
          >
            <option value="docx">Word 文档</option>
            <option value="txt">纯文本</option>
            <option value="json">能再导入的备份</option>
          </select>
        </label>
        <a
          className={`${WRITING_PRIMARY} inline-flex min-h-11 items-center justify-center`}
          href={`${writingUrl(snapshot.id)}/export?${query}`}
        >
          下载文件
        </a>
      </div>
    </details>
  );
}

export function WritingDeskFinal({
  snapshot,
  script,
  blocked,
  storyboardBlocker,
  openingStoryboard,
  onStoryboard,
  onCheck,
  onRepair,
  onConfirm,
}: {
  snapshot: WritingSnapshot;
  script: WritingArtifactSnapshot | undefined;
  blocked: boolean;
  /** undefined 表示可以拆分镜。 */
  storyboardBlocker?: string;
  openingStoryboard: boolean;
  onStoryboard: () => void;
  onCheck: () => void;
  onRepair: () => void;
  onConfirm: () => void;
}) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const unit = unitLabel(snapshot.settings);
  const order = snapshot.units.find(
    ({ key }) => key === script?.unitKey
  )?.order;
  const many = snapshot.units.length > 1;
  const name = many && order ? `第 ${order} ${unit}` : "剧本";
  if (!script?.text.trim())
    return (
      <p className="text-muted-foreground py-10 text-center">
        {name}写好后，在这里检查、定稿和下载。
      </p>
    );
  const { review, pass, fixable } = scriptCheck(script);
  const openAgent = async () => {
    setOpening(true);
    setError("");
    try {
      const { href } = await writingRequest<{ href: string }>(
        `${writingUrl(snapshot.id)}/agent`,
        {}
      );
      window.location.assign(href);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没有打开，请再试一次");
      setOpening(false);
    }
  };
  return (
    <div className="space-y-8">
      <section aria-label="检查结果" className="space-y-4">
        <h2 className="text-lg font-semibold">
          {script.confirmed
            ? `${name}已定稿`
            : !review
              ? `${name}还没检查`
              : pass
                ? `${name}可以定稿了`
                : `${name}还有地方要改`}
        </h2>
        {review ? (
          <Verdict
            review={review}
            note={
              pass && !script.confirmed
                ? "可以直接定稿，也可以先改下面这一处。"
                : undefined
            }
          />
        ) : (
          <p className="text-muted-foreground">
            检查一遍再定稿更稳妥，不会改动正文。
          </p>
        )}
        {!script.confirmed && (
          <div className="flex flex-wrap gap-3">
            {pass && (
              <button
                type="button"
                className={`${WRITING_PRIMARY} min-h-11`}
                disabled={blocked}
                onClick={onConfirm}
              >
                确认定稿
              </button>
            )}
            {fixable && (
              <button
                type="button"
                className={`${pass ? WRITING_BUTTON : WRITING_PRIMARY} min-h-11`}
                disabled={blocked}
                onClick={onRepair}
              >
                按意见修改
              </button>
            )}
            {!pass && (
              <button
                type="button"
                className={`${review && fixable ? WRITING_BUTTON : WRITING_PRIMARY} min-h-11`}
                disabled={blocked}
                onClick={onCheck}
              >
                {review ? "再检查一遍" : "检查剧本"}
              </button>
            )}
          </div>
        )}
      </section>

      {many && snapshot.finalReview && (
        <section aria-label="整部剧" className="space-y-3">
          <h2 className="text-lg font-semibold">整部剧</h2>
          <Verdict review={snapshot.finalReview} />
        </section>
      )}

      <section aria-label="接着做" className="space-y-3">
        <h2 className="text-lg font-semibold">接着做</h2>
        <div className="flex flex-wrap gap-3">
          <WritingActionButton
            className={`${script.confirmed ? WRITING_PRIMARY : WRITING_BUTTON} min-h-11`}
            pending={openingStoryboard}
            pendingLabel="正在打开分镜…"
            disabled={blocked || !!storyboardBlocker}
            onClick={onStoryboard}
          >
            {many ? "用这集做分镜" : "用剧本做分镜"}
          </WritingActionButton>
          <WritingActionButton
            className={`${WRITING_BUTTON} min-h-11`}
            pending={opening}
            pendingLabel="正在打开…"
            disabled={blocked}
            onClick={() => void openAgent()}
          >
            去 Agent 创作接着做
          </WritingActionButton>
        </div>
        {storyboardBlocker && (
          <p className="text-muted-foreground text-sm">
            现在还不能做分镜：{storyboardBlocker}
          </p>
        )}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
      </section>

      <DownloadMenu snapshot={snapshot} script={script} />
    </div>
  );
}
