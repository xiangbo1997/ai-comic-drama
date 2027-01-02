"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, ArrowUp, X, Loader2 } from "lucide-react";
import {
  writingRequestMessages,
  requestLabels,
  type CreationConversation,
  type AgentWritingRequest,
} from "@/lib/creation-conversation";
import { reviewRequest } from "@/lib/clip-quote";
import { CreationChoices } from "../creation-agent/CreationChoices";
import type { ChoiceReply } from "@/lib/creation-choices";
import type { SceneSelection, ScriptEditor } from "@/lib/screenplay/scene-edit";
import type { WritingArtifactSnapshot } from "@/lib/screenplay/types";
import {
  selectionDigest,
  screenplayScenes,
  bodyOffsets,
} from "@/lib/screenplay/scenes";
import { RetryReport } from "./RetryReport";
import { ShotEditCard } from "../storyboard/ShotEditCard";
import type { BoardSelection, ShotCard } from "@/lib/storyboard-edit";
import { SceneEditCard } from "./SceneEditCard";
import { writingRequest } from "./writing-api";

export type ScriptRange = Omit<SceneSelection, "workspaceId" | "digest">;
type View = {
  thread: string;
  sessionId?: string;
  disabled?: boolean;
  conversation?: CreationConversation;
};
const api = "/api/creation-agent/conversation";
export function ScreenplayDirectorPanel({
  workspaceId,
  assets = false,
  video,
  edit,
  storyboard,
  script,
  episode,
  selection,
  select,
  draft,
  dirty,
  dirtyScript,
  jump,
  open,
  show,
  collapsed = false,
  onCollapse,
  raised = false,
}: {
  workspaceId: string;
  /** 在素材页里用。 */
  assets?: boolean;
  /** 在视频页里用。clip 是正在看的第几段，shot 表示这一段已经拍好。 */
  video?: { clip?: number; shot?: boolean; updated: () => void };
  /** 在剪辑页里用。clip 是剪辑里从头数的第几段。 */
  edit?: { clip?: number; updated: () => void };
  storyboard?: {
    selection: BoardSelection;
    /** 没发成功时，把上次选中的镜头选回来。 */
    restoreSelection?: () => void;
    label: string;
    revisionId: string;
    updated: (card: ShotCard) => void;
    jump: (id: string) => void;
  };
  script?: WritingArtifactSnapshot;
  episode?: number;
  selection?: ScriptRange;
  select: (s?: ScriptRange) => void;
  draft?: string;
  dirty: boolean;
  dirtyScript: boolean;
  jump: (episode: number, scene: number) => void;
  open: boolean;
  show: (v: boolean) => void;
  /** 电脑上把导演收成一个按钮，把地方让给正文。 */
  collapsed?: boolean;
  onCollapse?: (collapsed: boolean) => void;
  /** 手机底部已有主按钮时，打开导演的按钮放在那一栏里。 */
  raised?: boolean;
}) {
  const cache = useQueryClient();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const retry = useRef<{ key: string; requestId: string } | null>(null);
  const query = useQuery<View>({
    queryKey: ["script-director", workspaceId],
    queryFn: ({ signal }) =>
      writingRequest(
        api + "?workspace=" + encodeURIComponent(workspaceId),
        undefined,
        "GET",
        signal
      ),
    refetchInterval: (q) =>
      q.state.data?.disabled
        ? false
        : q.state.data?.conversation?.turns.some(
              (t) =>
                t.receipt?.editingScene ||
                t.status === "processing" ||
                t.status === "queued"
            )
          ? 1500
          : 6000,
    retry: false,
  });
  const view = query.data,
    chat = view?.conversation,
    turns = chat?.turns ?? [];
  const last = turns.findLast((t) => t.role !== "director");
  // 导演拍完主动说的结论也带按钮，它后面还没有新消息时能点。
  const newest = turns.at(-1);
  const clickable = (id: string) =>
    id === last?.id || (newest?.role === "director" && id === newest.id);
  const waiting = turns.some(
    (t) => t.status === "processing" || t.status === "queued"
  );
  const working = turns.some((t) => t.receipt?.editingScene);
  const disabled =
    busy ||
    working ||
    waiting ||
    !view?.thread ||
    !!query.error ||
    !!chat?.busyElsewhere;
  // 导演做完一件事，页面跟着更新。
  const wasWaiting = useRef(false);
  const clips = video ?? edit;
  const updated = clips?.updated;
  useEffect(() => {
    if (wasWaiting.current && !waiting) updated?.();
    wasWaiting.current = waiting;
  }, [waiting, updated]);
  const refresh = () => {
    void cache.invalidateQueries({ queryKey: ["screenplay", workspaceId] });
    void cache.invalidateQueries({
      queryKey: ["writing-history", workspaceId],
    });
  };
  const checkpoint = turns
    .map(
      (t) => t.receipt?.sceneEdit?.jobId + ":" + t.receipt?.sceneEdit?.status
    )
    .join(",");
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns.length, working, waiting, open, checkpoint]);
  useEffect(() => {
    if (checkpoint.includes("applied") || checkpoint.includes("restored"))
      void cache.invalidateQueries({ queryKey: ["screenplay", workspaceId] });
  }, [cache, checkpoint, workspaceId]);
  const scenes = screenplayScenes(script?.text ?? "");
  const local = dirtyScript
    ? screenplayScenes(draft ?? script?.text ?? "")
    : scenes;
  const dirtyScenes = scenes
    .filter(
      (s, i) =>
        s.text.replace(/\r\n/g, "\n") !== local[i]?.text.replace(/\r\n/g, "\n")
    )
    .map((s) => s.scene);
  const dirtyEpisode =
    dirtyScript &&
    (draft === undefined ||
      local.length !== scenes.length ||
      local.some((s, i) => s.scene !== scenes[i]?.scene));
  const stale = selection && selection.revisionId !== script?.revisionId;
  const conflict =
    selection && (dirtyEpisode || dirtyScenes.includes(selection.scene));
  const send = async (
    content: string,
    choiceReply?: ChoiceReply,
    writingRequest?: AgentWritingRequest
  ) => {
    if (disabled || !view || !content.trim()) return;
    setBusy(true);
    setError("");
    try {
      if (stale) throw Error("正文已更新，请重新选择要修改的内容。");
      const editor: ScriptEditor = {
        workspaceId,
        episode,
        revisionId: storyboard?.revisionId ?? script?.revisionId,
        board: storyboard?.selection,
        clip: video?.clip,
        cut: edit?.clip,
        dirty,
        dirtyEpisode,
        dirtyScenes,
      };
      if (selection && script && !writingRequest) {
        editor.selection = {
          ...selection,
          workspaceId,
          digest: await selectionDigest(
            script.text.slice(selection.start, selection.end)
          ),
        };
      }
      const body = {
        thread: view.thread,
        sessionId: view.sessionId,
        message: content.trim(),
        editor,
        choiceReply,
        writingRequest,
      };
      const key = JSON.stringify(body);
      if (retry.current?.key !== key)
        retry.current = { key, requestId: crypto.randomUUID() };
      await writingRequestApi({ ...body, requestId: retry.current.requestId });
      retry.current = null;
      if (!choiceReply && !writingRequest) setMessage("");
      select();
      await query.refetch();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "未能发送，输入已保留，请重试。"
      );
    } finally {
      setBusy(false);
    }
  };
  const title = edit
    ? "剪辑导演"
    : video
      ? "视频导演"
      : assets
        ? "素材导演"
        : storyboard
          ? "分镜导演"
          : "剧本导演";
  const approval = last?.receipt?.writingApproval;
  const label =
    storyboard?.label ??
    (clips
      ? [episode && `第 ${episode} 集`, clips.clip && `第 ${clips.clip} 段`]
          .filter(Boolean)
          .join(" · ")
      : undefined) ??
    (assets && episode ? `正在看第 ${episode} 集的素材` : undefined) ??
    (selection
      ? "第 " + selection.episode + " 集 · 第 " + selection.scene + " 场"
      : "选择一场或在正文划选几行");
  return (
    <>
      <button
        type="button"
        className={`bg-primary text-primary-foreground fixed right-4 bottom-5 z-20 flex items-center gap-2 rounded-full px-4 py-3 text-sm font-medium shadow-lg ${raised ? "max-lg:hidden" : ""} ${collapsed ? "" : "lg:hidden"}`}
        onClick={() => {
          show(true);
          onCollapse?.(false);
        }}
      >
        <Clapperboard size={17} />
        {view?.disabled
          ? "导演已关闭"
          : selection
            ? "修改第 " + selection.scene + " 场"
            : title}
      </button>
      <aside
        aria-label={title}
        className={
          (open ? "fixed inset-x-2 bottom-2 z-40 shadow-2xl " : "hidden ") +
          " bg-card border-border " +
          (open ? "flex " : "") +
          "h-[min(80dvh,760px)] min-w-0 flex-col overflow-hidden rounded-2xl border lg:sticky lg:col-start-3 lg:row-start-1 lg:max-h-[850px] lg:shadow-sm " +
          (onCollapse
            ? "lg:top-28 lg:h-[calc(100dvh-19rem)] lg:min-h-96 "
            : "lg:top-4 lg:h-[calc(100dvh-3rem)] ") +
          (collapsed ? "lg:hidden" : "lg:flex")
        }
      >
        <header className="border-border flex items-center gap-2 border-b p-4">
          <Clapperboard className="text-primary" size={19} />
          <strong>{title}</strong>
          <span className="text-muted-foreground ml-auto text-xs">
            {view?.disabled
              ? "已关闭"
              : working
                ? "正在改稿"
                : waiting
                  ? "处理中"
                  : ""}
          </span>
          <button
            type="button"
            className={`-m-1 p-2 ${onCollapse ? "" : "lg:hidden"}`}
            aria-label="收起导演"
            onClick={() => {
              show(false);
              onCollapse?.(true);
            }}
          >
            <X size={18} />
          </button>
        </header>
        {view?.disabled ? (
          <p className="p-4 text-sm">
            创作 Agent 已关闭。仍可手动编辑、查看历史和恢复版本。
          </p>
        ) : (
          <>
            <div
              ref={log}
              role="log"
              className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm leading-6 [overflow-wrap:anywhere]"
            >
              {query.isPending
                ? "正在读取对话…"
                : !turns.length && (
                    <p className="text-muted-foreground">
                      {edit
                        ? "告诉我想怎么剪，比如“第三段掐掉最后两秒”“配乐轻一点”“导出成片”。"
                        : video
                          ? "告诉我想怎么拍，比如“先试拍第一段”“第二段让妈妈换那件雨衣”“这一段就用刚拍的”。花积分的事我会先报价。"
                          : assets
                            ? "告诉我想改哪个人物、场景或道具，比如“把妈妈改成短发”“儿子换个年轻的声音”“这一集还缺什么图”。"
                            : storyboard
                              ? "选择一镜、连续几镜或整场，告诉我想怎么改。也可以直接说场号和镜号。"
                              : "可以讨论剧情，也可以选中一场，告诉我想怎么改。"}
                    </p>
                  )}
              {turns.map((t) => (
                <div key={t.id} className="space-y-2">
                  {t.role !== "director" && (
                    <p className="bg-primary/10 ml-auto w-fit max-w-[92%] rounded-xl rounded-tr-sm px-3 py-2 whitespace-pre-wrap">
                      {t.message}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">导演</p>
                  <p className="whitespace-pre-wrap">
                    {t.receipt?.text ?? t.activity ?? "正在核对作品…"}
                  </p>
                  {t.receipt?.retryReport && (
                    <RetryReport ticket={t.receipt.retryReport} />
                  )}
                  {t.receipt?.shotEdit && (
                    <ShotEditCard
                      card={t.receipt.shotEdit}
                      dirty={!!storyboard && dirty}
                      jump={
                        storyboard && t.receipt.shotEdit.episode === episode
                          ? storyboard.jump
                          : undefined
                      }
                      onDone={async (card) => {
                        await query.refetch();
                        if (card.current && card.episode === episode)
                          storyboard?.updated(card);
                      }}
                    />
                  )}
                  {(storyboard || assets || clips) && (
                    <div className="flex flex-wrap gap-2">
                      {t.receipt?.suggestions?.map((s) =>
                        "href" in s ? (
                          <a className="underline" key={s.label} href={s.href}>
                            {s.label}
                          </a>
                        ) : (
                          (assets || clips) &&
                          clickable(t.id) && (
                            <button
                              key={s.label}
                              type="button"
                              className="border-border hover:bg-secondary min-h-9 rounded-lg border px-3 disabled:opacity-50"
                              disabled={disabled}
                              onClick={() => void send(s.message)}
                            >
                              {s.label}
                            </button>
                          )
                        )
                      )}
                    </div>
                  )}
                  {t.receipt?.sceneEdit && (
                    <SceneEditCard
                      edit={t.receipt.sceneEdit}
                      dirty={
                        dirtyScript &&
                        t.receipt.sceneEdit.selection.episode === episode
                      }
                      onDone={() => {
                        refresh();
                        void query.refetch();
                      }}
                      jump={jump}
                    />
                  )}
                  {t.receipt?.questions &&
                    t.id === last?.id &&
                    !t.choicesExpired && (
                      <CreationChoices
                        turnId={t.id}
                        draftKey={"director:" + t.id}
                        questions={t.receipt.questions}
                        disabled={disabled}
                        acceptsRequest={t.receipt.acceptsRequest}
                        onSubmit={(m, r) => void send(m, r)}
                      />
                    )}
                  {t.status === "failed" && (
                    <button
                      className="underline"
                      onClick={() => {
                        setMessage(t.message);
                        storyboard?.restoreSelection?.();
                      }}
                    >
                      编辑并重试
                    </button>
                  )}
                </div>
              ))}
              {approval && (
                <button
                  className="bg-primary text-primary-foreground rounded-lg p-3"
                  disabled={disabled || dirty}
                  onClick={() =>
                    void send(
                      writingRequestMessages[approval.action],
                      undefined,
                      approval
                    )
                  }
                >
                  {requestLabels[approval.action][busy ? 1 : 0]}
                </button>
              )}
            </div>
            <div className="border-border space-y-2 border-t p-3">
              <div className="flex max-h-28 flex-wrap items-center gap-1.5 overflow-y-auto">
                {script?.text.trim() && !scenes.length && (
                  <p className="text-xs">
                    未识别到场次头。请另起一行写“场1-3
                    日内·客厅”（集号-场号，空格后写场景），也可以直接要求改整集。
                  </p>
                )}
                {scenes.map((h) => (
                  <button
                    type="button"
                    aria-pressed={selection?.scene === h.scene}
                    title={h.heading}
                    key={h.start}
                    className="aria-pressed:border-primary aria-pressed:bg-primary/10 min-h-9 rounded-lg border px-2 text-xs aria-pressed:font-bold"
                    onClick={() =>
                      select(
                        selection?.scene === h.scene
                          ? undefined
                          : {
                              ...bodyOffsets(h),
                              episode: h.episode,
                              scene: h.scene,
                              revisionId: script!.revisionId,
                            }
                      )
                    }
                  >
                    第 {h.scene} 场
                  </button>
                ))}
              </div>
              <p className="text-muted-foreground text-xs">
                {label}
                {(selection || !!storyboard?.selection.ids.length) && (
                  <button className="ml-2 underline" onClick={() => select()}>
                    清除选区
                  </button>
                )}
              </p>
              {video?.shot && episode && video.clip && (
                <button
                  type="button"
                  className="border-border hover:bg-secondary min-h-9 rounded-lg border px-3 text-sm disabled:opacity-50"
                  disabled={disabled}
                  onClick={() =>
                    void send(reviewRequest(episode, [video.clip!]))
                  }
                >
                  看看第 {video.clip} 段拍得怎么样
                </button>
              )}
              {storyboard && dirty && (
                <p role="alert">分镜尚未保存，请先保存后再改镜头。</p>
              )}
              {conflict && (
                <p className="text-sm" role="alert">
                  本场有修改，请先保存正文再改稿。
                </p>
              )}
              {(error || query.error || stale) && (
                <p role="alert" className="text-destructive text-sm">
                  {error || query.error?.message || "正文已更新，请重新选择。"}{" "}
                  <button
                    className="underline"
                    onClick={() => void query.refetch()}
                  >
                    刷新对话
                  </button>
                </p>
              )}
              <textarea
                className="border-border bg-background w-full resize-none rounded-xl border px-3 py-2 text-sm"
                aria-label="导演消息"
                rows={2}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                disabled={busy}
                placeholder="告诉导演想怎么改…"
                maxLength={6000}
              />
              <button
                type="button"
                className="bg-primary text-primary-foreground flex min-h-11 w-full items-center justify-center gap-2 rounded-xl text-sm font-medium disabled:opacity-60"
                disabled={disabled || !message.trim() || !!stale || !!conflict}
                onClick={() => void send(message)}
              >
                {busy || working || waiting ? (
                  <Loader2 className="animate-spin" size={16} />
                ) : (
                  <ArrowUp size={16} />
                )}
                {busy
                  ? "正在发送…"
                  : working
                    ? "正在处理改稿…"
                    : waiting
                      ? "导演正在处理…"
                      : "发给导演"}
              </button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
const writingRequestApi = (body: unknown) => writingRequest(api, body);
