"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { assetRequest } from "@/components/assets/asset-api";
import { assetsHref } from "@/lib/assets/library";
import { videoBoardHref } from "@/lib/video-page";
import { LAST_VIDEO, useVideoPage, VideoPicker } from "./VideoPicker";

const remembered = () => {
  if (typeof window === "undefined") return;
  const [work, episode] = (localStorage.getItem(LAST_VIDEO) ?? "").split(":");
  return work ? { work, episode: Number(episode) || undefined } : undefined;
};

/** 视频页的入口：选一集，准备好就直接进去拍。 */
export function VideoHome({
  work,
  episode,
}: {
  work?: string;
  episode?: number;
}) {
  const router = useRouter();
  const page = useVideoPage();
  const works = page.data?.works ?? [];
  const last = remembered();
  const currentWork =
    works.find(({ id }) => id === work) ??
    (work
      ? undefined
      : (works.find(({ id }) => id === last?.work) ??
        works.find(({ episodes }) =>
          episodes.some(({ state }) => state === "open")
        ) ??
        works[0]));
  const order = episode ?? (work ? undefined : last?.episode);
  const target =
    currentWork?.episodes.find((item) => item.order === order) ??
    currentWork?.episodes.find(({ state }) => state === "open") ??
    currentWork?.episodes.find(
      ({ state }) => state === "ready" || state === "updated"
    ) ??
    currentWork?.episodes[0];
  const ready = target?.board?.projectId;
  useEffect(() => {
    if (ready) router.replace(videoBoardHref(ready));
  }, [ready, router]);
  const prepare = useMutation({
    mutationFn: () =>
      assetRequest<{ projectId: string }>("/api/video-page", {
        workspaceId: currentWork!.id,
        episode: target!.order,
      }),
    onSuccess: ({ projectId }) => router.push(videoBoardHref(projectId)),
  });
  const single = useMutation({
    mutationFn: () =>
      assetRequest<{ id: string }>("/api/video-workspaces/video-generation", {
        title: `单独片段 ${new Date().toLocaleDateString("zh-CN")}`,
      }),
    onSuccess: ({ id }) => router.push(videoBoardHref(id)),
  });
  const main = `${primary} inline-flex min-h-11 items-center`;
  const go = (href: string, label: string) => (
    <Link className={main} href={href}>
      {label}
    </Link>
  );
  const steps: Record<string, [string, ReactNode]> = target
    ? {
        no_script: [
          `第 ${target.order} 集还没写。`,
          go(`/screenplays/${currentWork!.id}`, "去写这一集"),
        ],
        no_storyboard: [
          `第 ${target.order} 集还没拆分镜。拆好以后，这里会把它变成一段段要拍的视频。`,
          go(`/storyboards#work-${currentWork!.id}`, "去拆分镜"),
        ],
        storyboard_changed: [
          `第 ${target.order} 集的剧本改过了，分镜要跟着重新拆。`,
          go(`/storyboards#work-${currentWork!.id}`, "去更新分镜"),
        ],
        ready: [
          `第 ${target.order} 集的分镜拆好了。点一下，按分镜分成一段段要拍的视频，并把做好的人物、场景和道具图放进去。不花积分。`,
          <PrepareButton key="ready" run={prepare} label="准备拍这一集" />,
        ],
        updated: [
          `第 ${target.order} 集的分镜改过了，按新分镜重新准备。以前拍的留在左边。不花积分。`,
          <PrepareButton key="updated" run={prepare} label="按新分镜准备" />,
        ],
        open: ["正在打开…", null],
      }
    : {};
  const [text, action] = target
    ? steps[target.state]
    : work && !currentWork && works.length
      ? [
          "这部作品还没有正文，写好剧本再来拍。",
          go(`/screenplays/${work}`, "去写剧本"),
        ]
      : [
          "还没有写好的剧本。有了剧本和分镜，这里会自动分成一段段要拍的视频。",
          go("/screenplays", "去写剧本"),
        ];
  const error = page.error ?? prepare.error ?? single.error;
  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 pt-6 pb-16 sm:px-6">
      <h1 className="text-2xl font-bold">视频</h1>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error.message}{" "}
          {page.error && (
            <button className="underline" onClick={() => void page.refetch()}>
              再试一次
            </button>
          )}
        </p>
      )}
      {page.isPending ? (
        <p role="status">正在读取你的作品…</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <VideoPicker work={currentWork?.id} episode={target?.order} />
          <div className="space-y-4">
            <section
              aria-label="下一步"
              className="border-border bg-card space-y-4 rounded-xl border border-dashed px-4 py-14 text-center"
            >
              <p
                role="status"
                className="text-muted-foreground mx-auto max-w-md text-sm leading-6"
              >
                {text}
              </p>
              {action}
              {target && ["ready", "updated"].includes(target.state) && (
                <p className="text-sm">
                  <Link
                    className="text-muted-foreground underline"
                    href={assetsHref({
                      work: currentWork!.id,
                      episode: target.order,
                    })}
                  >
                    先看看素材准备好没有
                  </Link>
                </p>
              )}
            </section>
            <p className="text-muted-foreground text-sm">
              只想拍一小段，不跟着剧本走？{" "}
              <button
                type="button"
                className={`${button} ml-1 min-h-10`}
                disabled={single.isPending}
                onClick={() => single.mutate()}
              >
                {single.isPending ? "正在打开…" : "单独拍一段"}
              </button>
            </p>
          </div>
        </div>
      )}
    </main>
  );
}

function PrepareButton({
  run,
  label,
}: {
  run: { isPending: boolean; isSuccess: boolean; mutate: () => void };
  label: string;
}) {
  return (
    <button
      type="button"
      className={`${primary} min-h-11`}
      disabled={run.isPending || run.isSuccess}
      onClick={() => run.mutate()}
    >
      {run.isPending || run.isSuccess ? "正在准备…" : label}
    </button>
  );
}
