"use client";

import { useRef, useState } from "react";
import type { AssetSetMember } from "@/lib/assets/sets";
import { assetSetVoice } from "@/lib/assets/sets";
import {
  allocateVideoBoardReference,
  parseVideoBoardMentions,
  replaceVideoBoardMention,
  type VideoBoardReference,
} from "@/lib/video-board-references";

export type ReferenceCandidate = Omit<VideoBoardReference, "id" | "alias">;
export function boardCandidates(
  assets: AssetSetMember[]
): ReferenceCandidate[] {
  return assets.flatMap((member) => {
    const images: ReferenceCandidate[] = member.images.map((image) => ({
      type: "image",
      name: member.name,
      assetId: member.assetId,
      revisionId: member.revisionId,
      kind: member.kind,
      variantId: image.variantId,
      mediaId: image.mediaId,
      contentHash: image.contentHash,
      purpose: image.variantName,
    }));
    const voice = assetSetVoice(member);
    if (voice)
      images.push({
        type: "voice",
        name: member.name,
        assetId: member.assetId,
        revisionId: member.revisionId,
        voiceId: voice.id,
        provider: voice.provider,
        kind: member.kind,
      });
    return images;
  });
}
export function boardReferenceImageHref(projectId: string, mediaId: string) {
  return mediaId.startsWith("upload:")
    ? `/api/projects/${encodeURIComponent(projectId)}/video-board/media?id=${encodeURIComponent(mediaId.slice(7))}`
    : `/api/asset-media/${encodeURIComponent(mediaId)}/content`;
}
export function mentionLabel(alias: string) {
  return alias.startsWith("@") || alias.startsWith("＠") ? alias : `@${alias}`;
}

