"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { assetVariantScope, scopeCovers } from "@/lib/assets/authoring";
import type {
  AssetKind,
  AssetMediaSnapshot,
  AssetSnapshot,
} from "@/lib/assets/types";
import {
  assetRequest,
  assetUrl,
  mediaIsReviewed,
  selectedAssetMedia,
  textField,
} from "./asset-api";

export type EpisodeReferenceAsset = {
  id: string;
  name: string;
  kind: AssetKind;
};
type StoryboardReference = {
  scope: string;
  version: number;
  episodeId?: string;
};

function referenceStatus(asset: AssetSnapshot) {
  const base = asset.revision.variants.find(({ role }) => role === "base");
  if (!base) return "主参考未建";
  const selected = selectedAssetMedia(base);
  const scope = assetVariantScope(base);
  if (
    selected &&
    mediaIsReviewed(selected, (approved) =>
      scopeCovers(approved, { ...scope, style: approved.style })
    )
  )
    return "已审核";
  const plans = asset.plans.filter(
    (plan) => plan.variantId === base.id && plan.request.target !== "scene"
  );
  if (plans.some(({ status }) => status === "UNKNOWN")) return "结果待核对";
  if (plans.some(({ status }) => status === "RUNNING" || status === "QUEUED"))
    return "生成中";
  if (
    selected ||
    base.media.some(
      (media) => media.technicalStatus === "valid" && !media.lateCandidate
    )
  )
    return "待选图或审核";
  if (
    asset.kind === "prop" &&
    textField(asset.revision.definition.displayText).trim()
  )
    return "带字道具，待准备";
  return "待生成";
}

function characterLookSummary(asset: AssetSnapshot) {
  if (asset.kind !== "character") return "";
  const base = asset.revision.variants.find(({ role }) => role === "base");
  const looks = asset.revision.variants
    .filter(({ role, axes }) => {
      const value = (axes as Record<string, unknown>).axis;
      return role === "derived" && value === "造型";
    })
    .map(({ name }) => name)
    .filter(Boolean);
  if (!base) return "身份基准待建立";
  return looks.length
    ? `身份基准 · 已有 ${looks.length} 套造型：${looks.join("、")}`
    : "身份基准 · 尚未建立造型版本，可在素材页添加不同衣服";
}

