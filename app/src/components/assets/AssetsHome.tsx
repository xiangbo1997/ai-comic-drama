"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AssetKind } from "@/lib/assets/types";
import { assetsHref } from "@/lib/assets/library";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { AllAssets } from "./AllAssets";
import { EpisodeAssets } from "./EpisodeAssets";

const TABS = [
  ["episode", "这一集要用的"],
  ["all", "我的全部素材"],
] as const;
const MORE = [
  [
    "/assets?tool=list",
    "清单和原文出处",
    "每样东西出自原文哪一句，怎么处理，重新找一遍",
  ],
  ["/assets?tab=all&tool=import", "导入、导出素材", "换电脑或备份时用"],
  ["/assets?tab=all&tool=sets", "素材套装", "一部戏的整套人物、场景、道具"],
  [
    "/asset-creation?from=file",
    "从分镜文件找素材",
    "没有剧本，只有分镜文件时用",
  ],
  ["/assets/import-script", "从剧本文件找素材", "上传剧本，一次建好整部的素材"],
  ["/characters", "旧角色", "以前单独建的角色、标签和表情"],
] as const;

/** 素材页：这一集要用的，和我的全部素材。 */
export function AssetsHome({
  tab,
  work,
  episode,
  kind,
  query,
  tool,
  set,
}: {
  tab: "episode" | "all";
  work?: string;
  episode?: number;
  kind?: AssetKind;
  query?: string;
  tool?: string;
  set?: string;
}) {
  const router = useRouter();
  const [more, setMore] = useState(false);
  return (
    <main className="group/assets mx-auto max-w-[96rem] space-y-4 px-4 pt-6 pb-44 sm:px-6 lg:pb-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">素材</h1>
        <button
          type="button"
          className={`${button} min-h-11`}
          aria-expanded={more}
          onClick={() => setMore((open) => !open)}
        >
          {more ? "收起更多" : "更多"}
        </button>
      </header>
      {more && (
        <nav
          aria-label="更多功能"
          className="border-border bg-card grid gap-2 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {MORE.map(([href, label, hint]) => (
            <Link
              key={href}
              href={
                href.endsWith("tool=list")
                  ? assetsHref({ work, episode, tool: "list" })
                  : href
              }
              className="hover:bg-accent rounded-lg px-3 py-2 text-sm"
              onClick={() => setMore(false)}
            >
              {label}
              <span className="text-muted-foreground block text-xs">
                {hint}
              </span>
            </Link>
          ))}
        </nav>
      )}
      <div
        role="tablist"
        aria-label="素材范围"
        className="bg-muted/50 grid w-full grid-cols-2 gap-1 rounded-xl p-1 sm:w-80"
      >
        {TABS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            className="text-muted-foreground aria-selected:bg-card aria-selected:text-foreground min-h-11 rounded-lg text-sm font-medium aria-selected:shadow-sm"
            onClick={() =>
              router.push(
                assetsHref({
                  tab: value === "all" ? "all" : undefined,
                  work,
                  episode,
                })
              )
            }
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "all" ? (
        <AllAssets
          key={`${kind}:${query}:${tool}`}
          initialKind={kind}
          initialQuery={query}
          tool={tool}
          set={set}
          work={work}
          episode={episode}
        />
      ) : (
        <EpisodeAssets work={work} episode={episode} list={tool === "list"} />
      )}
    </main>
  );
}
