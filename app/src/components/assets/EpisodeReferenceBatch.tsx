"use client";

import Link from "next/link";
import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { assetVariantScope, scopeCovers } from "@/lib/assets/authoring";
import type { AssetKind, AssetSnapshot } from "@/lib/assets/types";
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
    : "身份基准 · 尚未建立造型版本，可在资产页添加不同衣服";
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
        await Promise.all([
          refs.refetch(),
          client.invalidateQueries({ queryKey: ["assets"] }),
          client.invalidateQueries({ queryKey: ["asset"] }),
        ]);
      } finally {
        onSubmitting?.(false);
      }
    },
  });
  const byId = new Map(items.map(({ asset, status }) => [asset.id, status]));
  const approved = items.filter(({ status }) => status === "已审核").length;
  return (
    <section
      aria-label="已确认资产主参考"
      className="border-border space-y-3 rounded-lg border p-3"
    >
      <h2 className="font-semibold">已确认资产主参考</h2>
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
          <Button
            size="sm"
            disabled={queue.isPending || !missing.length}
            aria-busy={queue.isPending || undefined}
            onClick={() => queue.mutate(missing)}
          >
            {queue.isPending && <Loader2 size={16} className="animate-spin" />}
            {queue.isPending
              ? "正在提交缺少的主参考…"
              : `生成缺少的 ${missing.length} 张主参考`}
          </Button>
          {missing.length > 0 && (
            <p className="text-muted-foreground text-sm">
              使用已测试的默认图像模型，每项生成一张候选图，费用按模型结算。
            </p>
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
                    : `/asset-creation?${params}`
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
                    : "资产不可用")}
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
