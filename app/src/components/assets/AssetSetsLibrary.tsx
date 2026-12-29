"use client";

import { ChooseEpisode } from "./EpisodeListPanel";
import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ASSET_LIBRARIES, assetLibraryHref } from "@/lib/assets/library";
import { assetSetVoice, type AssetSet } from "@/lib/assets/sets";
import {
  ASSET_INPUT,
  ASSET_LABEL,
  ASSET_PANEL,
  assetRequest,
} from "./asset-api";

export function AssetSetsLibrary({ initialSet = "" }: { initialSet?: string }) {
  const [selected, setSelected] = useState(initialSet);
  const [search, setSearch] = useState("");
  const sets = useQuery({
    queryKey: ["asset-sets"],
    queryFn: () =>
      assetRequest<Pick<AssetSet, "id" | "name" | "projectTitle">[]>(
        "/api/assets/sets"
      ),
  });
  const detail = useQuery({
    queryKey: ["asset-sets", selected],
    queryFn: () =>
      assetRequest<AssetSet>(
        `/api/assets/sets?id=${encodeURIComponent(selected)}`
      ),
    enabled: !!selected,
    retry: false,
  });
  const term = search.normalize("NFKC").trim().toLowerCase();
  const matches = sets.data?.filter(({ name, projectTitle }) =>
    `${name}\n${projectTitle}`.normalize("NFKC").toLowerCase().includes(term)
  );

  return (
    <div className="container mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">资产库</h1>
        <Button asChild variant="outline">
          <Link href="/asset-creation">资产制作</Link>
        </Button>
      </header>
      <ChooseEpisode />
      <nav aria-label="单项资产子库" className="flex flex-wrap gap-2">
        {ASSET_LIBRARIES.map(({ kind, label }) => (
          <Button key={kind} asChild variant="outline">
            <Link href={assetLibraryHref(kind)}>{label}</Link>
          </Button>
        ))}
      </nav>
      <div className="grid gap-4 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,2.5fr)]">
        <section className={`${ASSET_PANEL} min-w-0 space-y-3`}>
          <h2 className="text-lg font-semibold">资产套装</h2>
          {!!sets.data?.length && (
            <label className="block space-y-1 text-sm">
              <span>搜索套装或剧名</span>
              <input
                type="search"
                className={ASSET_INPUT}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
          )}
          {sets.isPending && <p role="status">正在读取套装…</p>}
          {sets.error && (
            <div className="space-y-2">
              <p role="alert" className="text-destructive text-sm">
                {sets.error.message}
              </p>
              <Button variant="outline" onClick={() => void sets.refetch()}>
                重新读取套装
              </Button>
            </div>
          )}
          {sets.data?.length === 0 && (
            <p className="text-muted-foreground text-sm">暂无资产套装。</p>
          )}
          {term && matches?.length === 0 && (
            <p className="text-muted-foreground text-sm">没有匹配的套装。</p>
          )}
          <ul className="space-y-2">
            {matches?.map(({ id, name, projectTitle }) => (
              <li key={id}>
                <Button
                  type="button"
                  variant={selected === id ? "secondary" : "outline"}
                  aria-pressed={selected === id}
                  className="h-auto min-h-11 w-full flex-col items-start gap-0.5 py-2 text-left whitespace-normal"
                  onClick={() => setSelected(id)}
                >
                  <span className="w-full break-words">{name}</span>
                  <span className="text-muted-foreground w-full text-xs break-words">
                    {projectTitle}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
        {selected && (
          <section className={`${ASSET_PANEL} min-w-0 space-y-4`}>
            {detail.isPending && <p role="status">正在读取套装资产…</p>}
            {detail.error && (
              <div className="space-y-2">
                <p role="alert" className="text-destructive">
                  {detail.error.message}
                </p>
                <Button variant="outline" onClick={() => void detail.refetch()}>
                  重新读取套装资产
                </Button>
              </div>
            )}
            {detail.data && (
              <>
                <div>
                  <h2 className="text-lg font-semibold break-words">
                    {detail.data.name}
                  </h2>
                  <p className="text-muted-foreground text-sm break-words">
                    {detail.data.projectTitle} · {detail.data.members.length} 项
                  </p>
                </div>
                <Button asChild variant="outline">
                  <a
                    href={`/api/assets/file?set=${encodeURIComponent(detail.data.id)}`}
                    download
                  >
                    下载资产套装
                  </a>
                </Button>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {detail.data.members.map((member) => {
                    const voice = assetSetVoice(member);
                    return (
                      <li
                        key={member.assetId}
                        className="border-border min-w-0 overflow-hidden rounded-lg border"
                      >
                        {member.images[0] ? (
                          <img
                            loading="lazy"
                            className="bg-muted aspect-[4/3] w-full object-contain"
                            src={`/api/asset-media/${encodeURIComponent(member.images[0].mediaId)}/content`}
                            alt={member.name}
                          />
                        ) : (
                          <div className="bg-muted text-muted-foreground grid aspect-[4/3] place-items-center px-2 text-center text-xs">
                            暂无参考图
                          </div>
                        )}
                        <div className="space-y-1 p-2 text-sm break-words">
                          <p>
                            {ASSET_LABEL[member.kind]} · {member.name}
                          </p>
                          {voice && (
                            <p className="text-muted-foreground text-xs">
                              音色 · {voice.name}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
