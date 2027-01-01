"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { AssetCardAction } from "@/lib/assets/authoring";
import { assetsHref } from "@/lib/assets/library";
import type { AssetSnapshot } from "@/lib/assets/types";
import { assetRequest, assetUrl, fetchAssetProjects } from "./asset-api";
import { AssetDetail } from "./AssetDetail";

/** 单独看一样素材：换装、更多视角、历史版本和出图设置。 */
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
        <AssetDetail
          key={asset.data.id}
          asset={asset.data}
          projects={projects.data ?? []}
          initialProjectId=""
          creationWorkspace
          initialMediaTab
          initialAction={action}
          requestedVariantId={variantId}
          onDirty={setDirty}
          onRefresh={refresh}
        />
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
