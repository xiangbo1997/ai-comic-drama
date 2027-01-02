"use client";

import { workNames } from "@/lib/same-name";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScreenplayDirectorPanel } from "@/components/screenplay/ScreenplayDirectorPanel";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import type { EpisodeItem, Treatment } from "@/lib/assets/episode-list";
import { itemState, needsImage } from "@/lib/assets/episode-progress";
import { ASSET_KIND_NAMES, assetsHref } from "@/lib/assets/library";
import type { AssetKind } from "@/lib/assets/types";
import type {
  EpisodeAssets as View,
  ImageQuote,
} from "@/services/assets/episode-make";
import { ASSET_INPUT, assetRequest } from "./asset-api";
import { AssetCard } from "./AssetCard";
import { DefaultModel } from "@/components/ai-models/DefaultModel";
import { EpisodeListPanel } from "./EpisodeListPanel";
import { NewAssetForm } from "./NewAssetForm";

const LIST = "/api/assets/episode-list";
const MAKE = "/api/assets/episode-make";
const KINDS: AssetKind[] = ["character", "location", "prop"];
const LAST = "assets:last-episode";
type Target = { workspaceId: string; episode: number; title: string };
type Quote = { quote: ImageQuote; only?: string[] };

const remembered = () => {
  if (typeof window === "undefined") return;
  const [work, episode] = (localStorage.getItem(LAST) ?? "").split(":");
  return work && episode ? { work, episode: Number(episode) } : undefined;
};

/** 这一集要用的素材：找出来、报价出图、挑图，齐了去拍视频。 */
export function EpisodeAssets({
  work,
  episode,
  list = false,
}: {
  work?: string;
  episode?: number;
  /** 打开“清单和原文出处”。 */
  list?: boolean;
}) {
  const router = useRouter();
  const targets = useQuery({
    queryKey: ["asset-episodes"],
    queryFn: () => assetRequest<Target[]>(LIST),
    retry: false,
  });
  const all = targets.data ?? [];
  const find = (id?: string, order?: number) =>
    all.find((t) => t.workspaceId === id && (!order || t.episode === order));
  const last = remembered();
  const target =
    find(work, episode) ??
    (work ? undefined : (find(last?.work, last?.episode) ?? all[0]));
  useEffect(() => {
    if (target)
      localStorage.setItem(LAST, `${target.workspaceId}:${target.episode}`);
  }, [target]);
  const open = (next?: Target) =>
    next &&
    router.push(assetsHref({ work: next.workspaceId, episode: next.episode }));
  if (targets.isPending) return <p role="status">正在读取你的作品…</p>;
  if (targets.error)
    return (
      <p role="alert" className="text-destructive">
        {targets.error.message}{" "}
        <button className="underline" onClick={() => void targets.refetch()}>
          再试一次
        </button>
      </p>
    );
  if (!all.length)
    return (
      <Empty text="还没有写好的剧本。有了剧本，这里会自动列出要准备的人物、场景和道具。">
        <Link
          className={`${primary} inline-flex min-h-11 items-center`}
          href="/screenplays"
        >
          去写剧本
        </Link>
      </Empty>
    );
  const works = [...new Map(all.map((t) => [t.workspaceId, t])).values()];
  const names = workNames(
    works.map((t) => ({ id: t.workspaceId, title: t.title }))
  );
  const episodes = all.filter(
    (t) => t.workspaceId === (target?.workspaceId ?? work)
  );
  const picker = (
    <section
      aria-label="选作品和集数"
      className="border-border bg-card space-y-3 rounded-xl border p-3 lg:sticky lg:top-28 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto"
    >
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground text-xs">作品</span>
        <select
          className={`${ASSET_INPUT} min-h-11`}
          value={target?.workspaceId ?? ""}
          onChange={(event) => open(find(event.target.value))}
        >
          {!target && <option value="">选一部作品</option>}
          {works.map((t) => (
            <option key={t.workspaceId} value={t.workspaceId}>
              {names.get(t.workspaceId)}
            </option>
          ))}
        </select>
      </label>
      <nav
        aria-label="集数"
        className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0"
      >
        {episodes.map((t) => (
          <button
            key={t.episode}
            type="button"
            aria-current={t === target ? "page" : undefined}
            className="aria-[current=page]:bg-primary/15 aria-[current=page]:text-primary hover:bg-accent min-h-10 shrink-0 rounded-lg px-3 text-left text-sm"
            onClick={() => open(t)}
          >
            第 {t.episode} 集
          </button>
        ))}
      </nav>
    </section>
  );
  return target ? (
    <Episode
      key={`${target.workspaceId}:${target.episode}`}
      target={target}
      picker={picker}
      sources={list}
    />
  ) : (
    <div className="grid gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
      {picker}
      <Empty text="这一集还没有正文，写好剧本再来准备素材。">
        <Link
          className={`${primary} inline-flex min-h-11 items-center`}
          href={`/screenplays/${encodeURIComponent(work ?? "")}`}
        >
          去写这一集
        </Link>
      </Empty>
    </div>
  );
}

