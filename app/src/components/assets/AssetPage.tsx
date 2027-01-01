"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { AssetCardAction } from "@/lib/assets/authoring";
import { ASSET_KIND_NAMES, assetsHref } from "@/lib/assets/library";
import {
  approvedImage,
  baseVariant,
  candidateImages,
} from "@/lib/assets/episode-progress";
import type { AssetSnapshot } from "@/lib/assets/types";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import {
  assetRequest,
  assetUrl,
  fetchAssetProjects,
  textField,
} from "./asset-api";
import { AssetCard } from "./AssetCard";
import { AssetDetail } from "./AssetDetail";
import { AssetLooks } from "./AssetLooks";

/** 单独看一样素材：主图、换装、以前的样子和更多设置。 */
export function AssetPage({
  id,
  tab,
  work,
  episode,
  variantId,
  action,
}: {
  id: string;
  tab?: "all";
  work?: string;
  episode?: number;
  variantId?: string;
  action?: AssetCardAction;
}) {
  const client = useQueryClient();
  const [dirty, setDirty] = useState(false);
  const [more, setMore] = useState(
    action === "generate" || action === "layout"
  );
  const asset = useQuery({
    queryKey: ["asset", id],
    queryFn: () => assetRequest<AssetSnapshot>(assetUrl(id)),
    refetchInterval: 5000,
    retry: false,
  });
  const projects = useQuery({
    queryKey: ["asset-projects"],
    queryFn: fetchAssetProjects,
    retry: false,
  });
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const refresh = useCallback(async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["asset", id] }),
      client.invalidateQueries({ queryKey: ["assets"] }),
      client.invalidateQueries({ queryKey: ["episode-make"] }),
    ]);
  }, [client, id]);
  return (
    <main className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6">
      <Link
        href={assetsHref({ tab, work, episode })}
        className="text-muted-foreground hover:text-foreground inline-flex min-h-9 items-center gap-1 text-sm"
        onClick={(event) => {
          if (dirty && !window.confirm("有修改还没保存，确定离开吗？"))
            event.preventDefault();
        }}
      >
        <ArrowLeft size={15} aria-hidden />
        {tab === "all" || !work ? "全部素材" : `回到第 ${episode ?? 1} 集`}
      </Link>
      {asset.data ? (
        <>
          <h1 className="text-2xl font-bold break-words">{asset.data.name}</h1>
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
            <AssetCard
              kind={asset.data.kind}
              name={asset.data.name}
              why={ASSET_KIND_NAMES[asset.data.kind] + "主图，拍视频时按它来"}
              asset={asset.data}
              onChanged={refresh}
            />
            <AssetLooks asset={asset.data} onChanged={refresh} />
          </div>
          <OldLooks asset={asset.data} onChanged={refresh} />
          <details
            className="border-border rounded-xl border p-4"
            open={more}
            onToggle={(event) => setMore(event.currentTarget.open)}
          >
            <summary className="cursor-pointer font-medium">
              更多设置
              <span className="text-muted-foreground ml-2 text-sm font-normal">
                选模型、一次多出几张、出图记录、画幅和细节
              </span>
            </summary>
            {more && (
              <div className="mt-4">
                <AssetDetail
                  key={asset.data.id}
                  asset={asset.data}
                  projects={projects.data ?? []}
                  initialProjectId=""
                  creationWorkspace
                  settingsOnly
                  initialMediaTab={action !== "layout"}
                  initialAction={action === "layout" ? action : "generate"}
                  requestedVariantId={variantId}
                  onDirty={setDirty}
                  onRefresh={refresh}
                />
              </div>
            )}
          </details>
        </>
      ) : asset.error ? (
        <p role="alert" className="text-destructive">
          {asset.error.message}{" "}
          <button className="underline" onClick={() => void asset.refetch()}>
            再试一次
          </button>
        </p>
      ) : (
        <p role="status">正在读取…</p>
      )}
    </main>
  );
}

/** 改样子之前的几版，连同那时的图，可以用回去。 */
function OldLooks({
  asset,
  onChanged,
}: {
  asset: AssetSnapshot;
  onChanged: () => Promise<void>;
}) {
  const restore = useMutation({
    mutationFn: (revisionId: string) =>
      assetRequest("/api/assets/episode-make", {
        action: "restore",
        assetId: asset.id,
        revisionId,
        expectedVersion: asset.version,
      }),
    onSettled: onChanged,
  });
  const old = asset.revisions.filter(
    ({ id }) => id !== asset.currentRevisionId
  );
  if (!old.length) return null;
  return (
    <details className="border-border rounded-xl border p-4">
      <summary className="cursor-pointer font-medium">
        以前的样子，{old.length} 版
      </summary>
      {restore.error && (
        <p role="alert" className="text-destructive mt-3 text-sm">
          {restore.error.message}
        </p>
      )}
      <ul className="divide-border mt-3 divide-y">
        {old.map((revision) => {
          const then = { ...asset, revision };
          const image =
            approvedImage(then) ??
            candidateImages(then)[0] ??
            baseVariant(then)?.media[0];
          return (
            <li key={revision.id} className="flex items-start gap-3 py-3">
              {image && (
                <a href={image.contentUrl} target="_blank" rel="noreferrer">
                  <img
                    src={image.contentUrl}
                    alt={`${asset.name}以前的图`}
                    className="bg-secondary size-20 rounded-lg object-contain"
                  />
                </a>
              )}
              <div className="min-w-0 flex-1 text-sm">
                <p className="line-clamp-3 break-words">
                  {textField(revision.definition.description)}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {new Date(revision.createdAt).toLocaleString("zh-CN")}
                  {image ? "" : "，没有图"}
                </p>
              </div>
              <button
                type="button"
                className={`${button} min-h-10`}
                disabled={restore.isPending}
                onClick={() => restore.mutate(revision.id)}
              >
                用回这一版
              </button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
