"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import { editHomeHref, editPageHref } from "@/lib/edit-page";
import {
  videoBoardHref,
  videoPageHref,
  type VideoWork,
} from "@/lib/video-page";
import { readVideoPage } from "./studio-api";

export const LAST_VIDEO = "video:last-episode";
export const useVideoPage = () =>
  useQuery({
    queryKey: ["video-page"],
    queryFn: readVideoPage,
    refetchInterval: 30_000,
    retry: false,
  });

/** 上次看的是哪部的哪一集，视频页和剪辑页共用。 */
export const lastVideo = () => {
  if (typeof window === "undefined") return;
  const [work, episode] = (localStorage.getItem(LAST_VIDEO) ?? "").split(":");
  return work ? { work, episode: Number(episode) || undefined } : undefined;
};

/** 没指定时，先回到上次那一集，再找能拍的。 */
export function pickEpisode(
  works: VideoWork[],
  asked: { work?: string; episode?: number },
  last?: { work: string; episode?: number }
) {
  const work = asked.work
    ? works.find(({ id }) => id === asked.work)
    : (works.find(({ id }) => id === last?.work) ??
      works.find(({ episodes }) =>
        episodes.some(({ state }) => state === "open")
      ) ??
      works[0]);
  const order = asked.episode ?? (asked.work ? undefined : last?.episode);
  const episode =
    work?.episodes.find((item) => item.order === order) ??
    work?.episodes.find(({ state }) => state === "open") ??
    work?.episodes.find(
      ({ state }) => state === "ready" || state === "updated"
    ) ??
    work?.episodes[0];
  return { work, episode };
}

/** 重名的作品标上第几个，才分得清。 */
const sameName = (works: VideoWork[], index: number) => {
  const before = works
    .slice(0, index)
    .filter(({ title }) => title === works[index].title).length;
  return before ? `，同名第 ${before + 1} 部` : "";
};

const progress = (board?: { clips: number; done: number }) =>
  !board
    ? ""
    : board.done === 0
      ? `${board.clips} 段，还没拍`
      : board.done >= board.clips
        ? `${board.clips} 段都拍好了`
        : `拍好 ${board.done}/${board.clips} 段`;
const cutting = (board?: { cuts: number; exported: boolean; done?: number }) =>
  board?.exported
    ? "导出过"
    : board?.cuts
      ? `放了 ${board.cuts} 段，还没导出`
      : board?.done
        ? `拍好 ${board.done} 段，还没剪`
        : "还没有片段";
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
  edit = false,
}: {
  work?: string;
  episode?: number;
  projectId?: string;
  /** 在剪辑页里用：点开去剪辑，写的是剪到哪了。 */
  edit?: boolean;
}) {
  const router = useRouter();
  const { data } = useVideoPage();
  if (!data?.works) return null;
  const current = data.works.find(({ id }) => id === work);
  const open = edit ? editPageHref : videoBoardHref;
  const say = edit ? cutting : progress;
  // 剪辑页里，自己传来剪的也要找得到。单独拍的有了片段才值得剪。
  const others = edit
    ? [
        ...data.edits,
        ...data.others.filter(({ cuts, done }) => cuts || done),
      ].map((item) => ({ ...item, now: cutting(item) }))
    : data.others.map((item) => ({
        ...item,
        now: item.clips ? progress(item) : "还没加片段",
      }));
  const go = (id: string, order?: number) => {
    const episodes = data.works.find((item) => item.id === id)?.episodes ?? [];
    const target =
      episodes.find((item) => item.order === order) ??
      episodes.find(({ state }) => state === "open") ??
      episodes.find(({ state }) => state === "ready" || state === "updated") ??
      episodes[0];
    router.push(
      target?.board
        ? open(target.board.projectId)
        : (edit ? editHomeHref : videoPageHref)({
            work: id,
            episode: target?.order,
          })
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
            {data.works.map(({ id, title }, index) => (
              <option key={id} value={id}>
                {title}
                {sameName(data.works, index)}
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
                {waiting[state] || say(board)}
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
              href={open(board.projectId)}
            >
              {edit ? cutting(board) : `拍好 ${board.done}/${board.clips} 段`}
            </Link>
          ))}
        </details>
      )}
      {!!others.length && (
        <details
          className="text-sm"
          open={!current || others.some((item) => item.projectId === projectId)}
        >
          <summary className="text-muted-foreground cursor-pointer py-1 text-xs">
            {edit ? "单独剪的" : "以前单独拍的"}，{others.length} 个
          </summary>
          <div className="max-h-60 overflow-y-auto">
            {others.map((item) => (
              <Link
                key={item.projectId}
                aria-current={item.projectId === projectId ? "page" : undefined}
                className="hover:bg-accent aria-[current=page]:bg-primary/15 block rounded-lg px-3 py-2 break-words"
                href={open(item.projectId)}
              >
                {item.title}
                <span className="text-muted-foreground block text-xs">
                  {item.now}
                </span>
              </Link>
            ))}
          </div>
        </details>
      )}
    </section>
  );
}