function Empty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="border-border bg-card space-y-4 rounded-xl border border-dashed px-4 py-14 text-center">
      <p className="text-muted-foreground mx-auto max-w-md text-sm leading-6">
        {text}
      </p>
      {children}
    </div>
  );
}

function Episode({
  target,
  picker,
  sources,
}: {
  target: Target;
  picker: ReactNode;
  sources: boolean;
}) {
  const { workspaceId, episode } = target;
  const router = useRouter();
  const client = useQueryClient();
  const key = ["episode-make", workspaceId, episode];
  const body = { workspaceId, episode };
  const [asked, setAsked] = useState<Quote>();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const [director, showDirector] = useState(false);
  const [collapsed, collapse] = useState(false);
  const operation = useRef("");
  const view = useQuery({
    queryKey: key,
    queryFn: () =>
      assetRequest<View>(
        `${MAKE}?${new URLSearchParams({ workspaceId, episode: String(episode) })}`
      ),
    refetchInterval: ({ state }) =>
      state.data?.list.status === "processing" ||
      state.data?.assets.some((asset) => itemState(asset) === "drawing")
        ? 3000
        : 15000,
    retry: false,
  });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const edit = useMutation({
    mutationFn: (input: {
      action: "judge" | "edit";
      choice?: { name: string; kind: EpisodeItem["kind"]; method: Treatment };
    }) =>
      assetRequest(LIST, {
        ...body,
        version: view.data!.list.version,
        ...input,
      }),
    onMutate: () => setNotice(""),
    onSettled: refresh,
  });
  const ask = useMutation({
    mutationFn: async (only?: string[]) => ({
      only,
      quote: await assetRequest<ImageQuote>(MAKE, {
        ...body,
        action: "quote",
        only,
      }),
    }),
    onMutate: () => setNotice(""),
    onSuccess: (next) => {
      operation.current = crypto.randomUUID();
      setAsked(next);
    },
  });
  const make = useMutation({
    mutationFn: ({ quote, only }: Quote) =>
      assetRequest<{
        queued: string[];
        failures: { name: string; error: string }[];
      }>(MAKE, {
        ...body,
        action: "make",
        only,
        token: quote.token,
        operationId: operation.current,
      }),
    onSuccess: ({ failures }) => {
      setNotice(
        failures
          .map(({ name, error }) => `${name}没有提交：${error}`)
          .join("\n")
      );
      setAsked(undefined);
      void client.invalidateQueries({ queryKey: ["credits"] });
    },
    onError: () => setAsked(undefined),
    onSettled: refresh,
  });
  const shoot = useMutation({
    mutationFn: async () => {
      const { revisionId, version } = view.data!.list.source;
      const response = await fetch(
        `/api/timed-storyboard?board=script-${encodeURIComponent(revisionId)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare-video-board",
            expectedVersion: version,
            episodeId: String(episode),
          }),
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.href)
        throw new Error(result?.error ?? "拍摄页没有打开，请再点一次。");
      return result.href as string;
    },
    onSuccess: (href) => router.push(href),
  });
  const { list, assets = [] } = view.data ?? {};
  // 找出来以后马上写好样子、配好声音，出图前就能看能改。
  const unopened =
    list?.status === "ready" &&
    list.items.some((item) => needsImage(item) && !item.assetId)
      ? list.version
      : undefined;
  const opening = useMutation({
    mutationFn: () => assetRequest<View>(MAKE, { ...body, action: "open" }),
    onSuccess: (next) => client.setQueryData(key, next),
  });
  const { mutate: openItems } = opening;
  useEffect(() => {
    if (unopened) openItems();
  }, [unopened, openItems]);

  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const rows = (list?.items ?? []).filter(needsImage).map((item) => {
    const asset = byId.get(item.assetId ?? "");
    return { item, asset, state: itemState(asset) };
  });
  const rest = (list?.items ?? []).filter((item) => !needsImage(item));
  const count = (...states: string[]) =>
    rows.filter(({ state }) => states.includes(state)).length;
  const missing = count("missing", "failed");
  const drawing = count("drawing");
  const pick = rows.find(({ state }) => state === "pick");
  const judging =
    list?.status === "processing" ||
    (edit.variables?.action === "judge" && edit.isPending);
  // 出完一张就把右上角的积分更新一次。
  useEffect(() => {
    void client.invalidateQueries({ queryKey: ["credits"] });
  }, [client, drawing]);
  const busy =
    edit.isPending || ask.isPending || make.isPending || shoot.isPending;
  const error = [view, edit, ask, make, shoot, opening].find(
    (request) => request.error
  )?.error?.message;
  const main = `${primary} min-h-11 w-full sm:w-auto`;
  const second = `${button} min-h-11 w-full sm:w-auto`;
  const go = (id: string) => {
    const card = document.getElementById(`asset-${id}`);
    card?.scrollIntoView({ block: "center", behavior: "smooth" });
    card?.focus({ preventScroll: true });
  };

  let step: { text: ReactNode; action?: ReactNode; side?: ReactNode };
  if (!list) step = { text: "正在读取这一集…" };
  else if (judging)
    step = {
      text: "正在读剧本和分镜，找出要准备的人物、场景和道具，大约一两分钟。",
      action: (
        <button type="button" className={main} disabled aria-busy>
          正在找…
        </button>
      ),
    };
  else if (list.status !== "ready")
    step = {
      text:
        list.status === "failed"
          ? (list.error ?? "没找成，再试一次。")
          : list.items.length
            ? "剧本或分镜改过了，重新找一遍才准。已经准备好的都保留。"
            : "先从剧本里找出这一集要准备的人物、场景和道具。用一次你自己的文字模型，不花积分。",
      action: (
        <button
          type="button"
          className={main}
          disabled={busy}
          onClick={() => edit.mutate({ action: "judge" })}
        >
          {list.status === "failed" ? "再找一次" : "找出要准备的"}
        </button>
      ),
    };
  else if (asked) {
    const { quote } = asked;
    const short = quote.credits < quote.total;
    step = {
      text: (
        <>
          {quote.items.map(({ name }) => name).join("、")}，共{" "}
          {quote.items.length} 张，每张 {quote.price} 积分，
          <strong>合计 {quote.total} 积分</strong>。你有 {quote.credits} 积分。
          {quote.items.some(({ redraw }) => redraw) && "旧图会留着。"}
          <span className="text-muted-foreground block text-xs">
            用 {quote.model} 出图
          </span>
        </>
      ),
      action: short ? (
        <Link
          className={`${main} inline-flex items-center justify-center`}
          href="/credits"
        >
          积分不够，去看积分
        </Link>
      ) : (
        <button
          type="button"
          className={main}
          disabled={busy}
          onClick={() => make.mutate(asked)}
        >
          {make.isPending ? "正在提交…" : `同意，花 ${quote.total} 积分出图`}
        </button>
      ),
      side: (
        <button
          type="button"
          className={second}
          disabled={make.isPending}
          onClick={() => setAsked(undefined)}
        >
          先不出
        </button>
      ),
    };
  } else if (missing)
    step = {
      text: `要准备 ${rows.length} 样，还缺 ${missing} 样的图。先看看样子写得对不对，再出图。${drawing ? `另外 ${drawing} 样正在出图。` : ""}`,
      action: (
        <button
          type="button"
          className={main}
          disabled={busy || opening.isPending}
          onClick={() => ask.mutate(undefined)}
        >
          {ask.isPending ? "正在算价钱…" : `给缺的 ${missing} 样出图，先报价`}
        </button>
      ),
    };
  else if (pick)
    step = {
      text: `图出来了，还有 ${count("pick")} 样等你挑。觉得合适就点“就用这张”。`,
      action: (
        <button type="button" className={main} onClick={() => go(pick.item.id)}>
          去挑图，还有 {count("pick")} 样
        </button>
      ),
    };
  else if (drawing)
    step = {
      text: `正在出图，还差 ${drawing} 样。关掉页面也会接着做。`,
      action: (
        <button type="button" className={main} disabled aria-busy>
          正在出图…
        </button>
      ),
    };
  else if (count("unknown"))
    step = { text: "有图没收到结果，打开那一样核对一下再继续。" };
  else
    step = {
      text: !list.source.boardId
        ? `${rows.length ? `${rows.length} 样都准备好了。` : "这一集没有要单独出图的。"}还没拆分镜，拆好才能拍。`
        : rows.length
          ? `${rows.length} 样都准备好了。拍视频时会按这些图来，人和场景前后一致。`
          : "这一集没有要单独出图的，可以直接拍。",
      action: list.source.boardId ? (
        <button
          type="button"
          className={main}
          disabled={busy}
          onClick={() => shoot.mutate()}
        >
          {shoot.isPending || shoot.isSuccess ? "正在打开…" : "去拍视频"}
        </button>
      ) : (
        <Link
          className={`${main} inline-flex items-center justify-center`}
          href={`/storyboards#work-${encodeURIComponent(workspaceId)}`}
        >
          先去拆分镜
        </Link>
      ),
    };

  const where = (item: EpisodeItem) => {
    const scenes = [
      ...new Set(
        item.shots.flatMap(
          (shot) => /第\s*\d+\s*场/u.exec(list?.labels?.[shot] ?? "")?.[0] ?? []
        )
      ),
    ];
    return scenes.length
      ? `用在${scenes.slice(0, 4).join("、")}${scenes.length > 4 ? `等 ${scenes.length} 场` : ""}`
      : item.reason;
  };
  return (
    <>
      <section
        aria-label="下一步"
        className="border-border bg-card fixed inset-x-0 bottom-0 z-30 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] max-lg:mb-0 max-lg:group-has-[article_form]/assets:hidden lg:static lg:rounded-xl lg:border lg:py-4 lg:shadow-none"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <p role="status" className="min-w-0 flex-1 text-sm leading-6">
            {step.text}
          </p>
          <div className="flex gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
            {step.side}
            {step.action}
            <button
              type="button"
              className={`${button} min-h-11 max-w-20 lg:hidden`}
              onClick={() => showDirector(true)}
            >
              导演
            </button>
          </div>
        </div>
      </section>
      {error && (
        <p
          role="alert"
          className="border-destructive/40 text-destructive rounded-lg border p-3 text-sm"
        >
          {error}{" "}
          {/模型/u.test(error) && (
            <Link className="underline" href="/settings/ai-models">
              去模型配置
            </Link>
          )}
          {(view.error || shoot.error) && (
            <Link
              className="underline"
              href={`/screenplays/${encodeURIComponent(workspaceId)}`}
            >
              去看剧本
            </Link>
          )}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="bg-primary/10 rounded-lg p-3 text-sm whitespace-pre-line"
        >
          {notice}
        </p>
      )}
      <div
        className={`grid items-start gap-4 lg:grid-cols-[13rem_minmax(0,1fr)] ${collapsed ? "" : "xl:grid-cols-[13rem_minmax(0,1fr)_22rem]"}`}
      >
        {picker}
        <div className="min-w-0 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2 className="text-lg font-semibold break-words">
                {target.title} · 第 {episode} 集
              </h2>
              {view.data && (
                <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                  <span>
                    画风是{view.data.style}，
                    <Link
                      className="underline underline-offset-4"
                      href={`/screenplays/${encodeURIComponent(workspaceId)}?stage=requirements&advanced=1&set=look`}
                    >
                      去剧本改
                    </Link>
                  </span>
                  <DefaultModel
                    category="IMAGE"
                    disabled={busy}
                    onChanged={() => setAsked(undefined)}
                  />
                </div>
              )}
            </div>
            {list && (
              <button
                type="button"
                className={`${button} min-h-11`}
                onClick={() => setAdding(true)}
              >
                加一样
              </button>
            )}
          </div>
          {sources && (
            <div className="space-y-2">
              <div className="text-right">
                <Link
                  className={`${button} inline-flex min-h-10 items-center`}
                  href={assetsHref({ work: workspaceId, episode })}
                >
                  收起清单
                </Link>
              </div>
              <EpisodeListPanel workspaceId={workspaceId} episode={episode} />
            </div>
          )}
          {!!list?.changes.length && list.status === "ready" && (
            <details className="text-muted-foreground text-sm">
              <summary className="cursor-pointer">
                和上次比，有 {list.changes.length} 处变化
              </summary>
              <ul className="mt-2 space-y-1">
                {list.changes.map((change) => (
                  <li key={change}>{change.replace(" · ", "：")}</li>
                ))}
              </ul>
            </details>
          )}
          {KINDS.map((kind) => {
            const group = rows.filter(({ item }) => item.kind === kind);
            return group.length ? (
              <section key={kind} className="space-y-3">
                <h3 className="font-medium">
                  {ASSET_KIND_NAMES[kind]}{" "}
                  <span className="text-muted-foreground text-sm font-normal">
                    {group.filter(({ state }) => state === "ready").length}/
                    {group.length} 已选好
                  </span>
                </h3>
                <div className="grid items-start gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                  {group.map(({ item, asset }) => (
                    <AssetCard
                      key={item.id}
                      id={`asset-${item.id}`}
                      kind={kind}
                      name={item.name}
                      why={where(item)}
                      asset={asset}
                      href={
                        asset &&
                        assetsHref({
                          work: workspaceId,
                          episode,
                          assetId: asset.id,
                        })
                      }
                      busy={busy}
                      onRedraw={() => ask.mutate([item.id])}
                      onRemove={() =>
                        edit.mutate({
                          action: "edit",
                          choice: {
                            name: item.name,
                            kind: item.kind,
                            method: "describe",
                          },
                        })
                      }
                      onChanged={refresh}
                    />
                  ))}
                </div>
              </section>
            ) : null;
          })}
          {!!rest.length && (
            <details className="border-border rounded-xl border p-4 text-sm">
              <summary className="cursor-pointer font-medium">
                不用单独出图的，{rest.length} 样
              </summary>
              <p className="text-muted-foreground mt-2 text-xs">
                拍视频时按分镜里的描述来。觉得哪样要前后一致，就改成要出图。
              </p>
              <ul className="divide-border mt-2 divide-y">
                {rest.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2"
                  >
                    <span className="min-w-0 flex-1">
                      {item.name}
                      <span className="text-muted-foreground block text-xs">
                        {item.reason}
                      </span>
                    </span>
                    {KINDS.includes(item.kind as AssetKind) && (
                      <button
                        type="button"
                        className={`${button} min-h-10`}
                        disabled={busy}
                        onClick={() =>
                          edit.mutate({
                            action: "edit",
                            choice: {
                              name: item.name,
                              kind: item.kind,
                              method: "image",
                            },
                          })
                        }
                      >
                        改成要出图
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div
          className={`min-w-0 lg:col-start-2 xl:col-start-3 xl:row-start-1 ${collapsed ? "xl:contents" : ""}`}
        >
          <ScreenplayDirectorPanel
            assets
            workspaceId={workspaceId}
            episode={episode}
            select={() => undefined}
            dirty={false}
            dirtyScript={false}
            jump={() => undefined}
            open={director}
            show={showDirector}
            collapsed={collapsed}
            onCollapse={collapse}
            raised
          />
        </div>
      </div>
      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>加一样素材</DialogTitle>
            <DialogDescription>
              漏掉的人物、场景或道具，在这里补上。样子不写也行，会按剧本里的描述来。
            </DialogDescription>
          </DialogHeader>
          <NewAssetForm
            lookOptional
            workspaceId={workspaceId}
            episode={episode}
            onSaved={async ({ name, kind }) => {
              await edit.mutateAsync({
                action: "edit",
                choice: { name, kind, method: "image" },
              });
              setAdding(false);
              setNotice(`“${name}”加进这一集了。`);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}
