"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { downloadHref } from "@/components/video-edit/FinishedFilm";
import type { EpisodeRow } from "@/lib/creation-conversation";
import { stopSpending } from "@/lib/goal-approval";
import { filmRangeMessage, stepMessage } from "@/lib/episode-steps";

const SHOWN = 6;
const button =
  "inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-3 text-sm disabled:opacity-60";
const field =
  "min-h-11 rounded-lg border border-zinc-700 bg-[#181c23] px-2 text-sm text-zinc-100";

const reviewText: Record<NonNullable<EpisodeRow["scriptReview"]>, string> = {
  issues: "正文已审核，意见待处理",
  pictures: "正文画面待复核",
  checking_pictures: "正在复核正文画面",
  checking: "正在审核正文",
  editing: "正在更新正文",
  stale: "正文或上游已更新，待重新核对",
  incomplete: "正文审核尚未完成",
  unknown: "上次调用结果待核对",
  unchecked: "正文已保存，待审核",
};

function state({ stage, written, missing, film, scriptReview }: EpisodeRow) {
  switch (stage) {
    case "script":
      return scriptReview
        ? reviewText[scriptReview]
        : written
          ? "正文已保存"
          : "还没写剧本";
    case "storyboard":
      return "剧本好了，还没拆分镜";
    case "listing":
      return "分镜好了，正在整理要画哪些";
    case "list_failed":
      return "分镜好了，素材清单要重新整理";
    case "images":
      return missing
        ? `分镜好了，还缺 ${missing} 张参考图`
        : "分镜好了，还缺参考图";
    case "ready":
      return "参考图齐了，可以开拍";
    case "shooting":
      return "正在拍";
    case "done":
      return film?.changed ? "成片好了，之后又改过剪辑" : "成片好了";
  }
}
const open = {
  script: "看剧本",
  storyboard: "拆分镜",
  listing: "看分镜",
  list_failed: "看分镜",
  images: "看分镜",
  ready: "看分镜",
  shooting: "看片段",
  done: "看成片",
};

const label = ({ stage, written, scriptReview }: EpisodeRow) => {
  if (stage !== "script" || !written) return open[stage];
  if (scriptReview === "issues" || scriptReview === "pictures")
    return "查看审核意见";
  if (scriptReview === "unchecked") return "去检查";
  return "查看本集";
};

