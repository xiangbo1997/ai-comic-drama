"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { StoryboardWork } from "@/services/storyboard/works";
import { storyboardRequest } from "./storyboard-request";

type Item = {
  key: string;
  title: string;
  note: string;
  current: boolean;
  href?: string;
  open?: () => void;
};
const row =
  "block w-full rounded-lg px-3 py-2 text-left text-sm break-words hover:bg-accent disabled:opacity-60";

/**
 * 左边的集和场。绑定剧本的分镜每集各存一份，所以其他集从作品进度里取；
 * 上传的分镜所有集在一份里，直接切换。
 */
export function StoryboardEpisodes({
  workspaceId,
  order,
  local,
  scenes,
  leave,
  onSelect,
  onScene,
}: {
  workspaceId?: string;
  order?: number;
  local: Array<{ id: string; title: string; note: string; current: boolean }>;
  scenes: Array<{ id: string; title: string }>;
  /** 有没保存的内容时先问一句，返回 false 就留在这页。 */
  leave: () => boolean;
  onSelect: (id: string) => void;
  onScene: (id: string) => void;
}) {
  const router = useRouter();
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  const list = useQuery({
    queryKey: ["timed-storyboard", "works"],
    queryFn: () =>
      storyboardRequest<{ works: StoryboardWork[] }>(
        "/api/timed-storyboard?works=1"
      ),
    enabled: !!workspaceId,
    retry: false,
  });
  const work = list.data?.works?.find(({ id }) => id === workspaceId);
  const items: Item[] = work
    ? work.episodes.map((episode) => ({
        key: episode.unitKey,
        title: `第 ${episode.order} 集`,
        note: {
          done: `${episode.board?.shots} 镜`,
          changed: "剧本改过了",
          working: "正在拆",
          ready: "还没做",
          unchecked: "剧本没检查",
          no_script: "剧本没写",
        }[episode.state],
        current: episode.order === order,
        ...(episode.state === "done" && { href: episode.board!.href }),
        ...(episode.revisionId &&
          !episode.blocked &&
          episode.state !== "done" && {
            open: () => {
              if (!leave()) return;
              setOpening(episode.unitKey);
              setError("");
              void storyboardRequest<{ href: string }>(
                "/api/timed-storyboard",
                {
                  action: "prepare-screenplay",
                  workspaceId,
                  unitKey: episode.unitKey,
                  revisionId: episode.revisionId,
                }
              )
                .then(({ href }) => router.push(href))
                .catch((cause: unknown) =>
                  setError(cause instanceof Error ? cause.message : "没有打开")
                )
                .finally(() => setOpening(""));
            },
          }),
      }))
    : local.map(({ id, ...item }) => ({
        ...item,
        key: id,
        open: () => onSelect(id),
      }));
  return (
    <div className="space-y-4">
      <ul className="max-h-[40dvh] space-y-1 overflow-y-auto">
        {items.map((item) => {
          const content = (
            <>
              {item.title}
              <span className="text-muted-foreground block text-xs">
                {opening === item.key ? "正在打开…" : item.note}
              </span>
            </>
          );
          const style = `${row} ${item.current ? "bg-primary/10 text-primary font-medium" : ""}`;
          return (
            <li key={item.key}>
              {item.href && !item.current ? (
                <Link
                  className={style}
                  href={item.href}
                  onClick={(event) => {
                    if (!leave()) event.preventDefault();
                  }}
                >
                  {content}
                </Link>
              ) : (
                <button
                  type="button"
                  className={style}
                  aria-pressed={item.current}
                  disabled={
                    !!opening || (!item.open && !item.href && !item.current)
                  }
                  onClick={item.current && work ? undefined : item.open}
                >
                  {content}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
      {scenes.length > 1 && (
        <div className="border-border border-t pt-3">
          <p className="text-muted-foreground px-3 pb-1 text-xs">
            这一集的场次
          </p>
          <ul className="max-h-[35dvh] space-y-1 overflow-y-auto">
            {scenes.map(({ id, title }) => (
              <li key={id}>
                <button
                  type="button"
                  className={row}
                  onClick={() => onScene(id)}
                >
                  {title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
