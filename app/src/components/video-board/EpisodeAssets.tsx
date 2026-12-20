"use client";

import { useState } from "react";
import { Check, Plus, Search, Images } from "lucide-react";
import { assetLibraryHref } from "@/lib/assets/library";
import type {
  EpisodeBoardSource,
  VideoBoardCard,
  VideoBoardReference,
} from "@/lib/video-board";
import { boardReferenceImageHref } from "./VideoBoardPrompt";
const labels = {
  character: "角色",
  location: "场景",
  prop: "道具",
  image: "图片",
  voice: "音色",
};

export function episodeAssets(cards: VideoBoardCard[]) {
  const seen = new Set<string>();
  return cards
    .flatMap((c) => c.references)
    .filter((ref) => {
      const id = JSON.stringify([
        ref.mediaId,
        ref.contentHash,
        ref.assetId,
        ref.voiceId,
        ref.provider,
        ref.imageLayout,
        ref.purpose,
      ]);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

export function EpisodeAssets({
  items,
  projectId,
  card,
  source,
  onAdd,
}: {
  items: VideoBoardReference[];
  projectId: string;
  card: VideoBoardCard;
  source?: EpisodeBoardSource;
  onAdd: (item: VideoBoardReference) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const matches = items.filter(
    (ref) =>
      (!filter || ref.kind === filter) &&
      [ref.name, ref.purpose, ref.alias]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim())
  );
  const notes = source?.warnings.filter((w) => w.cardId === card.id) ?? [];
  return (
    <section
      aria-label="本集素材"
      className="bg-card min-w-0 space-y-3 rounded-xl border p-3"
    >
      <div className="flex items-center gap-2">
        <Images size={17} className="text-primary" />
        <h2 className="text-sm font-semibold">本集素材</h2>
        <span className="text-muted-foreground ml-auto text-xs">
          {items.length} 项
        </span>
      </div>
      <div className="bg-background flex items-center gap-2 rounded-md px-2">
        <Search size={14} className="text-muted-foreground" />
        <input
          aria-label="搜索本集素材"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索本集素材"
          className="w-full min-w-0 bg-transparent py-2.5 text-sm"
        />
      </div>
      <div className="flex flex-wrap gap-1">
        {(["", "character", "location", "prop"] as const).map((k) => (
          <button
            key={k}
            aria-pressed={k === filter}
            onClick={() => setFilter(k)}
            className="text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground min-h-9 rounded-md px-2 text-xs"
          >
            {k ? labels[k] : "全部"}
          </button>
        ))}
      </div>
      {matches.length === 0 && (
        <p className="text-muted-foreground text-xs leading-5">
          {items.length
            ? "没有匹配项，请更换关键词或分类。"
            : "在片段中上传参考图，其他片段也可以复用。"}
        </p>
      )}
      <div className="max-h-[46vh] space-y-1 overflow-y-auto">
        {matches.map((ref) => {
          const used = card.references.some((r) =>
            ref.type === "image"
              ? r.mediaId === ref.mediaId && r.purpose === ref.purpose
              : r.voiceId === ref.voiceId && r.assetId === ref.assetId
          );
          return (
            <button
              key={ref.id}
              type="button"
              disabled={used}
              className="hover:bg-secondary disabled:bg-secondary/40 flex w-full items-center gap-2 rounded-lg p-1.5 text-left"
              aria-label={
                used ? ref.name + " 已在本段" : "将" + ref.name + "加入本段"
              }
              onClick={() => onAdd(ref)}
            >
              {ref.mediaId && (
                <img
                  loading="lazy"
                  alt=""
                  src={boardReferenceImageHref(projectId, ref.mediaId)}
                  className="bg-background size-11 shrink-0 rounded object-contain"
                />
              )}
              <span className="min-w-0 flex-1 text-sm break-words">
                {ref.name}
                <span className="text-muted-foreground block text-xs">
                  {
                    labels[
                      ref.type === "voice" ? "voice" : (ref.kind ?? "image")
                    ]
                  }{" "}
                  · {ref.purpose || "参考图"}
                </span>
              </span>
              {used ? (
                <Check size={15} className="text-primary" />
              ) : (
                <Plus size={15} />
              )}
            </button>
          );
        })}
      </div>
      {!!notes.length && (
        <details open className="border-t pt-2 text-xs leading-5">
          <summary className="cursor-pointer text-amber-600 dark:text-amber-300">
            本段导入时待核对 · {notes.length}
          </summary>
          {notes.map((note, i) => (
            <a
              key={i}
              target="_blank"
              rel="noreferrer"
              href={assetLibraryHref(note.kind, { q: note.name })}
              className="my-2 block break-words underline underline-offset-4"
            >
              {note.name} · {note.message}
            </a>
          ))}
        </details>
      )}
      <a
        className="text-primary block py-1 text-xs underline"
        target="_blank"
        rel="noreferrer"
        href="/assets"
      >
        打开资产库
      </a>
    </section>
  );
}
