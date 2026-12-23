"use client";
import { DirectorPanel } from "@/components/project-assistant/DirectorPanel";
import { AssistantMarkdown } from "@/components/project-assistant/AssistantMarkdown";
import { ProductionBatchesPanel } from "./ProductionBatchesPanel";
import {
  serialEpisodeCount,
  reextractSeriesMessage,
} from "@/lib/creation-conversation";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import {
  Bot,
  ChevronDown,
  Clapperboard,
  Clock3,
  ExternalLink,
  FileText,
  Film,
  ImageIcon,
  Layers3,
  Loader2,
  Maximize2,
  MessageSquare,
  Minus,
  PanelRight,
  Plus,
  Send,
} from "lucide-react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { ModelSelector } from "@/components/ai-models/model-selector";
import {
  creationHookRecoveryLabel,
  creationRunError,
  type CreationRun,
} from "@/lib/creation-agent";
import {
  seriesConfirmation,
  type CreationConversation,
  type CreationNode,
  type CreationReceipt,
} from "@/lib/creation-conversation";
import { CreationSeriesProgress } from "./CreationSeriesProgress";
import { AssetDecisions } from "@/components/assets/AssetDecisions";

const ReplyText = memo(AssistantMarkdown);

const stages = [
  { type: "script", label: "剧本", icon: FileText },
  { type: "asset", label: "共享资产", icon: ImageIcon },
  { type: "storyboard", label: "分集故事板", icon: Layers3 },
  { type: "video", label: "片段视频", icon: Clapperboard },
  { type: "export", label: "成片", icon: Film },
] as const;

const planReadError = "请先读取当前全剧计划，核对集数后再确认制作。";
const endpoint = "/api/creation-agent/conversation";
const active = new Set(["queued", "writing", "saving"]);
const screenplayStageLinks = [
  ["requirements", "故事需求"],
  ["skeleton", "骨架与人物"],
  ["plan", "全剧规划"],
  ["script", "分集写作"],
  ["review", "审阅与下载"],
] as const;

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const timeout = AbortSignal.timeout(15_000);
  const signal = options?.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  const response = await fetch(path, { ...options, cache: "no-store", signal });
  if (response.status === 401) throw new Error("登录已失效，请重新登录。");
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new Error(data?.error ?? "创作工作区暂时无法响应，请稍后重试。");
  return data as T;
}

function newThread() {
  return "new-" + crypto.randomUUID();
}

export function CreationAgentWorkspace({ accountId }: { accountId: string }) {
  // 登录回跳时浏览器地址可能还停在登录页，按路由中的项目打开会话。
  const params = useSearchParams();
  const project = params.get("project");
  const session = params.get("session");
  return (
    <AccountWorkspace
      key={accountId + ":" + (project ?? "")}
      accountId={accountId}
      project={project}
      initialSession={
        session && /^[a-f0-9-]{36}$/i.test(session) ? session : ""
      }
    />
  );
}

