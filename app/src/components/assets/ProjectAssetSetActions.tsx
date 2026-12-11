"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AssetSet } from "@/lib/assets/sets";
import { storyboardRevisionHref } from "@/lib/video-storyboard";
import { ASSET_INPUT, assetRequest } from "./asset-api";

export function ProjectAssetSetActions({
  projectId,
  storyboard,
  secondary = false,
}: {
  projectId: string;
  secondary?: boolean;
  storyboard?: { scope: string; version?: number; episodeId?: string };
}) {
  const client = useQueryClient();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [operationId, setOperationId] = useState("");
  const [saved, setSaved] = useState<AssetSet>();
  const submit = useMutation({
    mutationFn: () =>
      assetRequest<AssetSet>(
        `/api/projects/${encodeURIComponent(projectId)}/asset-sets`,
        { name: name.trim(), operationId }
      ),
    onSuccess: (set) => {
      setSaved(set);
      setOpen(false);
      void client.invalidateQueries({ queryKey: ["asset-sets"] });
    },
  });
  const videoParams = new URLSearchParams();
  if (saved) videoParams.set("assetSet", saved.id);
  if (storyboard) {
    videoParams.set("scope", storyboard.scope);
    if (storyboard.version)
      videoParams.set("version", String(storyboard.version));
    if (storyboard.episodeId)
      videoParams.set("episodeId", storyboard.episodeId);
  }
  const episodeSource =
    storyboard?.version && storyboard.episodeId
      ? {
          scope: storyboard.scope,
          version: storyboard.version,
          episodeId: storyboard.episodeId,
        }
      : undefined;
  const createDraft = useMutation({
    mutationFn: async () => {
      const href = episodeSource && storyboardRevisionHref(episodeSource);
      if (!href || !episodeSource)
        throw new Error("请先选择已保存的分镜剧集。");
      const { search } = new URL(href, window.location.origin);
      return assetRequest<{ id: string }>(`/api/timed-storyboard${search}`, {
        action: "handoff",
        expectedVersion: episodeSource.version,
        episodeId: episodeSource.episodeId,
        confirmed: true,
      });
    },
    onSuccess: ({ id }) => {
      router.push(`/editor/${encodeURIComponent(id)}?${videoParams}`);
    },
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          variant={secondary ? "outline" : "default"}
          size={secondary ? "sm" : "default"}
          onClick={() => {
            setName("");
            setOperationId(crypto.randomUUID());
            submit.reset();
            setOpen(true);
          }}
        >
          整套入库
        </Button>
        {saved && (
          <>
            <Button asChild variant="outline">
              <Link href={`/assets?set=${encodeURIComponent(saved.id)}`}>
                查看已入库套装
              </Link>
            </Button>
            {episodeSource ? (
              <Button
                variant="outline"
                disabled={createDraft.isPending}
                aria-busy={createDraft.isPending || undefined}
                onClick={() => createDraft.mutate()}
              >
                {createDraft.isPending && (
                  <Loader2 size={16} className="animate-spin" />
                )}
                {createDraft.isPending
                  ? "正在打开本集制作草稿…"
                  : "带此套装去本集视频创作"}
              </Button>
            ) : (
              <Button asChild variant="outline">
                <Link
                  href={`/editor/${encodeURIComponent(projectId)}?${videoParams}`}
                >
                  带此套装去视频创作
                </Link>
              </Button>
            )}
          </>
        )}
      </div>
      {saved && (
        <p className="text-sm" role="status">
          「{saved.name}」已保存到总资产库，共 {saved.members.length} 项。
        </p>
      )}
      {createDraft.error && (
        <p role="alert" className="text-destructive text-sm">
          {createDraft.error.message}{" "}
          {episodeSource && (
            <Link
              className="underline"
              href={
                storyboardRevisionHref(episodeSource, true) ?? "/storyboards"
              }
            >
              前往本集分镜核对
            </Link>
          )}
        </p>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!submit.isPending) setOpen(next);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>整套存入总资产库</DialogTitle>
            <DialogDescription>
              保存当前剧的角色、角色音色、场景、道具和参考图，供项目复用。
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim() && !submit.isPending) submit.mutate();
            }}
          >
            <label className="block space-y-1 text-sm">
              <span>套装名称</span>
              <input
                className={ASSET_INPUT}
                value={name}
                maxLength={120}
                required
                disabled={submit.isPending}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            {submit.error && (
              <p role="alert" className="text-destructive text-sm">
                {submit.error.message}
              </p>
            )}
            <Button type="submit" disabled={!name.trim() || submit.isPending}>
              {submit.isPending && (
                <Loader2 size={16} className="animate-spin" />
              )}
              {submit.isPending ? "正在保存资产套装…" : "保存资产套装"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
