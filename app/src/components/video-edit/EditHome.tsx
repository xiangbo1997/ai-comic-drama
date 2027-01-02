"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import {
  lastVideo,
  pickEpisode,
  useVideoPage,
  VideoPicker,
} from "@/components/video-board/VideoPicker";
import { editPageHref } from "@/lib/edit-page";
import { videoPageHref } from "@/lib/video-page";
import { editRequest } from "./edit-api";

/** 剪辑页的入口：选一集就直接进去剪。也能传自己的视频来剪。 */
export function EditHome({
  work,
  episode,
}: {
  work?: string;
  episode?: number;
}) {
  const router = useRouter();
  const page = useVideoPage();
  const { work: current, episode: target } = pickEpisode(
    page.data?.works ?? [],
    { work, episode },
    lastVideo()
  );
  const ready = target?.board?.projectId;
  useEffect(() => {
    if (ready) router.replace(editPageHref(ready));
  }, [ready, router]);
  const create = useMutation({
    mutationFn: () =>
      editRequest<{ id: string }>("/api/video-workspaces/video-edit", {
        title: `自己传的视频 ${new Date().toLocaleDateString("zh-CN")}`,
      }),
    onSuccess: ({ id }) => router.push(editPageHref(id, { tool: "upload" })),
  });
  const error = page.error ?? create.error;
  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 pt-6 pb-16 sm:px-6">
      <h1 className="text-2xl font-bold">剪辑</h1>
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
      {page.isPending || ready ? (
        <p role="status">正在打开…</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <VideoPicker edit work={current?.id} episode={target?.order} />
          <div className="space-y-4">
            <section
              aria-label="下一步"
              className="border-border bg-card space-y-4 rounded-xl border border-dashed px-4 py-14 text-center"
            >
              <p
                role="status"
                className="text-muted-foreground mx-auto max-w-md text-sm leading-6"
              >
                {target
                  ? `第 ${target.order} 集还没开始拍。拍好的片段会按顺序放到这里，配上字幕和音乐就能导出。`
                  : "还没有拍好的作品。有了拍好的片段，这里会按顺序接成一条片子。"}
              </p>
              <Link
                className={`${primary} inline-flex min-h-11 items-center`}
                href={videoPageHref(
                  current && { work: current.id, episode: target?.order }
                )}
              >
                去拍视频
              </Link>
            </section>
            <p className="text-muted-foreground text-sm">
              手上已经有视频？{" "}
              <button
                type="button"
                className={`${button} ml-1 min-h-10`}
                disabled={create.isPending}
                onClick={() => create.mutate()}
              >
                {create.isPending ? "正在打开…" : "传视频来剪"}
              </button>
            </p>
          </div>
        </div>
      )}
    </main>
  );
}