/** 多集作品每一集做到哪，以及一集一集做、连着做几集（文档 F0.12）。 */
export function EpisodeList({
  episodes,
  directing,
  openChat,
  busy,
  disabled,
  say,
}: {
  episodes: EpisodeRow[];
  directing?: number;
  openChat: () => void;
  /** 已经交代了要做的集，正在做或等作者处理。 */
  busy: boolean;
  disabled: boolean;
  say: (message: string) => void;
}) {
  const todo = episodes.filter((e) => !["script", "done"].includes(e.stage));
  const first = todo[0]?.episode ?? 0;
  const last = todo.at(-1)?.episode ?? 0;
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<{ from: number; to: number }>();
  const saved = episodes.filter(
    (e) => e.written || e.stage !== "script"
  ).length;
  const done = episodes.filter((e) => e.stage === "done").length;
  // 集数多时先显示正在做的那几集。
  const at = Math.max(
    0,
    Math.min(
      episodes.findIndex((e) =>
        directing ? e.episode === directing : e.stage !== "done"
      ) - 1,
      episodes.length - SHOWN
    )
  );
  const shown = all ? episodes : episodes.slice(at, at + SHOWN);
  const choices = episodes.filter(
    (e) => e.episode >= first && e.episode <= last
  );
  const starts = choices.filter(
    (e, i) =>
      e.stage !== "script" &&
      choices[i + 1] &&
      choices[i + 1].stage !== "script"
  );
  const from =
    (starts.find((e) => e.episode === picked?.from) ?? starts[0])?.episode ?? 0;
  // 中间有没定稿的集时不能连着做，选项只到能连上的地方。
  const gap = choices.find((e) => e.episode > from && e.stage === "script");
  const ends = choices.filter(
    (e) => e.episode > from && (!gap || e.episode < gap.episode)
  );
  const end =
    from &&
    (ends.find((e) => e.episode === picked?.to) ?? ends.at(-1))?.episode;
  const blocked = episodes.find(
    (e) => e.episode > (end || 0) && e.stage === "script"
  );
  const fixed = starts.length === 1 && ends.length === 1;
  return (
    <section
      aria-label="各集进度"
      className="rounded-xl border border-zinc-700 bg-[#181c23] px-4 py-3"
    >
      <h2 className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-zinc-100">
        各集进度
        <span className="text-xs font-normal text-zinc-400">
          正文已保存 {saved}/{episodes.length} 集 · 成片已完成 {done}/
          {episodes.length} 集
          {!busy && !!todo.length && "。做到成片都先报价，你同意后才扣积分"}
        </span>
      </h2>
      <ul className="mt-1 divide-y divide-zinc-800">
        {shown.map((row) => (
          <li
            key={row.episode}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm"
          >
            <div className="min-w-0 flex-1 basis-36">
              <p className="truncate text-zinc-100">
                第 {row.episode} 集
                {row.title &&
                  !/^第\s*\S+\s*集$/u.test(row.title) &&
                  ` ${row.title}`}
              </p>
              <p
                className={`text-xs ${row.stage === "done" ? "text-emerald-300" : row.stage === "script" ? "text-zinc-400" : "text-amber-200"}`}
              >
                {row.episode === directing
                  ? "正在拆分镜，整集尚未保存"
                  : state(row)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {row.episode === directing ? (
                <button
                  type="button"
                  className={`${button} border border-sky-600 text-sky-100`}
                  onClick={openChat}
                  aria-label={`看第 ${row.episode} 集进度，发消息`}
                >
                  看进度，发消息
                </button>
              ) : (
                <a
                  className={`${button} text-sky-200 hover:underline`}
                  href={row.href}
                  aria-label={`第 ${row.episode} 集，${label(row)}`}
                >
                  {label(row)}
                </a>
              )}
              {row.film?.url && (
                <a
                  className={`${button} border border-zinc-600 text-zinc-100 hover:bg-zinc-800`}
                  href={downloadHref(row.film.url)}
                  download
                  aria-label={`下载第 ${row.episode} 集成片`}
                >
                  <Download size={15} aria-hidden />
                  下载
                </a>
              )}
              {!busy &&
                row.episode !== directing &&
                !["script", "done"].includes(row.stage) && (
                  <button
                    type="button"
                    className={`${button} border border-zinc-600 text-zinc-100 hover:bg-zinc-800`}
                    disabled={disabled}
                    aria-label={`把第 ${row.episode} 集做到成片`}
                    onClick={() => say(stepMessage("film", row.episode))}
                  >
                    做到成片
                  </button>
                )}
            </div>
          </li>
        ))}
      </ul>
      {episodes.length > SHOWN && (
        <button
          type="button"
          className={`${button} -ml-3 text-sky-200 hover:underline`}
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "收起" : `看全部 ${episodes.length} 集`}
        </button>
      )}
      {busy && (
        <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-3 text-xs text-zinc-400">
          <p className="min-w-0 flex-1 basis-36">
            已经在按你交代的做。想换成别的集，先停下。
          </p>
          <button
            type="button"
            className={`${button} border border-zinc-600 text-zinc-100 hover:bg-zinc-800`}
            disabled={disabled}
            onClick={() => say(stopSpending)}
          >
            停下，不再花积分
          </button>
        </div>
      )}
      {!busy && !!end && (
        <div className="mt-1 flex flex-wrap items-center gap-2 border-t border-zinc-800 pt-3 text-sm text-zinc-300">
          {fixed ? (
            <span>
              第 {from} 到 {end} 集连着
            </span>
          ) : (
            <>
              <span>连着做</span>
              <select
                className={field}
                aria-label="从第几集"
                value={from}
                onChange={(e) =>
                  setPicked({ from: Number(e.target.value), to: end })
                }
              >
                {starts.map((e) => (
                  <option key={e.episode} value={e.episode}>
                    第 {e.episode} 集
                  </option>
                ))}
              </select>
              <span>到</span>
              <select
                className={field}
                aria-label="到第几集"
                value={end}
                onChange={(e) =>
                  setPicked({ from, to: Number(e.target.value) })
                }
              >
                {ends.map((e) => (
                  <option key={e.episode} value={e.episode}>
                    第 {e.episode} 集
                  </option>
                ))}
              </select>
            </>
          )}
          <button
            type="button"
            className={`${button} border border-sky-700 text-sky-200 hover:bg-sky-950`}
            disabled={disabled}
            onClick={() => say(filmRangeMessage({ from, to: end }))}
          >
            做到成片，先报总价
          </button>
          <p className="basis-full text-xs text-zinc-400">
            已经做好的集不会重做。
            {blocked && `第 ${blocked.episode} 集剧本检查好以后，才能一起做。`}
          </p>
        </div>
      )}
    </section>
  );
}

/** “视频”“成片”两块里，作者自己在页面上做好的。 */
export function EpisodeMade({
  row,
  type,
}: {
  row: EpisodeRow;
  type: "video" | "export" | (string & {});
}) {
  const name = `第 ${row.episode} 集`;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      <p className="min-w-0 flex-1 basis-32 text-zinc-200">
        {name}
        {type === "export" &&
          (row.film?.changed ? "成片，之后又改过剪辑" : "成片")}
      </p>
      <a
        className={`${button} text-sky-200 hover:underline`}
        href={type === "video" ? row.video : row.href}
      >
        {type === "video" ? "看片段" : "播放"}
        <span className="sr-only">，{name}</span>
      </a>
      {type === "export" && row.film?.url && (
        <a
          className={`${button} border border-zinc-600 text-zinc-100 hover:bg-zinc-800`}
          href={downloadHref(row.film.url)}
          download
        >
          <Download size={15} aria-hidden />
          下载<span className="sr-only">{name}成片</span>
        </a>
      )}
    </div>
  );
}
