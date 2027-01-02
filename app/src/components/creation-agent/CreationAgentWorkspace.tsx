"use client";
import Link from "next/link";
import { JimengCanvasPanel } from "@/components/video-board/JimengCanvasPanel";
import { StoryDirectionCard } from "./StoryDirectionCard";
import {
  updateAngleMessage,
  storyChoiceMessage,
  type StoryAngle,
} from "@/lib/story-proposal";
import { TopicResearchCard } from "./TopicResearchCard";
import type { TopicAction } from "@/lib/creation-research";
import { DirectorScreening } from "./DirectorScreening";
import { DirectorOpening } from "./DirectorOpening";
import { ProductionPanel, ProductionStatus } from "./ProductionPanel";
import type { GuideIntent } from "@/lib/director-guide";
import { DirectorDelivery } from "./DirectorDelivery";
import { MusePerformance } from "./MusePerformance";
import { ClipDefault, ClipLimit } from "./ClipLimit";
import { STYLE_PACK_OPTIONS } from "@/lib/prompts/style-packs";
import { clipAnswer, type ClipSelection } from "@/lib/segment-planning";
import { editPageHref } from "@/lib/edit-page";
import { ASPECT_LABELS } from "@/lib/timed-storyboard";
import { creationStepLink } from "@/lib/screenplay/creation-requirements";
import { DirectorPanel } from "@/components/project-assistant/DirectorPanel";
import { AssistantMarkdown } from "@/components/project-assistant/AssistantMarkdown";
import { ProductionBatchesPanel } from "./ProductionBatchesPanel";
import { takeStart } from "@/lib/home-idea";
import { readthrough } from "@/lib/screenplay/readthrough";
import { workSteps, type WorkStep } from "@/lib/work-progress";
import { workNames } from "@/lib/same-name";
import { EpisodeList, EpisodeMade } from "./EpisodeList";
import { WorkProgress } from "./WorkProgress";
import {
  prepareVideoMessage,
  wholeQuoteMessage,
  performancePreviewMessage,
  confirmMusePropsMessage,
  saveCanvasMessage,
  fullScriptHref,
  serialEpisodeCount,
  screenplayAuthorAction,
  reextractSeriesMessage,
  sharedImagesMessage,
} from "@/lib/creation-conversation";
import {
  memo,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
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
  type CreationTurn,
  type AgentWritingOption,
  type AgentWritingRequest,
  type AgentWritingNotice,
  writingRequestMessages,
  continuesWriting,
  requestLabels,
  writingNextStep,
  type CreationControl,
  type CreationNode,
  type CreationReceipt,
} from "@/lib/creation-conversation";
import { CreationSeriesProgress } from "./CreationSeriesProgress";
import { AssetDecisions } from "@/components/assets/AssetDecisions";
import { StoryboardComparison } from "./StoryboardComparison";
import { CreationChoices } from "./CreationChoices";
import { TaskComposer } from "./TaskComposer";
import { RetryReport } from "../screenplay/RetryReport";
import { ShotEditCard } from "../storyboard/ShotEditCard";
import { SceneEditCard } from "../screenplay/SceneEditCard";
import { askForChoicesMessage, type ChoiceReply } from "@/lib/creation-choices";

const ReplyText = memo(AssistantMarkdown);

function turnProgress(turn: CreationTurn, readError: string) {
  if (turn.status === "failed")
    return "这次处理失败，请刷新对话查看原因后重试。";
  if (turn.status === "ready") return "处理已结束，请刷新对话查看结果。";
  if (readError) return "暂时无法读取任务结果，正在重新连接。无需重复发送。";
  if (turn.status === "queued") return "指令已排队…";
  const timing =
    turn.attemptSeconds !== undefined
      ? " 本次请求已用 " + turn.attemptSeconds + " 秒。"
      : turn.elapsedSeconds !== undefined
        ? " 已用时 " + turn.elapsedSeconds + " 秒。"
        : "";
  const minutes =
    turn.elapsedMinutes && turn.elapsedSeconds === undefined
      ? (turn.storyboardEpisode ? " 本轮累计用时 " : " 已用时 ") +
        turn.elapsedMinutes +
        " 分钟。"
      : "";
  return (
    (turn.activity ?? "正在结合前面的对话和当前项目理解你的要求…") +
    timing +
    minutes +
    (turn.longRunning ? " 稍后可回来查看，无需重复发送。" : "")
  );
}

const stages = [
  { type: "script", label: "剧本", icon: FileText },
  { type: "storyboard", label: "分镜", icon: Layers3 },
  { type: "asset", label: "参考图", icon: ImageIcon },
  { type: "video", label: "视频", icon: Clapperboard },
  { type: "export", label: "成片", icon: Film },
] as const;
const stageLabels = Object.fromEntries(
  stages.map(({ type, label }) => [type, label])
) as Record<WorkStep, string>;

const planReadError = "请先读取当前全剧计划，核对集数后再确认制作。";
const endpoint = "/api/creation-agent/conversation";
const active = new Set(["queued", "writing", "saving"]);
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