/** 在同一页看图选定。采用即选为主图，并批准这张图的主参考用途。 */
function ReferenceCandidates({
  asset,
  disabled,
  onRedraw,
  onSaved,
}: {
  asset: AssetSnapshot;
  disabled: boolean;
  onRedraw: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const [index, setIndex] = useState(0);
  const base = asset.revision.variants.find(({ role }) => role === "base")!;
  const candidates = base.media.filter(
    (media) => media.technicalStatus === "valid" && !media.lateCandidate
  );
  const media = candidates[index] ?? candidates[0];
  const adopt = useMutation({
    mutationFn: async (picked: AssetMediaSnapshot) => {
      if (base.selectedMediaId !== picked.id)
        await assetRequest(`${assetUrl(asset.id)}/select-media`, {
          variantId: base.id,
          mediaId: picked.id,
          expectedSelectionVersion: base.selectionVersion,
        });
      await assetRequest(`${assetUrl(asset.id)}/reviews`, {
        mediaId: picked.id,
        scope: assetVariantScope(base),
        status: "approved",
        note: "作者看图后采用为主参考",
        viewed: true,
      });
    },
    onSettled: onSaved,
  });
  if (!media) return null;
  const busy = disabled || adopt.isPending;
  return (
    <article
      aria-label={`核对${asset.name}`}
      className="border-border min-w-0 space-y-2 rounded-lg border p-3 text-sm"
    >
      <p className="font-medium break-words">{asset.name}</p>
      <a href={media.contentUrl} target="_blank" rel="noreferrer">
        <img
          src={media.contentUrl}
          alt={`${asset.name}候选图，点击查看原图`}
          className="bg-secondary h-72 w-full rounded-lg object-contain"
        />
      </a>
      {candidates.length > 1 && (
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => setIndex((index + 1) % candidates.length)}
          >
            看下一张
          </Button>
          <span className="text-muted-foreground text-xs">
            {candidates.indexOf(media) + 1} / {candidates.length}
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          aria-busy={adopt.isPending || undefined}
          onClick={() => adopt.mutate(media)}
        >
          {adopt.isPending ? "正在保存…" : "采用这张"}
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={onRedraw}>
          重画一张
        </Button>
      </div>
      {adopt.error && (
        <p role="alert" className="text-destructive">
          {adopt.error.message}
        </p>
      )}
    </article>
  );
}

export function EpisodeReferenceBatch({
  projectId,
  assets,
  source,
  onSubmitting,
}: {
  projectId?: string;
  assets: EpisodeReferenceAsset[];
  source?: StoryboardReference;
  onSubmitting?: (submitting: boolean) => void;
}) {
  const client = useQueryClient();
  const ids = [...new Set(assets.map(({ id }) => id))].sort();
  const keys = useRef(new Map<string, string>());
  const refs = useQuery({
    queryKey: ["episode-reference-assets", projectId, ids],
    queryFn: () =>
      assetRequest<{ items: AssetSnapshot[] }>(
        "/api/assets/episode-references",
        { projectId, ids }
      ),
    refetchInterval: ({ state }) =>
      state.data?.items.some((asset) => referenceStatus(asset) === "生成中")
        ? 4000
        : false,
    retry: false,
  });
  const items = (refs.data?.items ?? []).map((asset) => ({
    asset,
    status: referenceStatus(asset),
  }));
  const missing = items.filter(({ status }) => status === "待生成");
  const reviewing = items.filter(({ status }) => status === "待选图或审核");
  const refresh = () =>
    Promise.all([
      refs.refetch(),
      client.invalidateQueries({ queryKey: ["assets"] }),
      client.invalidateQueries({ queryKey: ["asset"] }),
    ]);
  const queue = useMutation({
    mutationFn: async (pending: typeof missing) => {
      let queued = 0;
      const failures: string[] = [];
      for (const { asset } of pending) {
        const key = `${asset.id}:${asset.version}`;
        const operationId = keys.current.get(key) ?? crypto.randomUUID();
        keys.current.set(key, operationId);
        try {
          await assetRequest(`${assetUrl(asset.id)}/generate-main`, {
            expectedVersion: asset.version,
            operationId,
          });
          queued += 1;
          keys.current.delete(key);
        } catch (error) {
          failures.push(
            `${asset.name}：${error instanceof Error ? error.message : "提交失败"}`
          );
        }
      }
      return { queued, failures };
    },
    onMutate: () => onSubmitting?.(true),
    onSettled: async () => {
      try {
        await refresh();
      } finally {
        onSubmitting?.(false);
      }
    },
  });
  const byId = new Map(items.map(({ asset, status }) => [asset.id, status]));
  const approved = items.filter(({ status }) => status === "已审核").length;
  return (
    <section
      aria-label="已确认素材主参考"
      className="border-border space-y-3 rounded-lg border p-3"
    >
      <h2 className="font-semibold">已确认素材主参考</h2>
      {refs.isPending && <p role="status">正在读取参考图状态…</p>}
      {refs.isError && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive text-sm">
            {refs.error.message}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void refs.refetch()}
          >
            重新读取参考图
          </Button>
        </div>
      )}
      {refs.data && (
        <>
          <p role="status" className="text-sm">
            {approved} / {ids.length} 项已选图并通过用途审核
            {queue.data && ` · 本次已提交 ${queue.data.queued} 项`}
          </p>
          {!projectId && approved === ids.length && (
            <p className="text-sm">
              参考图已就绪。
              <Link href="/video-generation" className="ml-2 underline">
                去视频生成，在本集画板刷新素材
              </Link>
            </p>
          )}
          {(missing.length > 0 || queue.isPending) && (
            <Button
              size="sm"
              disabled={queue.isPending}
              aria-busy={queue.isPending || undefined}
              onClick={() => queue.mutate(missing)}
            >
              {queue.isPending && (
                <Loader2 size={16} className="animate-spin" />
              )}
              {queue.isPending
                ? "正在提交主参考…"
                : `生成缺少的 ${missing.length} 张主参考`}
            </Button>
          )}
          {missing.length > 0 && (
            <p className="text-muted-foreground text-sm">
              使用已测试的默认图像模型，每项生成一张候选图，费用按模型结算。
            </p>
          )}
          {reviewing.length > 0 && (
            <>
              <p className="text-muted-foreground text-sm">
                逐张看图，核对长相、服装和场景布局。采用后可直接用于视频；重画会按图像模型再计费一次。
              </p>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {reviewing.map((item) => (
                  <ReferenceCandidates
                    key={item.asset.id}
                    asset={item.asset}
                    disabled={queue.isPending}
                    onRedraw={() => queue.mutate([item])}
                    onSaved={refresh}
                  />
                ))}
              </div>
            </>
          )}
          {!!queue.data?.failures.length && (
            <ul
              role="alert"
              className="text-destructive list-disc pl-5 text-sm"
            >
              {queue.data.failures.map((failure, index) => (
                <li key={index}>{failure}。可重试仍缺图的项。</li>
              ))}
            </ul>
          )}
        </>
      )}
      <ul className="grid gap-1 text-sm sm:grid-cols-2">
        {assets.map(({ id, name, kind }) => {
          const item = items.find((entry) => entry.asset.id === id);
          const params = new URLSearchParams({
            assetId: id,
            kind,
          });
          if (projectId) params.set("projectId", projectId);
          if (source) {
            params.set("scope", source.scope);
            params.set("version", String(source.version));
            if (source.episodeId) params.set("episodeId", source.episodeId);
          }
          return (
            <li key={id} className="min-w-0 break-words">
              <Link
                href={
                  projectId
                    ? `/assets/project/${encodeURIComponent(projectId)}?${params}`
                    : `/assets?tab=all&assetId=${encodeURIComponent(id)}`
                }
                className="underline"
              >
                {name}
              </Link>
              {" · "}
              {byId.get(id) ??
                (refs.isPending
                  ? "读取中"
                  : refs.isError
                    ? "参考图状态待核对"
                    : "素材不可用")}
              {item?.asset.kind === "character" && (
                <p className="text-muted-foreground mt-1 text-xs">
                  {characterLookSummary(item.asset)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
