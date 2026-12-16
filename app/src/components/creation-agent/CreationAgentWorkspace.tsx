"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import {
  Bot,
  Clapperboard,
  ExternalLink,
  FileText,
  Film,
  ImageIcon,
  Layers3,
  Maximize2,
  MessageSquare,
  Minus,
  PanelRight,
  Plus,
  Send,
} from "lucide-react";
import Image from "next/image";
import { Button } from "@/components/ui/button";
import { ModelSelector } from "@/components/ai-models/model-selector";
import type {
  CreationConversation,
  CreationNode,
} from "@/lib/creation-conversation";

const stages = [
  { type: "script", label: "剧本", icon: FileText },
  { type: "asset", label: "共享资产", icon: ImageIcon },
  { type: "storyboard", label: "分集故事板", icon: Layers3 },
  { type: "video", label: "片段视频", icon: Clapperboard },
  { type: "export", label: "成片", icon: Film },
] as const;

const endpoint = "/api/creation-agent/conversation";
const active = new Set(["queued", "writing", "saving"]);

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...options });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error ?? "暂时无法连接创作工作区，请重试。");
  return data as T;
}

function newThread() {
  return "new-" + crypto.randomUUID();
}

export function CreationAgentWorkspace({ accountId }: { accountId: string }) {
  const [thread, setThread] = useState("new");
  const [restored, setRestored] = useState(false);
  const [snapshot, setSnapshot] = useState<CreationConversation>();
  const [open, setOpen] = useState(true);
  const [docked, setDocked] = useState(false);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [model, setModel] = useState<{ configId: string; modelId?: string }>();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [focusRequest, setFocusRequest] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const retryRequest = useRef<{ message: string; requestId: string } | null>(
    null
  );
  const syncGeneration = useRef(0);
  const key = "creation-agent-workspace:" + accountId;
  const pending = snapshot?.turns.some(
    ({ status }) => status === "queued" || status === "processing"
  );
  const run = snapshot?.run;

  useEffect(() => {
    const search = new URLSearchParams(window.location.search).get("project");
    const prior = search ?? localStorage.getItem(key) ?? "new";
    setThread(/^[A-Za-z0-9_-]{1,100}$/.test(prior) ? prior : "new");
    setRestored(true);
  }, [key]);

  useEffect(() => {
    if (!restored) return;
    localStorage.setItem(key, thread);
  }, [key, restored, thread]);

  useEffect(() => {
    if (!restored) return;
    const controller = new AbortController();
    let timer: number;
    const sync = async () => {
      const version = syncGeneration.current;
      try {
        const current = await request<CreationConversation>(
          endpoint + "?thread=" + encodeURIComponent(thread),
          { signal: controller.signal }
        );
        if (!controller.signal.aborted && version === syncGeneration.current)
          setSnapshot(current);
      } catch (cause) {
        if (!controller.signal.aborted && version === syncGeneration.current)
          setError(
            (prior) =>
              prior ||
              (cause instanceof Error ? cause.message : "状态读取失败。")
          );
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(sync, 2500);
      }
    };
    void sync();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [restored, thread, refreshToken]);

  const last = snapshot?.turns.at(-1);
  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [open, last?.id, last?.status, run?.status]);

  useEffect(() => {
    if (open && focusRequest) input.current?.focus();
  }, [focusRequest, open]);

  useEffect(() => {
    if (!position) return;
    function onResize() {
      const element = panel.current;
      if (!element) return;
      setPosition(
        (prior) => prior && clampPosition(prior.left, prior.top, element)
      );
    }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [position]);

  function chooseThread(id: string) {
    syncGeneration.current++;
    setThread(id);
    setSnapshot(undefined);
    setSelected("");
    setMessage("");
    setError("");
    setSending(false);
    retryRequest.current = null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = message.trim();
    if (!content || sending || pending) return;
    const requestId =
      retryRequest.current?.message === content
        ? retryRequest.current.requestId
        : crypto.randomUUID();
    retryRequest.current = { message: content, requestId };
    const version = ++syncGeneration.current;
    setSending(true);
    setError("");
    try {
      await request(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thread, requestId, message: content, ...model }),
      });
      if (version !== syncGeneration.current) return;
      setMessage((current) => (current.trim() === content ? "" : current));
      retryRequest.current = null;
      setSnapshot((prior) => {
        if (prior?.turns.some(({ id }) => id === requestId)) return prior;
        return {
          run: prior?.run ?? null,
          nodes: prior?.nodes ?? [],
          projects: prior?.projects ?? [],
          turns: [
            ...(prior?.turns ?? []),
            { id: requestId, message: content, status: "queued" },
          ],
        };
      });
      setRefreshToken((value) => value + 1);
    } catch (cause) {
      if (version === syncGeneration.current)
        setError(
          cause instanceof Error ? cause.message : "发送失败，点击发送重试。"
        );
    } finally {
      if (version === syncGeneration.current) setSending(false);
    }
  }

  function focusNode(id: string) {
    setSelected(id);
    const node = document.getElementById("creation-node-" + id);
    if (!node) return;
    if (window.innerWidth < 768) setOpen(false);
    node.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
    node.focus({ preventScroll: true });
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (
      !panel.current ||
      docked ||
      window.innerWidth < 768 ||
      event.button !== 0
    )
      return;
    const bounds = panel.current.getBoundingClientRect();
    drag.current = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current || !panel.current) return;
    setPosition(
      clampPosition(
        event.clientX - drag.current.x,
        event.clientY - drag.current.y,
        panel.current
      )
    );
  }

  const visibleNodes = snapshot?.nodes ?? [];
  const projectSelected =
    snapshot?.projects.find((project) => project.thread === thread)?.thread ??
    "";
  return (
    <main className="relative min-h-[calc(100dvh-5rem)] rounded-xl border border-zinc-800 bg-[#101318] text-zinc-100">
      <header className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-4 py-4 sm:px-6">
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-lg font-semibold">
            {run?.brief.title ?? "Agent 创作"}
          </h1>
          {run && (
            <p className="mt-1 text-xs text-zinc-400">
              {run.brief.aspectRatio} · {run.brief.style}
            </p>
          )}
        </div>
        {snapshot?.projects.length ? (
          <select
            className="max-w-48 rounded-lg border border-zinc-700 bg-[#181c23] px-3 py-2 text-sm"
            aria-label="切换创作项目"
            value={projectSelected}
            onChange={(event) => {
              if (event.target.value) chooseThread(event.target.value);
            }}
          >
            <option value="" disabled>
              {run ? "切换项目" : "打开已有项目"}
            </option>
            {snapshot.projects.map((project) => (
              <option key={project.id} value={project.thread}>
                {project.title}
              </option>
            ))}
          </select>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="border-zinc-700 bg-[#181c23] text-zinc-100 hover:bg-zinc-800 hover:text-white"
          onClick={() => {
            chooseThread(newThread());
            setOpen(true);
            setFocusRequest((value) => value + 1);
          }}
        >
          <Plus size={16} />
          新项目
        </Button>
      </header>

      <div className={open && docked ? "md:pr-[430px]" : undefined}>
        {run && active.has(run.status) && (
          <div
            role="status"
            className="border-b border-zinc-800 px-6 py-3 text-sm text-sky-300"
          >
            {run.status === "saving"
              ? "正在保存剧本、资产和分镜"
              : `正在制作 · 已处理 ${run.completedEpisodes ?? 0}/${run.brief.episodeCount} 集`}
          </div>
        )}
        {run?.error && (
          <div
            role="alert"
            className="border-b border-red-900 px-6 py-3 text-sm text-red-300"
          >
            {run.error}
            {run.retry ? " 可在对话回复“重试制作”。" : ""}
          </div>
        )}
        <div
          aria-label="创作画布"
          className="min-h-[65vh] overflow-auto [background-image:radial-gradient(#303744_1px,transparent_1px)] [background-size:22px_22px] p-4 sm:p-6"
        >
          {visibleNodes.length ? (
            <div className="grid min-w-[1050px] grid-cols-5 gap-4">
              {stages.map(({ type, label, icon: Icon }) => (
                <section
                  key={type}
                  aria-label={label}
                  className="rounded-xl border border-zinc-800 bg-[#13171e]/95 p-3"
                >
                  <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-zinc-200">
                    <Icon size={16} className="text-sky-300" />
                    {label}
                  </h2>
                  <div className="space-y-2">
                    {visibleNodes
                      .filter((node) => node.type === type)
                      .map((node) => (
                        <CanvasCard
                          key={node.id}
                          node={node}
                          active={selected === node.id}
                          related={visibleNodes
                            .find(({ id }) => id === selected)
                            ?.dependsOn?.includes(node.id)}
                          onSelect={() => setSelected(node.id)}
                        />
                      ))}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className="max-w-sm rounded-xl border border-zinc-800 bg-[#181c23] p-5">
              <h2 className="font-semibold">制作画布</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                剧本、资产、故事板和成片保存后会出现在这里。
              </p>
            </div>
          )}
        </div>
      </div>

      {!open && (
        <Button
          className="fixed right-5 bottom-5 z-40 bg-sky-300 text-[#101820] hover:bg-sky-200"
          onClick={() => {
            setOpen(true);
            setFocusRequest((value) => value + 1);
          }}
        >
          <MessageSquare size={17} />与 Agent 对话{pending ? " · 处理中" : ""}
        </Button>
      )}

      {open && (
        <aside
          ref={panel}
          role="region"
          aria-label="Agent 对话"
          style={
            !docked && position
              ? ({
                  "--agent-left": position.left + "px",
                  "--agent-top": position.top + "px",
                } as React.CSSProperties)
              : undefined
          }
          className={`fixed inset-0 z-40 flex flex-col border border-zinc-700 bg-[#181c23] text-zinc-100 shadow-2xl md:inset-auto md:w-[410px] ${docked ? "md:top-18 md:right-3 md:bottom-3" : position ? "md:top-[var(--agent-top)] md:left-[var(--agent-left)] md:h-[min(690px,calc(100dvh-7rem))] md:rounded-2xl" : "md:right-6 md:bottom-5 md:h-[min(690px,calc(100dvh-7rem))] md:rounded-2xl"}`}
        >
          <header className="flex shrink-0 items-center gap-2 border-b border-zinc-700 px-3 py-2">
            <div
              aria-label="拖动对话窗口"
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={() => {
                drag.current = null;
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
              className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-2 md:cursor-grab md:touch-none"
            >
              <Bot size={19} className="shrink-0 text-sky-300" />
              <h2 className="truncate text-sm font-semibold">Agent 对话</h2>
            </div>
            <button
              type="button"
              className="hidden rounded-md p-2 text-zinc-300 hover:bg-zinc-700 md:block"
              aria-label={docked ? "取消停靠" : "停靠到右侧"}
              onClick={() => setDocked((value) => !value)}
            >
              {docked ? <Maximize2 size={16} /> : <PanelRight size={16} />}
            </button>
            <button
              type="button"
              className="rounded-md p-2 text-zinc-300 hover:bg-zinc-700"
              aria-label="收起对话"
              onClick={() => setOpen(false)}
            >
              <Minus size={17} />
            </button>
          </header>

          <div
            ref={log}
            role="log"
            aria-label="创作对话记录"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4"
          >
            {!snapshot ? (
              <p role="status" className="text-sm text-zinc-400">
                正在恢复对话…
              </p>
            ) : (
              !snapshot.turns.length && (
                <p className="rounded-lg bg-zinc-800 p-3 text-sm leading-relaxed text-zinc-300">
                  {run
                    ? "告诉我下一步要做什么，比如“第 9 集分镜”或“查看制作进度”。"
                    : "发来故事设定或剧本文字，我会开始制作。影响结果的选择会在这里问你。"}
                </p>
              )
            )}
            {snapshot?.turns.map((turn) => (
              <div key={turn.id} className="space-y-3">
                <p className="ml-8 rounded-xl bg-[#26354a] px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap">
                  {turn.message}
                </p>
                <div className="mr-3 rounded-xl bg-[#202530] px-3 py-2 text-sm leading-relaxed">
                  {turn.receipt ? (
                    <>
                      <p className="break-words whitespace-pre-wrap">
                        {turn.receipt.text}
                      </p>
                      {turn.receipt.nodeId &&
                        visibleNodes.some(
                          ({ id }) => id === turn.receipt?.nodeId
                        ) && (
                          <button
                            type="button"
                            className="mt-2 text-sm text-sky-300 underline underline-offset-4"
                            onClick={() =>
                              turn.receipt?.nodeId &&
                              focusNode(turn.receipt.nodeId)
                            }
                          >
                            在画布查看
                          </button>
                        )}
                      {turn.receipt.href && (
                        <a
                          href={turn.receipt.href}
                          className="mt-2 ml-3 inline-flex text-sm text-sky-300 underline underline-offset-4"
                        >
                          打开产物
                        </a>
                      )}
                      {last?.id === turn.id &&
                        turn.receipt.pending?.budget !== undefined && (
                          <button
                            type="button"
                            className="mt-2 block rounded-md border border-sky-800 px-2 py-1 text-sky-200"
                            onClick={() => {
                              setMessage("确认");
                              setFocusRequest((value) => value + 1);
                            }}
                          >
                            用对话确认预算
                          </button>
                        )}
                      {turn.status === "failed" && (
                        <button
                          type="button"
                          className="mt-2 block rounded-md border border-zinc-600 px-2 py-1"
                          onClick={() => {
                            setMessage(turn.message);
                            setFocusRequest((value) => value + 1);
                          }}
                        >
                          编辑并重试
                        </button>
                      )}
                    </>
                  ) : (
                    <p role="status" className="text-zinc-300">
                      {turn.status === "queued"
                        ? "指令已排队…"
                        : "正在处理这条指令…"}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={submit}
            className="shrink-0 space-y-2 border-t border-zinc-700 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            {error && (
              <p role="alert" className="text-sm text-red-300">
                {error}{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setError("");
                    setRefreshToken((value) => value + 1);
                  }}
                >
                  重新读取
                </button>
              </p>
            )}
            <textarea
              ref={input}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              aria-label="输入制作指令"
              maxLength={6000}
              placeholder="输入故事设定、分集制作或修改要求…"
              rows={3}
              className="w-full resize-none rounded-lg border border-zinc-700 bg-[#101318] px-3 py-2 text-sm text-white placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-sky-300"
            />
            <div className="flex items-center justify-between gap-2">
              <ModelSelector
                category="LLM"
                value={model?.configId ?? ""}
                placeholder="使用默认对话模型"
                onChange={(configId, modelId) =>
                  setModel({ configId, modelId })
                }
              />
              <Button
                type="submit"
                disabled={!snapshot || !message.trim() || sending || pending}
                aria-busy={sending || pending || undefined}
                className="bg-sky-300 text-[#101820] hover:bg-sky-200"
              >
                <Send size={15} />
                {sending ? "正在发送…" : pending ? "正在处理…" : "发送"}
              </Button>
            </div>
          </form>
        </aside>
      )}
    </main>
  );
}

function clampPosition(left: number, top: number, element: HTMLElement) {
  return {
    left: Math.max(
      8,
      Math.min(left, window.innerWidth - element.offsetWidth - 8)
    ),
    top: Math.max(
      8,
      Math.min(top, window.innerHeight - element.offsetHeight - 8)
    ),
  };
}

function CanvasCard({
  node,
  active,
  related,
  onSelect,
}: {
  node: CreationNode;
  active: boolean;
  related?: boolean;
  onSelect: () => void;
}) {
  return (
    <article
      className={`rounded-lg border p-2.5 ${active || related ? "border-sky-400 bg-[#172c3b]" : "border-zinc-700 bg-[#202530]"}`}
    >
      {node.image && (
        <Image
          src={node.image}
          alt={node.title}
          width={192}
          height={110}
          unoptimized
          className="mb-2 h-24 w-full rounded-md object-cover"
        />
      )}
      <button
        type="button"
        id={"creation-node-" + node.id}
        aria-pressed={active}
        onClick={onSelect}
        className="block w-full rounded text-left text-sm font-medium break-words hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-300"
      >
        {node.title}
      </button>
      {node.detail && (
        <p className="mt-1 text-xs leading-relaxed text-zinc-300">
          {node.detail}
        </p>
      )}
      {node.href && (
        <a
          href={node.href}
          className="mt-2 inline-flex items-center gap-1 text-xs text-sky-300 underline-offset-2 hover:underline"
        >
          {node.type === "export" ? "播放或下载" : "打开"}
          <ExternalLink size={11} />
        </a>
      )}
    </article>
  );
}
