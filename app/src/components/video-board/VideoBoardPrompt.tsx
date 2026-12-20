"use client";

import { VideoBoardImage } from "./VideoBoardImage";

import { useRef, useState } from "react";
import { MapPin, Package, UserRound } from "lucide-react";
import type { AssetSetMember } from "@/lib/assets/sets";
import {
  assetSetMemberCandidates,
  allocateVideoBoardReference,
  parseVideoBoardMentions,
  replaceVideoBoardMention,
  type VideoBoardReference,
} from "@/lib/video-board-references";

export type ReferenceCandidate = Omit<VideoBoardReference, "id" | "alias">;
export const referenceLabels = {
  character: "角色",
  location: "场景",
  prop: "道具",
  image: "图片",
  voice: "音色",
};
export function referenceKey(ref: ReferenceCandidate) {
  return JSON.stringify([
    ref.type,
    ref.mediaId,
    ref.contentHash,
    ref.voiceId,
    ref.provider,
    ref.assetId,
    ref.purpose,
    ref.imageLayout,
  ]);
}
const shortcuts = [
  { kind: "character", Icon: UserRound },
  { kind: "location", Icon: MapPin },
  { kind: "prop", Icon: Package },
] as const;
export function boardCandidates(
  assets: AssetSetMember[]
): ReferenceCandidate[] {
  return assetSetMemberCandidates(assets);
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
  usage,
  prompt,
  references,
  candidates,
  onChange,
}: {
  projectId: string;
  usage?: string;
  prompt: string;
  references: VideoBoardReference[];
  candidates: ReferenceCandidate[];
  onChange: (prompt: string, references: VideoBoardReference[]) => void;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const chooser = useRef<HTMLElement>(null);
  const composing = useRef(false);
  const [lookup, setLookup] = useState<{
    start: number;
    end: number;
    query: string;
    attach?: boolean;
  } | null>(null);
  const [active, setActive] = useState(0);
  const [target, setTarget] = useState<{ start: number; all: boolean } | null>(
    null
  );
  const [kind, setKind] = useState("all");
  const [error, setError] = useState("");
  const mentions = parseVideoBoardMentions(prompt, references);
  const imagesById = new Map(references.map((ref) => [ref.id, ref.mediaId]));
  // 只在展开选择器时读目录，列表模式下输入正文不会为每张卡重复扫描个人素材库。
  const available = new Map<string, ReferenceCandidate>();
  if (lookup || target) {
    for (const { id: _id, alias: _alias, ...ref } of references)
      available.set(referenceKey(ref), ref);
    for (const ref of candidates) available.set(referenceKey(ref), ref);
  }
  const attached = new Set(references.map(referenceKey));
  const targetType =
    target &&
    mentions.occurrences.find((item) => item.start === target.start)?.type;
  const shown = [...available.values()].filter(
    (candidate) =>
      (kind === "all" ||
        candidate.type === kind ||
        (candidate.type === "image" && candidate.kind === kind)) &&
      (!target || candidate.type === targetType) &&
      (lookup?.query
        ? [candidate.name, candidate.purpose]
            .join(" ")
            .toLowerCase()
            .includes(lookup.query.replace(/^使用/, "").trim().toLowerCase())
        : true)
  );
  function locate(start: number, end: number) {
    textarea.current?.focus();
    textarea.current?.setSelectionRange(start, end);
  }
  function openChooser(filter = "all", attach = false) {
    setError("");
    setKind(filter);
    setActive(0);
    setTarget(null);
    setLookup({
      start: textarea.current?.selectionStart ?? prompt.length,
      end: textarea.current?.selectionEnd ?? prompt.length,
      query: "",
      attach,
    });
    requestAnimationFrame(() =>
      chooser.current?.scrollIntoView({ block: "nearest" })
    );
  }
  function replaceAt(start: number, all = false) {
    setError("");
    setKind("all");
    setActive(0);
    setLookup(null);
    setTarget({ start, all });
    requestAnimationFrame(() =>
      chooser.current?.scrollIntoView({ block: "nearest" })
    );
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
        if (next.references.length > 80)
          throw new Error("本段参考素材已满，请先移除不用的素材。");
        onChange(next.prompt, next.references);
        setTarget(null);
        return;
      }
      const ref = allocateVideoBoardReference(
        references,
        lookup?.attach ? { ...candidate, manual: true } : candidate
      );
      const nextRefs = references.some((item) => item.id === ref.id)
        ? references
        : [...references, ref];
      if (nextRefs.length > 80)
        throw new Error("本段参考素材已满，请先移除不用的素材。");
      if (lookup?.attach) {
        onChange(prompt, nextRefs);
        setLookup(null);
        return;
      }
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
    setKind("all");
    setTarget(null);
    setLookup(
      match && !references.some((ref) => ref.alias.slice(1) === match[1])
        ? { start: match.index, end, query: match[1] }
        : null
    );
    setActive(0);
  }
  const picker = (lookup || target) && (
    <section
      ref={chooser}
      aria-label="选择引用素材"
      className="border-primary/40 bg-background space-y-2 rounded-lg border p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>
          {target
            ? "选择替换素材"
            : lookup?.attach
              ? "关联到本段，保留正文"
              : "在正文插入引用"}
        </strong>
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
        onChange={(event) => {
          setKind(event.target.value);
          setActive(0);
        }}
        className="bg-card min-h-10 rounded border p-2"
      >
        <option value="all">图片和音色</option>
        <option value="image">参考图片</option>
        <option value="character">角色资产</option>
        <option value="location">场景资产</option>
        <option value="prop">道具资产</option>
        <option value="voice">角色音色</option>
      </select>
      {lookup?.attach && (
        <input
          aria-label="搜索待关联素材"
          placeholder="搜索名称或用途"
          value={lookup.query}
          onChange={(e) => {
            setLookup({ ...lookup, query: e.target.value });
            setActive(0);
          }}
          className="bg-card min-h-10 w-full rounded border p-2 text-sm"
        />
      )}
      <div className="grid max-h-80 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
        {shown.map((candidate, index) => (
          <button
            key={`${candidate.type}-${candidate.mediaId ?? candidate.voiceId}-${index}`}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            disabled={lookup?.attach && attached.has(referenceKey(candidate))}
            onClick={() => choose(candidate)}
            className={`border-border flex min-h-16 items-center gap-3 rounded border p-2 text-left text-sm ${index === active ? "bg-secondary" : "hover:bg-secondary"}`}
          >
            {candidate.mediaId && (
              <VideoBoardImage
                loading="lazy"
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
                  : `${candidate.kind ? referenceLabels[candidate.kind] : ""}图片 · ${candidate.purpose ?? "所选版本"}`}
              </span>
              {lookup?.attach && attached.has(referenceKey(candidate)) && (
                <span className="text-primary block text-xs">已在本段</span>
              )}
            </span>
          </button>
        ))}
      </div>
      {!shown.length && (
        <p className="text-muted-foreground text-sm">
          {lookup?.query
            ? "没有匹配项，请更换关键词或分类。"
            : "没有可用候选，请在资产库准备图片或音色，刷新素材后重试。"}
        </p>
      )}
    </section>
  );
  return (
    <div className="space-y-3">
      <section aria-label="本段资产关联" className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {shortcuts.map(({ kind: category, Icon }) => (
            <button
              key={category}
              type="button"
              className="bg-secondary hover:bg-secondary/70 inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs"
              onClick={() => openChooser(category, true)}
            >
              <Icon size={14} />
              关联{referenceLabels[category]}
            </button>
          ))}
          {usage && (
            <span className="text-muted-foreground text-xs tabular-nums sm:ml-auto">
              {usage}
            </span>
          )}
        </div>
        {references.length > 0 && (
          <>
            <div className="flex flex-wrap gap-1.5">
              {references.map((ref) => {
                const label =
                  referenceLabels[
                    ref.type === "voice" ? "voice" : (ref.kind ?? "image")
                  ];
                return (
                  <button
                    key={ref.id}
                    type="button"
                    aria-label={`在正文插入${label}引用 ${ref.alias}`}
                    title={`点击插入 ${ref.alias} · ${ref.purpose ?? ref.provider ?? label}`}
                    className="hover:border-primary flex min-h-10 min-w-0 items-center gap-1.5 rounded-lg border p-1 pr-2 text-left text-xs"
                    onClick={() => {
                      setTarget(null);
                      setLookup(null);
                      const start =
                        textarea.current?.selectionStart ?? prompt.length;
                      const end =
                        textarea.current?.selectionEnd ?? prompt.length;
                      onChange(
                        prompt.slice(0, start) + ref.alias + prompt.slice(end),
                        references
                      );
                      requestAnimationFrame(() =>
                        locate(
                          start + ref.alias.length,
                          start + ref.alias.length
                        )
                      );
                    }}
                  >
                    {ref.mediaId && (
                      <VideoBoardImage
                        loading="lazy"
                        alt=""
                        src={boardReferenceImageHref(projectId, ref.mediaId)}
                        className="size-9 shrink-0 rounded object-contain"
                      />
                    )}
                    <span className="min-w-0 break-words">
                      {ref.name}
                      <span className="text-muted-foreground block">
                        {label} · {ref.purpose ?? ref.provider ?? "参考图"}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-muted-foreground text-xs">
              参考图会随本段提交。点击素材可在光标处插入 @ 引用。
            </p>
          </>
        )}
      </section>
      {lookup?.attach && picker}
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
      {!lookup?.attach && picker}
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
                onClick={() => replaceAt(item.start)}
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
        {mentions.occurrences.length > 0 && (
          <div className="bg-background mt-3 space-y-1 rounded-md p-2 text-sm">
            <p className="text-muted-foreground text-xs">
              点击正文中的标记替换该处引用。
            </p>
            <p className="max-h-64 overflow-auto leading-8 break-words whitespace-pre-wrap">
              {mentions.occurrences.map((item, index) => {
                const mediaId =
                  item.referenceId && imagesById.get(item.referenceId);
                const offset = mentions.occurrences[index - 1]?.end ?? 0;
                return (
                  <span key={item.start}>
                    {prompt.slice(offset, item.start)}
                    <button
                      type="button"
                      aria-label={`替换正文第 ${index + 1} 处标记 ${item.alias}`}
                      className={`bg-secondary inline-flex max-w-full items-center gap-1 rounded px-1 align-middle text-xs break-all ${item.referenceId ? "text-primary" : "text-destructive"}`}
                      onClick={() => replaceAt(item.start)}
                    >
                      {mediaId && (
                        <VideoBoardImage
                          alt=""
                          loading="lazy"
                          className="size-7 rounded object-contain"
                          src={boardReferenceImageHref(projectId, mediaId)}
                        />
                      )}
                      {item.alias}
                    </button>
                  </span>
                );
              })}
              {prompt.slice(
                mentions.occurrences[mentions.occurrences.length - 1].end
              )}
            </p>
          </div>
        )}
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
                onClick={() => replaceAt(item.start)}
              >
                替换此处
              </button>
              <button
                type="button"
                className="min-h-10 px-2 underline"
                onClick={() => replaceAt(item.start, true)}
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
        onClick={() => openChooser()}
      >
        在光标处添加 @引用
      </button>
    </div>
  );
}
