"use client";

import { editPageHref } from "@/lib/edit-page";
import Link from "next/link";
import type { ClipQuote } from "@/lib/clip-quote";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ScreenplayDirectorPanel } from "@/components/screenplay/ScreenplayDirectorPanel";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { assetRequest } from "@/components/assets/asset-api";
import {
  buildEpisodeTimeline,
  takeNumbers,
  type TimelineItem,
} from "@/lib/episode-timeline";
import type {
  VideoBoardCard,
  VideoBoardWorkspace as Board,
} from "@/lib/video-board";
import { assetsHref } from "@/lib/assets/library";
import { VIDEO_BOARD_MAX_IMAGES } from "@/lib/video-board-generation";
import type { QualityReview } from "@/lib/video-quality";
import type { CutIssue } from "@/lib/stage-cuts";
import { ClipAssets } from "./ClipAssets";
import { ClipCuts } from "./ClipCuts";
import { ClipPrompt } from "./ClipPrompt";
import { Clapperboard, Users } from "lucide-react";
import { ClipPlayer, type Take } from "./ClipPlayer";
import { boardApi, quoteClips, readQualityData } from "./studio-api";
import { LAST_VIDEO, VideoPicker } from "./VideoPicker";

export type StudioGroup = {
  id: string;
  cardId: string;
  cardVersion: number;
  status: string;
  error?: string;
  results: (Take & { status: string; error?: string })[];
};
export type StudioTool =
  | "import"
  | "jimeng"
  | "check"
  | "blocking"
  | "history"
  | "voices"
  | "defaults"
  | "download";
type Parts = Record<
  | "head"
  | "director"
  | "settings"
  | "notes"
  | "muse"
  | "optimize"
  | "compare"
  | "anchors"
  | "request"
  | "record",
  ReactNode
>;
type Described = Parts & {
  input: {
    compiled?: { attachments: { id: string }[] };
    limit?: number;
    issue?: string | null;
    muse?: boolean;
  };
  gate?: { conflicts: string[] };
  /** 会说话、还没有声音样本的人。 */
  voiceless?: string[];
};

const MORE: [StudioTool | "add", string, string][] = [
  ["add", "单独加一段", "分镜里没有的镜头，自己补一段"],
  ["download", "下载片段", "把拍好的片段存到电脑"],
  ["voices", "声音样本", "让同一个人每段声音都一样"],
  ["check", "逐项核对", "逐镜打分、对比两条、定位问题"],
  ["blocking", "走位预演", "看人物站在哪、往哪走"],
  ["history", "历史版本", "回到以前保存的样子"],
  ["import", "导入分镜文件", "从分镜页下载的文件"],
  ["jimeng", "即梦画布", "拿到即梦网页去拍，再收回来"],
  ["defaults", "新片段默认设置", "名称、时长、画面比例和模型"],
];
/** 从“这一段拍什么”打开的导演台。 */
const DESKS = [
  ["stage", "站位导演台", "谁站哪里、朝哪边、镜头从哪拍"],
  ["shoot", "拍摄导演台", "人怎么走、镜头怎么动，先播一遍看看"],
] as const;
/** 网址里带的导演台。 */
export const deskTool = (name?: string) =>
  DESKS.find(([key]) => key === name)?.[0];
/** 网址里带的功能名，认不出就不展开。 */
export const studioTool = (name?: string) =>
  MORE.flatMap(([key]) => (key !== "add" && key === name ? [key] : []))[0];
/** 一段里拍好的全部，最新的在前。 */
const allTakes = (entry: TimelineItem): Take[] => [
  ...entry.candidates,
  ...entry.older,
];
const PLAIN: Record<string, string> = {
  已完成: "拍好了",
  待生成: "还没拍",
  待选模型: "还没拍",
  待保存: "还没拍",
  待重新生成: "改过了，要重拍",
  待补素材: "缺图",
  待写提示词: "还没写拍什么",
  生成中: "正在拍",
  提交中: "正在提交",
  排队中: "排队中",
  等待前段: "等上一段",
  生成失败: "没拍成",
  部分完成: "拍好了，有一条没成",
  待核对: "结果没收到",
};
const EMPTY: StudioGroup[] = [];