export function VideoBoardPrompt({
  projectId,
  prompt,
  references,
  candidates,
  onChange,
}: {
  projectId: string;
  prompt: string;
  references: VideoBoardReference[];
  candidates: ReferenceCandidate[];
  onChange: (prompt: string, references: VideoBoardReference[]) => void;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const [lookup, setLookup] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [active, setActive] = useState(0);
  const [target, setTarget] = useState<{ start: number; all: boolean } | null>(
    null
  );
  const [kind, setKind] = useState("all");
  const [error, setError] = useState("");
  const mentions = parseVideoBoardMentions(prompt, references);
  const available = [
    ...references.map(({ id: _id, alias: _alias, ...candidate }) => candidate),
    ...candidates,
  ].filter(
    (candidate, index, items) =>
      items.findIndex(
        (item) =>
          item.type === candidate.type &&
          item.mediaId === candidate.mediaId &&
          item.voiceId === candidate.voiceId &&
          item.purpose === candidate.purpose
      ) === index
  );
  const shown = available.filter(
    (candidate) =>
      (kind === "all" || candidate.type === kind) &&
      (!target ||
        candidate.type ===
          mentions.occurrences.find((item) => item.start === target.start)
            ?.type) &&
      (lookup?.query
        ? candidate.name.includes(lookup.query.replace(/^使用/, ""))
        : true)
  );
  function locate(start: number, end: number) {
    textarea.current?.focus();
    textarea.current?.setSelectionRange(start, end);
  }
  function choose(candidate: ReferenceCandidate) {
    setError("");
    try {
      if (target) {
        const next = replaceVideoBoardMention(
          prompt,
          references,
          target.start,
          candidate,
          target.all
        );
        onChange(next.prompt, next.references);
        setTarget(null);
        return;
      }
      const ref = allocateVideoBoardReference(references, candidate);
      const nextRefs = references.some((item) => item.id === ref.id)
        ? references
        : [...references, ref];
      const start =
        lookup?.start ?? textarea.current?.selectionStart ?? prompt.length;
      const end =
        lookup?.end ?? textarea.current?.selectionEnd ?? prompt.length;
      const text = mentionLabel(ref.alias);
      onChange(prompt.slice(0, start) + text + prompt.slice(end), nextRefs);
      setLookup(null);
      requestAnimationFrame(() =>
        locate(start + text.length, start + text.length)
      );
    } catch (cause) {
      setError((cause as Error).message);
    }
  }
  function lookupAt(element: HTMLTextAreaElement) {
    const end = element.selectionStart;
    const match = /[@＠]([^\s@＠，。！？、；：,.!?;:（）()]{0,60})$/u.exec(
      element.value.slice(0, end)
    );
    setLookup(match ? { start: match.index, end, query: match[1] } : null);
    setActive(0);
  }
  return (
    <div className="space-y-3">
      <textarea
        ref={textarea}
        aria-label="卡片提示词"
        rows={14}
        value={prompt}
        className="border-border bg-background focus:ring-primary block min-h-64 w-full resize-y rounded-lg border p-3 text-sm leading-7 focus:ring-2 focus:outline-none"
        placeholder="粘贴完整多镜提示词，输入 @ 选择具体图片或音色。"
        onChange={(event) => {
          const next = event.target.value;
          const used = new Set(
            parseVideoBoardMentions(next, references).occurrences.map(
              (item) => item.referenceId
            )
          );
          onChange(
            next,
            references.filter(
              (reference) => reference.manual || used.has(reference.id)
            )
          );
          if (!composing.current) lookupAt(event.target);
        }}
        onSelect={(event) => {
          if (!composing.current) lookupAt(event.currentTarget);
        }}
        onCompositionStart={() => {
          composing.current = true;
          setLookup(null);
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          lookupAt(event.currentTarget);
        }}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing || !lookup)
            return;
          if (event.key === "Escape") {
            setLookup(null);
            return;
          }
          if (event.key === "ArrowDown" && shown.length) {
            event.preventDefault();
            setActive((active + 1) % shown.length);
          }
          if (event.key === "ArrowUp" && shown.length) {
            event.preventDefault();
            setActive((active + shown.length - 1) % shown.length);
          }
          if (event.key === "Enter" && shown[active]) {
            event.preventDefault();
            choose(shown[active]);
          }
        }}
      />
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {(lookup || target) && (
        <section
          aria-label="选择引用素材"
          className="border-primary/40 bg-background space-y-2 rounded-lg border p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{target ? "选择替换素材" : "关联具体素材"}</strong>
            <button
              type="button"
              className="min-h-10 px-2 text-sm underline"
              onClick={() => {
                setLookup(null);
                setTarget(null);
              }}
            >
              关闭素材选择
            </button>
          </div>
          <select
            aria-label="素材类型"
            value={kind}
            onChange={(event) => setKind(event.target.value)}
            className="bg-card min-h-10 rounded border p-2"
          >
            <option value="all">图片和音色</option>
            <option value="image">参考图片</option>
            <option value="voice">角色音色</option>
          </select>
          <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
            {shown.map((candidate, index) => (
              <button
                key={`${candidate.type}-${candidate.mediaId ?? candidate.voiceId}-${index}`}
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(candidate)}
                className={`border-border flex min-h-16 items-center gap-3 rounded border p-2 text-left text-sm ${index === active ? "bg-secondary" : "hover:bg-secondary"}`}
              >
                {candidate.mediaId && (
                  <img
                    alt=""
                    src={boardReferenceImageHref(projectId, candidate.mediaId)}
                    className="h-12 w-12 shrink-0 rounded object-cover"
                  />
                )}
                <span className="min-w-0 break-words">
                  {candidate.name}
                  <span className="text-muted-foreground block text-xs">
                    {candidate.type === "voice"
                      ? `音色 · ${candidate.provider}`
                      : `图片 · ${candidate.purpose ?? "所选版本"}`}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {!shown.length && (
            <p className="text-muted-foreground text-sm">
              没有可用候选，请先在项目资产中准备图片与音色，或上传参考图。
            </p>
          )}
        </section>
      )}
      <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
        <span>
          图像标记{" "}
          {mentions.occurrences.filter((item) => item.type === "image").length}{" "}
          处
        </span>
        <span>
          音色标记{" "}
          {mentions.occurrences.filter((item) => item.type === "voice").length}{" "}
          处
        </span>
        <span>待关联 {mentions.unresolved.length} 处</span>
      </div>
      {!!mentions.unresolved.length && (
        <div className="border-primary/40 space-y-2 rounded border p-3">
          <p className="text-sm">以下标记尚未关联具体素材，处理后才能生成：</p>
          {mentions.unresolved.map((item, index) => (
            <div
              key={`${item.start}-${index}`}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <button
                className="text-primary min-h-10 break-all underline"
                type="button"
                onClick={() => locate(item.start, item.end)}
              >
                {mentionLabel(item.alias)}
              </button>
              <button
                type="button"
                className="bg-secondary min-h-10 rounded px-3"
                onClick={() => {
                  setLookup(null);
                  setTarget({ start: item.start, all: false });
                }}
              >
                选择这处素材
              </button>
              <button
                type="button"
                className="min-h-10 underline"
                onClick={() =>
                  onChange(
                    prompt.slice(0, item.start) + prompt.slice(item.end),
                    references
                  )
                }
              >
                解除这处标记
              </button>
            </div>
          ))}
        </div>
      )}
      <details className="border-border rounded border p-3">
        <summary className="cursor-pointer text-sm">查看与替换正文引用</summary>
        <div className="mt-2 space-y-2">
          {mentions.occurrences.map((item, index) => (
            <div
              key={`${item.start}-${index}`}
              className="flex flex-wrap items-center gap-2 text-sm"
            >
              <button
                type="button"
                className="text-primary min-h-10 break-all underline"
                onClick={() => locate(item.start, item.end)}
              >
                {mentionLabel(item.alias)} · 第 {index + 1} 处
              </button>
              <button
                type="button"
                className="bg-secondary min-h-10 rounded px-2"
                onClick={() => {
                  setLookup(null);
                  setTarget({ start: item.start, all: false });
                }}
              >
                替换此处
              </button>
              <button
                type="button"
                className="min-h-10 px-2 underline"
                onClick={() => {
                  setLookup(null);
                  setTarget({ start: item.start, all: true });
                }}
              >
                替换本卡同名引用
              </button>
            </div>
          ))}
          {!mentions.occurrences.length && (
            <p className="text-muted-foreground text-sm">
              输入 @ 或粘贴已有引用格式。
            </p>
          )}
        </div>
      </details>
      <button
        type="button"
        className="bg-secondary min-h-10 rounded px-3 text-sm"
        onClick={() => {
          setTarget(null);
          setLookup({
            start: textarea.current?.selectionStart ?? prompt.length,
            end: textarea.current?.selectionEnd ?? prompt.length,
            query: "",
          });
        }}
      >
        在光标处添加 @引用
      </button>
    </div>
  );
}