function AccountWorkspace({
  accountId,
  project,
  initialSession,
}: {
  accountId: string;
  project: string | null;
  initialSession: string;
}) {
  const key = "creation-agent-workspace:" + accountId;
  const [thread, setThread] = useState(() => {
    if (typeof window === "undefined") return "new";
    const prior = project ?? localStorage.getItem(key) ?? "new";
    return /^[A-Za-z0-9_-]{1,100}$/.test(prior) ? prior : "new";
  });
  const [snapshot, setSnapshot] = useState<CreationConversation>();
  const [sessionId, setSessionId] = useState(initialSession);
  const draftKey = key + ":draft:" + thread + ":";
  const [lastReadAt, setLastReadAt] = useState(0);
  const [open, setOpen] = useState(true);
  const [docked, setDocked] = useState(true);
  const [managing, setManaging] = useState(false);
  const management = useRef<HTMLElement>(null);
  const seriesDetails = useRef<HTMLDetailsElement>(null);
  const [expandedAssets, setExpandedAssets] = useState<string>();
  const [selected, setSelected] = useState("");
  const openedClipLink = useRef(false);
  const [message, setMessage] = useState("");
  const [model, setModel] = useState<{ configId: string; modelId?: string }>();
  const [sendingMessage, setSendingMessage] = useState("");
  const sending = Boolean(sendingMessage);
  const [sendError, setSendError] = useState("");
  const [readError, setReadError] = useState("");
  const [reading, setReading] = useState(false);
  const [repairToken, setRepairToken] = useState<string>();
  const [focusRequest, setFocusRequest] = useState(0);
  const [refreshToken, setRefreshToken] = useState(0);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const latestReply = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const retryRequest = useRef<{
    message: string;
    requestId: string;
    retryToken?: string;
    seriesId?: string;
    configId?: string;
    modelId?: string;
  } | null>(null);
  const sendingRef = useRef(false);
  const syncGeneration = useRef(0);
  const pendingTurn = snapshot?.turns.find(
    ({ status }) => status === "queued" || status === "processing"
  );
  const pending = !!pendingTurn || !!snapshot?.busyElsewhere;
  const batches = snapshot?.productionBatches;
  const batchPanel = useRef<HTMLDivElement>(null);
  const seriesReceipt =
    snapshot?.series ??
    (batches
      ? undefined
      : snapshot?.turns.findLast((turn) => turn.receipt?.series)?.receipt);
  const series = seriesReceipt?.series;
  const activeMessage = sendingMessage || pendingTurn?.message || "";
  const run = snapshot?.run;
  const repairing =
    !!repairToken && repairToken === run?.retry?.token && (sending || pending);
  const error = readError || sendError;

  function refresh() {
    setReading(true);
    setRefreshToken((value) => value + 1);
  }

  useEffect(() => {
    localStorage.setItem(key, thread);
  }, [key, thread]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    const sync = async () => {
      const version = syncGeneration.current;
      try {
        const current = await request<CreationConversation>(
          endpoint +
            "?thread=" +
            encodeURIComponent(thread) +
            (sessionId ? "&session=" + encodeURIComponent(sessionId) : ""),
          { signal: controller.signal }
        );
        if (controller.signal.aborted || version !== syncGeneration.current)
          return;
        setSnapshot(current);
        setLastReadAt(Date.now());
        setReadError("");
        if (
          current.productionBatches ||
          (current.series?.pending?.seriesId &&
            current.series.pending.seriesId === current.series.series?.id)
        )
          setSendError((prior) => (prior === planReadError ? "" : prior));
        const submitted = retryRequest.current;
        // 发送回执丢失时，用同一请求号确认后台已接单，保留用户随后输入的文字。
        if (
          submitted &&
          current.turns.some(({ id }) => id === submitted.requestId)
        ) {
          retryRequest.current = null;
          setSendError("");
          if (!submitted.retryToken)
            setMessage((value) =>
              value.trim() === submitted.message ? "" : value
            );
        }
      } catch (cause) {
        if (!controller.signal.aborted && version === syncGeneration.current)
          setReadError(
            cause instanceof TypeError ||
              (cause instanceof Error && cause.name === "TimeoutError")
              ? "连接中断，暂时无法读取制作状态。"
              : cause instanceof Error
                ? cause.message
                : "暂时无法读取制作状态。"
          );
      } finally {
        if (!controller.signal.aborted) {
          if (version === syncGeneration.current) setReading(false);
          timer = window.setTimeout(sync, 2500);
        }
      }
    };
    void sync();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [thread, sessionId, refreshToken]);

  const last = snapshot?.turns.at(-1);
  useEffect(() => {
    if (!snapshot || openedClipLink.current) return;
    openedClipLink.current = true;
    const target = window.location.hash.slice(1);
    if (
      snapshot.nodes.some((node) => node.id === target && node.clips?.length)
    ) {
      focusNode(target);
    }
  }, [snapshot]);
  useEffect(() => {
    const list = log.current;
    const reply = latestReply.current;
    if (!open || !list || !reply) return;
    // 长回复从开头读，短回复随对话到底部。后台制作进度变化不打断阅读。
    list.scrollTop +=
      reply.getBoundingClientRect().top - list.getBoundingClientRect().top - 16;
  }, [open, last?.id, last?.status]);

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
    const url = new URL(window.location.href);
    url.searchParams.set("project", id);
    url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
    setSessionId("");
    setThread(id);
    setSnapshot(undefined);
    setSelected("");
    setManaging(false);
    setMessage("");
    setSendError("");
    setReadError("");
    setReading(false);
    setRepairToken(undefined);
    setSendingMessage("");
    sendingRef.current = false;
    retryRequest.current = null;
  }

  function chooseSession(id: string) {
    if (sendingRef.current || id === sessionId) return;
    if (message) sessionStorage.setItem(draftKey + sessionId, message);
    else sessionStorage.removeItem(draftKey + sessionId);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("session", id);
    else url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
    syncGeneration.current++;
    setSessionId(id);
    setSnapshot(undefined);
    setReadError("");
    setSendError("");
    setReading(false);
    setRepairToken(undefined);
    retryRequest.current = null;
    setMessage(sessionStorage.getItem(draftKey + id) ?? "");
    sessionStorage.removeItem(draftKey + id);
    setFocusRequest((value) => value + 1);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(message.trim());
  }

  async function send(content: string, retryToken?: string) {
    if (!content || sendingRef.current || pending) return;
    const confirming =
      !!seriesConfirmation(content) || content === reextractSeriesMessage;
    if (confirming && batches && !snapshot?.series && !readError) {
      batchPanel.current?.scrollIntoView({ block: "nearest" });
      batchPanel.current?.focus({ preventScroll: true });
      setSendError("");
      return;
    }
    if (
      confirming &&
      (readError ||
        !snapshot?.series ||
        series?.status !== "awaiting_confirmation" ||
        !series.id ||
        seriesReceipt?.pending?.command !== "series" ||
        seriesReceipt.pending.seriesId !== series.id)
    ) {
      setSendError(planReadError);
      return;
    }
    const seriesId = confirming ? series?.id : undefined;
    const prior = retryRequest.current;
    const submission =
      prior?.message === content &&
      prior.retryToken === retryToken &&
      prior.seriesId === seriesId
        ? prior
        : {
            message: content,
            requestId: crypto.randomUUID(),
            retryToken,
            seriesId,
            ...model,
          };
    retryRequest.current = submission;
    const { requestId } = submission;
    const version = ++syncGeneration.current;
    sendingRef.current = true;
    setSendingMessage(content);
    setRepairToken(retryToken);
    setSendError("");
    try {
      await request(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          thread,
          sessionId: sessionId || undefined,
          ...submission,
        }),
      });
      if (version !== syncGeneration.current) return;
      if (!retryToken)
        setMessage((current) => (current.trim() === content ? "" : current));
      retryRequest.current = null;
      setSnapshot((prior) => {
        if (prior?.turns.some(({ id }) => id === requestId)) return prior;
        return {
          run: prior?.run ?? null,
          series: prior?.series,
          productionBatches: prior?.productionBatches,
          nodes: prior?.nodes ?? [],
          projects: prior?.projects ?? [],
          sessions: prior?.sessions,
          turns: [
            ...(prior?.turns ?? []),
            { id: requestId, message: content, status: "queued" },
          ],
        };
      });
      refresh();
    } catch (cause) {
      if (version !== syncGeneration.current) return;
      if (retryRequest.current?.requestId === requestId) {
        setSendError(
          cause instanceof TypeError ||
            (cause instanceof Error && cause.name === "TimeoutError")
            ? "发送回执暂时未收到。可读取制作状态，或用原操作重试。"
            : cause instanceof Error
              ? cause.message
              : "发送失败，请重试。"
        );
      }
      refresh();
    } finally {
      if (version === syncGeneration.current) {
        sendingRef.current = false;
        setSendingMessage("");
      }
    }
  }

  function openManagement() {
    if (window.innerWidth < 768) setOpen(false);
    setDocked(true);
    setManaging(true);
    requestAnimationFrame(() => {
      // 仅从本次制作的确认、停止或下载入口直达详情，轮询不会将其展开。
      if (seriesDetails.current && !run?.error)
        seriesDetails.current.open = true;
      management.current?.scrollIntoView({ block: "start" });
      management.current?.focus({ preventScroll: true });
    });
  }

  function focusNode(id: string) {
    setSelected(id);
    const node = document.getElementById("creation-node-" + id);
    if (!node) return;
    // 手机长画布上只滚到标题会将播放器留在视口外，预留导航栏和选镜空间。
    const showPlayer = id.startsWith("video:");
    if (window.innerWidth < 768 || showPlayer) setOpen(false);
    node.scrollIntoView({
      block: showPlayer && window.innerWidth < 768 ? "start" : "nearest",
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

  const nodes = snapshot?.nodes ?? [];
  const firstPlayable = nodes.find((node) => node.clips?.length);
  const decisions =
    series?.assetDecisions ??
    snapshot?.turns.findLast((turn) => turn.receipt?.decisions)?.receipt
      ?.decisions;
  const skipped = new Set(
    decisions?.flatMap((d) =>
      !d.selected && d.assetId ? ["asset:" + d.assetId] : []
    )
  );
  const optional = nodes.filter(
    (node) =>
      skipped.has(node.id) && !node.image && node.detail === "资产设定已保存"
  );
  const assetScope = thread + ":" + (series?.id ?? "");
  const showAll = expandedAssets === assetScope;
  const visibleNodes = showAll
    ? nodes
    : nodes.filter((node) => !optional.includes(node));
  const projectSelected =
    snapshot?.projects.find((project) => project.thread === thread)?.thread ??
    "";
  const recovery =
    run?.status === "stopped"
      ? "从检查点继续制作"
      : run && creationHookRecoveryLabel(run);
  const localWorkspace = run?.writingWorkspaceId ?? run?.result?.screenplayId;
  const fullScript = snapshot?.fullScript;
  const workspaceId = fullScript?.workspaceId ?? localWorkspace;
  const scriptHref =
    workspaceId &&
    `/screenplays/${encodeURIComponent(workspaceId)}?stage=${fullScript || run?.serialProgress ? "script" : "requirements"}`;
  const planMessage = "规划全剧成片，每集一个 MP4";
  const assetPlanMessage = "资产提取 Agent 分析一下";
  const planning = activeMessage === planMessage;
  const planningAssets = activeMessage === assetPlanMessage;
  const running = active.has(run?.status ?? "");
  // 当前提问和旧制作任务相互独立。只有相关任务的结果和需要用户决定的事项进入对话。
  const currentProduction =
    (!last && !sessionId) ||
    !!last?.receipt?.series ||
    activeMessage === planMessage ||
    !!seriesConfirmation(activeMessage);
  const seriesAction =
    currentProduction && !running && !run?.error && !readError
      ? productionSummary(seriesReceipt)
      : undefined;
  const showRunError =
    !!run?.error &&
    !readError &&
    (currentProduction ||
      last?.director?.plan.toolCalls.includes("create_creation_run") ||
      last?.receipt?.intent?.command === "retry");
  const feedback = (error || reading) && (
    <div className="flex max-h-20 flex-wrap items-center gap-x-2 overflow-auto text-sm wrap-anywhere">
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      <button
        type="button"
        className="text-sky-300 underline disabled:no-underline"
        disabled={reading}
        aria-busy={reading}
        onClick={refresh}
      >
        {reading ? "正在读取制作状态…" : "重新读取制作状态"}
      </button>
    </div>
  );
  const seriesNotice = seriesReceipt && series && (
    <CreationSeriesProgress
      receipt={seriesReceipt}
      activeMessage={activeMessage}
      stale={!!readError}
      refreshing={reading}
      refresh={refresh}
      send={(content) => void send(content)}
      creationRunStatus={run?.status}
    />
  );
  const runNotice = run && (
    <>
      <CreationRunProgress
        run={run}
        lastReadAt={lastReadAt}
        stale={!!readError}
      />
      {run.error && (
        <div className="space-y-2 rounded-lg bg-[#202530] p-3 text-sm text-red-300">
          <p role="alert" className="max-h-32 overflow-auto">
            {creationRunError(run)}
          </p>
          {run.retry && (
            <Button
              type="button"
              variant="outline"
              className="h-auto border-zinc-600 bg-transparent whitespace-normal text-zinc-100"
              disabled={
                sending ||
                pending ||
                !!readError ||
                series?.status === "stopping"
              }
              aria-busy={repairing || undefined}
              onClick={() => void send("重试制作", run.retry?.token)}
            >
              {repairing
                ? `正在提交${recovery ?? "制作重试"}…`
                : (recovery ?? "重试制作")}
            </Button>
          )}
        </div>
      )}
    </>
  );

  return (
    <div
      className={`relative min-h-full bg-[#101318] text-zinc-100 ${open && docked ? "md:grid md:h-full md:min-h-[420px] md:grid-cols-[minmax(0,1fr)_clamp(360px,35vw,560px)] md:grid-rows-[minmax(0,1fr)]" : ""}`}
    >
      <div className={`min-w-0 ${open && docked ? "md:overflow-auto" : ""}`}>
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-800 px-4 py-3 sm:px-6">
          <div className="mr-auto min-w-0">
            <h1 className="truncate text-lg font-semibold">
              {(!series && fullScript?.title) ||
                run?.brief.title ||
                "Agent 创作"}
            </h1>
            {run && (
              <p className="mt-1 text-xs text-zinc-400">
                {run.brief.aspectRatio} · {run.brief.style}
              </p>
            )}
          </div>
          {workspaceId && (
            <div className="order-last flex w-full flex-wrap items-center gap-x-3 gap-y-1">
              <a
                href={scriptHref}
                className="inline-flex min-h-9 items-center gap-1 text-sm text-sky-200 hover:underline"
              >
                <FileText size={15} aria-hidden /> 打开完整剧本
                {fullScript && `（${fullScript.total} 集）`}
              </a>
              <nav
                aria-label="剧本撰写阶段"
                className="flex min-w-0 flex-wrap gap-x-1"
              >
                {screenplayStageLinks.map(([stage, label]) => (
                  <a
                    key={stage}
                    href={`/screenplays/${encodeURIComponent(workspaceId)}?stage=${stage}`}
                    className="inline-flex min-h-9 items-center rounded-md px-2 text-sm text-zinc-300 hover:bg-zinc-800"
                  >
                    {label}
                  </a>
                ))}
              </nav>
              {batches
                ? batches.batches.map((b) => (
                    <a
                      key={b.workspaceId}
                      href={`/screenplays/${encodeURIComponent(b.workspaceId)}/series`}
                      className="inline-flex min-h-9 items-center gap-1 text-sm text-sky-200 hover:underline"
                    >
                      <Film size={15} aria-hidden /> 第 {b.first}–{b.last}{" "}
                      集制作台
                    </a>
                  ))
                : localWorkspace && (
                    <a
                      href={`/screenplays/${encodeURIComponent(localWorkspace)}/series`}
                      className="inline-flex min-h-9 items-center gap-1 text-sm text-sky-200 hover:underline"
                    >
                      <Film size={15} aria-hidden />{" "}
                      {fullScript && workspaceId !== localWorkspace
                        ? "打开本批制作台"
                        : "打开全剧制作台"}
                    </a>
                  )}
            </div>
          )}
          <button
            type="button"
            className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm text-zinc-300 hover:bg-zinc-800"
            aria-expanded={managing}
            onClick={() => setManaging(!managing)}
          >
            制作管理{" "}
            <ChevronDown size={14} className={managing ? "rotate-180" : ""} />
          </button>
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

        {managing && (
          <section
            ref={management}
            aria-label="制作管理"
            tabIndex={-1}
            className="space-y-3 border-b border-zinc-700 px-4 py-3 outline-none sm:px-6"
          >
            <div className="flex flex-wrap items-center gap-3">
              <ModelSelector
                category="LLM"
                size="sm"
                value={model?.configId ?? ""}
                placeholder="默认对话模型"
                onChange={(configId, modelId) =>
                  setModel({ configId, modelId })
                }
              />
              {!series && !batches && (
                <div className="flex flex-wrap items-center gap-x-4 text-xs">
                  <button
                    type="button"
                    title={
                      run
                        ? "先看计划，再确认制作"
                        : "补充故事和集数，每集一个 MP4"
                    }
                    className="inline-flex min-h-8 items-center gap-1 text-sky-200 hover:underline disabled:opacity-60"
                    disabled={!snapshot || sending || pending || !!readError}
                    aria-busy={planning || undefined}
                    onClick={() => {
                      if (run) {
                        void send(planMessage);
                        return;
                      }
                      setOpen(true);
                      setMessage((value) =>
                        value.includes(planMessage)
                          ? value
                          : (value ? value + "\n" : "") + planMessage + "。\n"
                      );
                      setFocusRequest((value) => value + 1);
                    }}
                  >
                    <Film size={14} aria-hidden="true" />
                    {planning ? "正在规划全剧成片…" : "规划全剧成片"}
                  </button>
                  {run?.result && (
                    <button
                      type="button"
                      className="inline-flex min-h-8 items-center gap-1 text-sky-200 hover:underline disabled:opacity-60"
                      disabled={sending || pending || !!readError}
                      aria-busy={planningAssets || undefined}
                      onClick={() => void send(assetPlanMessage)}
                    >
                      <ImageIcon size={14} aria-hidden />
                      {planningAssets ? "正在分析资产…" : "分析关键资产"}
                    </button>
                  )}
                </div>
              )}
            </div>
            {!open && feedback}
            {runNotice}
            {seriesNotice && (
              <details ref={seriesDetails} className="text-sm">
                <summary className="min-h-10 cursor-pointer py-2.5 text-sky-200">
                  全剧成片进度
                </summary>
                {seriesNotice}
              </details>
            )}
            {!series && <AssetDecisions decisions={decisions} />}
            {run && (
              <DirectorPanel
                key={thread + run.id}
                query={"thread=" + encodeURIComponent(thread)}
                revision={
                  last?.id +
                  "-" +
                  last?.status +
                  "-" +
                  run.status +
                  "-" +
                  series?.status
                }
                disabled={sending || pending || !!readError}
                activeMessage={activeMessage}
                onCommand={(content) => void send(content)}
              />
            )}
          </section>
        )}
        <div
          aria-label="创作画布"
          className="min-h-[65vh] overflow-auto [background-image:radial-gradient(#303744_1px,transparent_1px)] [background-size:22px_22px] p-4 sm:p-6"
        >
          {visibleNodes.length ? (
            <div className="grid gap-3 md:min-w-[880px] md:grid-cols-5">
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
                  {type === "asset" && optional.length > 0 && (
                    <button
                      type="button"
                      className="mb-2 min-h-10 text-xs text-sky-200 underline"
                      aria-expanded={showAll}
                      onClick={() =>
                        setExpandedAssets(showAll ? undefined : assetScope)
                      }
                    >
                      {showAll
                        ? "收起略过的资产"
                        : "查看略过的 " + optional.length + " 项资产"}
                    </button>
                  )}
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
            if (seriesDetails.current) seriesDetails.current.open = false;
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
          className={`fixed inset-0 z-40 flex min-w-0 flex-col bg-[#181c23] text-zinc-100 md:inset-auto ${docked ? "md:static md:z-auto md:border-l md:border-zinc-700" : "md:h-[min(690px,calc(100dvh-7rem))] md:w-[410px] md:rounded-2xl md:border md:border-zinc-700 md:shadow-2xl " + (position ? "md:top-[var(--agent-top)] md:left-[var(--agent-left)]" : "md:right-6 md:bottom-5")}`}
        >
          <header className="flex shrink-0 items-center gap-1 border-b border-zinc-700/70 px-2 py-1.5">
            <div
              aria-label={docked ? undefined : "拖动对话窗口"}
              onPointerDown={startDrag}
              onPointerMove={moveDrag}
              onPointerUp={() => {
                drag.current = null;
              }}
              onLostPointerCapture={() => {
                drag.current = null;
              }}
              className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-2 ${docked ? "" : "md:cursor-grab md:touch-none"}`}
            >
              <Bot
                size={19}
                className="shrink-0 text-sky-300 max-[350px]:hidden"
              />
              {sessionId || snapshot?.sessions?.length ? (
                <select
                  aria-label="切换会话"
                  value={sessionId}
                  disabled={sending}
                  onPointerDown={(event) => event.stopPropagation()}
                  onChange={(event) => chooseSession(event.target.value)}
                  className="max-w-full min-w-0 truncate rounded bg-[#181c23] py-1 text-sm"
                >
                  <option value="">原会话</option>
                  {sessionId &&
                    !snapshot?.sessions?.some(({ id }) => id === sessionId) && (
                      <option value={sessionId}>新会话</option>
                    )}
                  {snapshot?.sessions?.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              ) : (
                <h2 className="truncate text-sm font-semibold">Agent 对话</h2>
              )}
            </div>
            <button
              type="button"
              disabled={
                !snapshot || sending || !snapshot.turns.length || !!readError
              }
              className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs text-sky-200 hover:bg-zinc-700 disabled:opacity-50"
              onClick={() => chooseSession(crypto.randomUUID())}
            >
              <Plus size={14} aria-hidden />
              新建会话
            </button>
            {firstPlayable && (
              <button
                type="button"
                className="min-h-10 shrink-0 rounded-md px-1.5 text-xs text-sky-200 hover:bg-zinc-700"
                onClick={() => focusNode(firstPlayable.id)}
              >
                查看片段
              </button>
            )}
            <button
              type="button"
              className="hidden rounded-md p-2 text-zinc-300 hover:bg-zinc-700 md:block"
              aria-label={docked ? "取消停靠" : "停靠到右侧"}
              title={docked ? "切换为可拖动窗口" : "停靠到右侧"}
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
            className="min-h-0 flex-1 space-y-7 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere] md:px-5"
          >
            {!snapshot && !readError ? (
              <p role="status" className="text-sm text-zinc-400">
                正在恢复对话…
              </p>
            ) : (
              snapshot &&
              !snapshot.turns.length &&
              (!run?.error || sessionId) &&
              !seriesAction &&
              !batches &&
              !running && (
                <p className="text-sm leading-relaxed text-zinc-300">
                  {sessionId
                    ? "新会话会接着本项目的创作讨论。想从哪里继续？"
                    : run
                      ? "想让这部作品接下来怎么改？"
                      : "告诉我你想做什么故事，或者直接发来原稿。"}
                </p>
              )
            )}
            {snapshot?.turns.map((turn) =>
              batches &&
              turn.id === last?.id &&
              turn.status === "failed" &&
              turn.receipt?.text.includes("主模型回复超时") &&
              serialEpisodeCount(turn.message) === batches.total ? (
                <div key={turn.id} ref={latestReply} className="text-sm">
                  <p>
                    已找到 {batches.total} 集剧本及制作计划，无需重发写作请求。
                  </p>
                  <details className="mt-1 text-zinc-400">
                    <summary className="cursor-pointer py-1">
                      查看此前超时的写作消息
                    </summary>
                    <SentMessage message={turn.message} />
                    <p>{turn.receipt.text}</p>
                    <button
                      type="button"
                      className="py-2 text-sky-200"
                      onClick={() => {
                        setMessage(turn.message);
                        setFocusRequest((v) => v + 1);
                      }}
                    >
                      编辑并重试
                    </button>
                  </details>
                </div>
              ) : (
                <div key={turn.id} className="space-y-4">
                  <SentMessage message={turn.message} />
                  <div
                    ref={last?.id === turn.id ? latestReply : undefined}
                    className="text-sm leading-relaxed"
                  >
                    {turn.receipt ? (
                      <>
                        {turn.id === last?.id &&
                        seriesAction &&
                        turn.receipt.series &&
                        series?.id === turn.receipt.series.id &&
                        !turn.receipt.intent ? null : (
                          <ReplyText content={chatReply(turn.receipt)} />
                        )}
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
                          !turn.receipt.series &&
                          Boolean(turn.receipt.suggestions?.length) && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {turn.receipt.suggestions?.map((suggestion) =>
                                "href" in suggestion ? (
                                  <a
                                    key={suggestion.label}
                                    href={suggestion.href}
                                    className="py-1 text-sky-200 underline underline-offset-4"
                                  >
                                    {suggestion.label}
                                  </a>
                                ) : (
                                  <button
                                    key={suggestion.label}
                                    type="button"
                                    className="py-1 text-sky-200 underline underline-offset-4 disabled:opacity-60"
                                    disabled={sending || pending || !!readError}
                                    aria-busy={
                                      sendingMessage === suggestion.message ||
                                      undefined
                                    }
                                    onClick={() =>
                                      void send(suggestion.message)
                                    }
                                  >
                                    {sendingMessage === suggestion.message
                                      ? "正在" + suggestion.label + "…"
                                      : suggestion.label}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        {last?.id === turn.id &&
                          turn.receipt.pending?.command !== "series" &&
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
                          : turn.longRunning
                            ? "主 Agent 仍在处理，稍后可回来查看，无需重复发送。"
                            : "正在处理这条指令…"}
                      </p>
                    )}
                  </div>
                </div>
              )
            )}
            {run?.serialProgress && !readError && (
              <div role="status" className="text-sm text-zinc-300">
                <p>{run.error ?? run.serialProgress}</p>
                <p>
                  已保存 {run.completedEpisodes ?? 0}/{run.brief.episodeCount}{" "}
                  集正文
                </p>
                {run.writingWorkspaceId && (
                  <a
                    href={`/screenplays/${run.writingWorkspaceId}?stage=script`}
                    className="inline-flex min-h-10 items-center text-sky-200 underline"
                  >
                    阅读分集剧本
                  </a>
                )}
                {run.serialReview && (
                  <details className="my-2 max-w-full rounded border border-zinc-700 px-3 break-words">
                    <summary className="cursor-pointer py-3 text-zinc-100">
                      查看候选稿审读 · {run.serialReview.total}/100
                    </summary>
                    <p>
                      主 Agent
                      按当前稿独立审读，仍待作者确认。正式审核请在剧本撰写中查看。
                    </p>
                    {run.serialReview.ratings.map((r) => (
                      <details
                        key={r.label}
                        className="border-t border-zinc-800"
                      >
                        <summary className="cursor-pointer py-2">
                          {r.label} · {r.score}/10
                        </summary>
                        {r.related && (
                          <p>
                            关联原文　 第 {r.related.episode} 集　
                            {r.related.quote}
                          </p>
                        )}
                        <p>
                          第 {r.episode} 集　{r.quote}
                        </p>
                        <p className="py-2">{r.reason}</p>
                      </details>
                    ))}
                    <details>
                      <summary className="cursor-pointer py-2">
                        逐集意见与原文
                      </summary>
                      {run.serialReview.items.map((i) => (
                        <div key={i.episode} className="pb-3">
                          <p>
                            第 {i.episode} 集　{i.verdict}
                          </p>
                          <p className="text-zinc-400">{i.quote}</p>
                        </div>
                      ))}
                    </details>
                    {!!run.serialReview.sources.length && (
                      <details>
                        <summary className="cursor-pointer py-2">
                          受众研究来源
                        </summary>
                        {run.serialReview.sources.map((s, i) => (
                          <a
                            key={i}
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block py-2 text-sky-200 underline"
                          >
                            {s.title || s.url}
                          </a>
                        ))}
                      </details>
                    )}
                  </details>
                )}
                {run.retry && (
                  <button
                    type="button"
                    className="ml-3 min-h-10 text-sky-200 underline"
                    disabled={sending || pending}
                    aria-busy={repairing}
                    onClick={() => void send("重试制作", run.retry?.token)}
                  >
                    {repairing ? "正在恢复写作…" : "继续剧本创作"}
                  </button>
                )}
              </div>
            )}
            {running && run && !run.serialProgress && !readError && (
              <p role="status" className="text-sm text-zinc-300">
                {run.status === "saving"
                  ? "正在保存作品…"
                  : run.status === "queued"
                    ? "已排队，正在等候处理…"
                    : `正在创作第 ${(run.completedEpisodes ?? 0) + 1} 集…`}
              </p>
            )}
            {!run?.serialProgress && (seriesAction || showRunError) && (
              <div className="text-sm leading-relaxed">
                <span role="status">
                  {seriesAction ??
                    (run?.status === "stopped"
                      ? "创作已停止。"
                      : "本次创作未完成。")}
                </span>
                <button
                  type="button"
                  onClick={openManagement}
                  className="ml-2 min-h-9 text-sky-200 hover:underline"
                >
                  {run?.error
                    ? "查看恢复方式"
                    : series?.status === "awaiting_confirmation"
                      ? "核对制作计划"
                      : series?.status === "completed"
                        ? "下载成片"
                        : "管理制作"}
                </button>
              </div>
            )}
            {fullScript && !run?.serialProgress && (
              <a
                className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-sky-200 underline underline-offset-4"
                href={scriptHref}
              >
                <FileText size={15} aria-hidden /> 阅读全 {fullScript.total}{" "}
                集正文
              </a>
            )}
            {batches && (
              <div
                ref={batchPanel}
                tabIndex={-1}
                className="rounded-xl focus:ring-2 focus:ring-sky-300"
              >
                <ProductionBatchesPanel
                  key={batches.quote ?? batches.sourceId}
                  plan={batches}
                  blocked={!!readError || pending || sending}
                  reading={reading}
                  refresh={refresh}
                />
              </div>
            )}
          </div>

          <form
            onSubmit={submit}
            className="shrink-0 space-y-1 border-t border-zinc-700/70 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          >
            {feedback}
            {snapshot?.busyElsewhere && (
              <p role="status" className="text-sm text-zinc-300">
                本项目的另一条消息还在处理，完成后即可发送。
              </p>
            )}
            <div className="flex items-end gap-2">
              <textarea
                ref={input}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                aria-label="输入制作指令"
                maxLength={6000}
                placeholder="告诉我你想怎么创作…"
                rows={2}
                className="block min-w-0 flex-1 resize-none rounded-lg border border-zinc-700 bg-[#101318] px-3 py-2 text-base text-white placeholder:text-zinc-400 focus-visible:outline-2 focus-visible:outline-sky-300 md:text-sm"
              />
              <Button
                type="submit"
                disabled={!snapshot || !message.trim() || sending || pending}
                aria-busy={sending || pending || undefined}
                className="h-auto self-stretch bg-sky-300 text-[#101820] hover:bg-sky-200"
              >
                <Send size={15} />
                {sending ? "正在发送…" : pending ? "正在处理…" : "发送"}
              </Button>
            </div>
          </form>
        </aside>
      )}
    </div>
  );
}

function SentMessage({ message }: { message: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = message.length > 120 || message.split("\n").length > 4;
  return (
    <div className="ml-auto w-fit max-w-[90%] rounded-xl rounded-tr-sm bg-[#26354a] px-3 py-2 text-sm leading-relaxed">
      <p
        className={`whitespace-pre-wrap ${long && !expanded ? "line-clamp-3" : ""}`}
      >
        {message}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={expanded}
          className="mt-1 min-h-7 text-xs text-sky-200 hover:underline"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "收起原文" : "展开原文"}
        </button>
      )}
    </div>
  );
}

function productionSummary(receipt?: CreationReceipt) {
  const series = receipt?.series;
  if (!receipt || !series) return;
  switch (series.status) {
    case "awaiting_confirmation":
      if (
        !series.id ||
        receipt.pending?.command !== "series" ||
        receipt.pending.seriesId !== series.id
      )
        return "当前计划尚未核实，请刷新后再确认。";
      return `共 ${series.total} 集，预计最多 ${series.credits} 积分。确认后才开始制作。`;
    case "blocked":
    case "failed":
      return chatReply(receipt);
    case "stopped":
      return "视频制作已停止。";
    case "completed":
      return `已完成 ${series.completed} 集，可以下载了。`;
    case "stopping":
      return "正在停止制作…";
    case "planning":
    case "waiting_script":
      return "正在准备制作计划…";
    case "running":
      return `正在制作，已完成 ${series.completed}/${series.total} 集。`;
    default:
      return "制作状态暂时无法确认，请刷新后再试。";
  }
}

// 只简化应用生成的技术回执。对话原文和完整制作记录仍由原任务保存。
function chatReply(receipt: CreationReceipt) {
  const { series, text } = receipt;
  if (series && ["blocked", "failed"].includes(series.status)) {
    if (text.includes("请调整目标时长"))
      return "部分片段的时长不符合要求，视频制作已暂停。";
    return series.status === "failed" ? "视频制作未完成。" : "视频制作已暂停。";
  }
  if (
    text.startsWith("仅列方案，未改稿、提交制作或扣费。") &&
    /scene-\d+.*对白需要/u.test(text)
  ) {
    return "部分镜头留给对白的时间不够。本轮没有改稿或开始制作。";
  }
  if (text.startsWith("本轮仅讨论，未改动作品或提交制作。")) {
    return text
      .replace(/^(\*\*|#{1,3} )?G(?:1[0-2]|\d)[｜|]/gmu, "$1")
      .replace(/G5 v(\d+)(?=节选|待复核)/gu, "正文第 $1 版");
  }
  return text;
}

function runAction(run: CreationRun) {
  if (run.serialProgress) return run.serialProgress;
  const queued = run.status === "queued";
  const episode = (run.completedEpisodes ?? 0) + 1;
  const recovery = creationHookRecoveryLabel(run);
  return run.status === "saving"
    ? "正在保存剧本、资产和分镜"
    : recovery
      ? `${queued ? "等待" : "正在"}${recovery}`
      : `${queued ? "等待制作" : "正在制作"}第 ${episode} 集`;
}

function CreationRunProgress({
  run,
  lastReadAt,
  stale,
}: {
  run: CreationRun;
  lastReadAt: number;
  stale: boolean;
}) {
  const running = active.has(run.status);
  if (!running && !run.hookReviewedEpisode) return null;
  const queued = run.status === "queued";
  const action = runAction(run);
  const retryAt = queued ? run.hookRetry?.retryAt : undefined;
  const reviewingEvidence = run.hookRecovery === "review";
  const feedback = run.hookRetry?.feedback
    .replaceAll("opening_conflict", "开场冲突")
    .replaceAll("causal_escalation", "因果升级")
    .replaceAll("promise_payoff", "本集承诺兑现")
    .replaceAll("ending_bridge", "结尾承接")
    .replaceAll("shootability", "可拍摄性");

  return (
    <section
      aria-label="后台制作状态"
      className="rounded-lg border border-sky-900/70 bg-[#17212d] px-3 py-2 text-sm"
    >
      <div role="status" className="space-y-1">
        {running && (
          <>
            <p className="flex items-center gap-2 font-medium text-sky-200">
              {queued || stale ? (
                <Clock3 aria-hidden="true" size={16} className="shrink-0" />
              ) : (
                <Loader2
                  aria-hidden="true"
                  size={16}
                  className="shrink-0 motion-safe:animate-spin"
                />
              )}
              <span>
                {stale ? "状态暂未更新" : queued ? "后台排队中" : "后台运行中"}
              </span>
              <span className="ml-auto shrink-0 text-xs font-normal text-zinc-300">
                已完成 {run.completedEpisodes ?? 0}/{run.brief.episodeCount} 集
              </span>
            </p>
            <p className="text-zinc-100">{action}</p>
            {!stale && !queued && reviewingEvidence && (
              <p className="text-xs text-zinc-300">
                正在重新核对审核证据与原稿。
              </p>
            )}
            {stale ? (
              <p className="text-xs text-zinc-300">
                显示上次读取的进度，连接恢复后会自动更新。
              </p>
            ) : retryAt ? (
              <p className="text-xs text-zinc-300">
                {retryAt > lastReadAt ? "预计 " : "原定 "}
                <time dateTime={new Date(retryAt).toISOString()}>
                  {new Date(retryAt).toLocaleString("zh-CN", {
                    month: "numeric",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZoneName: "short",
                  })}
                </time>
                {retryAt > lastReadAt ? " 自动开始" : "，正在等待后台接手"}
              </p>
            ) : null}
          </>
        )}
        {run.hookReviewedEpisode && (
          <p className="text-emerald-300">
            第 {run.hookReviewedEpisode} 集已通过钩子复审。
          </p>
        )}
      </div>
      {feedback && (
        <details className="mt-1 text-xs text-zinc-300">
          <summary className="cursor-pointer">上轮审核意见</summary>
          <p className="mt-1 max-h-20 overflow-auto break-words whitespace-pre-wrap">
            {feedback}
          </p>
        </details>
      )}
    </section>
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

function ClipPlayer({
  clips,
  episode,
}: {
  clips: NonNullable<CreationNode["clips"]>;
  episode?: number;
}) {
  const [order, setOrder] = useState<number>();
  const [failed, setFailed] = useState("");
  const [retry, setRetry] = useState(0);
  const clip = clips.find((item) => item.order === order) ?? clips[0];
  return (
    <div className="mt-2 space-y-2">
      <select
        className="min-h-10 w-full rounded-md border border-zinc-600 bg-[#101318] px-2 text-sm"
        aria-label={`选择第 ${episode} 集片段`}
        value={clip.order}
        onChange={(event) => {
          setFailed("");
          setOrder(Number(event.target.value));
        }}
      >
        {clips.map((item) => (
          <option key={item.order} value={item.order}>
            第 {item.order} 镜
          </option>
        ))}
      </select>
      <video
        key={clip.url + ":" + retry}
        className="aspect-[9/16] max-h-[45dvh] w-full rounded-md bg-black object-contain"
        aria-label={`第 ${episode} 集第 ${clip.order} 镜`}
        src={clip.url}
        controls
        preload="metadata"
        playsInline
        onError={() => setFailed(clip.url)}
      />
      {failed === clip.url && (
        <p role="alert" className="text-xs text-amber-200">
          片段加载失败。
          <button
            type="button"
            className="min-h-9 underline"
            onClick={() => {
              setFailed("");
              setRetry((n) => n + 1);
            }}
          >
            重试加载
          </button>
        </p>
      )}
      <a
        className="inline-flex min-h-9 items-center gap-1 text-xs text-sky-300 hover:underline"
        href={clip.url}
        target="_blank"
        rel="noopener noreferrer"
      >
        打开第 {clip.order} 镜 <ExternalLink size={11} />
      </a>
    </div>
  );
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
          className="mb-2 h-24 w-full rounded-md bg-black/20 object-contain"
        />
      )}
      <button
        type="button"
        id={"creation-node-" + node.id}
        aria-pressed={active}
        onClick={onSelect}
        className="block w-full scroll-mt-24 rounded text-left text-sm font-medium break-words hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-300"
      >
        {node.title}
      </button>
      {node.detail && (
        <p className="mt-1 text-xs leading-relaxed text-zinc-300">
          {node.detail}
        </p>
      )}
      {!!node.clips?.length && (
        <ClipPlayer clips={node.clips} episode={node.episode} />
      )}
      {node.href && (
        <a
          href={node.href}
          className="mt-2 inline-flex items-center gap-1 text-xs text-sky-300 underline-offset-2 hover:underline"
        >
          {node.type === "script" && node.title === "完整剧本"
            ? "阅读完整剧本"
            : node.type === "script" && node.id === "script"
              ? "打开" + node.title
              : node.type === "export"
                ? "播放或下载"
                : node.type === "video" && node.href.endsWith("/video-edit")
                  ? "打开剪辑"
                  : node.type === "asset"
                    ? node.image
                      ? "查看资产图片"
                      : "打开资产制作"
                    : "打开"}
          <ExternalLink size={11} />
        </a>
      )}
    </article>
  );
}
