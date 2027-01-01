"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Search, Upload } from "lucide-react";
import {
  WRITING_BUTTON as button,
  WRITING_INPUT as input,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { readWritingScriptFile } from "@/lib/screenplay/script-file";
import {
  emptyTimedDocument,
  spokenTime,
  type TimedDocument,
} from "@/lib/timed-storyboard";
import {
  importedStoryboard,
  readStoryboardUpload,
  STORYBOARD_FILE_HINT,
  STORYBOARD_FILE_TYPES,
} from "@/lib/timed-storyboard-import";
import type {
  SavedStoryboard,
  StoryboardWork,
  WorkEpisode,
} from "@/services/storyboard/works";
import { workNames } from "@/lib/same-name";
import { storyboardRequest } from "./storyboard-request";

const endpoint = "/api/timed-storyboard";
const day = (value: string) =>
  new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
/** 集数多的作品先露出正在做的几集，避免一部作品占满整页。 */
const SHOWN_EPISODES = 6;

export function StoryboardHome() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [term, setTerm] = useState("");
  const list = useQuery({
    queryKey: ["timed-storyboard", "works"],
    queryFn: () =>
      storyboardRequest<{ works: StoryboardWork[]; others: SavedStoryboard[] }>(
        `${endpoint}?works=1`
      ),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.works?.some(({ episodes }) =>
        episodes.some(({ state }) => state === "working")
      )
        ? 4000
        : false,
  });
  const run = async (key: string, action: () => Promise<void>) => {
    if (pending) return;
    setPending(key);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "没有完成，请重试");
      setPending("");
    }
  };
  const open = (work: StoryboardWork, episode: WorkEpisode) =>
    run(`${work.id}:${episode.unitKey}`, async () => {
      const { href } = await storyboardRequest<{ href: string }>(endpoint, {
        action: "prepare-screenplay",
        workspaceId: work.id,
        unitKey: episode.unitKey,
        revisionId: episode.revisionId,
      });
      router.push(href);
    });
  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void run("upload", async () => {
      const read = await readStoryboardUpload(file);
      if (read.mode === "script") {
        const script = await readWritingScriptFile(file);
        // 同名的作品分不清，后来的加上序号。
        const titles = new Set(list.data?.works.map(({ title }) => title));
        const { title } = script;
        for (let n = 2; titles.has(script.title); n++)
          script.title = `${title.slice(0, 190)}（${n}）`;
        await storyboardRequest("/api/screenplays/import", {
          operationId: crypto.randomUUID(),
          script,
        });
        await queryClient.invalidateQueries({
          queryKey: ["timed-storyboard", "works"],
        });
        void queryClient.invalidateQueries({ queryKey: ["screenplays"] });
        setTerm("");
        setNotice(
          `《${script.title}》已经放进来了，共 ${script.units.length} 集。挑一集点“做分镜”。`
        );
        setPending("");
        return;
      }
      const board = crypto.randomUUID();
      await storyboardRequest(`${endpoint}?board=${board}`, {
        action: "save",
        expectedVersion: 0,
        document: importedStoryboard(emptyTimedDocument, read),
      });
      router.push(`/storyboards?board=${board}`);
    });
  };
  const saved = async (message: string) => {
    await queryClient.invalidateQueries({
      queryKey: ["timed-storyboard", "works"],
    });
    setNotice(message);
    setPending("");
  };
  const api = (item: SavedStoryboard) =>
    `${endpoint}?${item.href.split("?")[1]}`;
  const rename = (item: SavedStoryboard) => {
    const title = window
      .prompt("给这份分镜起个名字", item.title.replace(/\.[^.]+$/, ""))
      ?.trim()
      .slice(0, 200);
    if (!title || title === item.title) return;
    void run(item.href, async () => {
      const { version, document } = await storyboardRequest<{
        version: number;
        document: TimedDocument;
      }>(api(item));
      await storyboardRequest(api(item), {
        action: "save",
        expectedVersion: version,
        document: { ...document, filename: title },
      });
      await saved(`改名为《${title}》了。`);
    });
  };
  const remove = (item: SavedStoryboard) => {
    if (
      !window.confirm(
        `删掉《${item.title}》和它的所有历史版本？删了找不回来，需要的话先打开下载一份。`
      )
    )
      return;
    void run(item.href, async () => {
      const response = await fetch(api(item), { method: "DELETE" });
      if (!response.ok)
        throw new Error(
          (await response.json().catch(() => null))?.error || "没有删掉，请重试"
        );
      await saved(`《${item.title}》删掉了。`);
    });
  };
  const works = list.data?.works ?? [];
  const names = workNames(works);
  // 从别的页面带着作品过来，直接滚到那一部。
  const loaded = !!list.data;
  useEffect(() => {
    if (loaded && location.hash.startsWith("#work-"))
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [loaded]);
  const others = list.data?.others ?? [];
  const wanted = term.trim().toLocaleLowerCase();
  const matches = <T extends { title: string }>(items: T[]) =>
    items.filter(({ title }) => title.toLocaleLowerCase().includes(wanted));
  const uploadButton = (style: string) => (
    <label
      className={`${style} focus-within:ring-primary inline-flex min-h-11 cursor-pointer items-center gap-2 focus-within:ring-2`}
    >
      {pending === "upload" ? (
        <Loader2 size={16} className="animate-spin" aria-hidden />
      ) : (
        <Upload size={16} aria-hidden />
      )}
      {pending === "upload" ? "正在读取文件…" : "上传文件"}
      <input
        type="file"
        className="sr-only"
        aria-label="上传文件"
        accept={STORYBOARD_FILE_TYPES}
        disabled={!!pending}
        onChange={upload}
      />
    </label>
  );
  const empty = list.isSuccess && !works.length && !others.length;
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">分镜</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            挑一集剧本，导演把它拆成一个个镜头。
          </p>
        </div>
        {!empty && (
          <div className="flex flex-wrap items-start gap-2">
            {uploadButton(button)}
            <details className="relative">
              <summary
                className={`${button} flex min-h-11 cursor-pointer list-none items-center`}
              >
                更多
              </summary>
              <div className="border-border bg-card absolute left-0 z-10 mt-2 w-60 rounded-xl border p-2 shadow-lg sm:right-0 sm:left-auto">
                <button
                  type="button"
                  className="hover:bg-accent block w-full rounded-lg px-3 py-2 text-left text-sm"
                  onClick={() =>
                    router.push(`/storyboards?board=${crypto.randomUUID()}`)
                  }
                >
                  新建空白分镜
                  <span className="text-muted-foreground block text-xs">
                    自己粘贴原文，不关联作品
                  </span>
                </button>
              </div>
            </details>
          </div>
        )}
      </header>
      {error && (
        <p
          role="alert"
          className="text-destructive border-destructive/40 rounded-xl border p-4 text-sm break-words"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="border-primary/40 bg-primary/5 rounded-xl border p-4 text-sm break-words"
        >
          {notice}
        </p>
      )}
      {list.isPending ? (
        <p
          role="status"
          className="text-muted-foreground flex items-center gap-2 py-12 text-sm"
        >
          <Loader2 size={16} className="animate-spin" aria-hidden />
          正在读取作品…
        </p>
      ) : list.isError ? (
        <div className="space-y-3">
          <p role="alert">{list.error.message}</p>
          <button
            className={button}
            type="button"
            onClick={() => void list.refetch()}
          >
            重新读取
          </button>
        </div>
      ) : empty ? (
        <section className="border-border rounded-2xl border border-dashed px-6 py-14 text-center">
          <p className="font-medium">还没有写好的剧本。</p>
          <p className="text-muted-foreground mt-2 text-sm">
            先写一部，或者上传现成的。{STORYBOARD_FILE_HINT}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Link
              href="/screenplays/new"
              className={`${primary} inline-flex min-h-11 items-center`}
            >
              去写剧本
            </Link>
            {uploadButton(button)}
          </div>
        </section>
      ) : (
        <>
          {works.length + others.length > 5 && (
            <label className="relative block max-w-sm">
              <Search
                size={16}
                aria-hidden
                className="text-muted-foreground absolute top-3.5 left-3"
              />
              <input
                type="search"
                aria-label="找作品"
                className={`${input} min-h-11 w-full !pl-9`}
                placeholder="找作品"
                value={term}
                onChange={(event) => setTerm(event.target.value)}
              />
            </label>
          )}
          <ul className="space-y-4">
            {matches(works).map((work) => (
              <WorkCard
                key={work.id}
                work={work}
                title={names.get(work.id)!}
                pending={pending}
                onOpen={(episode) => void open(work, episode)}
              />
            ))}
          </ul>
          {!!matches(others).length && (
            <section aria-labelledby="other-boards" className="space-y-3">
              <div>
                <h2 id="other-boards" className="font-semibold">
                  单独的分镜
                </h2>
                <p className="text-muted-foreground mt-1 text-xs">
                  上传的分镜表、互动剧本，和没有关联剧本的分镜。想让导演逐镜改，请用剧本来做分镜。
                </p>
              </div>
              <ul className="border-border bg-card divide-border divide-y rounded-2xl border">
                {matches(others).map((item) => (
                  <li
                    key={item.href}
                    className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="text-sm break-words">{item.title}</p>
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        {item.interactive && "互动剧本 · "}
                        {item.shots
                          ? `${item.shots} 个镜头`
                          : "还没拆镜头"} · {day(item.updatedAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="text-muted-foreground min-h-11 shrink-0 text-sm underline underline-offset-4"
                      disabled={!!pending}
                      aria-label={`给《${item.title}》改名`}
                      onClick={() => rename(item)}
                    >
                      改名
                    </button>
                    <button
                      type="button"
                      className="text-muted-foreground min-h-11 shrink-0 text-sm underline underline-offset-4"
                      disabled={!!pending}
                      aria-label={`删除《${item.title}》`}
                      onClick={() => remove(item)}
                    >
                      删除
                    </button>
                    <Link
                      href={item.href}
                      aria-label={`打开《${item.title}》`}
                      className={`${button} inline-flex min-h-11 shrink-0 items-center`}
                    >
                      打开
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {!matches(works).length && !matches(others).length && (
            <p
              role="status"
              className="text-muted-foreground py-8 text-center text-sm"
            >
              没有找到“{term}”，换个名字试试。
            </p>
          )}
        </>
      )}
    </main>
  );
}

function WorkCard({
  work,
  title,
  pending,
  onOpen,
}: {
  work: StoryboardWork;
  title: string;
  pending: string;
  onOpen: (episode: WorkEpisode) => void;
}) {
  const { episodes } = work;
  const done = episodes.filter(({ state }) => state === "done").length;
  const next = episodes.find(({ state }) => state !== "done");
  const [all, setAll] = useState(false);
  const start = Math.max(
    0,
    Math.min(
      episodes.indexOf(next ?? episodes[0]) - 1,
      episodes.length - SHOWN_EPISODES
    )
  );
  const shown = all ? episodes : episodes.slice(start, start + SHOWN_EPISODES);
  return (
    <li
      id={`work-${work.id}`}
      className="border-border bg-card scroll-mt-24 rounded-2xl border p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="min-w-0 text-lg font-semibold break-words">{title}</h2>
        <p className="text-muted-foreground text-sm">
          做好 {done}/{episodes.length} 集 · {day(work.updatedAt)}
        </p>
      </div>
      <ul className="divide-border mt-3 divide-y">
        {shown.map((episode) => {
          const name = `第 ${episode.order} 集`;
          const busy = pending === `${work.id}:${episode.unitKey}`;
          const recommended = episode === next;
          const { state, board } = episode;
          return (
            <li
              key={episode.unitKey}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3"
            >
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm break-words">
                  {name}
                  {!new RegExp(`^第\\s*${episode.order}\\s*集$`).test(
                    episode.title
                  ) && ` · ${episode.title}`}
                </p>
                <p className="text-muted-foreground mt-0.5 text-xs">
                  {state === "done"
                    ? `${board!.shots} 个镜头，约 ${spokenTime(board!.durationMs)}`
                    : state === "working"
                      ? "导演正在拆"
                      : state === "changed"
                        ? "剧本改过了，分镜还是旧的"
                        : state === "ready"
                          ? "剧本写好了，还没做分镜"
                          : state === "unchecked"
                            ? "剧本还没检查通过"
                            : "剧本还没写"}
                </p>
              </div>
              {state === "no_script" ? (
                <Link
                  className={`${button} inline-flex min-h-11 items-center`}
                  href={`/screenplays/${work.id}`}
                  aria-label={`去写《${work.title}》${name}`}
                >
                  去写剧本
                </Link>
              ) : state === "done" ? (
                <Link
                  className={`${button} inline-flex min-h-11 items-center`}
                  href={board!.href}
                  aria-label={`接着看《${work.title}》${name}`}
                >
                  接着看
                </Link>
              ) : (
                <>
                  {state === "changed" && (
                    <Link
                      className="text-primary text-sm underline underline-offset-4"
                      href={board!.href}
                      aria-label={`看《${work.title}》${name}的旧分镜`}
                    >
                      看旧分镜
                    </Link>
                  )}
                  {episode.blocked ? (
                    <Link
                      className={`${recommended ? primary : button} inline-flex min-h-11 items-center`}
                      href={`/screenplays/${work.id}?stage=review&unit=${encodeURIComponent(episode.unitKey)}`}
                      aria-label={`去检查《${work.title}》${name}的剧本`}
                    >
                      去检查剧本
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className={`${recommended ? primary : button} min-h-11`}
                      disabled={!!pending}
                      aria-busy={busy || undefined}
                      aria-label={`${state === "changed" ? "按新剧本做" : state === "working" ? "看进度" : "做分镜"}《${work.title}》${name}`}
                      onClick={() => onOpen(episode)}
                    >
                      {busy
                        ? "正在打开…"
                        : state === "changed"
                          ? "按新剧本做"
                          : state === "working"
                            ? "看进度"
                            : "做分镜"}
                    </button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {episodes.length > SHOWN_EPISODES && (
        <button
          type="button"
          className="text-primary min-h-11 text-sm underline underline-offset-4"
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
        >
          {all ? "收起" : `看全部 ${episodes.length} 集`}
        </button>
      )}
    </li>
  );
}
