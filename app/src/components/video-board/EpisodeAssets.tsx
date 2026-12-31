"use client";

import { VideoBoardImage } from "./VideoBoardImage";

import { useState } from "react";
import {
  Check,
  Plus,
  Search,
  Images,
  LayoutGrid,
  List,
  RefreshCw,
} from "lucide-react";
import { assetLibraryHref } from "@/lib/assets/library";
import type { AssetKind } from "@/lib/assets/types";
import type {
  EpisodeBoardSource,
  VideoBoardCard,
  VideoBoardReference,
} from "@/lib/video-board";
import { assetNameKey } from "@/lib/video-board-import-assets";
import { storyboardAssetsHref } from "@/lib/assets/saved-storyboard";
import type { VideoBoardReferenceCandidate } from "@/lib/video-board-references";
import {
  boardReferenceImageHref,
  referenceKey,
  referenceLabels,
} from "./VideoBoardPrompt";

export function episodeAssets(cards: VideoBoardCard[]) {
  const seen = new Map<string, VideoBoardReference>();
  for (const card of cards)
    for (const ref of card.references) seen.set(referenceKey(ref), ref);
  return [...seen.values()];
}

export function EpisodeAssets({
  items,
  candidates,
  projectId,
  storyboardHref,
  card,
  cards,
  onActivate,
  warnings,
  onAdd,
  onRefresh,
  refreshing,
  refreshStatus,
  usage,
}: {
  items: VideoBoardReference[];
  candidates: VideoBoardReferenceCandidate[];
  projectId: string;
  storyboardHref?: string;
  card: VideoBoardCard;
  cards: VideoBoardCard[];
  onActivate: (id: string) => void;
  warnings: EpisodeBoardSource["warnings"];
  onAdd: (item: VideoBoardReferenceCandidate) => void;
  onRefresh: () => void;
  refreshing: boolean;
  refreshStatus: string;
  usage: string;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AssetKind | "">("");
  const [grid, setGrid] = useState(false);
  const catalog = new Map(
    [...candidates, ...items].map((ref) => [referenceKey(ref), ref])
  );
  const matches = [...catalog.values()].filter(
    (ref) =>
      (!filter || ref.kind === filter) &&
      [ref.name, ref.purpose, "alias" in ref ? ref.alias : ""]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim())
  );
  const attached = new Set(card.references.map(referenceKey));
  const notes = warnings.filter(
    (w) =>
      w.cardId === card.id &&
      !card.references.some(
        (ref) =>
          ref.type === "image" &&
          ref.kind &&
          assetNameKey({ kind: ref.kind, name: ref.name }) === assetNameKey(w)
      )
  );
  return (
    <section
      aria-label="本集素材"
      className="bg-card min-w-0 space-y-3 rounded-xl border p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Images size={17} className="text-primary" />
        <h2 className="text-sm font-semibold">本集素材</h2>
        <span className="text-muted-foreground text-xs">{catalog.size} 项</span>
        <button
          type="button"
          aria-label={grid ? "切换素材列表" : "切换素材网格"}
          className="hover:bg-secondary ml-auto grid size-8 place-items-center rounded"
          onClick={() => setGrid(!grid)}
        >
          {grid ? <List size={16} /> : <LayoutGrid size={16} />}
        </button>
      </div>
      <label className="block space-y-1 text-xs">
        <span className="text-muted-foreground">关联到片段</span>
        <select
          aria-label="关联到片段"
          value={card.id}
          className="bg-background min-h-10 w-full min-w-0 rounded border p-2 text-sm"
          onChange={(event) => onActivate(event.target.value)}
        >
          {cards.map((entry, index) => (
            <option key={entry.id} value={entry.id}>
              {index + 1}. {entry.title}
            </option>
          ))}
        </select>
        <span className="text-primary block tabular-nums">{usage}</span>
      </label>
      <div className="bg-background flex items-center gap-2 rounded-md border px-2">
        <Search size={14} className="text-muted-foreground" />
        <input
          aria-label="搜索本集素材"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索名称或用途"
          className="w-full min-w-0 bg-transparent py-2.5 text-sm"
        />
      </div>
      <div className="flex flex-wrap gap-1">
        {(["", "character", "location", "prop"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === filter}
            onClick={() => setFilter(k)}
            className="text-muted-foreground aria-pressed:bg-secondary aria-pressed:text-foreground min-h-9 flex-1 rounded-md px-1 text-xs"
          >
            {k ? referenceLabels[k] : "全部"}
          </button>
        ))}
      </div>
      {matches.length === 0 && (
        <p className="text-muted-foreground text-xs leading-5">
          {catalog.size
            ? "没有匹配项，请更换关键词或分类。"
            : "请到资产库准备参考图，或在片段中上传图片。"}
        </p>
      )}
      <div className="max-h-[42vh] space-y-3 overflow-y-auto">
        {(["character", "location", "prop", "image", "voice"] as const).map(
          (kind) => {
            const members = matches.filter(
              (ref) =>
                (ref.type === "voice" ? "voice" : (ref.kind ?? "image")) ===
                kind
            );
            if (!members.length) return null;
            return (
              <section key={kind} aria-label={referenceLabels[kind] + "素材"}>
                <h3 className="text-muted-foreground mb-1 text-xs font-medium">
                  {referenceLabels[kind]} · {members.length}
                </h3>
                <div className={grid ? "grid grid-cols-2 gap-1" : "space-y-1"}>
                  {members.map((ref) => {
                    const used = attached.has(referenceKey(ref));
                    const purpose =
                      ref.type === "voice"
                        ? ref.provider || "角色音色"
                        : ref.purpose || "参考图";
                    return (
                      <button
                        key={referenceKey(ref)}
                        type="button"
                        disabled={used}
                        className={`hover:bg-secondary disabled:bg-secondary/60 relative flex min-h-11 w-full min-w-0 gap-2 rounded-lg p-1.5 text-left ${grid ? "flex-col" : "items-center"}`}
                        aria-label={
                          used
                            ? ref.name + " 已在本段"
                            : "将" + ref.name + "加入本段"
                        }
                        title={ref.name + " · " + purpose}
                        onClick={() => onAdd(ref)}
                      >
                        {ref.mediaId && (
                          <VideoBoardImage
                            key={String(refreshing)}
                            loading="lazy"
                            alt=""
                            src={boardReferenceImageHref(
                              projectId,
                              ref.mediaId
                            )}
                            className={`bg-background shrink-0 rounded object-contain ${grid ? "aspect-square w-full" : "size-11"}`}
                          />
                        )}
                        <span className="min-w-0 flex-1 text-sm break-words">
                          {ref.name}
                          <span className="text-muted-foreground block text-xs">
                            {purpose}
                          </span>
                        </span>
                        <span
                          className={
                            grid
                              ? "bg-card absolute top-1 right-1 rounded-full p-0.5"
                              : "shrink-0"
                          }
                        >
                          {used ? (
                            <Check size={15} className="text-primary" />
                          ) : (
                            <Plus size={15} />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          }
        )}
      </div>
      {!!notes.length && (
        <details
          open
          className="max-h-36 overflow-y-auto border-t pt-2 text-xs leading-5"
        >
          <summary className="cursor-pointer text-amber-600 dark:text-amber-300">
            本段导入时待核对 · {notes.length}
          </summary>
          {storyboardHref?.startsWith("/storyboards?") && (
            <a
              target="_blank"
              rel="noreferrer"
              href={storyboardAssetsHref(storyboardHref)}
              className="text-primary my-2 block underline underline-offset-4"
            >
              批量制作本集素材，完成后回来刷新素材
            </a>
          )}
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
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
        <a
          className="text-primary block py-2 underline"
          target="_blank"
          rel="noreferrer"
          href={
            filter ? assetLibraryHref(filter, { q: query.trim() }) : "/assets"
          }
        >
          {filter ? "打开" + referenceLabels[filter] + "库" : "打开资产库"}
        </a>
        <button
          type="button"
          disabled={refreshing}
          onClick={onRefresh}
          className="hover:bg-secondary flex min-h-9 items-center gap-1 rounded px-1"
        >
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
          {refreshing ? "正在刷新素材…" : "刷新素材"}
        </button>
      </div>
      {refreshStatus && (
        <p role="status" className="text-xs">
          {refreshStatus}
        </p>
      )}
    </section>
  );
}
