"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import { videoBoardHref, videoPageHref } from "@/lib/video-page";
import { readVideoPage } from "./studio-api";

export const LAST_VIDEO = "video:last-episode";
export const useVideoPage = () =>
  useQuery({
    queryKey: ["video-page"],
    queryFn: readVideoPage,
    refetchInterval: 30_000,
    retry: false,
  });

const progress = (board?: { clips: number; done: number }) =>
  !board
    ? ""
    : board.done === 0
      ? `${board.clips} 段，还没拍`
      : board.done >= board.clips
        ? `${board.clips} 段都拍好了`
        : `拍好 ${board.done}/${board.clips} 段`;
const waiting = {
  no_script: "还没写",
  no_storyboard: "还没拆分镜",
  storyboard_changed: "剧本改过了",
  ready: "可以拍了",
  updated: "分镜改过了",
  open: "",
};

/** 左边选作品和集数。单独拍的也在这里找得到。 */
export function VideoPicker({
  work,
  episode,
  projectId,
}: {
  work?: string;
  episode?: number;
  projectId?: string;
}) {
  const router = useRouter();
  const { data } = useVideoPage();
  if (!data?.works) return null;
  const current = data.works.find(({ id }) => id === work);
  const go = (id: string, order?: number) => {
    const episodes = data.works.find((item) => item.id === id)?.episodes ?? [];
    const target =
      episodes.find((item) => item.order === order) ??
      episodes.find(({ state }) => state === "open") ??
      episodes.find(({ state }) => state === "ready" || state === "updated") ??
      episodes[0];
    router.push(
      target?.board
        ? videoBoardHref(target.board.projectId)
        : videoPageHref({ work: id, episode: target?.order })
    );
  };
  const older = current?.episodes.find(({ order }) => order === episode)?.older;
  return (
    <section
      aria-label="选作品和集数"
      className="border-border bg-card space-y-3 rounded-xl border p-3"
    >
      {!!data.works.length && (
        <label className="block space-y-1 text-sm">
          <span className="text-muted-foreground text-xs max-lg:sr-only">
            作品
          </span>
          <select
            className={`${ASSET_INPUT} min-h-11`}
            value={current?.id ?? ""}
            onChange={(event) => go(event.target.value)}
          >
            {!current && <option value="">选一部作品</option>}
            {data.works.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && (
        <nav
          aria-label="集数"
          className={`flex gap-2 overflow-x-auto pb-1 lg:max-h-60 lg:flex-col lg:gap-1 lg:overflow-y-auto lg:pb-0 ${current.episodes.length === 1 ? "max-lg:hidden" : ""}`}
        >
          {current.episodes.map(({ order, state, board }) => (
            <button
              key={order}
              type="button"
              aria-current={order === episode ? "page" : undefined}
              className="aria-[current=page]:bg-primary/15 aria-[current=page]:text-primary hover:bg-accent min-h-11 shrink-0 rounded-lg px-3 py-1 text-left text-sm"
              onClick={() => go(current.id, order)}
            >
              第 {order} 集
              <span className="text-muted-foreground block text-xs">
                {waiting[state] || progress(board)}
              </span>
            </button>
          ))}
        </nav>
      )}
      {!!older?.length && (
        <details className="text-xs">
          <summary className="text-muted-foreground cursor-pointer py-1">
            按旧分镜拍过的
          </summary>
          {older.map((board) => (
            <Link
              key={board.projectId}
              className="block py-1.5 underline"
              href={videoBoardHref(board.projectId)}
            >
              拍好 {board.done}/{board.clips} 段
            </Link>
          ))}
        </details>
      )}
      {!!data.others.length && (
        <details
          className="text-sm"
          open={
            !current || data.others.some((item) => item.projectId === projectId)
          }
        >
          <summary className="text-muted-foreground cursor-pointer py-1 text-xs">
            以前单独拍的，{data.others.length} 个
          </summary>
          <div className="max-h-60 overflow-y-auto">
            {data.others.map((item) => (
              <Link
                key={item.projectId}
                aria-current={item.projectId === projectId ? "page" : undefined}
                className="hover:bg-accent aria-[current=page]:bg-primary/15 block rounded-lg px-3 py-2 break-words"
                href={videoBoardHref(item.projectId)}
              >
                {item.title}
                <span className="text-muted-foreground block text-xs">
                  {item.clips ? progress(item) : "还没加片段"}
                </span>
              </Link>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