/** 已经有分镜或定稿，且对话里没有等作者回答的问题、报价和处理中的消息。 */
function restsOnWork({ writingNotice: notice, turns }: CreationConversation) {
  const last = turns.findLast((turn) => turn.role !== "director");
  const receipt = last?.receipt;
  const made =
    !!notice?.work && !["script", "storyboard"].includes(notice.work.stage);
  return (
    (made || !!notice?.production) &&
    !(notice?.production?.quote || notice?.quote) &&
    (!last || last.status === "ready") &&
    !(receipt?.questions && !last?.choicesExpired) &&
    !receipt?.pending &&
    !receipt?.clipQuestion
  );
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

function watchConnectivity(update: () => void) {
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  return () => {
    window.removeEventListener("online", update);
    window.removeEventListener("offline", update);
  };
}

// 交稿操作可能在刷新后才收到回执。按账号、作品和会话保留提交前的草稿，不持久化操作指令。
function handoffDraft(scope: string, text?: string) {
  if (typeof window === "undefined") return "";
  const key = scope + ":handoff";
  try {
    if (text === undefined) return sessionStorage.getItem(key) ?? "";
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch {
    // 无法使用会话存储时，仍保留输入框中的内容。
  }
  return "";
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
  const [reveal, setReveal] = useState<{ id: string }>();
  const arrived = useRef(false);
  const draftScope = draftKey + sessionId;
  const [message, setMessage] = useState(() => handoffDraft(draftScope));
  useEffect(() => {
    handoffDraft(draftScope, message);
  }, [draftScope, message]);
  const [model, setModel] = useState<{ configId: string; modelId?: string }>();
  const [sendingMessage, setSendingMessage] = useState("");
  // 服务端 navigator 没有 onLine。首屏与水合都不猜测离线，接管后再读取浏览器状态。
  const offline = useSyncExternalStore(
    watchConnectivity,
    () => navigator.onLine === false,
    () => false
  );
  const sending = Boolean(sendingMessage);
  const [choiceRequestId, setChoiceRequestId] = useState<string>();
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
    proposalTurnId?: string;
    proposalNumber?: number;
    proposalAngle?: StoryAngle;
    message: string;
    choiceReply?: ChoiceReply;
    topicAction?: TopicAction;
    clipSelection?: ClipSelection;
    requestId: string;
    retryToken?: string;
    seriesId?: string;
    control?: CreationControl;
    writingRequest?: AgentWritingRequest;
    quoteTurnId?: string;
    musePropKey?: string;
    draftKey?: string;
    configId?: string;
    modelId?: string;
  } | null>(null);
  const sendingRef = useRef(false);
  const syncGeneration = useRef(0);
  const pendingTurn = snapshot?.turns.find(
    ({ status }) => status === "queued" || status === "processing"
  );
  const pending = !!pendingTurn || !!snapshot?.busyElsewhere;
  const during =
    pendingTurn?.during && !snapshot?.busyElsewhere ? pendingTurn : undefined;
  const batches = snapshot?.productionBatches;
  const batchPanel = useRef<HTMLDivElement>(null);
  const run = snapshot?.run;
  const screenplayProgressVisible =
    run?.workflow === "screenplay" || Boolean(run?.serialProgress);
  const seriesReceipt =
    run?.workflow === "screenplay"
      ? undefined
      : (snapshot?.series ??
        (batches
          ? undefined
          : snapshot?.turns.findLast((turn) => turn.receipt?.series)?.receipt));
  const series = seriesReceipt?.series;
  const activeMessage = sendingMessage || pendingTurn?.message || "";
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
        // 手机打开已进入制作的作品时，先看进度和下一步，对话留在下面。
        if (!arrived.current && window.innerWidth < 768 && restsOnWork(current))
          setOpen(false);
        arrived.current = true;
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
          if (
            !submitted.retryToken &&
            !submitted.choiceReply &&
            !submitted.writingRequest
          )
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
        if (!controller.signal.aborted && version === syncGeneration.current) {
          setReading(false);
          timer = window.setTimeout(sync, 2500);
        }
      }
    };
    void sync();
    // 浏览器切到后台后会节流定时器。恢复可见或网络恢复时立即读一次，
    // 并让仍在途的旧请求失效，避免旧回执覆盖刚恢复的制作状态。
    const resumeSync = () => {
      if (navigator.onLine === false || document.visibilityState !== "visible")
        return;
      window.clearTimeout(timer);
      setRefreshToken((value) => value + 1);
    };
    document.addEventListener("visibilitychange", resumeSync);
    window.addEventListener("online", resumeSync);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resumeSync);
      window.removeEventListener("online", resumeSync);
    };
  }, [thread, sessionId, refreshToken]);

  const actionable = snapshot?.turns.findLast(
    (turn) => turn.role !== "director" && !!turn.receipt
  );
  const last = snapshot?.turns.findLast((turn) => turn.role !== "director");
  const notice = snapshot?.writingNotice;
  const filmed = (notice?.episodes ?? []).filter(
    ({ stage, projectId }) => stage === "done" && projectId
  );
  const currentScript = run && !readError ? snapshot?.currentScript : undefined;
  const handoff = currentScript && notice?.handoff;
  const readingPanel = useRef<HTMLElement>(null);
  // 仅合并相邻的纯文字回执。用户原话、不同任务、选择卡和授权操作各自保留。
  const repeated = new Set<string>();
  const turns = snapshot?.turns ?? [];
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    const receipt = turn.receipt;
    if (
      turn.status !== "ready" ||
      !receipt ||
      !Object.keys(receipt).every(
        (key) => key === "text" || key === "writingJobId"
      )
    )
      continue;
    const next = turns[i + 1];
    const reply = receipt.text.trim();
    if (
      (next?.status === "ready" &&
        next.receipt?.text.trim() === reply &&
        next.receipt?.writingJobId === receipt.writingJobId) ||
      (!next &&
        !readError &&
        !receipt.writingJobId &&
        [notice?.title, notice?.text, currentScript?.state.label].includes(
          reply
        ))
    )
      repeated.add(turn.id);
  }
  const noticePanel = useRef<HTMLElement>(null);
  const revisionId =
    notice?.request?.action === "confirm_brief"
      ? notice.request.revisionId
      : undefined;
  useEffect(() => {
    const section = noticePanel.current;
    if (!revisionId || !section || pending || readError) return;
    let visible = false,
      sent = false;
    const acknowledge = () => {
      if (!visible || sent || document.visibilityState !== "visible") return;
      sent = true;
      void request(endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          thread,
          sessionId: sessionId || undefined,
          revisionId,
        }),
      }).catch(() => {
        sent = false;
      });
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      acknowledge();
    });
    observer.observe(section);
    document.addEventListener("visibilitychange", acknowledge);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", acknowledge);
    };
  }, [
    revisionId,
    thread,
    sessionId,
    pending,
    readError,
    open,
    notice?.request?.version,
  ]);
  const latestChoice = pendingTurn?.choiceReply?.turnId;
  const requirementsState = run?.requirementsState;
  const submitting = screenplayAuthorAction(activeMessage);
  const reviewing = requirementsState === "reviewing";
  const generating = requirementsState === "generating";
  const awaitingChoice = !!last?.receipt?.questions && !last.choicesExpired;
  const canAct =
    !last?.receipt?.clipQuestion && !awaitingChoice && !last?.receipt?.pending;
  const canHandleWriting =
    canAct ||
    ((!!notice?.call || !!last?.receipt?.scriptReview) &&
      !awaitingChoice &&
      !last?.receipt?.pending);
  const canConfirm =
    canAct &&
    !notice &&
    (requirementsState === "confirm" || requirementsState === "retry");
  const noticeStage =
    notice?.stage ??
    (notice?.request?.action === "resume" && notice.request.reviewId
      ? "skeleton"
      : undefined);
  const stepLink =
    noticeStage === "requirements"
      ? { stage: "requirements", label: "核对故事需求" }
      : creationStepLink(noticeStage ?? requirementsState);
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
  // 收起对话后滚动区域会变，等新布局生效再滚动。
  useEffect(() => {
    const node =
      reveal && document.getElementById("creation-node-" + reveal.id);
    if (!node) return;
    node.scrollIntoView({
      // 只滚到标题会将播放器留在视口外。
      block: reveal.id.startsWith("video:") ? "start" : "nearest",
      inline: "nearest",
      behavior: "smooth",
    });
    node.focus({ preventScroll: true });
  }, [reveal]);
  useEffect(() => {
    const list = log.current;
    const reply = latestReply.current;
    if (!open || !list || !reply) return;
    // 长回复从开头读，短回复随对话到底部。后台制作进度变化不打断阅读。
    list.scrollTop +=
      reply.getBoundingClientRect().top - list.getBoundingClientRect().top - 16;
  }, [open, last?.id, last?.status]);

  const latestMessage = during?.messages?.at(-1);
  useEffect(() => {
    if (!open || !latestMessage?.id) return;
    document
      .getElementById("task-message-" + latestMessage.id)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, latestMessage?.id, latestMessage?.state]);

  // 交稿或切换待定稿集时定位到本版决定。轮询同一版时保留作者的阅读位置。
  useEffect(() => {
    const list = log.current;
    const card = readingPanel.current;
    if (!open || !list || !card || !handoff?.episode) return;
    list.scrollTop +=
      card.getBoundingClientRect().top - list.getBoundingClientRect().top - 12;
  }, [open, handoff?.episode, handoff?.confirmed, currentScript?.version]);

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

  // 首页点过“开始创作”就是提交，新会话读到后直接发送一次。
  const beginFromHome = useEffectEvent(() => {
    const text = takeStart(thread);
    if (!text) return;
    setMessage(text);
    void send(text);
  });
  const loaded = !!snapshot && !snapshot.turns.length && !snapshot.run;
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(beginFromHome);
    return () => clearTimeout(timer);
  }, [loaded]);

  function chooseThread(id: string) {
    syncGeneration.current++;
    const url = new URL(window.location.href);
    url.searchParams.set("project", id);
    url.searchParams.delete("session");
    window.history.replaceState(null, "", url);
    arrived.current = false;
    setOpen(true);
    setSessionId("");
    setThread(id);
    setSnapshot(undefined);
    setSelected("");
    setManaging(false);
    setMessage(handoffDraft(key + ":draft:" + id + ":"));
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
    setMessage(
      handoffDraft(draftKey + id) || sessionStorage.getItem(draftKey + id) || ""
    );
    sessionStorage.removeItem(draftKey + id);
    setFocusRequest((value) => value + 1);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(message.trim());
  }

  function submitWriting(request: AgentWritingRequest) {
    if (
      request.action === "adopt_script" ||
      request.action === "optimize_script"
    )
      handoffDraft(draftScope, message);
    void send(
      writingRequestMessages[request.action],
      undefined,
      undefined,
      undefined,
      undefined,
      request
    );
  }

  async function send(
    content: string,
    retryToken?: string,
    choiceReply?: ChoiceReply,
    control?: CreationControl,
    clipSelection?: ClipSelection,
    writingRequest?: AgentWritingRequest,
    topicAction?: TopicAction,
    proposalTurnId?: string,
    proposalAngle?: StoryAngle,
    proposalNumber?: number
  ) {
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
    const quoteTurnId =
      control === "quote_full_episode" ||
      control === "prepare_video" ||
      control === "preview_muse_performance" ||
      control === "confirm_muse_props" ||
      control === "confirm_quote" ||
      control === "confirm_episode_assets"
        ? last?.id
        : undefined;
    const musePropKey =
      control === "confirm_muse_props" ? last?.receipt?.musePropKey : undefined;
    const draftKey =
      control === "save_canvas" ? snapshot?.canvasDraft?.key : undefined;
    const prior = retryRequest.current;
    const submission =
      prior?.message === content &&
      prior.proposalTurnId === proposalTurnId &&
      prior.proposalNumber === proposalNumber &&
      JSON.stringify(prior.proposalAngle) === JSON.stringify(proposalAngle) &&
      JSON.stringify(prior.topicAction) === JSON.stringify(topicAction) &&
      prior.choiceReply?.asMessage === choiceReply?.asMessage &&
      prior.choiceReply?.optionId === choiceReply?.optionId &&
      prior.choiceReply?.turnId === choiceReply?.turnId &&
      JSON.stringify(prior.choiceReply?.answers) ===
        JSON.stringify(choiceReply?.answers) &&
      prior.retryToken === retryToken &&
      prior.control === control &&
      JSON.stringify(prior.writingRequest) === JSON.stringify(writingRequest) &&
      prior.draftKey === draftKey &&
      prior.clipSelection?.turnId === clipSelection?.turnId &&
      prior.clipSelection?.clipSec === clipSelection?.clipSec &&
      prior.clipSelection?.usageChecked === clipSelection?.usageChecked &&
      prior.quoteTurnId === quoteTurnId &&
      prior.musePropKey === musePropKey &&
      prior.seriesId === seriesId
        ? prior
        : {
            message: content,
            proposalTurnId,
            proposalAngle,
            proposalNumber,
            topicAction,
            writingRequest,
            control,
            draftKey,
            quoteTurnId,
            musePropKey,
            choiceReply,
            clipSelection,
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
    setChoiceRequestId(choiceReply?.turnId);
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
      if (!retryToken && !choiceReply && !writingRequest)
        setMessage((current) => (current.trim() === content ? "" : current));
      retryRequest.current = null;
      setSnapshot((prior) => {
        if (prior?.turns.some(({ id }) => id === requestId)) return prior;
        return {
          run: prior?.run ?? null,
          series: prior?.series,
          writingNotice: prior?.writingNotice,
          currentScript: prior?.currentScript,
          production: prior?.production,
          productionBatches: prior?.productionBatches,
          fullScript: prior?.fullScript,
          nodes: prior?.nodes ?? [],
          projects: prior?.projects ?? [],
          sessions: prior?.sessions,
          canvasDraft: prior?.canvasDraft,
          turns: [
            ...(prior?.turns ?? []),
            {
              id: requestId,
              message: content,
              status: "queued",
              writingAction: writingRequest?.action,
              proposalTurnId,
              proposalAngle,
              proposalNumber,
              topicAction,
              choiceReply,
              clipSelection,
            },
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

  function showProductionTarget(id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    if (target instanceof HTMLDetailsElement) target.open = true;
    if (window.innerWidth < 768) setOpen(false);
    else setDocked(true);
    requestAnimationFrame(() => {
      target.scrollIntoView({ block: "start" });
      target.focus({ preventScroll: true });
    });
  }

  // 这里只定位到已有回执、画布或准备讨论的输入框，不提交制作请求。
  function guideProduction(intent: GuideIntent) {
    if (intent === "plan") {
      setManaging(true);
      return showProductionTarget("director-production-plan");
    }
    const target =
      intent === "assets"
        ? "asset"
        : intent === "storyboard"
          ? "storyboard"
          : undefined;
    const selection =
      last?.receipt?.pending || awaitingChoice || last?.receipt?.clipQuestion;
    if (!selection && target && nodes.some((node) => node.type === target)) {
      return showProductionTarget("director-stage-" + target);
    }
    const receipt = selection
      ? last
      : turns.findLast((turn) =>
          intent === "review"
            ? turn.receipt?.episodeBoard?.projectId ||
              turn.receipt?.prepareVideo
            : intent === "delivery"
              ? turn.receipt?.delivery || turn.receipt?.exportTaskId
              : false
        );
    if (!receipt && intent === "assets" && run?.result) return openManagement();
    if (
      !receipt &&
      intent === "delivery" &&
      nodes.some((node) => node.type === "export")
    ) {
      return showProductionTarget("director-stage-export");
    }
    setOpen(true);
    requestAnimationFrame(() => {
      const card = receipt
        ? document.getElementById("director-turn-" + receipt.id)
        : intent === "writing"
          ? (noticePanel.current ?? readingPanel.current)
          : undefined;
      if (card) {
        card.scrollIntoView({ block: "start" });
        card.focus({ preventScroll: true });
        return;
      }
      const topic = {
        assets: "主角形象和画风",
        storyboard: "分镜与起画",
        review: "审片与剪辑",
        delivery: "成片交付",
        writing: "当前剧本",
      }[intent];
      setMessage(
        (draft) => draft || `请给我关于${topic}的下一步建议，先讨论。`
      );
      setFocusRequest((value) => value + 1);
    });
  }

  function focusNode(id: string) {
    setSelected(id);
    if (!document.getElementById("creation-node-" + id)) return;
    if (window.innerWidth < 768 || id.startsWith("video:")) setOpen(false);
    setReveal({ id });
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
  const savedAssets = nodes.filter((node) => node.type === "asset");
  const drawing = savedAssets.filter((node) =>
    ["QUEUED", "RUNNING"].includes(node.imageStatus ?? "")
  ).length;
  const uncertain = savedAssets.filter(
    (node) => node.imageStatus === "UNKNOWN"
  ).length;
  // 刷新时确认请求可能仍在处理，保留其紧邻的报价，等待服务端返回提交结果。
  const priorTurn = snapshot?.turns.at(-2);
  const quoteTurn =
    pendingTurn &&
    last === pendingTurn &&
    (activeMessage.startsWith("确认共享资产补图 ") ||
      activeMessage.startsWith("确认重画"))
      ? priorTurn
      : last;
  const imageQuote =
    quoteTurn?.receipt?.pending?.command === "assets"
      ? quoteTurn.receipt.pending.budget
      : undefined;
  const redrawNames = quoteTurn?.receipt?.pending?.regenerate
    ? quoteTurn.receipt.pending.assetNames?.join("、")
    : undefined;
  const redrawMessage =
    redrawNames && imageQuote !== undefined
      ? `确认重画${redrawNames}，最多 ${imageQuote} 积分`
      : undefined;
  const pricingImages = activeMessage === sharedImagesMessage;
  const confirmingImages =
    activeMessage.startsWith("确认共享资产补图 ") ||
    (!!redrawMessage && activeMessage === redrawMessage);
  const firstPlayable = nodes.find((node) => node.clips?.length);
  const decisions =
    last?.receipt?.decisions ??
    series?.assetDecisions ??
    snapshot?.turns.findLast((turn) => turn.receipt?.decisions)?.receipt
      ?.decisions;
  // 当前作品的只读筛选优先于历史回执。筛选暂不可用时显示全部，避免按旧稿隐藏素材。
  const currentSkipped = snapshot?.canvasSkippedAssetIds;
  const skipped = new Set(
    currentSkipped === undefined
      ? decisions?.flatMap((d) =>
          !d.selected && d.assetId ? ["asset:" + d.assetId] : []
        )
      : currentSkipped?.map((id) => "asset:" + id)
  );
  const optional = savedAssets.filter((node) => skipped.has(node.id));
  const retained = savedAssets.filter((node) => !skipped.has(node.id));
  const missingImages = retained.filter((node) => !node.image);
  const assetScope = thread + ":" + (series?.id ?? run?.id ?? "");
  const showAll = expandedAssets === assetScope;
  const shownAssets = showAll ? savedAssets : retained;
  const pictured = shownAssets.filter((node) => node.image).length;
  const visibleNodes = showAll
    ? nodes
    : nodes.filter((node) => !skipped.has(node.id));
  // 从对话回执定位略过的档案时先展开，再将焦点移到已挂载的卡片。
  function revealNode(id: string) {
    if (!showAll && skipped.has(id)) {
      setExpandedAssets(assetScope);
      requestAnimationFrame(() => focusNode(id));
    } else focusNode(id);
  }
  const projectSelected =
    snapshot?.projects.find((project) => project.thread === thread)?.thread ??
    "";
  const recovery =
    run?.status === "stopped"
      ? "从检查点继续制作"
      : run && creationHookRecoveryLabel(run);
  const localWorkspace = run?.writingWorkspaceId ?? run?.result?.screenplayId;
  const fullScript = snapshot?.fullScript;
  const hasScript = !!(
    fullScript ||
    run?.completedEpisodes ||
    snapshot?.currentScript
  );
  const workspaceId = fullScript?.workspaceId ?? localWorkspace;
  const scriptHref = fullScript
    ? fullScriptHref(fullScript.workspaceId)
    : localWorkspace &&
      `/screenplays/${encodeURIComponent(localWorkspace)}?stage=${hasScript ? "script" : (stepLink?.stage ?? "requirements")}`;
  const readingSuccessor =
    fullScript?.finalVersion &&
    workspaceId !== localWorkspace &&
    !!run?.serialProgress;
  // 另一集还有待办时，进度线仍跟随当前真正执行的分镜，整集落库后再切到后续制作。
  const directing = notice?.episodes?.find(
    (e) =>
      e.episode === during?.during?.storyboardEpisode &&
      e.stage === "storyboard"
  )?.episode;
  const work =
    directing && notice?.work
      ? {
          episode: directing,
          total: notice.work.total,
          stage: "storyboard" as const,
        }
      : notice?.work;
  const projectNames = workNames(snapshot?.projects ?? []);
  const showWork = !!run || nodes.length > 0;
  const steps = workSteps(
    work,
    nodes,
    !directing && !!handoff && !handoff.confirmed
  ).map((step) =>
    directing && step.type === "storyboard"
      ? { ...step, note: "正在拆第 " + directing + " 集分镜。" }
      : step
  );
  const doing = steps.find((step) => step.state === "now");
  const planMessage = "规划全剧成片，每集一个 MP4";
  const assetPlanMessage = "素材提取 Agent 分析一下";
  const planningAssets = activeMessage === assetPlanMessage;
  const running = active.has(run?.status ?? "");
  // 当前提问和旧制作任务相互独立。只有相关任务的结果和需要用户决定的事项进入对话。
  const currentProduction =
    (!last && !sessionId) ||
    !!seriesReceipt?.series ||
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
  const feedback = (error || reading || offline) && (
    <div className="flex max-h-20 flex-wrap items-center gap-x-2 overflow-auto text-sm wrap-anywhere">
      {offline && (
        <p role="alert" className="text-amber-200">
          网络已断开，输入内容已保留。恢复网络后会自动读取制作状态。
        </p>
      )}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      <button
        type="button"
        className="text-sky-300 underline disabled:no-underline"
        disabled={reading || offline}
        aria-busy={reading}
        onClick={refresh}
      >
        {reading ? "正在读取制作状态…" : "重新读取制作状态"}
      </button>
    </div>
  );
  const draft = snapshot?.canvasDraft;
  const savingDraft = activeMessage === saveCanvasMessage;
  const draftAction = draft && !run && (
    <div className="my-1.5 rounded-lg border border-sky-800 bg-sky-950/40 p-2.5 text-sm text-zinc-200">
      <p className="break-words">
        《{draft.title}》 · 1 集正文 · {draft.assets} 项文字档案
      </p>
      <p className="my-1 text-xs text-zinc-400">
        沿用本次对话原稿，不生成图片或视频。
      </p>
      <button
        type="button"
        disabled={sending || pending || !!readError}
        aria-busy={savingDraft || undefined}
        className="min-h-11 w-full rounded-lg bg-sky-300 px-2 font-medium text-zinc-950 disabled:opacity-70"
        onClick={() =>
          void send(saveCanvasMessage, undefined, undefined, "save_canvas")
        }
      >
        {savingDraft ? "正在保存剧本和文字档案…" : saveCanvasMessage}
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

  const card =
    notice && !readError ? (handoff ? notice.production : notice) : undefined;
  const openChat = () => {
    setOpen(true);
    setDocked(true);
  };
  // 整页只有这一处给下一步。对话打开时放在输入框上方，收起时放在进度线下面。
  const nextStep =
    card && !directing ? (
      <WritingNoticeCard
        panelRef={noticePanel}
        key={thread + ":" + notice?.title + ":" + notice?.request?.version}
        notice={card}
        inPage={!open}
        say={(text) => {
          openChat();
          void send(text);
        }}
        disabled={pending || sending || !canHandleWriting}
        busy={activeMessage}
        choose={
          !canHandleWriting
            ? () => {
                if (!open) return openChat();
                latestReply.current?.scrollIntoView({ block: "start" });
              }
            : undefined
        }
        onDetails={!open && card.quote ? openChat : undefined}
        submit={(request) => {
          openChat();
          submitWriting(request);
        }}
      />
    ) : !open && handoff && !handoff.confirmed ? (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <p className="text-amber-200">{notice?.title}</p>
        <Button
          className="bg-sky-300 text-[#101820] hover:bg-sky-200"
          onClick={openChat}
        >
          看交稿并定稿
        </Button>
      </div>
    ) : null;

  return (
    <div
      className={`relative min-h-full bg-[#101318] text-zinc-100 ${open && docked ? "md:grid md:h-full md:min-h-[420px] md:grid-cols-[minmax(0,1fr)_clamp(360px,35vw,560px)] md:grid-rows-[minmax(0,1fr)]" : ""}`}
    >
      <div className={`min-w-0 ${open && docked ? "md:overflow-auto" : ""}`}>
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-800 px-4 py-3 sm:px-6">
          <div className="mr-auto min-w-0 max-sm:basis-full">
            <h1 className="truncate text-lg font-semibold">
              {(!series && fullScript?.title) ||
                run?.brief.title ||
                "Agent 创作"}
            </h1>
            {run && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
                <span>
                  {ASPECT_LABELS[run.brief.aspectRatio]} ·{" "}
                  {STYLE_PACK_OPTIONS.find((o) => o.value === run.brief.style)
                    ?.label ?? run.brief.style}
                </span>
                <ClipDefault
                  key={run.id}
                  value={run.clipSec ?? 15}
                  disabled={sending || pending || !!readError}
                  onApply={async (clipSec) => {
                    await request(endpoint, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        runId: run.id,
                        previous: run.clipSec ?? 15,
                        clipSec,
                      }),
                    });
                    setSnapshot((s) =>
                      s?.run?.id === run.id
                        ? { ...s, run: { ...s.run, clipSec } }
                        : s
                    );
                    setRefreshToken((t) => t + 1);
                  }}
                />
              </div>
            )}
          </div>
          <button
            type="button"
            className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm text-zinc-300 hover:bg-zinc-800"
            aria-expanded={managing}
            onClick={() => setManaging(!managing)}
          >
            更多设置{" "}
            <ChevronDown size={14} className={managing ? "rotate-180" : ""} />
          </button>
          {snapshot?.projects.length ? (
            <select
              className="min-w-0 rounded-lg border border-zinc-700 bg-[#181c23] px-3 py-2 text-sm max-sm:flex-1 sm:max-w-48"
              aria-label="换一部作品"
              value={projectSelected}
              onChange={(event) => {
                if (event.target.value) chooseThread(event.target.value);
              }}
            >
              <option value="" disabled>
                {run ? "换一部作品" : "打开以前的作品"}
              </option>
              {snapshot.projects.map((project) => (
                <option key={project.id} value={project.thread}>
                  {projectNames.get(project.id)}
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
            新作品
          </Button>
        </header>
        {(managing || (run && snapshot?.production)) && (
          <section
            ref={management}
            aria-label="更多设置"
            tabIndex={-1}
            hidden={!managing}
            className="space-y-3 border-b border-zinc-700 px-4 py-3 outline-none sm:px-6"
          >
            {managing && (
              <>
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
              </>
            )}
            {run && snapshot?.production && (
              <ProductionPanel
                key={run.id}
                state={snapshot.production}
                runId={run.id}
                handoffAvailable={!!handoff}
                disabled={sending || pending || !!readError}
                refresh={() => setRefreshToken((v) => v + 1)}
              />
            )}
            {managing && (
              <>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
                  {!series && !batches && run?.result && (
                    <button
                      type="button"
                      className="inline-flex min-h-10 items-center gap-1 text-sky-200 hover:underline disabled:opacity-60"
                      disabled={sending || pending || !!readError}
                      aria-busy={planningAssets || undefined}
                      onClick={() =>
                        void send(
                          assetPlanMessage,
                          undefined,
                          undefined,
                          "asset_analysis"
                        )
                      }
                    >
                      <ImageIcon size={15} aria-hidden />
                      {planningAssets ? "正在核对…" : "重新核对要画哪些"}
                    </button>
                  )}
                </div>
                {!series && <AssetDecisions decisions={decisions} />}
                {filmed.length > 0 && (
                  <p className="flex flex-wrap items-center gap-x-4 text-sm">
                    发布后的播放数据
                    {filmed.map(({ episode, projectId }) => (
                      <Link
                        key={projectId}
                        className="inline-flex min-h-10 items-center text-sky-200 hover:underline"
                        href={editPageHref(projectId!, { tool: "data" })}
                      >
                        填第 {episode} 集
                      </Link>
                    ))}
                  </p>
                )}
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
                    inspectOnly
                    onCommand={(content) => void send(content)}
                  />
                )}
              </>
            )}
          </section>
        )}
        {showWork && (
          <div className="space-y-4 border-b border-zinc-800 px-4 py-4 sm:px-6">
            <WorkProgress
              steps={steps}
              labels={stageLabels}
              episode={
                work && work.total > 1 ? `第 ${work.episode} 集` : undefined
              }
            />
            {run && snapshot?.production && (
              <ProductionStatus
                key={run.id}
                state={snapshot.production}
                runId={run.id}
                disabled={sending || pending || !!readError}
                refresh={() => setRefreshToken((v) => v + 1)}
                onGuide={
                  !notice || (handoff && handoff.confirmed && !card)
                    ? guideProduction
                    : undefined
                }
              />
            )}
            {!open && nextStep}
            {notice?.episodes &&
              notice.episodes.length > 1 &&
              !series &&
              !batches && (
                <EpisodeList
                  key={"episodes:" + run?.id}
                  episodes={notice.episodes}
                  directing={directing}
                  openChat={() => {
                    openChat();
                    requestAnimationFrame(() =>
                      document
                        .getElementById("director-turn-" + during?.id)
                        ?.scrollIntoView({ block: "start" })
                    );
                  }}
                  busy={!!notice.making}
                  disabled={
                    sending || pending || !!readError || !canHandleWriting
                  }
                  say={(text) => {
                    openChat();
                    void send(text);
                  }}
                />
              )}
          </div>
        )}
        <div role="region" aria-label="创作画布" className="p-4 pb-24 sm:p-6">
          {showWork ? (
            <div className="space-y-3">
              {stages.map(({ type, label, icon: Icon }, index) => {
                const { state, note } = steps[index];
                const list = visibleNodes.filter((node) => node.type === type);
                // 在视频页、剪辑页做的，也能从这里看和下载。
                const made = (notice?.episodes ?? []).filter((e) =>
                  type === "video" ? e.video : type === "export" && e.film
                );
                const empty =
                  !list.length &&
                  !made.length &&
                  !(type === "asset" && savedAssets.length) &&
                  !(type === "script" && scriptHref);
                return (
                  <section
                    key={type}
                    id={"director-stage-" + type}
                    tabIndex={-1}
                    aria-label={label}
                    className={`rounded-xl border px-4 py-3 outline-none ${empty && state !== "now" ? "border-zinc-800 bg-transparent text-zinc-400" : "border-zinc-700 bg-[#181c23]"}`}
                  >
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h2
                        className={`flex items-center gap-2 text-sm font-semibold ${empty && state !== "now" ? "text-zinc-300" : "text-zinc-100"}`}
                      >
                        <Icon size={16} aria-hidden className="text-sky-300" />
                        {label}
                        {type === "asset" &&
                          savedAssets.length > 0 &&
                          `（${shownAssets.length}）`}
                      </h2>
                      {note && (empty || state === "now") && (
                        <p className="min-w-0 flex-1 basis-40 text-sm text-zinc-300">
                          {note}
                        </p>
                      )}
                      {type === "script" && workspaceId && hasScript && (
                        <a
                          href={`/screenplays/${encodeURIComponent(workspaceId)}?stage=review`}
                          className="ml-auto inline-flex min-h-9 items-center text-xs text-zinc-300 hover:underline"
                        >
                          下载剧本
                        </a>
                      )}
                    </div>
                    {type === "script" && !list.length && scriptHref && (
                      <a
                        href={scriptHref}
                        className="mt-2 inline-flex min-h-9 items-center gap-1 text-sm text-sky-300 hover:underline"
                      >
                        {hasScript ? "阅读完整剧本" : "打开剧本"}
                        <ExternalLink size={12} aria-hidden />
                      </a>
                    )}
                    {!list.length &&
                      made.map((row) => (
                        <EpisodeMade key={row.episode} row={row} type={type} />
                      ))}
                    {type === "asset" && savedAssets.length > 0 && (
                      <div className="my-3 space-y-2 text-xs leading-5 text-zinc-300">
                        <p role="status">
                          {shownAssets.length
                            ? `${shownAssets.length} 样里 ${pictured} 样有图${pictured < shownAssets.length && work && ["ready", "shooting", "done"].includes(work.stage) ? "，要用的已经齐了" : ""}`
                            : "本次筛选没有保留项"}
                        </p>
                        {currentSkipped === null && (
                          <p className="text-amber-200" role="status">
                            筛选结果暂时无法读取，先显示全部档案。正在自动重试。
                          </p>
                        )}
                        {optional.length > 0 && (
                          <p>
                            保留 {retained.length} 项 · 略过 {optional.length}{" "}
                            项
                          </p>
                        )}
                        {!showAll &&
                          optional.some((node) => node.imageStatus) && (
                            <p className="text-amber-200">
                              略过的素材有出图任务或待处理结果，请展开查看。
                            </p>
                          )}
                        {uncertain > 0 && (
                          <p className="text-amber-200">
                            {uncertain} 项结果待核对，请打开对应素材查看回执。
                          </p>
                        )}
                        {imageQuote !== undefined ? (
                          <p className="break-words">
                            {quoteTurn?.receipt?.text}
                          </p>
                        ) : (
                          missingImages.length > 0 &&
                          !drawing &&
                          !work && (
                            <p>
                              只补要画的这几项。其他道具照镜头描述直接拍，想单独画可以在对话里说。
                            </p>
                          )
                        )}
                        {optional.length > 0 &&
                          retained.length > 0 &&
                          !missingImages.length &&
                          !drawing &&
                          imageQuote === undefined && (
                            <p>要画的都有图了。略过的想画，可以在对话里说。</p>
                          )}
                        {(imageQuote !== undefined ||
                          (!work &&
                            missingImages.some(
                              (n) => n.imageStatus !== "UNKNOWN"
                            )) ||
                          drawing > 0) && (
                          <button
                            type="button"
                            className="min-h-10 rounded-md border border-sky-800 px-3 py-1 text-sky-200 disabled:opacity-70"
                            disabled={
                              !!readError || pending || sending || drawing > 0
                            }
                            aria-busy={
                              drawing > 0 ||
                              pricingImages ||
                              confirmingImages ||
                              undefined
                            }
                            onClick={() =>
                              void send(
                                imageQuote !== undefined
                                  ? (redrawMessage ??
                                      `确认共享资产补图 ${imageQuote} 积分`)
                                  : sharedImagesMessage,
                                undefined,
                                undefined,
                                imageQuote !== undefined
                                  ? "confirm_quote"
                                  : "asset_images"
                              )
                            }
                          >
                            {drawing
                              ? `正在生成 ${drawing} 项…`
                              : pricingImages
                                ? "正在核算补图费用…"
                                : confirmingImages
                                  ? redrawNames
                                    ? "正在提交重画…"
                                    : "正在提交补图…"
                                  : imageQuote !== undefined
                                    ? redrawNames
                                      ? `确认重画${redrawNames} · 最多 ${imageQuote} 积分`
                                      : `确认补图 · 最多 ${imageQuote} 积分`
                                    : "给缺的图报价"}
                          </button>
                        )}
                        {(readError || sendError) && (
                          <p className="text-amber-200">
                            {readError || sendError}
                          </p>
                        )}
                        {!open &&
                          (last?.message === sharedImagesMessage ||
                            last?.message.startsWith("确认共享资产补图 ")) &&
                          imageQuote === undefined &&
                          last.receipt?.text && <p>{last.receipt.text}</p>}
                      </div>
                    )}
                    {type === "asset" && optional.length > 0 && (
                      <button
                        type="button"
                        className="mb-2 min-h-11 rounded-md border border-zinc-700 px-3 text-xs text-sky-200 hover:bg-zinc-800"
                        aria-expanded={showAll}
                        onClick={() =>
                          setExpandedAssets(showAll ? undefined : assetScope)
                        }
                      >
                        {showAll
                          ? "收起略过的素材"
                          : "查看略过的 " + optional.length + " 项素材"}
                      </button>
                    )}
                    {list.length > 0 && (
                      <div
                        className={
                          type === "script" || type === "storyboard"
                            ? "mt-1 space-y-3"
                            : "mt-2 grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3"
                        }
                      >
                        {list.map((node) => (
                          <CanvasCard
                            key={node.id}
                            node={node}
                            plain={type === "script" || type === "storyboard"}
                            episodeTitles={
                              node.type === "script" && node.href === scriptHref
                                ? fullScript?.episodeTitles
                                : undefined
                            }
                            skipped={skipped.has(node.id)}
                            active={selected === node.id}
                            related={visibleNodes
                              .find(({ id }) => id === selected)
                              ?.dependsOn?.includes(node.id)}
                            onSelect={() => setSelected(node.id)}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="max-w-sm rounded-xl border border-zinc-800 bg-[#181c23] p-5">
              <h2 className="font-semibold">制作画布</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                {draft
                  ? open
                    ? "对话里有完整稿件，可在输入框上方保存到画布。"
                    : "对话里有完整稿件，可直接保存到画布。"
                  : "剧本、素材、故事板和成片保存后会出现在这里。"}
              </p>
              {!open && draftAction}
              {!open && draft && feedback}
              {!open && draft && last?.status === "failed" && (
                <p role="alert" className="text-sm text-red-300">
                  {last.receipt?.text}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {!open && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800 bg-[#101318] px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] md:inset-x-auto md:right-4 md:bottom-4 md:border-0 md:bg-transparent md:p-0">
          <Button
            className={`h-11 w-full ${nextStep ? "border border-sky-700 bg-[#1b2532] text-sky-100 hover:bg-[#243246]" : "bg-sky-300 text-[#101820] hover:bg-sky-200"}`}
            onClick={() => {
              if (seriesDetails.current) seriesDetails.current.open = false;
              setOpen(true);
              setFocusRequest((value) => value + 1);
            }}
          >
            <MessageSquare size={17} />与 Agent 对话
            {pending
              ? " · 处理中"
              : notice?.request
                ? " · " + notice.title
                : ""}
          </Button>
        </div>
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
          className={`fixed inset-x-0 top-4 bottom-0 z-40 flex min-w-0 flex-col rounded-t-2xl border-t border-zinc-600 bg-[#181c23] text-zinc-100 shadow-2xl md:inset-auto md:rounded-none md:border-t-0 md:shadow-none ${snapshot || readError ? "" : "max-md:hidden"} ${docked ? "md:static md:z-auto md:border-l md:border-zinc-700" : "md:h-[min(690px,calc(100dvh-7rem))] md:w-[410px] md:rounded-2xl md:border md:border-zinc-700 md:shadow-2xl " + (position ? "md:top-[var(--agent-top)] md:left-[var(--agent-left)]" : "md:right-6 md:bottom-5")}`}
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
          {run && snapshot?.production && (
            <button
              type="button"
              className="flex min-h-10 shrink-0 items-center justify-between gap-2 border-b border-zinc-700 px-3 text-xs text-sky-200 md:hidden"
              onClick={() => setOpen(false)}
            >
              <span className="truncate">
                {work && work.total > 1 ? `第 ${work.episode} 集 · ` : ""}
                {doing ? `正在做${stageLabels[doing.type]}` : "已经做完"}
              </span>
              <span className="shrink-0">看作品进度</span>
            </button>
          )}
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
            {snapshot?.turns.map((turn, index) =>
              repeated.has(turn.id) &&
              turn.role === "director" ? null : batches &&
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
                    <SentMessage
                      message={
                        turn.writingAction
                          ? writingActionLabel[turn.writingAction]
                          : turn.message
                      }
                    />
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
                <div
                  key={turn.id}
                  id={"director-turn-" + turn.id}
                  tabIndex={-1}
                  className="space-y-4"
                >
                  {turn.role === "director" ? (
                    <p className="text-xs text-sky-200">导演 · 写作汇报</p>
                  ) : (
                    <SentMessage
                      message={
                        turn.writingAction
                          ? writingActionLabel[turn.writingAction]
                          : turn.message
                      }
                    />
                  )}
                  <div
                    ref={
                      (latestChoice ?? last?.id) === turn.id
                        ? latestReply
                        : undefined
                    }
                    className="text-sm leading-relaxed"
                  >
                    {turn.receipt ? (
                      <>
                        {turn.receipt.shotEdit && (
                          <ShotEditCard
                            card={turn.receipt.shotEdit}
                            onDone={() => refresh()}
                          />
                        )}
                        {turn.receipt.sceneEdit && (
                          <SceneEditCard
                            edit={turn.receipt.sceneEdit}
                            onDone={refresh}
                          />
                        )}
                        {turn.receipt.retryReport && (
                          <RetryReport ticket={turn.receipt.retryReport} />
                        )}
                        {turn.receipt.openingProjectId &&
                          !turn.receipt.delivery && (
                            <DirectorOpening
                              projectId={turn.receipt.openingProjectId}
                              offline={!!readError}
                              refresh={() => setRefreshToken((v) => v + 1)}
                            />
                          )}
                        {turn.receipt.delivery && (
                          <DirectorDelivery
                            run={turn.receipt.delivery}
                            key={turn.receipt.delivery.id}
                            offline={!!readError}
                            refresh={() => setRefreshToken((v) => v + 1)}
                          />
                        )}
                        {turn.receipt.jimengImport &&
                          // 同一集只在最近一次的卡片上推进，旧卡片只留文字。
                          snapshot?.turns.findLast(
                            (t) =>
                              t.receipt?.jimengImport?.projectId ===
                              turn.receipt?.jimengImport?.projectId
                          )?.id === turn.id && (
                            <JimengCanvasPanel
                              projectId={turn.receipt.jimengImport.projectId}
                            />
                          )}
                        {turn.receipt.episodeBoard?.projectId && (
                          <DirectorScreening
                            key={turn.receipt.episodeBoard.projectId}
                            board={turn.receipt.episodeBoard}
                            refresh={() => setRefreshToken((v) => v + 1)}
                          />
                        )}
                        {turn.receipt.episodeBoard?.episode === 1 &&
                          turn.receipt.episodeBoard.sceneIds?.join() ===
                            "1-1" &&
                          !turn.receipt.museRetry &&
                          (!!turn.receipt.musePilot?.length ||
                            turn.receipt.delivery?.status === "done") &&
                          (last?.id === turn.id ||
                            (activeMessage === wholeQuoteMessage &&
                              snapshot?.turns.at(-2)?.id === turn.id)) && (
                            <button
                              type="button"
                              className="my-2 min-h-10 rounded-md border border-sky-800 px-3 text-sky-200 disabled:opacity-60"
                              disabled={sending || pending || !!readError}
                              aria-busy={activeMessage === wholeQuoteMessage}
                              onClick={() =>
                                void send(
                                  wholeQuoteMessage,
                                  undefined,
                                  undefined,
                                  "quote_full_episode"
                                )
                              }
                            >
                              {activeMessage === wholeQuoteMessage
                                ? "正在核对整集报价…"
                                : "查看第 1 集整集报价"}
                            </button>
                          )}
                        {turn.receipt.candidate && (
                          <StoryboardComparison
                            key={turn.receipt.candidate.id}
                            candidate={turn.receipt.candidate}
                          />
                        )}
                        {turn.receipt.questions &&
                          ((turn.id === last?.id && !turn.choicesExpired) ||
                          pendingTurn?.choiceReply?.turnId === turn.id ? (
                            <CreationChoices
                              key={turn.id}
                              turnId={turn.id}
                              questions={turn.receipt.questions}
                              canvas={!!turn.receipt.canvasGoal}
                              acceptsRequest={turn.receipt.acceptsRequest}
                              draftKey={
                                draftKey + sessionId + ":choices:" + turn.id
                              }
                              initial={
                                turn.status === "failed"
                                  ? turn.choiceReply
                                  : pendingTurn?.choiceReply
                              }
                              disabled={sending || pending || !!readError}
                              busy={
                                pendingTurn?.choiceReply?.turnId === turn.id
                                  ? "processing"
                                  : sending && choiceRequestId === turn.id
                                    ? "submitting"
                                    : undefined
                              }
                              error={
                                readError ||
                                (choiceRequestId === turn.id
                                  ? sendError
                                  : undefined) ||
                                (turn.status === "failed"
                                  ? turn.receipt.text
                                  : undefined)
                              }
                              onSubmit={(content, reply) =>
                                void send(content, undefined, reply)
                              }
                            />
                          ) : (
                            <details className="mb-3 rounded-lg border border-zinc-700 p-3 text-zinc-300">
                              <summary className="cursor-pointer text-sky-200">
                                创作选择 ·{" "}
                                {snapshot.turns[index + 1]?.choiceReply
                                  ?.turnId === turn.id
                                  ? "已提交"
                                  : "已过期"}
                              </summary>
                              {turn.receipt.questions.map((q) => (
                                <p key={q.question} className="mt-2">
                                  {q.question}
                                </p>
                              ))}
                            </details>
                          ))}
                        {turn.id === last?.id &&
                          !turn.receipt.questions &&
                          !turn.receipt.topic?.report &&
                          turn.status === "ready" &&
                          !turn.choiceReply &&
                          turn.receipt.text.startsWith("本轮仅讨论") && (
                            <button
                              type="button"
                              className="mb-2 min-h-10 rounded-lg border border-sky-800 px-3 text-sky-200 disabled:opacity-60"
                              disabled={sending || pending || !!readError}
                              onClick={() => void send(askForChoicesMessage)}
                            >
                              {sendingMessage === askForChoicesMessage
                                ? "正在列出待选项…"
                                : "让主 Agent 列出待选项"}
                            </button>
                          )}
                        {repeated.has(turn.id) ||
                        (turn.status === "failed" &&
                          turn.choiceReply &&
                          turn.receipt.questions) ||
                        (turn.id === last?.id &&
                          seriesAction &&
                          turn.receipt.series &&
                          series?.id === turn.receipt.series.id &&
                          !turn.receipt.intent) ? null : (
                          <ReplyText content={chatReply(turn.receipt)} />
                        )}
                        {turn.receipt.topic && (
                          <TopicResearchCard
                            card={turn.receipt.topic}
                            turnId={turn.id}
                            current={
                              (!turn.choicesExpired && turn.id === last?.id) ||
                              pendingTurn?.topicAction?.turnId === turn.id
                            }
                            busy={
                              pendingTurn?.topicAction ??
                              (sending
                                ? retryRequest.current?.topicAction
                                : undefined)
                            }
                            disabled={sending || pending || !!readError}
                            error={
                              readError ||
                              (retryRequest.current?.topicAction?.turnId ===
                              turn.id
                                ? sendError
                                : "")
                            }
                            onSubmit={(content, action) =>
                              void send(
                                content,
                                undefined,
                                undefined,
                                undefined,
                                undefined,
                                undefined,
                                action
                              )
                            }
                          />
                        )}
                        {turn.receipt.musePerformance && (
                          <MusePerformance
                            plan={turn.receipt.musePerformance}
                            candidates={turn.receipt.episodeImages}
                            confirmation={
                              turn.receipt.musePropKey &&
                              !turn.receipt.pending &&
                              (last?.id === turn.id ||
                                (activeMessage === confirmMusePropsMessage &&
                                  priorTurn?.id === turn.id))
                                ? {
                                    busy:
                                      activeMessage === confirmMusePropsMessage,
                                    disabled: sending || pending || !!readError,
                                    submit: () =>
                                      void send(
                                        confirmMusePropsMessage,
                                        undefined,
                                        undefined,
                                        "confirm_muse_props"
                                      ),
                                  }
                                : undefined
                            }
                          />
                        )}
                        {turn.receipt.offerMusePerformance &&
                          !turn.receipt.pending &&
                          (last?.id === turn.id ||
                            ((activeMessage === performancePreviewMessage ||
                              activeMessage === confirmMusePropsMessage) &&
                              priorTurn?.id === turn.id)) && (
                            <button
                              type="button"
                              className="mt-2 min-h-11 rounded-lg border border-sky-800 px-3 py-1 text-sky-200 disabled:opacity-60"
                              disabled={sending || pending || !!readError}
                              aria-busy={
                                activeMessage === performancePreviewMessage ||
                                undefined
                              }
                              onClick={() =>
                                void send(
                                  performancePreviewMessage,
                                  undefined,
                                  undefined,
                                  "preview_muse_performance"
                                )
                              }
                            >
                              {activeMessage === performancePreviewMessage
                                ? "正在重排 1-1 九镜…"
                                : performancePreviewMessage}
                            </button>
                          )}
                        {turn.receipt.musePilot?.length ? (
                          <details className="mt-2 min-w-0 text-sm">
                            <summary className="cursor-pointer py-2 text-sky-200">
                              查看 1-1 九镜提示词与时长
                            </summary>
                            {turn.receipt.musePilot.map((segment) => (
                              <div
                                key={segment.shots[0].id}
                                className="mb-2 rounded border border-zinc-700 p-2"
                              >
                                <p className="text-zinc-300">
                                  本段请求 {segment.seconds} 秒
                                </p>
                                {segment.shots.map((shot) => (
                                  <details key={shot.id}>
                                    <summary className="cursor-pointer py-2">
                                      {shot.id} · 模式 {shot.mode} · 复核通过
                                    </summary>
                                    <p>
                                      导演 {shot.directorMs / 1000} 秒 · Muse
                                      建议 {shot.generationMs / 1000} 秒 · 剪辑{" "}
                                      {shot.editMs / 1000} 秒
                                    </p>
                                    <p className="mt-2 break-words whitespace-pre-wrap">
                                      {shot.prompt}
                                    </p>
                                  </details>
                                ))}
                              </div>
                            ))}
                          </details>
                        ) : null}
                        {turn.receipt.scriptReview &&
                          !(
                            notice?.stop &&
                            notice.stop.jobId ===
                              turn.receipt.scriptReview.unknownJob?.id
                          ) &&
                          (turn.receipt.clipQuestion ||
                            turn.receipt.scriptReview.upstream ===
                              "skeleton") &&
                          !turn.choicesExpired &&
                          last?.id === turn.id && (
                            <StoryboardReview
                              key={
                                turn.id +
                                ":" +
                                turn.receipt.scriptReview.version
                              }
                              step={turn.receipt.scriptReview}
                              question={turn.receipt.clipQuestion}
                              disabled={sending || pending || !!readError}
                              onRefresh={refresh}
                            />
                          )}
                        {turn.receipt.clipQuestion &&
                          !turn.receipt.scriptReview &&
                          ((!turn.choicesExpired && last?.id === turn.id) ||
                            pendingTurn?.clipSelection?.turnId === turn.id) && (
                            <ClipLimit
                              key={turn.id}
                              initial={
                                pendingTurn?.clipSelection?.clipSec ??
                                turn.receipt.clipQuestion.suggested
                              }
                              max={turn.receipt.clipQuestion.max}
                              episode={turn.receipt.clipQuestion.episode}
                              retained={turn.receipt.clipQuestion.retained}
                              confirmUsage={
                                turn.receipt.clipQuestion.confirmUsage
                              }
                              disabled={sending || pending || !!readError}
                              busy={
                                pendingTurn?.clipSelection?.turnId ===
                                  turn.id ||
                                (sending &&
                                  retryRequest.current?.clipSelection
                                    ?.turnId === turn.id)
                              }
                              onApply={(clipSec) =>
                                send(
                                  clipAnswer(clipSec),
                                  undefined,
                                  undefined,
                                  undefined,
                                  {
                                    turnId: turn.id,
                                    clipSec,
                                    ...(turn.receipt?.clipQuestion
                                      ?.confirmUsage && {
                                      usageChecked: true as const,
                                    }),
                                  }
                                )
                              }
                            />
                          )}
                        {turn.receipt.nodeId &&
                          nodes.some(
                            ({ id }) => id === turn.receipt?.nodeId
                          ) && (
                            <button
                              type="button"
                              className="mt-2 text-sm text-sky-300 underline underline-offset-4"
                              onClick={() =>
                                turn.receipt?.nodeId &&
                                revealNode(turn.receipt.nodeId)
                              }
                            >
                              在画布查看
                            </button>
                          )}
                        {turn.receipt.href &&
                          !turn.receipt.writingAction &&
                          turn.writingAction !== "adopt_script" &&
                          !(
                            turn.receipt.episodeBoard?.projectId &&
                            turn.receipt.href ===
                              "/video-generation/" +
                                turn.receipt.episodeBoard.projectId
                          ) && (
                            <a
                              href={turn.receipt.href}
                              className="mt-2 ml-3 inline-flex text-sm text-sky-300 underline underline-offset-4"
                            >
                              {turn.receipt.nodeId?.startsWith("storyboard:")
                                ? "打开第 " +
                                  turn.receipt.nodeId.slice(
                                    "storyboard:".length
                                  ) +
                                  " 集分镜"
                                : turn.receipt.episodeBoard &&
                                    !turn.receipt.exportTaskId
                                  ? "打开本集视频画板"
                                  : turn.receipt.href.startsWith(
                                        "/screenplays/"
                                      )
                                    ? "打开剧本"
                                    : "打开产物"}
                            </a>
                          )}
                        {(last?.id === turn.id ||
                          // 导演主动说的最新一条也能点。
                          (turn.role === "director" &&
                            snapshot?.turns.at(-1)?.id === turn.id)) &&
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
                        {turn.receipt.prepareVideo &&
                          // 已经开拍或拍好时，不再催着核图报价。
                          !notice?.episodes?.some(
                            ({ episode, projectId }) =>
                              episode === 1 && projectId
                          ) &&
                          (last?.id === turn.id ||
                            (activeMessage === prepareVideoMessage &&
                              snapshot?.turns.at(-2)?.id === turn.id)) && (
                            <div className="mt-2 space-y-1">
                              <p className="text-xs leading-5 text-zinc-300">
                                沿用已保存的分镜和实际时长。先核图，确认报价后才生成视频。
                              </p>
                              <button
                                type="button"
                                className="min-h-10 rounded-md border border-sky-800 px-2 py-1 text-sky-200 disabled:opacity-70"
                                disabled={sending || pending || !!readError}
                                aria-busy={
                                  activeMessage === prepareVideoMessage ||
                                  undefined
                                }
                                onClick={() =>
                                  void send(
                                    prepareVideoMessage,
                                    undefined,
                                    undefined,
                                    "prepare_video"
                                  )
                                }
                              >
                                {activeMessage === prepareVideoMessage
                                  ? "正在核对参考图和费用…"
                                  : turn.receipt.museRetry
                                    ? "重新报价 1-1 九镜"
                                    : prepareVideoMessage}
                              </button>
                            </div>
                          )}
                        {(turn.receipt.pending?.episodeAssetHash ||
                          turn.receipt.pending?.episodeVideoHash) && (
                          <EpisodeConfirmation
                            receipt={turn.receipt}
                            activeMessage={activeMessage}
                            current={
                              last?.id === turn.id ||
                              (!!pendingTurn &&
                                snapshot?.turns.at(-2)?.id === turn.id)
                            }
                            disabled={sending || pending || !!readError}
                            onConfirm={(label, control) =>
                              void send(label, undefined, undefined, control)
                            }
                          />
                        )}
                        {last?.id === turn.id &&
                          !turn.receipt.pending?.episodeVideoHash &&
                          turn.receipt.pending?.command !== "series" &&
                          turn.receipt.pending?.budget !== undefined &&
                          (redrawMessage ? (
                            <button
                              type="button"
                              disabled={
                                sending || pending || !!readError || drawing > 0
                              }
                              aria-busy={confirmingImages || undefined}
                              className="mt-2 block min-h-10 rounded-md border border-sky-800 px-2 py-1 text-sky-200 disabled:opacity-70"
                              onClick={() =>
                                void send(
                                  redrawMessage,
                                  undefined,
                                  undefined,
                                  "confirm_quote"
                                )
                              }
                            >
                              {confirmingImages
                                ? "正在提交重画…"
                                : `确认重画${redrawNames} · 最多 ${imageQuote} 积分`}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="mt-2 block rounded-md border border-sky-800 px-2 py-1 text-sky-200"
                              onClick={() => {
                                setMessage(
                                  "我确认按这份报价执行，最多 " +
                                    turn.receipt!.pending!.budget +
                                    " 积分"
                                );
                                setFocusRequest((value) => value + 1);
                              }}
                            >
                              填入本次预算，核对后发送
                            </button>
                          ))}
                        {turn.receipt.storyProposal &&
                          snapshot.turns.findLast(
                            (t) =>
                              t.receipt?.storyProposal ||
                              !!t.receipt?.writingJobId
                          )?.id === turn.id &&
                          !run &&
                          (turn.receipt.storyOptions ? (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {turn.receipt.storyOptions.map(
                                (option, index) => (
                                  <button
                                    type="button"
                                    className="min-h-11 rounded-lg border px-3 py-2 disabled:opacity-60"
                                    key={index}
                                    disabled={pending || sending || !!readError}
                                    onClick={() =>
                                      void send(
                                        storyChoiceMessage(index + 1),
                                        undefined,
                                        undefined,
                                        undefined,
                                        undefined,
                                        undefined,
                                        undefined,
                                        turn.id,
                                        undefined,
                                        index + 1
                                      )
                                    }
                                  >
                                    {activeMessage ===
                                    storyChoiceMessage(index + 1)
                                      ? "正在保存选择…"
                                      : "选择方向 " +
                                        (index + 1) +
                                        "《" +
                                        option.title +
                                        "》"}
                                  </button>
                                )
                              )}
                            </div>
                          ) : (
                            <StoryDirectionCard
                              key={turn.id}
                              structured={!!turn.receipt.story}
                              angle={turn.receipt.story?.angle}
                              disabled={pending || sending || !!readError}
                              activeMessage={activeMessage}
                              pendingAngle={
                                snapshot.turns.at(-1)?.proposalTurnId ===
                                turn.id
                                  ? snapshot.turns.at(-1)?.proposalAngle
                                  : undefined
                              }
                              submit={(angle) =>
                                void send(
                                  angle ? updateAngleMessage : "按这个写成剧本",
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  turn.id,
                                  angle
                                )
                              }
                            />
                          ))}
                        {turn.receipt.retryDecision &&
                          actionable?.id === turn.id && (
                            <button
                              type="button"
                              className="mt-2 block min-h-10 rounded-md border border-zinc-600 px-3"
                              disabled={pending || sending || !!readError}
                              onClick={() =>
                                void send(
                                  turn.retryMessage ?? turn.message,
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  undefined,
                                  turn.proposalTurnId,
                                  turn.proposalAngle,
                                  turn.proposalNumber
                                )
                              }
                            >
                              {activeMessage ===
                              (turn.retryMessage ?? turn.message)
                                ? "正在重试…"
                                : "重试"}
                            </button>
                          )}
                        {turn.status === "failed" &&
                          turn.writingAction !== "adopt_script" &&
                          turn.writingAction !== "optimize_script" &&
                          !turn.receipt.retryDecision &&
                          !turn.choiceReply &&
                          !turn.receipt.clipQuestion && (
                            <button
                              type="button"
                              className="mt-2 block rounded-md border border-zinc-600 px-2 py-1"
                              onClick={() => {
                                setMessage(turn.retryMessage ?? turn.message);
                                setFocusRequest((value) => value + 1);
                              }}
                            >
                              编辑并重试
                            </button>
                          )}
                      </>
                    ) : (
                      <p role="status" className="text-zinc-300">
                        {turnProgress(turn, readError)}
                      </p>
                    )}
                  </div>
                  {turn.messages?.map((item) => (
                    <div
                      key={item.id}
                      id={"task-message-" + item.id}
                      className="space-y-2"
                    >
                      <SentMessage message={item.message} />
                      <p className="text-xs text-sky-200">
                        {item.mode === "ask"
                          ? "导演 · 只读问答"
                          : "后续分镜补充"}
                      </p>
                      <p
                        role="status"
                        className={`text-sm leading-relaxed whitespace-pre-wrap ${item.state === "failed" || item.state === "unknown" || item.state === "unused" ? "text-amber-200" : "text-zinc-200"}`}
                      >
                        {item.text}
                      </p>
                    </div>
                  ))}
                </div>
              )
            )}
            {run?.brief.secondsRange &&
              !handoff &&
              !pendingTurn?.storyboardEpisode &&
              !readError && (
                <div className="text-sm text-zinc-300">
                  <p>
                    每集建议 {run.brief.secondsRange.min}–
                    {run.brief.secondsRange.max} 秒，可按剧情调整。
                  </p>
                  {!!run.timingNotes?.length && (
                    <details>
                      <summary className="cursor-pointer py-3 text-sky-200">
                        查看 {run.timingNotes.length} 集制作前的时长提醒
                      </summary>
                      {run.timingNotes.map((note) => (
                        <p key={note} className="mb-2">
                          {note}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
              )}
            {currentScript && run && (
              <ScriptReading
                key={[run.id, handoff?.episode, currentScript.version].join(
                  ":"
                )}
                panelRef={readingPanel}
                handoff={handoff}
                hasProduction={!!snapshot?.production}
                script={currentScript}
                showStatus={
                  notice?.title !== currentScript.state.label &&
                  notice?.text !== currentScript.state.label
                }
                title={run.brief.title}
                assumptions={run.brief.story?.assumptions}
                disabled={pending || sending || !!message.trim()}
                onDraft={(draft) => {
                  setMessage(draft);
                  setFocusRequest((v) => v + 1);
                }}
              >
                {notice && handoff && (
                  <ScriptHandoff
                    handoff={handoff}
                    notice={notice}
                    run={run}
                    silent={currentScript.silent}
                    disabled={pending || sending || offline || !!notice.running}
                    busy={pendingTurn?.writingAction ?? activeMessage}
                    choose={
                      canHandleWriting
                        ? undefined
                        : () =>
                            latestReply.current?.scrollIntoView({
                              block: "start",
                            })
                    }
                    submit={submitWriting}
                    onNext={
                      snapshot?.production && !notice.production
                        ? () => showProductionTarget("director-next-step")
                        : undefined
                    }
                  />
                )}
              </ScriptReading>
            )}
            {run && screenplayProgressVisible && !handoff && !readError && (
              <div
                role={currentScript ? undefined : "status"}
                className="text-sm text-zinc-300"
              >
                {readingSuccessor && (
                  <p className="mb-1 text-emerald-300">
                    完整剧本第 {fullScript.finalVersion} 版已通过全剧终审，共{" "}
                    {fullScript.total} 集。
                  </p>
                )}
                {readingSuccessor && (run.error || run.serialProgress) && (
                  <details className="my-1 text-zinc-400">
                    <summary className="cursor-pointer py-2">
                      查看原版写作记录
                    </summary>
                    <p>原版剧本 · {run.error ?? run.serialProgress}</p>
                    <p>
                      这条记录属于原版写作。共享素材和分集分镜按当前终审稿单独核对。
                    </p>
                  </details>
                )}
                {!notice &&
                  !readingSuccessor &&
                  (!currentScript ||
                    (run.error && run.error !== currentScript.state.label)) &&
                  (!run.serialProgress ||
                    !last?.receipt?.text.includes(run.serialProgress)) && (
                    <p>
                      {run.error ??
                        run.serialProgress ??
                        "当前剧本任务状态已读取。"}
                    </p>
                  )}
                {!hasScript && notice ? (
                  <p>
                    {notice.scriptReceipt === "reuse"
                      ? "已收到正文，待保存"
                      : notice.scriptReceipt === "rewrite"
                        ? "正文待修正"
                        : "尚未生成正文"}
                  </p>
                ) : (
                  (!currentScript || readingSuccessor) && (
                    <p>
                      已保存{" "}
                      {readingSuccessor
                        ? fullScript.total
                        : (run.completedEpisodes ?? 0)}
                      /
                      {readingSuccessor
                        ? fullScript.total
                        : run.brief.episodeCount}{" "}
                      集正文
                      {notice?.scriptStale &&
                        !readingSuccessor &&
                        " · 旧稿待重审"}
                    </p>
                  )
                )}
                {canConfirm && (
                  <p className="mt-1">
                    {run.serialReview
                      ? "审核通过后自动确认故事需求，保留现有正文。"
                      : ""}
                    也可以直接回复“确认”。
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                  {(canConfirm || reviewing) && (
                    <button
                      type="button"
                      className="min-h-10 rounded-lg bg-sky-300 px-4 font-medium text-zinc-950 disabled:opacity-70"
                      aria-busy={
                        reviewing || submitting === "confirm" || undefined
                      }
                      disabled={sending || pending || reviewing}
                      onClick={() =>
                        void send(
                          "确认并继续",
                          undefined,
                          undefined,
                          "confirm_requirements"
                        )
                      }
                    >
                      {reviewing
                        ? "正在审核故事需求…"
                        : submitting === "confirm"
                          ? "正在提交确认…"
                          : requirementsState === "retry"
                            ? "重新审核故事需求"
                            : "确认并继续"}
                    </button>
                  )}
                  {!notice &&
                    ((requirementsState === "confirmed" && canAct) ||
                      generating) && (
                      <button
                        type="button"
                        className="min-h-10 rounded-lg bg-sky-300 px-4 font-medium text-zinc-950 disabled:opacity-70"
                        aria-busy={
                          generating || submitting === "skeleton" || undefined
                        }
                        disabled={sending || pending || generating}
                        onClick={() =>
                          void send(
                            "生成故事骨架",
                            undefined,
                            undefined,
                            "skeleton"
                          )
                        }
                      >
                        {generating || submitting === "skeleton"
                          ? "正在生成故事骨架…"
                          : "生成故事骨架"}
                      </button>
                    )}
                  {run.writingWorkspaceId &&
                    stepLink &&
                    (!currentScript || stepLink.stage !== "script") && (
                      <a
                        href={`/screenplays/${encodeURIComponent(run.writingWorkspaceId)}?stage=${stepLink.stage}`}
                        className="inline-flex min-h-10 items-center text-sky-200 underline"
                      >
                        {readingSuccessor && "原版 · "}
                        {stepLink.label}
                      </a>
                    )}
                  {run.writingWorkspaceId &&
                    stepLink?.stage !== "script" &&
                    !stepLink &&
                    !hasScript &&
                    !currentScript && (
                      <a
                        href={scriptHref}
                        className="inline-flex min-h-10 items-center text-sky-200 underline"
                      >
                        核对故事需求
                      </a>
                    )}
                  {savedAssets.length > 0 && (
                    <button
                      type="button"
                      className="min-h-10 text-sky-200 underline"
                      onClick={() =>
                        revealNode((shownAssets[0] ?? savedAssets[0]).id)
                      }
                    >
                      {shownAssets.length
                        ? `查看参考图（${shownAssets.length}）`
                        : `查看略过的素材（${optional.length}）`}
                    </button>
                  )}
                </div>
                {run.serialReview && (
                  <details className="my-2 max-w-full rounded border border-zinc-700 px-3 break-words">
                    <summary className="cursor-pointer py-3 text-zinc-100">
                      查看候选稿审读 · {run.serialReview.total}/100
                    </summary>
                    <p>这里记录逐集审读意见。全剧终审会单独核对最终稿。</p>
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
            {running &&
              run &&
              !currentScript &&
              !screenplayProgressVisible &&
              !readError && (
                <p role="status" className="text-sm text-zinc-300">
                  {run.status === "saving"
                    ? "正在保存作品…"
                    : run.status === "queued"
                      ? "已排队，正在等候处理…"
                      : `正在创作第 ${(run.completedEpisodes ?? 0) + 1} 集…`}
                </p>
              )}
            {!screenplayProgressVisible && (seriesAction || showRunError) && (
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

          {nextStep}
          <form
            onSubmit={submit}
            className="shrink-0 space-y-1 border-t border-zinc-700/70 px-3 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
          >
            {feedback}
            {draftAction}
            {snapshot?.busyElsewhere && (
              <p role="status" className="text-sm text-zinc-300">
                本项目的另一条消息还在处理，可回原会话提问或等任务结束。
              </p>
            )}
            <TaskComposer
              key={draftScope}
              scope={draftScope}
              turn={during}
              turns={turns}
              input={input}
              reading={reading}
              blocked={!!readError || offline || sending}
              refresh={refresh}
              send={(data) =>
                request(endpoint, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    thread,
                    sessionId: sessionId || undefined,
                    ...data,
                  }),
                })
              }
            />
            {!during && (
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
                  {sending
                    ? "正在发送…"
                    : pendingTurn?.storyboardEpisode
                      ? "正在制作分镜…"
                      : pending
                        ? "正在处理…"
                        : "发送"}
                </Button>
              </div>
            )}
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

function writingButtonLabel(request: AgentWritingRequest, waiting: boolean) {
  if (continuesWriting(request)) return waiting ? "正在继续…" : "继续";
  return requestLabels[request.action][waiting ? 1 : 0];
}

/** 停下后的一个可选操作。需要先回答会话里的问题时，仍引导到待选问题。 */
function WritingOption({
  option,
  recommended,
  disabled,
  busy,
  choose,
  submit,
  say,
}: {
  option: AgentWritingOption;
  say: (message: string) => void;
  recommended?: boolean;
  disabled: boolean;
  busy: string;
  choose?: () => void;
  submit: (request: AgentWritingRequest) => void;
}) {
  const hintId = useId();
  const { request, href, label, hint, message } = option;
  const waiting = request
    ? busy === writingRequestMessages[request.action]
    : !!message && busy === message;
  const style =
    "my-1 inline-flex min-h-10 items-center rounded-md px-3 font-medium disabled:opacity-60 " +
    (recommended
      ? "bg-sky-300 text-zinc-950"
      : "border border-zinc-600 text-zinc-100");
  if (request && choose)
    return recommended ? (
      <button
        type="button"
        onClick={choose}
        className="min-h-10 text-sky-200 underline"
      >
        查看待选问题
      </button>
    ) : null;
  return (
    <>
      {request || message ? (
        <button
          type="button"
          disabled={disabled || waiting}
          aria-busy={waiting}
          aria-describedby={hintId}
          className={style}
          onClick={() => (request ? submit(request) : say(message!))}
        >
          {!waiting
            ? label
            : request
              ? requestLabels[request.action][1]
              : "正在提交…"}
        </button>
      ) : (
        <a href={href} aria-describedby={hintId} className={style}>
          {label}
        </a>
      )}
      <span id={hintId} className="min-w-0 flex-1 text-xs text-zinc-300">
        {hint}
      </span>
    </>
  );
}

function WritingNoticeCard({
  panelRef,
  notice,
  inPage,
  disabled,
  busy,
  choose,
  onDetails,
  submit,
  say,
}: {
  panelRef: React.RefObject<HTMLElement | null>;
  /** 对话收起时显示在进度线下面，不限高度。 */
  inPage?: boolean;
  onDetails?: () => void;
  notice: AgentWritingNotice;
  say: (message: string) => void;
  disabled: boolean;
  busy: string;
  choose?: () => void;
  submit: (request: AgentWritingRequest) => void;
}) {
  const { issues, selection, changes } = notice;
  const action = notice.optionsFirst ? undefined : notice.request;
  const waiting = !!action && busy === writingRequestMessages[action.action];
  const reasking = busy === writingRequestMessages.ask;
  const [expanded, setExpanded] = useState(false);
  const nextStepId = useId();
  const details = !!(issues?.length || changes?.length || selection);
  // 没有专用操作时，第一项就是推荐的主按钮。
  const options = [
    ...(notice.options ?? []),
    ...(notice.optionsFirst && notice.request
      ? [
          {
            label: "让 Agent 接着改写",
            hint: "会按故事需求改写正文，文字模型可能计费。",
            request: notice.request,
          },
        ]
      : []),
  ];
  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label="剧本进度与选择"
      className={`bg-[#20262f] text-[13px] leading-5 [overflow-wrap:anywhere] ${inPage ? "rounded-xl border border-zinc-700 px-4 py-3" : "max-h-[min(34dvh,16rem)] shrink-0 overflow-y-auto overscroll-contain border-t border-zinc-700 px-3 py-2"}`}
    >
      {notice.saved && (
        <p className="flex flex-wrap items-center gap-x-3 text-emerald-200">
          <span>{notice.saved.text}</span>
          <a
            href={notice.saved.href}
            className="inline-block py-1 underline underline-offset-2"
          >
            {notice.saved.link}
          </a>
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        {notice.running ? (
          <button
            type="button"
            aria-busy="true"
            disabled
            className="font-semibold text-sky-200"
          >
            {notice.title}…
          </button>
        ) : (
          <strong
            role="status"
            className={
              action || options.length || details
                ? "text-amber-200"
                : "text-sky-200"
            }
          >
            {notice.title}
          </strong>
        )}
        {details && (
          <button
            type="button"
            aria-expanded={expanded}
            className="min-h-9 shrink-0 text-sky-200"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "收起详情" : changes ? "核对修订差异" : "查看审核详情"}
          </button>
        )}
      </div>
      <p className="whitespace-pre-wrap text-zinc-200">{notice.text}</p>
      {onDetails && (
        <button
          type="button"
          className="min-h-10 text-sky-200 underline"
          onClick={onDetails}
        >
          看报价明细
        </button>
      )}
      {notice.stopReason && (
        <p className="text-xs text-zinc-400">停下原因：{notice.stopReason}</p>
      )}
      {expanded && (
        <div className="my-2 space-y-2 border-t border-white/10 pt-2">
          {selection && (
            <p className="whitespace-pre-wrap text-sky-100">{selection}</p>
          )}
          {changes?.map((c, i) => (
            <div key={i} className="space-y-1">
              <p className="text-zinc-400">原稿 · {c.before}</p>
              <p className="text-emerald-200">候选 · {c.after}</p>
              <p>{c.reason}</p>
            </div>
          ))}
          {issues?.map((i, n) => (
            <div key={n}>
              <p>
                <b className="text-sky-200">{i.label}</b> · {i.message}
              </p>
              {i.suggestion && <p className="text-zinc-300">{i.suggestion}</p>}
            </div>
          ))}
        </div>
      )}
      {notice.call && (
        <div className="my-1 text-xs leading-5">
          <p className="text-zinc-300">
            {new Date(notice.call.submittedAt).toLocaleString("zh-CN")} ·{" "}
            {notice.call.model} · 本次占用 {notice.call.budgetUnits} 次
          </p>
          <p className="text-amber-200">
            {action?.action === "stop_unknown"
              ? "通道是否扣费尚未确认，请先核对用量。结束本次复核会保留原稿和审核，不重复调用。"
              : "通道是否扣费尚未确认，重试可能重复计费。点“允许重试并接着写”会马上重新调用一次。"}
          </p>
        </div>
      )}
      {notice.askAgain && !choose && (
        <button
          type="button"
          className="min-h-10 text-sky-200 underline"
          disabled={disabled || reasking}
          aria-busy={reasking}
          onClick={() => submit(notice.askAgain!)}
        >
          {reasking ? "正在重新提问…" : "让创作 Agent 重新提问，改选"}
        </button>
      )}
      {action && (
        <div className="sticky bottom-0 mt-1 flex flex-wrap items-center gap-x-3 bg-[#20262f]">
          {notice.stop && !choose && (
            <button
              type="button"
              disabled={disabled}
              aria-busy={busy === writingRequestMessages.stop_unknown}
              className="min-h-11 rounded border border-zinc-600 px-3 disabled:opacity-70"
              onClick={() => submit(notice.stop!)}
            >
              {
                requestLabels.stop_unknown[
                  busy === writingRequestMessages.stop_unknown ? 1 : 0
                ]
              }
            </button>
          )}
          {choose ? (
            <button
              type="button"
              onClick={choose}
              className="min-h-10 text-sky-200 underline"
            >
              查看待选问题
            </button>
          ) : (
            <button
              type="button"
              disabled={disabled || waiting}
              aria-busy={waiting}
              aria-describedby={notice.call ? undefined : nextStepId}
              className="my-1 min-h-10 rounded-md bg-sky-300 px-3 font-medium text-zinc-950 disabled:opacity-60"
              onClick={() => submit(action)}
            >
              {writingButtonLabel(action, waiting)}
            </button>
          )}
          {!choose && !notice.call && (
            <span
              id={nextStepId}
              className="min-w-0 flex-1 text-xs text-zinc-300"
            >
              {writingNextStep(notice, action) ??
                (action.action === "ask"
                  ? "只提问，不改稿"
                  : "文字模型可能计费")}
            </span>
          )}
        </div>
      )}
      {!!options.length && (
        <div className="sticky bottom-0 mt-1 space-y-1 bg-[#20262f]">
          {options.map((option, index) => (
            <div
              key={option.label}
              className="flex flex-wrap items-center gap-x-3"
            >
              <WritingOption
                option={option}
                recommended={!action && index === 0}
                disabled={disabled}
                busy={busy}
                choose={choose}
                submit={submit}
                say={say}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function StoryboardReview({
  step,
  question,
  disabled,
  onRefresh,
}: {
  step: NonNullable<CreationReceipt["scriptReview"]>;
  question: CreationReceipt["clipQuestion"];
  disabled: boolean;
  onRefresh: () => void;
}) {
  type Action = "review" | "retry" | "stop";
  const [submitting, setSubmitting] = useState<Action>();
  const [error, setError] = useState("");
  const waiting = !!submitting || step.state === "reviewing";
  const { workspaceId, version, unknownJob } = step;
  const skeleton = step.upstream === "skeleton";
  const { episode, sourceId } = question ?? {};
  const unitKey = "episode-" + episode;
  const checking = step.state === "unknown" && unknownJob;
  async function apply(action: Action) {
    if (waiting || disabled) return;
    if (
      action === "review"
        ? skeleton || !question || step.state !== "required"
        : !checking
    )
      return;
    setSubmitting(action);
    setError("");
    try {
      // 核对仅记录选择。重新审核须另点一次，按新版本提交。
      const path = action === "review" ? "/jobs" : "/resolve-unknown";
      const body =
        action === "review"
          ? {
              action,
              artifactKind: "script",
              unitKey,
              auto: false,
              expectedVersion: version,
              idempotencyKey: `agent-script-review:${sourceId}:${version}`,
            }
          : {
              jobId: unknownJob?.id,
              expectedVersion: version,
              decision: action,
            };
      await request(
        "/api/screenplays/" + encodeURIComponent(workspaceId) + path,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
    } catch (cause) {
      setSubmitting(undefined);
      setError(cause instanceof Error ? cause.message : "操作未提交，请重试。");
    } finally {
      // 版本变化后父组件重建按钮。请求响应丢失时同样从服务端恢复。
      onRefresh();
    }
  }
  const primary =
    "min-h-11 rounded bg-sky-700 px-3 text-white hover:bg-sky-600 disabled:opacity-70";
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-xs leading-5 text-zinc-200">
      {checking ? (
        <div className="space-y-1">
          <p className="text-amber-200">
            {new Date(checking.createdAt).toLocaleString("zh-CN")}{" "}
            提交的审核可能已计费。请先核对文字模型用量，重试可能重复计费。
          </p>
          <p>
            {skeleton
              ? "只记录本次决定。允许重试后，需另行委托创作 Agent 继续完成剧本。"
              : "下方选择只记录你的决定。允许重试后，还需单独点击审核按钮。"}
          </p>
        </div>
      ) : (
        step.state !== "blocked" && (
          <p>
            审核只检查当前正文，使用作品的文字模型和调用预算。不会改稿或自动生成分镜。
          </p>
        )
      )}
      <div className="flex flex-wrap items-center gap-3">
        {checking ? (
          <>
            <button
              type="button"
              className="min-h-11 rounded border border-zinc-600 px-3 disabled:opacity-70"
              disabled={disabled || waiting}
              aria-busy={submitting === "stop"}
              onClick={() => void apply("stop")}
            >
              {submitting === "stop" ? "正在停止审核…" : "保留记录并停止"}
            </button>
            <button
              type="button"
              className={primary}
              disabled={disabled || waiting}
              aria-busy={submitting === "retry"}
              onClick={() => void apply("retry")}
            >
              {submitting === "retry"
                ? "正在记录重试选择…"
                : "我已核对用量，允许重试"}
            </button>
          </>
        ) : (
          (step.state === "required" || step.state === "reviewing") && (
            <button
              type="button"
              disabled={disabled || waiting}
              aria-busy={waiting}
              onClick={() => void apply("review")}
              className={primary}
            >
              {waiting
                ? `正在审核第 ${episode} 集正文…`
                : `审核第 ${episode} 集正文`}
            </button>
          )
        )}
        <a
          href={
            skeleton
              ? `/screenplays/${encodeURIComponent(workspaceId)}?stage=skeleton`
              : `/screenplays/${encodeURIComponent(workspaceId)}?stage=script&unit=${unitKey}`
          }
          className="inline-flex min-h-11 items-center text-sky-300 underline"
        >
          {skeleton ? "查看骨架与人物" : `查看第 ${episode} 集正文`}
        </a>
      </div>
      {error && (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      )}
    </div>
  );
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
      .replace(/\n+【待作者选择】[\s\S]*$/u, "")
      .replace(/G5 v(\d+)(?=节选|待复核)/gu, "正文第 $1 版");
  }
  if (receipt.questions) return text.replace(/\n+【待作者选择】[\s\S]*$/u, "");
  return text;
}

function runAction(run: CreationRun) {
  if (run.serialProgress) return run.serialProgress;
  const queued = run.status === "queued";
  const episode = (run.completedEpisodes ?? 0) + 1;
  const recovery = creationHookRecoveryLabel(run);
  return run.status === "saving"
    ? "正在保存剧本、素材和分镜"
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
  plain,
  skipped,
  episodeTitles,
  active,
  related,
  onSelect,
}: {
  node: CreationNode;
  /** 一块里只有一两项时不再套边框。 */
  plain?: boolean;
  skipped: boolean;
  episodeTitles?: string[];
  active: boolean;
  related?: boolean;
  onSelect: () => void;
}) {
  return (
    <article
      className={`min-w-0 rounded-lg ${active || related ? "border border-sky-400 bg-[#172c3b] p-2.5" : plain ? "flex flex-wrap items-center gap-x-4" : "border border-zinc-700 bg-[#202530] p-2.5"}`}
    >
      {skipped && (
        <p className="mb-1 text-xs text-zinc-400">已略过 · 默认不补图</p>
      )}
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
        className={`block scroll-mt-24 rounded text-left text-sm font-medium break-words hover:text-sky-300 focus-visible:outline-2 focus-visible:outline-sky-300 ${plain ? "" : "w-full"}`}
      >
        {node.title}
      </button>
      {node.detail && (
        <p
          className={`text-xs leading-relaxed text-zinc-300 ${plain ? "mr-auto" : "mt-1"}`}
        >
          {node.detail}
        </p>
      )}
      {!!episodeTitles?.length && node.href && (
        <nav
          aria-label="分集剧本"
          className="order-last mt-2 w-full divide-y divide-zinc-700 border-y border-zinc-700"
        >
          {episodeTitles.map((title, i) => (
            <a
              key={i}
              href={node.href + "#script-" + (i + 1)}
              className="flex min-h-11 items-center gap-2 py-2 text-xs leading-5 hover:text-sky-200 md:min-h-9"
            >
              <span className="w-12 shrink-0 text-sky-300 tabular-nums">
                第 {i + 1} 集
              </span>
              <span className="min-w-0 break-words">{title || "阅读正文"}</span>
            </a>
          ))}
        </nav>
      )}
      {!!node.clips?.length && (
        <ClipPlayer clips={node.clips} episode={node.episode} />
      )}
      {node.href && (
        <a
          href={node.href}
          className={`inline-flex items-center gap-1 text-sky-300 underline-offset-2 hover:underline ${plain ? "min-h-9 shrink-0 text-sm" : "mt-2 text-xs"}`}
        >
          {node.type === "script" && node.title === "完整剧本"
            ? "阅读完整剧本"
            : node.type === "script" && node.id === "script"
              ? "打开" + node.title
              : node.type === "export"
                ? "播放或下载"
                : node.type === "video" && node.href.includes("/video-edit")
                  ? "打开剪辑"
                  : node.type === "asset"
                    ? node.image
                      ? "查看素材图片"
                      : "打开素材制作"
                    : node.type === "storyboard" && node.episode
                      ? "打开第 " + node.episode + " 集分镜"
                      : "打开"}
          <ExternalLink size={11} />
        </a>
      )}
    </article>
  );
}

function EpisodeConfirmation({
  receipt,
  current,
  disabled,
  activeMessage,
  onConfirm,
}: {
  receipt: CreationReceipt;
  current: boolean;
  disabled: boolean;
  activeMessage: string;
  onConfirm: (label: string, control: CreationControl) => void;
}) {
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const refs = !!receipt.pending?.episodeAssetHash;
  const images = receipt.episodeImages ?? [];
  const ready =
    !refs || (images.length > 0 && images.every((i) => loaded[i.image]));
  const failed = images.some((i) => loaded[i.image] === false);
  const label = refs
    ? "已核对，确认主图及用途并关联本集"
    : receipt.museRetry
      ? "确认重试 1-1 九镜 · 最多 " + receipt.pending?.budget + " 积分"
      : receipt.musePilot
        ? "确认生成 1-1 九镜 · 最多 " + receipt.pending?.budget + " 积分"
        : "确认生成本集视频 · 最多 " + receipt.pending?.budget + " 积分";
  const working = activeMessage === label;
  return (
    <>
      {refs && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          {images.map((item) => (
            <a
              key={item.image}
              href={item.image}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 rounded border border-zinc-700 p-1 text-xs text-sky-200"
            >
              <Image
                src={item.image}
                alt={item.name}
                width={240}
                height={136}
                unoptimized
                className="h-24 w-full object-contain"
                onLoad={() => setLoaded((l) => ({ ...l, [item.image]: true }))}
                onError={() =>
                  setLoaded((l) => ({ ...l, [item.image]: false }))
                }
              />
              {item.name} · {item.purpose}
            </a>
          ))}
        </div>
      )}
      {current && failed && (
        <p role="alert" className="text-sm text-amber-300">
          有参考图未能加载，请刷新后重新核对。
        </p>
      )}
      {current && (
        <button
          type="button"
          className="mt-2 min-h-10 rounded-md border border-sky-800 px-2 py-1 text-sky-200 disabled:opacity-70"
          disabled={disabled || !ready}
          aria-busy={working || undefined}
          onClick={() =>
            onConfirm(label, refs ? "confirm_episode_assets" : "confirm_quote")
          }
        >
          {working
            ? refs
              ? "正在关联本集参考图…"
              : receipt.musePilot
                ? "正在提交 1-1 九镜…"
                : "正在提交本集视频…"
            : !ready && !failed
              ? "正在加载本集参考图…"
              : label}
        </button>
      )}
    </>
  );
}

const writingActionLabel: Record<keyof typeof writingRequestMessages, string> =
  {
    adopt_script: "确认本版定稿",
    optimize_script: "按导演建议优化并复审",
    confirm_brief: "确认故事并开始写作",
    recover_review: "恢复检查结果",
    final_review: "检查全剧",
    reuse_script: "保存并检查新版",
    retry_script: "重新修订正文",
    allow_retry: "允许重试并接着写",
    stop_unknown: "停止写作",
    ask: "只提问，不改稿",
    repair: "修订并检查",
    recheck: "重新检查",
    adopt: "采用新版并继续写",
    recheck_pictures: "复核本集画面",
    write_episode: "只写指定集",
    resume: "继续写",
    fix: "自动修好并继续",
    review_again: "重新审核并继续",
    use_script: "采用这一版",
  };

type ScriptHandoffData = NonNullable<AgentWritingNotice["handoff"]>;

function ScriptHandoff({
  handoff,
  notice,
  run,
  silent,
  disabled,
  busy,
  choose,
  submit,
  onNext,
}: {
  handoff: ScriptHandoffData;
  notice: AgentWritingNotice;
  run: CreationRun;
  silent: boolean;
  disabled: boolean;
  busy: string;
  choose?: () => void;
  submit: (request: AgentWritingRequest) => void;
  onNext?: () => void;
}) {
  const {
    confirmed,
    adoptedCount,
    total,
    advice,
    adopt,
    optimize,
    blocked,
    optimizeBlocked,
  } = handoff;
  const done = confirmed && adoptedCount === total;
  // 正文版本号与工作区版本各自递增。只提交本次快照给出的完整操作，不能从提示语重建。
  const stale = [adopt, optimize].some(
    (request) =>
      request &&
      (request.runId !== run.id ||
        request.workspaceId !==
          (run.writingWorkspaceId ?? run.result?.screenplayId) ||
        (run.writingVersion != null &&
          request.version !== run.writingVersion) ||
        request.episode !== handoff.episode ||
        !request.revisionId ||
        !request.finalReviewId)
  );
  const canOptimize = !!(
    advice &&
    optimize?.action === "optimize_script" &&
    optimize.reportId &&
    !optimizeBlocked
  );
  function actionButton(request: AgentWritingRequest, primary: boolean) {
    const waiting =
      busy === request.action ||
      busy === writingRequestMessages[request.action];
    return (
      <button
        type="button"
        aria-busy={waiting}
        disabled={disabled || waiting}
        className={`min-h-11 rounded-lg px-3 py-2 font-medium disabled:opacity-60 ${
          primary
            ? "bg-sky-300 text-zinc-950"
            : "border border-sky-700 text-sky-100"
        }`}
        onClick={() => submit(request)}
      >
        {requestLabels[request.action][waiting ? 1 : 0]}
      </button>
    );
  }
  return (
    <div className="mt-2 space-y-2 leading-6">
      <p role="status" className="font-semibold text-emerald-300">
        {notice.title}
      </p>
      {total > 1 && (
        <p>
          定稿进度 · {adoptedCount}/{total} 集
        </p>
      )}
      {handoff.summary && <p>{handoff.summary}</p>}
      {!confirmed && advice && (
        <div className="space-y-1 border-l-2 border-sky-300 pl-3">
          <p className="font-medium text-sky-200">
            导演建议 · 第 {advice.scene} 场
          </p>
          <blockquote>“{advice.quote}”</blockquote>
          <p>{advice.problem}</p>
          <p className="text-sky-100">建议改法 · {advice.fix}</p>
        </div>
      )}
      {handoff.next && <p className="text-sky-100">{handoff.next}</p>}
      {blocked || (!confirmed && stale) ? (
        <p role="alert" className="text-amber-200">
          {blocked || "当前稿件与交稿版本不一致，请刷新后核对本版。"}
        </p>
      ) : choose ? (
        <button
          type="button"
          className="min-h-11 text-sky-200 underline"
          onClick={choose}
        >
          查看待选问题
        </button>
      ) : confirmed ? (
        done &&
        onNext && (
          <button
            type="button"
            className="min-h-11 rounded-lg bg-sky-300 px-3 font-medium text-zinc-950"
            onClick={onNext}
          >
            查看下一步
          </button>
        )
      ) : (
        <>
          {optimizeBlocked && (
            <p className="text-amber-200">{optimizeBlocked}</p>
          )}
          {canOptimize && (
            <p className="text-xs leading-5 text-zinc-300">
              优化会保留旧稿，修订和复审至少需预留 {silent ? 4 : 5}{" "}
              次文字调用，按实际用量计费。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {canOptimize && optimize && actionButton(optimize, true)}
            {adopt?.action === "adopt_script" &&
              actionButton(adopt, !canOptimize)}
          </div>
          {adopt && (
            <p className="text-xs leading-5 text-zinc-300">
              仅确认本集定稿，不扣费，不自动生成图片或视频。
            </p>
          )}
        </>
      )}
      {handoff.report || notice.issues?.length ? (
        <details className="border-t border-zinc-700">
          <summary className="cursor-pointer py-2 text-sky-200">
            查看终审报告与后续核验
          </summary>
          {handoff.report && (
            <p className="whitespace-pre-wrap">{handoff.report}</p>
          )}
          {!!notice.issues?.length && (
            <>
              <p className="mt-2 text-emerald-200">
                以下事项在后续核验，不妨碍定稿。
              </p>
              {notice.issues.map((issue, i) => (
                <div key={i} className="my-2">
                  <p>
                    <strong>{issue.label}</strong> · {issue.message}
                  </p>
                  {issue.suggestion && (
                    <p className="text-zinc-300">{issue.suggestion}</p>
                  )}
                </div>
              ))}
            </>
          )}
        </details>
      ) : null}
    </div>
  );
}

function ScriptReading({
  panelRef,
  handoff,
  hasProduction,
  children,
  script,
  title,
  showStatus,
  assumptions,
  disabled,
  onDraft,
}: {
  panelRef: React.RefObject<HTMLElement | null>;
  handoff?: ScriptHandoffData;
  hasProduction: boolean;
  children?: React.ReactNode;
  script: NonNullable<CreationConversation["currentScript"]>;
  title: string;
  showStatus: boolean;
  assumptions?: { text: string; reason: string }[];
  disabled: boolean;
  onDraft: (text: string) => void;
}) {
  const review = readthrough(script.text, script.seconds, script.silent);
  // 定稿后只在全文里保留，交稿卡不再逐项展开。
  const more = (
    <>
      {!!assumptions?.length && (
        <details>
          <summary className="cursor-pointer py-2">我替你定的几处</summary>
          {assumptions.map((a, i) => (
            <p key={i}>
              {a.text}（{a.reason}）
            </p>
          ))}
        </details>
      )}
      <details>
        <summary className="cursor-pointer py-2">只看动作和画面</summary>
        <p className="break-words whitespace-pre-wrap">{review.pictures}</p>
      </details>
      {!script.silent && (
        <details>
          <summary className="cursor-pointer py-2">
            只看台词和声音 · 台词约 {review.count} 字
          </summary>
          <p className="break-words whitespace-pre-wrap">{review.sound}</p>
        </details>
      )}
      {!!review.notes.length && (
        <details>
          <summary className="cursor-pointer py-2">
            试读提醒（{review.notes.length}）
          </summary>
          {review.notes.map((note) => (
            <p key={note}>{note}</p>
          ))}
        </details>
      )}
    </>
  );
  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      aria-label={handoff ? "终审交稿" : "单集剧本"}
      className="my-3 rounded-xl border border-zinc-700 px-4 py-3 text-sm text-zinc-100"
    >
      <h3 className="font-medium break-words">
        《{title}》
        {handoff && handoff.total > 1 && ` · 第 ${handoff.episode} 集`} · 第{" "}
        {script.version} 版 · 约 {script.seconds} 秒
      </h3>
      {children}
      {!handoff && showStatus && (
        <p role="status" className="text-sky-200">
          {script.state.label}
        </p>
      )}
      {!script.highlight &&
        !handoff?.confirmed &&
        handoff?.highlights?.map((item, i) => (
          <p key={i} className="my-2 border-l-2 border-sky-300 pl-3 leading-6">
            {item}
          </p>
        ))}
      {script.highlight && !handoff?.confirmed && (
        <div className="my-3 border-l-2 border-sky-300 pl-3 leading-6 break-words">
          <p className="font-medium text-sky-200">
            最值得看的是第 {script.highlight.scene} 场
          </p>
          <blockquote>“{script.highlight.quote}”</blockquote>
          <p>{script.highlight.reason}</p>
        </div>
      )}
      <details>
        <summary className="cursor-pointer py-2 text-sky-200">
          展开《{title}》全文
        </summary>
        <p className="my-3 leading-7 break-words whitespace-pre-wrap">
          {script.text}
        </p>
        {handoff?.confirmed && more}
      </details>
      {!handoff?.confirmed && more}
      <div className="mt-2 flex flex-wrap gap-2">
        {Object.entries({
          改一处: "我想改这一处：",
          ...(!handoff &&
            !script.boarded && { 拆成分镜: "请按当前正文拆成分镜。" }),
          ...(handoff?.confirmed &&
            !hasProduction &&
            handoff.adoptedCount === handoff.total && {
              讨论主角与画风: "请结合定稿推荐主角形象和画风，先讨论。",
              讨论分镜: "请结合已确认的设定推荐分镜方案，先讨论。",
            }),
          换个方向: "我们先讨论另一个方向：",
        }).map(([label, draft]) => (
          <button
            key={label}
            type="button"
            className="min-h-11 rounded-lg border border-zinc-600 px-3 disabled:opacity-50"
            disabled={disabled}
            onClick={() => onDraft(draft)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="pt-2 text-xs text-zinc-400">
        {disabled
          ? "有未发送的输入或正在处理，请先完成当前消息。"
          : "点选后可编辑，发送才会提交。"}
      </p>
    </section>
  );
}