export function VideoStudio({
  projectId,
  board,
  cards,
  groups = EMPTY,
  name,
  active,
  onActivate,
  describe,
  hasModel,
  saving,
  alerts,
  tools,
  submitting,
  unknown,
  busyCard,
  upload,
  onEdit,
  addClip,
  changeCard,
  onError,
  save,
  generate,
  refresh,
  onDesk,
  desk,
  cuts,
  onMend,
  tool,
  onTool,
}: {
  projectId: string;
  board: Board;
  cards: VideoBoardCard[];
  groups?: StudioGroup[];
  name: string;
  active?: VideoBoardCard;
  onActivate: (id: string) => void;
  /** 片段各块内容，连同这一段能不能拍。 */
  describe: (card: VideoBoardCard) => Described;
  hasModel: boolean;
  saving: string;
  alerts: ReactNode;
  tools: Record<Exclude<StudioTool, "download">, ReactNode>;
  submitting: string[];
  unknown: string[];
  busyCard: boolean;
  upload: {
    message?: string;
    error?: string;
    run: (files: FileList | null, sheet: boolean) => void;
  };
  /** 在创作 Agent 里打开时，用它去剪辑。 */
  onEdit?: () => void;
  addClip: () => void;
  changeCard: (card: VideoBoardCard) => void;
  onError: (message: string) => void;
  save: () => Promise<unknown>;
  generate: (ids: string[], maxCost: number) => Promise<string | undefined>;
  refresh: () => Promise<unknown>;
  /** 正在用的“更多”功能。 */
  tool?: StudioTool;
  onTool: (tool?: StudioTool) => void;
  /** 打开站位导演台或拍摄导演台。 */
  onDesk: (mode: "stage" | "shoot", shot?: number) => void;
  /** 打开着的导演台。 */
  desk?: ReactNode;
  /** 前后两镜接不上的地方。 */
  cuts: CutIssue[];
  /** 自动改好这几处，locked 里的段（从 0 数）不动。返回写给作者看的结果。 */
  onMend: (ids: string[], locked: ReadonlySet<number>) => string;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const embedded = !!onEdit;
  const evidence = board.episodeSource?.evidence;
  const work = evidence?.workspaceId;
  const episode = evidence?.episode;
  const [more, setMore] = useState(false);
  const [director, showDirector] = useState(false);
  const [collapsed, collapse] = useState(false);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [chosen, choose] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState("");
  const [waiting, setWaiting] = useState<string[]>([]);
  // 即梦画布只有登录了即梦的账号能用，用不了就不显示。
  const jimeng = useQuery({
    queryKey: ["jimeng-canvas", projectId, "entry"],
    queryFn: () =>
      assetRequest<{ available: boolean }>(
        `/api/projects/${encodeURIComponent(projectId)}/jimeng-canvas`
      ),
    enabled: more,
    retry: false,
    staleTime: 60_000,
  });
  const toolArea = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const settings = useRef<HTMLElement>(null);
  const records = useRef<HTMLDetailsElement>(null);
  const href = editPageHref(projectId);

  useEffect(() => {
    if (work && !embedded)
      localStorage.setItem(LAST_VIDEO, `${work}:${episode}`);
  }, [work, episode, embedded]);

  const { items } = useMemo(
    () =>
      buildEpisodeTimeline({
        cards,
        savedCards: board.document.cards,
        groups,
        submitting,
        unknown,
        chosen: picks,
      }),
    [cards, board.document.cards, groups, submitting, unknown, picks]
  );
  const item = items.find(({ card }) => card.id === active?.id);
  const finished = groups
    .flatMap(({ results }) => results)
    .filter(({ status }) => status === "COMPLETED").length;
  const quality = useQuery({
    queryKey: ["video-quality", projectId, finished],
    queryFn: () => readQualityData(projectId),
    enabled: finished > 0,
    placeholderData: (previous) => previous,
    refetchInterval: ({ state }) =>
      waiting.length ||
      state.data?.reviews.some(({ status }) =>
        ["queued", "running"].includes(status)
      )
        ? 4000
        : 30_000,
    retry: false,
  });
  // 拍好或没拍成，积分和左边的进度都要更新。
  const settled = groups
    .map(({ id, status }) => `${id}:${status}`)
    .sort()
    .join();
  useEffect(() => {
    void client.invalidateQueries({ queryKey: ["credits"] });
    void client.invalidateQueries({ queryKey: ["video-page"] });
  }, [client, settled]);

  const used = new Map(
    quality.data?.clips.flatMap(({ cardId, resultId }) =>
      cardId && resultId ? [[cardId, resultId] as const] : []
    )
  );
  const takeOf = (entry: TimelineItem): Take | undefined =>
    allTakes(entry).find(({ id }) => id === picks[entry.card.id]) ??
    entry.candidates.find(({ id }) => id === used.get(entry.card.id)) ??
    entry.result ??
    entry.older.find(({ id }) => id === used.get(entry.card.id)) ??
    entry.older[0];
  const playable = items.filter((entry) => takeOf(entry));
  const numbers = takeNumbers(groups);
  /** 剪辑里用的是改内容之前拍的。作者可以一直用着，不催着重拍。 */
  const keepsOld = (entry: TimelineItem) =>
    entry.older.some(({ id }) => id === used.get(entry.card.id));
  const take = item && takeOf(item);
  const review = quality.data?.reviews.find(
    ({ kind, targetId }) => kind === "candidate" && targetId === take?.id
  );
  const latest = groups.find(({ cardId }) => cardId === active?.id);
  const failure =
    latest?.status === "FAILED"
      ? (latest.results.find(({ error }) => error)?.error ?? latest.error)
      : undefined;

  const use = useMutation({
    mutationFn: async (ids: string[]) => {
      const checking: string[] = [];
      const concerns: string[] = [];
      for (const resultId of ids) {
        const answer = await assetRequest<{
          state: "checking" | "used";
          concern?: string;
        }>(boardApi(projectId) + "/adopt", { action: "use", resultId });
        if (answer.state === "checking") checking.push(resultId);
        else if (answer.concern) concerns.push(answer.concern);
      }
      return { ids, checking, concerns };
    },
    onSuccess: ({ ids, checking, concerns }) => {
      setWaiting((list) => [
        ...list.filter((id) => !ids.includes(id)),
        ...checking,
      ]);
      setNotice(
        checking.length
          ? "正在检查画面和声音，检查完自动用上，大约半分钟。"
          : concerns.length
            ? `用上了。自动检查提醒：${concerns.join("；")}`
            : ids.length > 1
              ? "都用上了，可以去剪辑。"
              : "这一段就用它了。"
      );
    },
    onError: () => setWaiting([]),
    onSettled: () =>
      client.invalidateQueries({ queryKey: ["video-quality", projectId] }),
  });
  // 刚拍好的要先检查完才能用，作者点过以后不用再点第二次。
  const checked = waiting.filter((id) =>
    ["completed", "failed"].includes(
      quality.data?.reviews.find(({ targetId }) => targetId === id)?.status ??
        ""
    )
  );
  const ready = checked.join(",");
  const { mutate: apply, isPending: applying } = use;
  const tried = useRef("");
  useEffect(() => {
    const stamp = `${ready}:${quality.dataUpdatedAt}`;
    if (!ready || applying || tried.current === stamp) return;
    tried.current = stamp;
    apply(ready.split(","));
  }, [ready, applying, apply, quality.dataUpdatedAt]);

  const ask = useMutation({
    mutationFn: async (ids: string[]) => {
      await save();
      return quoteClips(
        projectId,
        items
          .filter(({ card }) => ids.includes(card.id))
          .map(({ card, number }) => ({ ...card, number: Number(number) }))
      );
    },
    onMutate: () => setNotice(""),
    onSuccess: ({ rows }) =>
      choose(
        Object.fromEntries(
          rows.map(({ id, credits }) => [id, credits !== null])
        )
      ),
  });
  const quote = ask.data;
  const agreed = quote?.rows.filter(
    ({ id, credits }) => chosen[id] && credits !== null
  );
  const total = agreed?.reduce((sum, row) => sum + row.credits!, 0) ?? 0;
  const shoot = useMutation({
    mutationFn: async (rows: ClipQuote[]) => {
      const failed = await generate(
        rows.map(({ id }) => id),
        rows.reduce((sum, row) => sum + row.credits!, 0)
      );
      if (failed) throw new Error(failed);
      return rows;
    },
    onSuccess: (rows) => {
      onActivate(rows[0].id);
      ask.reset();
      void client.invalidateQueries({ queryKey: ["credits"] });
    },
  });
  const download = useMutation({
    mutationFn: async (ids: string[]) =>
      assetRequest<{ url: string }>(boardApi(projectId) + "/download", {
        resultIds: ids,
      }),
    onSuccess: ({ url }) => {
      const link = document.createElement("a");
      link.href = url;
      link.download = "";
      link.click();
    },
  });

  const openTool = (next?: StudioTool) => {
    setMore(false);
    onTool(next);
    if (next)
      requestAnimationFrame(() =>
        toolArea.current?.scrollIntoView({ block: "start" })
      );
  };
  const focusText = () =>
    requestAnimationFrame(() => {
      const area = document.querySelector<HTMLElement>("[data-clip-text]");
      area?.scrollIntoView({ block: "center" });
      area?.focus({ preventScroll: true });
    });
  const openVoice = (id: string) => {
    if (records.current) records.current.open = true;
    const voice = document.getElementById(`voice-${id}`);
    if (!voice) return setNotice("这一条没有记下台词，不能配音。");
    (voice as HTMLDetailsElement).open = true;
    voice.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const showSettings = () => {
    if (/开场画面|接着/u.test(issue ?? "") && details.current) {
      details.current.open = true;
      details.current.scrollIntoView({ block: "start", behavior: "smooth" });
    } else
      settings.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  const main = `${primary} min-h-11 w-full sm:w-auto`;
  const second = `${button} min-h-11 w-full sm:w-auto`;
  const shooting = items.filter(({ busy }) => busy).length;
  const todo = items.filter(
    (entry) => !entry.busy && !entry.result && !keepsOld(entry)
  );
  const lost = items.find(({ label }) => label === "待核对");
  const unused = items.filter((entry) => {
    const found = takeOf(entry);
    return (
      found && !todo.includes(entry) && used.get(entry.card.id) !== found.id
    );
  });
  const busy = ask.isPending || shoot.isPending || use.isPending;
  // 缺图、没写内容的段先不提，能拍的里面挑一段试。
  const shootable = todo.filter(
    ({ label }) => !["待补素材", "待写提示词"].includes(label)
  );
  const blank = todo.find(({ label }) => label === "待写提示词");
  const trial =
    shootable.find(({ card }) => card.id === active?.id) ??
    shootable[0] ??
    items[0];
  const link = (label: string, to: string) => (
    <Link
      className={`${main} inline-flex items-center justify-center`}
      href={to}
    >
      {label}
    </Link>
  );
  const edit = (label: string) =>
    onEdit ? (
      <button type="button" className={main} onClick={onEdit}>
        {label}
      </button>
    ) : (
      link(label, href)
    );

  let step: { text: ReactNode; action?: ReactNode; side?: ReactNode };
  if (!items.length)
    step = {
      text: "还没有片段。加一段，写上拍什么，放上人物和场景的图，就能拍。",
      action: (
        <button type="button" className={main} onClick={addClip}>
          加一段
        </button>
      ),
    };
  else if (quote)
    step = {
      text: (
        <>
          {agreed?.length ? (
            <>
              拍 {agreed.length} 段，<strong>合计 {total} 积分</strong>。
              {quote.balance !== undefined && `你有 ${quote.balance} 积分。`}
              没拍成会退回。
            </>
          ) : quote.rows.some(({ credits }) => credits !== null) ? (
            "选上要拍的段。"
          ) : (
            "现在还不能拍，先处理下面写的问题。"
          )}
        </>
      ),
      action:
        quote.balance !== undefined && quote.balance < total ? (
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
            disabled={busy || !agreed?.length}
            onClick={() => agreed && shoot.mutate(agreed)}
          >
            {shoot.isPending ? "正在提交…" : `同意，花 ${total} 积分拍`}
          </button>
        ),
      side: (
        <button
          type="button"
          className={second}
          disabled={shoot.isPending}
          onClick={() => ask.reset()}
        >
          先不拍
        </button>
      ),
    };
  else if (lost)
    step = {
      text: `第 ${Number(lost.number)} 段交出去了，但没收到结果。先核对，免得花两次。`,
      action: (
        <button
          type="button"
          className={main}
          onClick={() => {
            onActivate(lost.card.id);
            void refresh();
          }}
        >
          核对第 {Number(lost.number)} 段
        </button>
      ),
    };
  else if (shooting)
    step = {
      text: `正在拍 ${shooting} 段，${playable.length ? `已经拍好 ${playable.length} 段。` : ""}一段大约几分钟，关掉页面也会接着拍。`,
      action: (
        <button type="button" className={main} disabled aria-busy>
          正在拍…
        </button>
      ),
    };
  else if (!hasModel)
    step = {
      text: "还没有视频模型。先去模型配置里加一个，测试通过就能回来拍。",
      action: link("去加视频模型", "/settings/ai-models#video"),
    };
  else if (todo.length && !shootable.length)
    step = {
      text: blank
        ? `第 ${Number(blank.number)} 段还没写拍什么，写好才能拍。`
        : `${playable.length ? "剩下的片段" : "这一集的片段"}还没有图。先把人物和场景的图做好，拍出来前后才像同一个人、同一个地方。`,
      action: blank ? (
        <button
          type="button"
          className={main}
          onClick={() => {
            onActivate(blank.card.id);
            focusText();
          }}
        >
          去写第 {Number(blank.number)} 段
        </button>
      ) : work ? (
        link("去素材页做图", assetsHref({ work, episode }))
      ) : (
        <button
          type="button"
          className={main}
          onClick={() => {
            onActivate(todo[0].card.id);
            requestAnimationFrame(() =>
              document
                .getElementById("clip-assets")
                ?.scrollIntoView({ block: "start" })
            );
          }}
        >
          给第 {Number(todo[0].number)} 段放图
        </button>
      ),
    };
  else if (!playable.length)
    step = {
      text: `这一集分成 ${items.length} 段。先拍一段看看人物像不像、画面对不对，满意了再拍剩下的。`,
      action: (
        <button
          type="button"
          className={main}
          disabled={busy}
          onClick={() => ask.mutate([trial.card.id])}
        >
          {ask.isPending
            ? "正在算价钱…"
            : items.length > 1
              ? `先试拍第 ${Number(trial.number)} 段，先报价`
              : "拍这一段，先报价"}
        </button>
      ),
    };
  else if (todo.length)
    step = {
      text: `拍好了 ${playable.length} 段，还有 ${todo.length} 段。先看看拍好的，人物和画面满意再接着拍。`,
      action: (
        <button
          type="button"
          className={main}
          disabled={busy}
          onClick={() => ask.mutate(todo.map(({ card }) => card.id))}
        >
          {ask.isPending ? "正在算价钱…" : `拍剩下的 ${todo.length} 段，先报价`}
        </button>
      ),
    };
  else if (unused.length)
    step = {
      text: `${items.length} 段都拍好了。看过没问题，就都放进剪辑；不满意的先重拍。`,
      action: (
        <button
          type="button"
          className={main}
          disabled={busy || !!waiting.length}
          onClick={() =>
            use.mutate(unused.flatMap((entry) => takeOf(entry)?.id ?? []))
          }
        >
          {use.isPending || waiting.length
            ? "正在检查并放进剪辑…"
            : `都用上，放进剪辑`}
        </button>
      ),
    };
  else
    step = {
      text: `${items.length} 段都选好了，去剪辑里配字幕、音乐，导出成片。`,
      action: edit("去剪辑"),
    };

  const places = (test: (entry: TimelineItem) => boolean) =>
    new Set(items.flatMap((entry, i) => (test(entry) ? [i] : [])));
  const shotClips = places((entry) => !!entry.result || keepsOld(entry));
  const busyClips = places((entry) => entry.busy);
  const quotedCuts = quote
    ? cuts.filter(({ from, to }) =>
        quote.rows.some(
          ({ id }) =>
            chosen[id] &&
            [cards[from.clip]?.id, cards[to.clip]?.id].includes(id)
        )
      ).length
    : 0;
  const parts = active && describe(active);
  const attached = parts?.input.compiled?.attachments;
  const sentIds = attached && new Set(attached.map(({ id }) => id));
  const issue = parts?.gate?.conflicts[0] ?? parts?.input.issue;
  const error = ask.error ?? shoot.error ?? use.error ?? download.error;
  const done = items.filter((entry) => takeOf(entry));
  const saveIds = done
    .filter(({ card }) => chosen[card.id] !== false)
    .flatMap((entry) => takeOf(entry)?.id ?? []);
  return (
    <section
      aria-label="视频画板"
      className={`text-foreground mx-auto max-w-[110rem] space-y-4 px-4 pt-6 pb-44 sm:px-6 lg:pb-8 ${embedded ? "pt-4" : ""}`}
    >
      {desk}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">视频</h1>
          <p className="text-muted-foreground text-sm break-words">
            {episode ? `${name.split(" · ")[0]}，第 ${episode} 集` : name}
            <span className="ml-2 text-xs" role="status">
              {saving}
            </span>
          </p>
        </div>
        <button
          type="button"
          className={`${button} min-h-11`}
          aria-expanded={more}
          onClick={() => setMore((open) => !open)}
        >
          {more ? "收起更多" : "更多"}
        </button>
      </header>
      {more && (
        <nav
          aria-label="更多功能"
          className="border-border bg-card grid gap-2 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {MORE.filter(
            ([key]) => key !== "jimeng" || jimeng.data?.available
          ).map(([key, label, hint]) => (
            <button
              key={key}
              type="button"
              className="hover:bg-accent rounded-lg px-3 py-2 text-left text-sm"
              onClick={() => {
                if (key === "add") {
                  addClip();
                  setMore(false);
                  focusText();
                } else {
                  if (key === "download") choose({});
                  ask.reset();
                  openTool(key);
                }
              }}
            >
              {label}
              <span className="text-muted-foreground block text-xs">
                {hint}
              </span>
            </button>
          ))}
        </nav>
      )}
      <section
        aria-label="下一步"
        className="border-border bg-card fixed inset-x-0 bottom-0 z-30 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] max-lg:mb-0 lg:static lg:rounded-xl lg:border lg:py-4 lg:shadow-none"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1 space-y-2">
            <p role="status" className="text-sm leading-6">
              {step.text}
            </p>
            {quote && (
              <ul
                aria-label="报价"
                className="max-h-40 space-y-2 overflow-y-auto text-sm lg:max-h-72"
              >
                {quote.rows.map((row) => (
                  <li key={row.id}>
                    <label className="flex min-h-9 items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={!!chosen[row.id] && row.credits !== null}
                        disabled={row.credits === null || shoot.isPending}
                        onChange={(event) =>
                          choose({ ...chosen, [row.id]: event.target.checked })
                        }
                      />
                      第 {row.number} 段，{row.seconds} 秒
                      <span className="ml-auto sm:ml-2">
                        {row.credits === null
                          ? "还不能拍"
                          : `${row.credits} 积分`}
                      </span>
                    </label>
                    {row.issue && (
                      <p className="text-destructive pl-6 text-xs">
                        {row.issue}{" "}
                        <button
                          type="button"
                          className="underline"
                          onClick={() => {
                            onActivate(row.id);
                            ask.reset();
                          }}
                        >
                          去看这一段
                        </button>
                      </p>
                    )}
                    {!!row.notes.length && (
                      <details className="text-muted-foreground pl-6 text-xs">
                        <summary className="cursor-pointer py-1">
                          {row.notes.length} 处提醒，不影响拍
                        </summary>
                        {row.notes.map((note) => (
                          <p key={note}>{note}</p>
                        ))}
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {quotedCuts > 0 && (
              <p className="text-sm text-amber-700 dark:text-amber-300">
                这几段有 {quotedCuts}{" "}
                处和前后镜头接不上，写在下面，可以先改好再拍。
              </p>
            )}
          </div>
          <div className="flex gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
            {step.side}
            {step.action}
            {work && !embedded && (
              <button
                type="button"
                className={`${button} min-h-11 max-w-20 lg:hidden`}
                onClick={() => showDirector(true)}
              >
                导演
              </button>
            )}
          </div>
        </div>
      </section>
      {alerts}
      {error && (
        <p
          role="alert"
          className="border-destructive/40 text-destructive rounded-lg border p-3 text-sm"
        >
          {error.message}{" "}
          {/模型/u.test(error.message) && (
            <Link className="underline" href="/settings/ai-models#video">
              去模型配置
            </Link>
          )}
        </p>
      )}
      {notice && (
        <p role="status" className="bg-primary/10 rounded-lg p-3 text-sm">
          {notice}
        </p>
      )}
      <ClipCuts
        issues={cuts}
        shot={shotClips}
        busy={busyClips}
        onFix={(ids) => {
          // 点名的那几段可以改，别的拍好的不跟着动。
          const named = new Set(
            cuts.flatMap(({ id, to }) => (ids.includes(id) ? [to.clip] : []))
          );
          setNotice(
            onMend(
              ids,
              new Set([
                ...busyClips,
                ...[...shotClips].filter((i) => !named.has(i)),
              ])
            )
          );
          ask.reset();
        }}
        onOpen={({ cardId, to }) => {
          onActivate(cardId);
          onDesk("stage", to.shot);
        }}
      />
      <div
        className={`grid items-start gap-4 ${embedded ? "lg:grid-cols-[15rem_minmax(0,1fr)]" : `lg:grid-cols-[15rem_minmax(0,1fr)] ${work && !collapsed ? "xl:grid-cols-[15rem_minmax(0,1fr)_22rem]" : ""}`}`}
      >
        <div className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
          {!embedded && (
            <VideoPicker work={work} episode={episode} projectId={projectId} />
          )}
          {!!items.length && (
            <nav
              aria-label="片段"
              className="border-border bg-card rounded-xl border p-3"
            >
              <p className="text-muted-foreground mb-2 text-xs">
                片段，拍好 {playable.length}/{items.length}
                {items.length > 2 && (
                  <span className="lg:hidden">，左右滑动看全部</span>
                )}
              </p>
              <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
                {items.map((entry) => {
                  const picked = used.has(entry.card.id);
                  return (
                    <button
                      key={entry.card.id}
                      type="button"
                      aria-label={`看第 ${Number(entry.number)} 段`}
                      aria-current={
                        entry.card.id === active?.id ? "step" : undefined
                      }
                      className="aria-[current=step]:bg-primary/15 hover:bg-accent min-h-11 min-w-32 shrink-0 rounded-lg px-3 py-1.5 text-left text-sm lg:min-w-0"
                      onClick={() => onActivate(entry.card.id)}
                    >
                      第 {Number(entry.number)} 段
                      <span className="text-muted-foreground ml-1 text-xs">
                        {entry.card.duration} 秒
                      </span>
                      <span
                        className={`block text-xs ${
                          (entry.attention && entry.label !== "待选模型") ||
                          (!entry.busy && !entry.result && entry.older.length)
                            ? "text-amber-700 dark:text-amber-300"
                            : entry.result
                              ? "text-emerald-700 dark:text-emerald-300"
                              : "text-muted-foreground"
                        }`}
                      >
                        {entry.busy && entry.result
                          ? "正在重拍"
                          : keepsOld(entry) && !entry.busy
                            ? entry.result
                              ? "有新的一条，还没选用"
                              : "改过内容，剪辑里是旧的"
                            : picked && entry.result && !entry.busy
                              ? used.get(entry.card.id) === takeOf(entry)?.id
                                ? "已放进剪辑"
                                : "有新的一条，还没选用"
                              : !entry.busy &&
                                  !entry.result &&
                                  entry.older.length
                                ? "改过内容，要重拍"
                                : (PLAIN[entry.label] ?? entry.label)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </nav>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          {tool && (
            <div
              ref={toolArea}
              className="border-primary/40 scroll-mt-20 space-y-3 rounded-xl border p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">
                  {MORE.find(([key]) => key === tool)?.[1]}
                </h2>
                <button
                  type="button"
                  className={`${button} min-h-10`}
                  onClick={() => openTool(undefined)}
                >
                  收起
                </button>
              </div>
              {tool !== "download" ? (
                tools[tool]
              ) : done.length ? (
                <div className="space-y-3 text-sm">
                  {done.map(({ card, number }) => (
                    <label
                      key={card.id}
                      className="flex min-h-9 items-center gap-2"
                    >
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={chosen[card.id] !== false}
                        onChange={(event) =>
                          choose({ ...chosen, [card.id]: event.target.checked })
                        }
                      />
                      第 {Number(number)} 段
                    </label>
                  ))}
                  <button
                    type="button"
                    className={`${primary} min-h-11`}
                    disabled={!saveIds.length || download.isPending}
                    onClick={() => download.mutate(saveIds)}
                  >
                    {download.isPending
                      ? "正在打包…"
                      : `下载 ${saveIds.length} 段`}
                  </button>
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">
                  还没有拍好的片段。
                </p>
              )}
            </div>
          )}
          {item && active && parts && (
            <>
              <div className="@container">
                <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_19rem] @5xl:grid-cols-[minmax(0,1fr)_24rem]">
                  <div className="min-w-0 space-y-4 @3xl:sticky @3xl:top-20 @3xl:z-10 @3xl:col-start-2 @3xl:row-start-1">
                    <ClipPlayer
                      projectId={projectId}
                      item={item}
                      playable={playable}
                      take={take}
                      takes={allTakes(item)}
                      numbers={numbers}
                      usedId={used.get(active.id)}
                      takeOf={takeOf}
                      onTake={(id) => setPicks({ ...picks, [active.id]: id })}
                      onActivate={onActivate}
                    >
                      {failure && !item.busy && (
                        <p role="alert" className="text-destructive text-sm">
                          上次没拍成：{failure} 积分已退回。
                        </p>
                      )}
                      {take && item.older.some(({ id }) => id === take.id) && (
                        <p className="rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
                          这条是改内容之前拍的。觉得还行就接着用，想按现在的内容来就重拍。改回原来的内容，它就重新算数。
                        </p>
                      )}
                      {take && (
                        <TakeNotes
                          review={review}
                          loading={quality.isPending}
                          onCheck={() => openTool("check")}
                        />
                      )}
                      <div className="flex flex-wrap gap-2">
                        {take &&
                          (used.get(active.id) === take.id ? (
                            <span className="inline-flex min-h-11 items-center text-sm text-emerald-700 dark:text-emerald-300">
                              已经放进剪辑
                            </span>
                          ) : (
                            <button
                              type="button"
                              className={`${button} min-h-11`}
                              disabled={busy || waiting.includes(take.id)}
                              onClick={() => use.mutate([take.id])}
                            >
                              {waiting.includes(take.id)
                                ? "检查完自动用上…"
                                : "就用这条"}
                            </button>
                          ))}
                        {!!playable.length && !quote && (
                          <button
                            type="button"
                            className={`${button} min-h-11`}
                            disabled={busy || item.busy || busyCard || !!issue}
                            title={issue ?? undefined}
                            onClick={() => ask.mutate([active.id])}
                          >
                            {take ? "重拍这一段，先报价" : "只拍这一段，先报价"}
                          </button>
                        )}
                        {take && (
                          <button
                            type="button"
                            className={`${button} min-h-11`}
                            title="觉得声音不对，给每句台词换成选好的音色"
                            onClick={() => openVoice(take.id)}
                          >
                            给这条配音
                          </button>
                        )}
                        {take && (
                          <a
                            className={`${button} inline-flex min-h-11 items-center`}
                            href={`/api/video-board-results/${encodeURIComponent(take.id)}/content?download=1`}
                            download
                          >
                            下载
                          </a>
                        )}
                      </div>
                    </ClipPlayer>
                    <section
                      ref={settings}
                      aria-label="这一段怎么拍"
                      className="border-border bg-card scroll-mt-20 rounded-xl border p-3"
                    >
                      {parts.settings}
                    </section>
                    {issue && !item.busy && (
                      <p
                        role="alert"
                        className="rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm"
                      >
                        这一段还不能拍：{issue}{" "}
                        {!hasModel ? (
                          <Link
                            className="underline"
                            href="/settings/ai-models#video"
                          >
                            去模型配置
                          </Link>
                        ) : /图/u.test(issue) && !/开场画面/u.test(issue) ? (
                          "在“这一段用到的”里加。"
                        ) : !active.prompt.trim() ? (
                          <button
                            type="button"
                            className="underline"
                            onClick={focusText}
                          >
                            去写
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="underline"
                            onClick={showSettings}
                          >
                            去改
                          </button>
                        )}
                      </p>
                    )}
                    {parts.notes}
                  </div>
                  <div className="min-w-0 space-y-4 @3xl:col-start-1 @3xl:row-start-1">
                    <ClipPrompt
                      key={active.id}
                      projectId={projectId}
                      card={active}
                      members={board.assets}
                      disabled={item.busy || busyCard}
                      onChange={changeCard}
                      onError={onError}
                      tools={DESKS.map(([name, label, hint]) => (
                        <button
                          key={name}
                          type="button"
                          title={hint}
                          className={`${button} border-primary/50 inline-flex min-h-11 items-center gap-2`}
                          onClick={() => onDesk(name)}
                        >
                          {name === "stage" ? (
                            <Users size={16} aria-hidden />
                          ) : (
                            <Clapperboard size={16} aria-hidden />
                          )}
                          {label}
                        </button>
                      ))}
                    >
                      {board.episodeSource && (
                        <p className="text-muted-foreground text-xs">
                          这里只改这一段怎么拍。剧情和台词要一起改时，
                          <Link
                            className="underline"
                            href={board.episodeSource.href}
                          >
                            去分镜改
                          </Link>
                          。
                        </p>
                      )}
                      {parts.optimize}
                      {parts.compare}
                    </ClipPrompt>
                    <ClipAssets
                      projectId={projectId}
                      card={active}
                      members={board.assets}
                      warnings={[
                        ...(board.episodeSource?.warnings ?? []),
                        ...(board.document.importWarnings ?? []),
                      ]}
                      unlisted={board.episodeSource?.assetsUnlisted}
                      sentIds={sentIds}
                      limit={parts.input.limit ?? VIDEO_BOARD_MAX_IMAGES}
                      shot={!!item.result}
                      work={work}
                      episode={episode}
                      disabled={item.busy || busyCard}
                      uploading={upload.message}
                      uploadError={upload.error}
                      onUpload={upload.run}
                      onChange={changeCard}
                      onError={onError}
                    />
                    {!!parts.voiceless?.length && (
                      <p className="rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
                        {parts.voiceless.join("、")}
                        还没有声音样本，每段的声音可能不一样。
                        <button
                          type="button"
                          className="ml-1 underline"
                          onClick={() => openTool("voices")}
                        >
                          去配一个
                        </button>
                      </p>
                    )}
                  </div>
                </div>
              </div>
              <details
                ref={details}
                className="border-border bg-card scroll-mt-20 rounded-xl border p-4"
              >
                <summary className="cursor-pointer font-semibold">
                  怎么拍
                  <span className="text-muted-foreground ml-2 text-xs font-normal">
                    站位机位、开场画面、和上一段的衔接，不改也能拍
                  </span>
                </summary>
                <div className="mt-4 space-y-4">
                  {parts.director}
                  {parts.anchors}
                  {parts.muse}
                  {parts.request}
                  {parts.head}
                </div>
              </details>
              {groups.some(({ cardId }) => cardId === active.id) && (
                <details
                  ref={records}
                  className="border-border bg-card rounded-xl border p-4"
                  open={lost?.card.id === active.id || undefined}
                >
                  <summary className="cursor-pointer font-semibold">
                    这一段的拍摄记录
                    <span className="text-muted-foreground ml-2 text-xs font-normal">
                      每次用的文字、给某一条配音、没拍成的再试
                    </span>
                  </summary>
                  <div className="mt-4 space-y-4">{parts.record}</div>
                </details>
              )}
            </>
          )}
        </div>
        {work && !embedded && (
          <div
            className={`min-w-0 lg:col-start-2 xl:col-start-3 xl:row-start-1 ${collapsed ? "xl:contents" : ""}`}
          >
            <ScreenplayDirectorPanel
              video={{
                clip: item ? Number(item.number) : undefined,
                shot: !!item?.result,
                updated: () => void refresh(),
              }}
              workspaceId={work}
              episode={episode}
              select={() => undefined}
              dirty={false}
              dirtyScript={false}
              jump={(target) =>
                router.push(`/screenplays/${work}?episode=${target}`)
              }
              open={director}
              show={showDirector}
              collapsed={collapsed}
              onCollapse={collapse}
              raised
            />
          </div>
        )}
      </div>
    </section>
  );
}

function TakeNotes({
  review,
  loading,
  onCheck,
}: {
  review?: QualityReview;
  loading: boolean;
  onCheck: () => void;
}) {
  const report = review?.report;
  const text =
    loading || review?.status === "queued" || review?.status === "running"
      ? "正在自动检查画面和声音…"
      : review?.status === "failed"
        ? "自动检查没做完，请自己看一遍。"
        : !report
          ? "还没检查，请自己看一遍人物、动作和台词。"
          : report.directorReview?.status === "failed"
            ? `自动检查觉得有问题：${report.directorReview.note}`
            : report.issues.length
              ? `自动检查觉得有问题：${report.issues.join("；")}`
              : report.directorReview?.status === "passed"
                ? "自动检查没发现问题。人物像不像、台词对不对，还是以你看的为准。"
                : "文件没问题。人物像不像、台词对不对，请自己看一遍。";
  return (
    <p className="text-muted-foreground text-sm">
      {text}{" "}
      <button type="button" className="underline" onClick={onCheck}>
        逐项核对
      </button>
    </p>
  );
}
