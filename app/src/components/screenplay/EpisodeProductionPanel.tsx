"use client";

import { useState } from "react";
import { assetLibraryHref } from "@/lib/assets/library";
import type { EpisodeProductionManifest } from "@/lib/screenplay/production-manifest";
import type { ScreenplayStoryboardReferences } from "@/services/screenplay/storyboard-references";
import { WritingActionButton } from "./WritingActionButton";
import { writingRequest, writingUrl, WRITING_BUTTON } from "./writing-api";

const channelLabels: Record<string, string> = {
  os: "内心",
  vo: "画外",
  phone: "电话",
  sound: "音效",
  dialogue: "对白",
};
const kindLabels = { character: "角色", location: "场景", prop: "道具" };
const stages: Record<string, string> = {
  skeleton: "故事骨架",
  plan: "全剧规划",
  outline: "大纲",
  beats: "节拍",
};

export function EpisodeProductionPanel({
  manifest: m,
  disabled,
  dirty,
}: {
  manifest: EpisodeProductionManifest;
  disabled: boolean;
  dirty: boolean;
}) {
  const [references, setReferences] =
    useState<ScreenplayStoryboardReferences>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const { source, assets, episode } = m;
  const audioByLine = new Map(m.audioPlan.map((entry) => [entry.line, entry]));
  const entries = references?.flatMap((scene) => scene.entries);
  const missing = entries?.filter((entry) => "issue" in entry).length ?? 0;
  async function check() {
    setChecking(true);
    setError("");
    setReferences(undefined);
    try {
      const params = new URLSearchParams({
        unitKey: source.unitKey,
        revisionId: source.revisionId,
        expectedVersion: String(source.workspaceVersion),
      });
      const data = await writingRequest<{
        manifest: EpisodeProductionManifest;
        references: ScreenplayStoryboardReferences;
      }>(`${writingUrl(source.workspaceId)}/production?${params}`);
      if (
        data.manifest?.source?.revisionId !== source.revisionId ||
        data.manifest.source.dependenciesHash !== source.dependenciesHash ||
        !Array.isArray(data.references)
      )
        throw Error("清单版本已更新，请刷新剧本。");
      setReferences(data.references);
    } catch (err) {
      setError(err instanceof Error ? err.message : "核对失败，请重试。");
    } finally {
      setChecking(false);
    }
  }
  function download() {
    const link = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob(
        [JSON.stringify({ ...m, references: references ?? null }, null, 2)],
        { type: "application/json" }
      )
    );
    link.href = url;
    link.download = `第${episode.order}集-生产清单-v${source.workspaceVersion}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const warnings = m.issues.filter((issue) => issue.category === "production");
  return (
    <section
      id="episode-production-check"
      aria-label="本集生产清单"
      className="border-border bg-card min-w-0 space-y-3 rounded-xl border p-4 text-sm break-words"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">
            本集生产清单 · 第 {episode.order} 集
          </h3>
          <p className="text-muted-foreground mt-1 text-xs">
            已保存版本 {source.workspaceVersion} · {m.scenes.length} 场 ·{" "}
            {m.scenes.reduce((n, s) => n + s.dialogueCount, 0)} 句 · 对白估时{" "}
            {m.minimumSpeechSeconds} 秒 / 目标 {m.targetSeconds} 秒
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <WritingActionButton
            className={WRITING_BUTTON}
            disabled={disabled}
            pending={checking}
            pendingLabel="正在核对本集素材…"
            onClick={() => void check()}
          >
            {error
              ? "重试核对本集素材"
              : references
                ? "重新核对素材"
                : "核对本集素材"}
          </WritingActionButton>
          <button
            className={WRITING_BUTTON}
            disabled={disabled || checking}
            onClick={download}
          >
            下载生产清单 JSON
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {[
          ["角色", assets.characters.length],
          ["场景", assets.locations.length],
          ["道具", assets.props.length],
        ].map(([label, count]) => (
          <span key={label} className="bg-secondary rounded-md px-2.5 py-1.5">
            {label} {count}
          </span>
        ))}
      </div>
      {dirty && (
        <p className="text-amber-200">
          清单仅包含已保存内容。请先保存修改，再核对或下载。
        </p>
      )}
      {m.blockers.map((message) => (
        <p key={message} className="text-amber-200">
          {message}
        </p>
      ))}
      {warnings.map(({ message }, i) => (
        <p key={i} className="text-muted-foreground">
          {message}
        </p>
      ))}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <p role="status" className="text-muted-foreground text-xs">
        {entries
          ? `逐场核对 ${entries.length} 项，${entries.length - missing} 项有已审参考图，${missing} 项待处理。展开场次可定位素材。`
          : "核对素材可查看每场的已审参考图和缺项，不会生成图片或更改绑定。此项不能替代审核要求的竖屏试拍和安全排练。"}
      </p>
      <div className="divide-border divide-y">
        {m.scenes.map((scene, index) => {
          const refs = references?.[index];
          const count = refs?.entries.filter((e) => "issue" in e).length;
          return (
            <details key={scene.id} className="py-2">
              <summary className="cursor-pointer leading-6">
                {scene.id}　{scene.location || "地点待补"}{" "}
                <span className="text-muted-foreground">
                  · {scene.dialogueCount} 句 / {scene.speechSeconds} 秒
                </span>
                {!!count && (
                  <span className="ml-2 text-amber-200">{count} 项待处理</span>
                )}
              </summary>
              <div className="mt-2 space-y-2 border-l pl-3">
                <p>角色　{scene.characters.join("、") || "未标明"}</p>
                <p>道具　{scene.props.join("、") || "未标明"}</p>
                {refs?.entries.map((entry, i) => (
                  <a
                    key={i}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block underline underline-offset-4"
                    href={assetLibraryHref(
                      entry.kind,
                      "assetId" in entry
                        ? { assetId: entry.assetId }
                        : { q: entry.name }
                    )}
                  >
                    {kindLabels[entry.kind]} · {entry.name}　
                    {"issue" in entry ? entry.issue : `已审 · ${entry.variant}`}
                  </a>
                ))}
                <ol className="space-y-1 text-xs leading-5">
                  {scene.lines.map((line) => {
                    const audio =
                      line.kind === "speech"
                        ? audioByLine.get(line.line)
                        : undefined;
                    return (
                      <li key={line.line}>
                        <span className="text-muted-foreground">
                          分镜原文第 {line.line} 行　
                          {audio
                            ? `${channelLabels[audio.channel]} ${audio.estimatedSeconds} 秒`
                            : "动作"}
                        </span>
                        　{line.speaker || "△"}　{line.text}
                      </li>
                    );
                  })}
                </ol>
              </div>
            </details>
          );
        })}
      </div>
      <details className="text-muted-foreground text-xs">
        <summary className="cursor-pointer">查看稿件来源与版本</summary>
        <div className="mt-2 space-y-1 break-all">
          <p>正文　{source.revisionId}</p>
          <p>需求基准　{source.requirements?.revisionId ?? "未绑定"}</p>
          {source.upstream.map((a) => (
            <p key={a.kind}>
              {stages[a.kind]}　{a.revisionId} ·{" "}
              {a.stale ? "已过时" : a.reviewPassed ? "已审" : "待核对"}
            </p>
          ))}
          <p>依赖摘要　{source.dependenciesHash}</p>
        </div>
      </details>
    </section>
  );
}
