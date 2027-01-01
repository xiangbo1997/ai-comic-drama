"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { itemState } from "@/lib/assets/episode-progress";
import { ASSET_KIND_NAMES, assetsHref } from "@/lib/assets/library";
import type { AssetKind, AssetSnapshot } from "@/lib/assets/types";
import { ASSET_INPUT, assetRequest } from "./asset-api";
import { AssetCard } from "./AssetCard";
import { AssetFileActions } from "./AssetFileActions";
import { AssetSetsLibrary } from "./AssetSetsLibrary";
import { LegacyCharacters } from "./LibraryCharacterCreation";
import { NewAssetForm } from "./NewAssetForm";

const PAGE_SIZE = 18;

/** 我的全部素材：按类型、作品、名字找。 */
export function AllAssets({
  initialKind,
  initialQuery = "",
  tool,
  set,
  work,
  episode,
}: {
  initialKind?: AssetKind;
  initialQuery?: string;
  tool?: string;
  set?: string;
  work?: string;
  episode?: number;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const [kind, setKind] = useState(initialKind);
  const [term, setTerm] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [workspaceId, setWorkspaceId] = useState("");
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const works = useQuery({
    queryKey: ["asset-episodes"],
    queryFn: () =>
      assetRequest<{ workspaceId: string; episode: number; title: string }[]>(
        "/api/assets/episode-list"
      ),
    retry: false,
  });
  const list = useQuery({
    queryKey: ["assets", "all", kind, workspaceId, query, page],
    queryFn: () =>
      assetRequest<{ items: AssetSnapshot[]; total: number }>(
        `/api/assets?${new URLSearchParams({
          page: String(page),
          pageSize: String(PAGE_SIZE),
          ...(kind && { kind }),
          ...(workspaceId && { workspaceId }),
          ...(query && { q: query }),
        })}`
      ),
    refetchInterval: ({ state }) =>
      state.data?.items.some((asset) => itemState(asset) === "drawing")
        ? 4000
        : false,
    retry: false,
  });
  const open = (asset: AssetSnapshot) =>
    assetsHref({ tab: "all", work, episode, assetId: asset.id });
  const titles = new Map(
    works.data?.map(({ workspaceId, title }) => [workspaceId, title])
  );
  const pages = Math.max(1, Math.ceil((list.data?.total ?? 0) / PAGE_SIZE));
  const filtered = !!(kind || workspaceId || query);
  return (
    <div className="space-y-5">
      {tool === "import" && (
        <section
          aria-label="导入、导出素材"
          className="border-border bg-card rounded-xl border p-4"
        >
          <h2 className="mb-3 font-medium">导入、导出素材</h2>
          <AssetFileActions disabled={false} />
        </section>
      )}
      {tool === "sets" && <AssetSetsLibrary initialSet={set} />}
      <div className="flex flex-wrap items-end gap-3">
        <nav aria-label="类型" className="flex gap-1">
          {([undefined, "character", "location", "prop"] as const).map(
            (value) => (
              <button
                key={value ?? "all"}
                type="button"
                aria-pressed={kind === value}
                className="aria-pressed:bg-primary/15 aria-pressed:text-primary hover:bg-accent min-h-11 rounded-lg px-4 text-sm"
                onClick={() => {
                  setKind(value);
                  setPage(1);
                }}
              >
                {value ? ASSET_KIND_NAMES[value] : "全部"}
              </button>
            )
          )}
        </nav>
        {!!titles.size && (
          <select
            aria-label="作品"
            className={`${ASSET_INPUT} min-h-11 w-full sm:w-56`}
            value={workspaceId}
            onChange={(event) => {
              setWorkspaceId(event.target.value);
              setPage(1);
            }}
          >
            <option value="">所有作品</option>
            {[...titles].map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        )}
        <form
          role="search"
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(term.trim());
            setPage(1);
          }}
        >
          <input
            type="search"
            aria-label="找素材"
            placeholder="找名字"
            className={`${ASSET_INPUT} min-h-11`}
            value={term}
            maxLength={120}
            onChange={(event) => {
              setTerm(event.target.value);
              if (!event.target.value) setQuery("");
            }}
          />
          <button
            type="submit"
            aria-label="找"
            className={`${button} min-h-11`}
          >
            <Search size={16} />
          </button>
        </form>
        <button
          type="button"
          className={`${primary} min-h-11`}
          onClick={() => setCreating(true)}
        >
          新建素材
        </button>
      </div>
      {list.isPending ? (
        <p role="status" className="text-muted-foreground py-10 text-center">
          正在读取素材…
        </p>
      ) : list.error ? (
        <p role="alert" className="text-destructive">
          {list.error.message}{" "}
          <button className="underline" onClick={() => void list.refetch()}>
            再试一次
          </button>
        </p>
      ) : !list.data.items.length ? (
        <p className="border-border text-muted-foreground rounded-xl border border-dashed px-4 py-14 text-center text-sm">
          {filtered
            ? "没找到，换个名字或类型试试。"
            : "还没有素材。去“这一集要用的”，会按剧本自动列出来。"}
        </p>
      ) : (
        <>
          <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {list.data.items.map((asset) => (
              <AssetCard
                key={asset.id}
                kind={asset.kind}
                name={asset.name}
                why={`${ASSET_KIND_NAMES[asset.kind]}${titles.get(String(asset.revision.source.workspaceId)) ? `，《${titles.get(String(asset.revision.source.workspaceId))}》` : ""}`}
                asset={asset}
                href={open(asset)}
                onChanged={() =>
                  client.invalidateQueries({ queryKey: ["assets"] })
                }
              />
            ))}
          </div>
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3 text-sm">
              <button
                type="button"
                className={`${button} min-h-11`}
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </button>
              第 {page} 页，共 {pages} 页
              <button
                type="button"
                className={`${button} min-h-11`}
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
      {(!kind || kind === "character") && !workspaceId && (
        <LegacyCharacters
          key={query}
          search={query}
          onPrepared={(asset) => router.push(open(asset))}
        />
      )}
      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>新建素材</DialogTitle>
            <DialogDescription>
              先写样子，不花积分。出图在下一步。
            </DialogDescription>
          </DialogHeader>
          <NewAssetForm
            kind={kind}
            onSaved={async ({ asset }) => {
              setCreating(false);
              if (asset) router.push(open(asset));
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
