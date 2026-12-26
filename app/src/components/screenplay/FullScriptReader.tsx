import { useEffect } from "react";
import { hasCurrentFinalReview } from "@/lib/screenplay/contracts";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import {
  snapshotProgress,
  unitLabel,
  writingUrl,
  WRITING_BUTTON,
} from "./writing-api";

export function FullScriptReader({ snapshot }: { snapshot: WritingSnapshot }) {
  // 浏览器首次解析锚点时正文还在加载。只在进入阅读页时定位，不打断后续阅读。
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (/^script-\d+$/u.test(target))
      document.getElementById(target)?.scrollIntoView({ block: "start" });
  }, [snapshot.id]);
  const p = snapshotProgress(snapshot);
  const unit = unitLabel(snapshot.settings);
  const scripts = new Map(
    snapshot.artifacts
      .filter((a) => a.kind === "script")
      .map((a) => [a.unitKey, a.text])
  );
  const complete =
    snapshot.units.length === p.total &&
    snapshot.units.every((u) => scripts.get(u.key)?.trim());
  const base = "/screenplays/" + encodeURIComponent(snapshot.id);
  return (
    <section
      aria-label="全剧正文"
      className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 wrap-anywhere sm:px-8 sm:py-10"
    >
      <header className="space-y-3">
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <span>
            {complete ? "完整剧本" : "已有正文"} · 第 {snapshot.version} 版
          </span>
          {hasCurrentFinalReview(snapshot) && (
            <span className="text-emerald-600 dark:text-emerald-400">
              全剧终审通过
            </span>
          )}
        </div>
        <h1 className="text-2xl leading-snug font-semibold">
          {snapshot.title}
        </h1>
        <p className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span>
            大纲 {p.outlines}/{p.total}
          </span>
          <span>
            节拍 {p.beats}/{p.total}
          </span>
          <span>
            正文 {p.scripts}/{p.total}
          </span>
          <span>
            当前已审 {p.reviewed}/{p.total}
          </span>
          <span>
            人工确认 {p.confirmed}/{p.total}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          {complete && (
            <a
              className={WRITING_BUTTON}
              href={writingUrl(snapshot.id) + "/export?format=docx"}
            >
              下载全剧 DOCX
            </a>
          )}
          <a className={WRITING_BUTTON} href={base + "?stage=review"}>
            审阅与下载
          </a>
          <a className={WRITING_BUTTON} href={base + "?stage=script"}>
            查看大纲与节拍
          </a>
        </div>
      </header>
      <nav id="contents" className="scroll-mt-6" aria-label="分集目录">
        <h2 className="mb-2 text-sm font-medium">分集目录</h2>
        <div className="border-border divide-border divide-y overflow-hidden rounded-lg border">
          {snapshot.units.map((u) => (
            <a
              key={u.key}
              href={"#script-" + u.order}
              title={u.title}
              aria-label={`第 ${u.order} ${unit}`}
              className="hover:bg-secondary flex min-h-11 items-center gap-3 px-3 py-2 text-sm"
            >
              <span className="text-muted-foreground w-16 shrink-0 tabular-nums">
                第 {u.order} {unit}
              </span>
              <span className="min-w-0 font-medium">{u.title}</span>
            </a>
          ))}
        </div>
      </nav>
      {snapshot.units.map((u) => {
        const text = scripts.get(u.key);
        return (
          <article
            key={u.key}
            id={"script-" + u.order}
            className="border-border scroll-mt-6 space-y-5 border-t pt-6"
          >
            <h2 className="text-xl leading-relaxed font-semibold">
              第 {u.order} {unit} · {u.title}
            </h2>
            <div className="text-base leading-8 whitespace-pre-wrap">
              {text?.trim() ? text : "本集正文尚未保存。"}
            </div>
            <footer className="text-muted-foreground flex justify-between gap-4 text-sm">
              <a className="py-3 hover:underline" href="#contents">
                返回目录
              </a>
              <a
                className="py-3 hover:underline"
                href={base + "?stage=script&unit=" + encodeURIComponent(u.key)}
              >
                分集写作
              </a>
            </footer>
          </article>
        );
      })}
    </section>
  );
}
