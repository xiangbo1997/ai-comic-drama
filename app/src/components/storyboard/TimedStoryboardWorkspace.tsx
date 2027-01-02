"use client";

import { VISUAL_STYLES } from "@/lib/screenplay/visual-styles";
import { framesOf } from "@/lib/storyboard-edit";
import { ScreenplayDirectorPanel } from "../screenplay/ScreenplayDirectorPanel";
import { assetsHref } from "@/lib/assets/library";
import { DefaultModel } from "@/components/ai-models/DefaultModel";
import { StoryboardBasics } from "./StoryboardBasics";
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import { ArrowLeft, Loader2, Upload } from "lucide-react";
import { useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { storyboardAssetsHref } from "@/lib/assets/saved-storyboard";
import {
  downloadableTimedDocument,
  portableTimedDocument,
} from "@/lib/timed-storyboard-file";
import { clipWithin, type VideoClipLimit } from "@/lib/segment-planning";
import type { ScreenplayStoryboardReferences } from "@/services/screenplay/storyboard-references";
import {
  detectStoryboardFormat,
  importedStoryboard,
  readStoryboardUpload,
  STORYBOARD_FILE_HINT,
  STORYBOARD_FILE_TYPES,
} from "@/lib/timed-storyboard-import";
import { readScreenplayStoryboardSource } from "@/lib/screenplay/storyboard-source";
import { reviewTimedContinuity } from "@/lib/video-board-continuity";
import {
  SourceLines,
  StoryboardShots,
  TimingBreakdown,
} from "./StoryboardShots";
import { StoryboardOptions } from "./StoryboardOptions";
import { StoryboardEpisodes } from "./StoryboardEpisodes";
import {
  applyShotEdits,
  resegmentBoard,
  everySceneLocked,
  keepLockedScenes,
  inspectStoryboardTiming,
  inspectStoryboardCuts,
  updateStoryboardSource,
  verifyStoryboardContinuity,
  type ShotEdit,
} from "@/lib/timed-storyboard-editing";
import { DirectorBatchPanel, directorBatchKey } from "./DirectorBatchPanel";
import { InteractivePathPanel } from "./InteractivePathPanel";
import { StoryboardVersionCompare } from "./StoryboardVersionCompare";
import { useRouter } from "next/navigation";
import { ModelSelector } from "@/components/ai-models/model-selector";
import {
  WRITING_BUTTON as button,
  WRITING_INPUT as input,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import {
  ASPECT_LABELS,
  assertBoardTiming,
  buildTimedEpisode,
  boardTableCsv,
  timedAssetsCsv,
  isTimedDurationWarning,
  planFromStoryboard,
  searchTimedStoryboard,
  storyboardSource,
  spokenTime,
  timedDirectorOptionsSchema,
  timedDurationWarning,
  timedEpisodeSchema,
  timedEpisodeText,
  timedOptionsSchema,
  validateStoryboardDocument,
  type StoryboardMode,
  type TimedShot,
  type TimedDocument,
  type TimedEpisode,
  type TimedOptions,
} from "@/lib/timed-storyboard";

type Workspace = {
  title: string;
  version: number;
  document: TimedDocument;
  references?: ScreenplayStoryboardReferences;
  videoLimit?: VideoClipLimit;
  /** 剧本里现在定的画风、画幅和每集时长。 */
  work?: { style: string } & Partial<
    Pick<TimedOptions, "aspect" | "minSec" | "maxSec">
  >;
};
type DirectorReceipt = {
  checkpoint?: string;
  id: string;
  version: number;
  model: string;
  status: "running" | "ready" | "invalid" | "unknown";
  issue?: string;
  board?: TimedEpisode;
};
const panel = "border-border bg-card rounded-xl border p-4";

type Tool =
  | "settings"
  | "redo"
  | "batch"
  | "history"
  | "search"
  | "source"
  | "code";
const tools: Record<Tool, { label: string; hint: string }> = {
  settings: { label: "分镜设置", hint: "拍法、节奏、时长、画幅、导演说明" },
  redo: { label: "重做这一集", hint: "先看新的，再决定换不换" },
  batch: { label: "一次做多集", hint: "选几集一起拆" },
  history: { label: "历史版本", hint: "找回旧版，对比两版" },
  search: { label: "搜索", hint: "在原文和分镜里找" },
  source: { label: "原文", hint: "看原文，或换一份" },
  code: { label: "编辑分镜代码", hint: "熟悉格式的人用" },
};

/** 先在页面里核对，说清哪一格要改。 */
function checkedOptions(options: TimedOptions) {
  for (const value of [options.minSec, options.maxSec])
    if (!Number.isInteger(value) || value < 1 || value > 600)
      throw new Error("每集秒数要填 1 到 600 之间的整数。");
  if (options.minSec > options.maxSec)
    throw new Error(
      `每集最短 ${options.minSec} 秒比最长 ${options.maxSec} 秒还长，请改一下。`
    );
  return timedOptionsSchema.parse(options);
}

async function request(path: string, body?: unknown) {
  const response = await fetch(
    path,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
  );
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "请求失败，请稍后再试");
  }
  return response;
}
function download(data: string | Blob, name: string) {
  const url = URL.createObjectURL(
    typeof data === "string"
      ? new Blob([data], { type: "text/plain;charset=utf-8" })
      : data
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function selectFile(event: ChangeEvent<HTMLInputElement>, maxBytes: number) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return undefined;
  if (file.size > maxBytes) throw new Error("文件超出读取上限");
  return file;
}
const DIRECTOR_COLLAPSED = "director-collapsed";

export function TimedStoryboardWorkspace({
  query,
  initialEpisodeId,
  initialTool,
}: {
  query: string;
  initialEpisodeId?: string;
  /** 从创作 Agent 直接打开“更多”里的某一项。 */
  initialTool?: string;
}) {
  const endpoint = `/api/timed-storyboard${query ? `?${query}` : ""}`;
  const remote = useQuery({
    queryKey: ["timed-storyboard", endpoint],
    queryFn: async () => (await request(endpoint)).json() as Promise<Workspace>,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (remote.isPending)
    return <main className="mx-auto max-w-6xl p-6">正在读取分镜…</main>;
  if (remote.isError)
    return (
      <main className="mx-auto max-w-6xl p-6" role="alert">
        <p>{remote.error.message}</p>
        <button
          className={`${button} mt-3`}
          onClick={() => void remote.refetch()}
        >
          重新读取分镜
        </button>
      </main>
    );
  return (
    <BoardEditor
      key={endpoint}
      endpoint={endpoint}
      initial={remote.data}
      initialEpisodeId={initialEpisodeId}
      initialTool={initialTool}
    />
  );
}

function BoardEditor({
  endpoint,
  initial,
  initialEpisodeId,
  initialTool,
}: {
  initialEpisodeId?: string;
  initialTool?: string;
  endpoint: string;
  initial: Workspace;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState(initial.document);
  const [version, setVersion] = useState(initial.version);
  const [videoLimit, setVideoLimit] = useState(initial.videoLimit);
  // 当场换了视频模型，能拍几秒跟着变，其余内容不重读，免得盖掉没保存的修改。
  const readVideoLimit = async () => {
    const next = (await (await request(endpoint)).json()) as Workspace;
    setVideoLimit(next.videoLimit);
  };
  const [picked, pick] = useState<string[]>([]);
  const [directorOpen, openDirector] = useState(false);
  const lastPicked = useRef<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<StoryboardMode>(initial.document.mode);
  const [raw, setRaw] = useState(initial.document.source);
  const [filename, setFilename] = useState(initial.document.filename);
  const readOnly = new URL(endpoint, "http://localhost").searchParams.has(
    "version"
  );
  const [active, setActive] = useState(initialEpisodeId ?? "");
  const [moreOpen, setMoreOpen] = useState(false);
  const [tool, setTool] = useState<Tool | "">(() =>
    initialTool && Object.hasOwn(tools, initialTool)
      ? (initialTool as Tool)
      : ""
  );
  const [directorCollapsed, setDirectorCollapsed] = useState(() => {
    try {
      return localStorage.getItem(DIRECTOR_COLLAPSED) === "1";
    } catch {
      return false;
    }
  });
  const collapseDirector = (collapsed: boolean) => {
    setDirectorCollapsed(collapsed);
    try {
      localStorage.setItem(DIRECTOR_COLLAPSED, collapsed ? "1" : "0");
    } catch {
      // 浏览器不让存时，只在这次打开里生效。
    }
  };
  const [mobileChapters, setMobileChapters] = useState(false);
  const [focusId, setFocusId] = useState("");
  const [candidate, setCandidate] = useState<{
    base: TimedDocument;
    boards: TimedEpisode[];
  } | null>(null);
  const [dismissedReceipt, setDismissedReceipt] = useState("");
  const autoApplied = useRef("");
  const toolPanel = useRef<HTMLElement>(null);
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<ReturnType<
    typeof searchTimedStoryboard
  > | null>(null);
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const [productionError, setProductionError] = useState("");
  const [pending, setPending] = useState("");
  const busy = !!pending;
  const [rawBoard, setRawBoard] = useState<string | null>(null);
  const [editingShot, setEditingShot] = useState<string | null>(null);
  const [model, setModel] = useState({
    configId: initial.document.screenplay?.configId ?? "",
    modelId: initial.document.screenplay?.modelId ?? "",
  });
  const chapterHeading = useRef<HTMLHeadingElement>(null);
  const parsed = useMemo(
    () =>
      storyboardSource({
        ...initial.document,
        mode: current.mode,
        source: current.source,
      }),
    [initial.document, current.mode, current.source]
  );
  useEffect(() => {
    if (
      !dirty &&
      rawBoard === null &&
      editingShot === null &&
      raw === current.source &&
      mode === current.mode
    )
      return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, raw, current.source, mode, current.mode, rawBoard, editingShot]);
  const ids = [
    ...new Set([
      ...parsed.episodes.map((episode) => episode.id),
      ...current.boards.map((board) => board.episodeId),
    ]),
  ];
  const selected = ids.includes(active) ? active : ids[0];
  const board = current.boards.find((item) => item.episodeId === selected);
  const hasOpenEdit = rawBoard !== null || editingShot !== null;
  const linked = !!board && !!current.screenplay && !readOnly;
  const frameList = board ? framesOf(board) : [];
  const chooseFrames = (ids: string[]) => {
    if (ids.length === 1 && picked.length) {
      const a = frameList.findIndex((f) => f.shot.id === picked[0]),
        b = frameList.findIndex((f) => f.shot.id === ids[0]);
      if (a === b) {
        pick([]);
        return;
      }
      if (a >= 0)
        ids = frameList
          .slice(Math.min(a, b), Math.max(a, b) + 1)
          .map((f) => f.shot.id);
    }
    pick(ids);
  };
  const directorEndpoint = selected
    ? endpoint +
      (endpoint.includes("?") ? "&" : "?") +
      new URLSearchParams({ directorEpisode: selected })
    : "";
  const directorQuery = useQuery({
    queryKey: ["timed-storyboard-director", directorEndpoint],
    queryFn: async () =>
      (await request(directorEndpoint)).json() as Promise<{
        receipt: DirectorReceipt | null;
      }>,
    enabled: !!selected && version > 0 && !readOnly,
    refetchInterval: (query) =>
      pending === "direct" || query.state.data?.receipt?.status === "running"
        ? 2000
        : false,
  });
  const receipt = directorQuery.data?.receipt;
  const directorRunning = receipt?.status === "running";
  const currentReceipt =
    receipt?.version === version && receipt.id !== dismissedReceipt
      ? receipt
      : undefined;
  useEffect(() => {
    if (!focusId) return;
    const element = document.getElementById(focusId);
    element?.scrollIntoView({ block: "center" });
    element?.focus({ preventScroll: true });
  }, [focusId, selected, tool]);
  const durationWarning =
    board && timedDurationWarning(board.durationMs, current.options);
  const chaptersOutsideTarget = current.boards.filter((entry) =>
    timedDurationWarning(entry.durationMs, current.options)
  );
  const episode = parsed.episodes.find((item) => item.id === selected);
  const seedance = current.options.skill === "seedance_15";
  // 作者选的秒数以现在的视频模型能拍的为上限。换了模型，已拆好的分镜要提醒再分段。
  const clipSec = clipWithin(videoLimit, current.options.clipSec);
  const longestSec = Math.max(
    0,
    ...(board?.scenes ?? []).flatMap(({ segments }) =>
      segments.map((s) => (s.endMs - s.startMs) / 1000)
    )
  );
  const overLimit = !!videoLimit && longestSec > videoLimit.maxSec;
  const canResegment =
    !!board &&
    !readOnly &&
    board.options.skill !== "seedance_15" &&
    !seedance &&
    (overLimit || board.options.clipSec !== clipSec);
  // 有原文就交给导演按场拆镜，在后台做。分镜表没有原文，只能逐镜细化。
  const episodeDirector =
    current.mode !== "table" || Boolean(current.screenplay);
  const issues = board
    ? inspectStoryboardTiming(board, { forProduction: true })
    : [];
  const cutIssues = board ? inspectStoryboardCuts(board) : [];
  const planChecks = board ? reviewTimedContinuity(board) : [];
  const unverified = planChecks.filter((r) => r.status !== "PASS");
  const sourceChanged =
    mode !== current.mode ||
    raw !== current.source ||
    filename !== current.filename;
  const generatable = parsed.episodes.filter((entry) =>
    entry.scenes.some((scene) => scene.lines.length)
  );
  const generatedIds = new Set(current.boards.map((entry) => entry.episodeId));
  const missing = generatable.filter((entry) => !generatedIds.has(entry.id));
  const regenerate = generatable.length > 0 && missing.length === 0;
  const lockedIds = new Set(
    current.boards.filter(everySceneLocked).map((entry) => entry.episodeId)
  );
  const bulkTargets = regenerate
    ? generatable.filter((entry) => !lockedIds.has(entry.id))
    : missing;
  const lockedCount = regenerate ? generatable.length - bulkTargets.length : 0;
  const interactive = current.mode === "interactive";
  const unitLabel = interactive ? "个节点" : "集";
  const lockedNotice = lockedCount
    ? `${lockedCount} ${unitLabel}每一场都有锁定的镜头，保持不动。`
    : "";
  const bulkLabel = regenerate
    ? lockedCount && bulkTargets.length
      ? "按规则重排没锁定的"
      : "按规则重排全部"
    : current.boards.length
      ? `按规则拆剩下的 ${missing.length} ${unitLabel}`
      : "按规则拆全部";
  const downloadBoards = (single?: TimedEpisode) => {
    const contents = single
      ? { ...current, mode: "table" as const, source: "", boards: [single] }
      : current;
    download(
      new Blob([JSON.stringify(downloadableTimedDocument(contents), null, 2)], {
        type: "application/json;charset=utf-8",
      }),
      `${single?.title ?? "全剧"}-分镜.json`
    );
  };
  const update = (document: TimedDocument) => {
    setCurrent(document);
    setDirty(true);
  };
  const setOptions = (patch: Partial<TimedOptions>) =>
    update({ ...current, options: { ...current.options, ...patch } });
  const guardEdit = () =>
    !hasOpenEdit || window.confirm("有一镜改到一半，还没保存。确定不要了吗？");
  const selectEpisode = (id: string) => {
    if (id !== selected && !guardEdit()) return false;
    setProductionError("");
    if (id === selected) {
      setMobileChapters(false);
      return true;
    }
    setActive(id);
    setMobileChapters(false);
    setRawBoard(null);
    setEditingShot(null);
    return true;
  };
  const openTool = (next: Tool | "", field?: string) => {
    setTool(next);
    setMoreOpen(false);
    if (!next) return;
    requestAnimationFrame(() => {
      const element = field
        ? document.getElementById(field)
        : toolPanel.current;
      element?.scrollIntoView({ block: "center" });
      element?.focus({ preventScroll: true });
    });
  };
  const handle = async (run: () => Promise<unknown> | void, action = "") => {
    if (busy) return;
    setError("");
    setProductionError("");
    setFeedback("");
    setPending(action || "处理");
    try {
      await run();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "操作未完成";
      if (action === "production") setProductionError(message);
      else setError(message);
    } finally {
      setPending("");
    }
  };
  const importText = async (upload: {
    mode: StoryboardMode;
    source: string;
    filename: string;
  }) => {
    if (current.screenplay)
      throw new Error("这份分镜绑定了剧本，改原文请回剧本页。");
    if (!guardEdit()) return;
    const incoming = importedStoryboard(current, upload);
    // 普通剧本改稿时，没动过的场次保留原来的镜头。
    const result =
      current.mode === "script" && incoming.mode === "script"
        ? updateStoryboardSource(current, incoming)
        : undefined;
    const document = result?.document ?? incoming;
    validateStoryboardDocument(document);
    const question = result?.replacedLockedShots
      ? `新原文会重排 ${result.replacedLockedShots} 个锁定的镜头。现在这版留在历史版本里。要换吗？`
      : !result && current.boards.length
        ? "会换成新的分镜。现在这版留在历史版本里。要换吗？"
        : "";
    if (question && !window.confirm(question)) return;
    const preview = storyboardSource(document);
    setRawBoard(null);
    setEditingShot(null);
    setRaw(document.source);
    setMode(document.mode);
    setFilename(document.filename);
    setHits(null);
    setTool("");
    await store(
      document,
      result && current.boards.length
        ? `原文换好了，保留 ${result.reusedSceneCount} 场，重排 ${result.rebuiltSceneCount} 场。重排的场次请看一眼能不能接上。`
        : `读好了，共 ${document.boards.length || preview.episodes.length} ${document.mode === "interactive" ? "个节点" : "集"}。`
    );
  };
  const importSource = () =>
    importText({
      mode: detectStoryboardFormat(raw),
      source:
        detectStoryboardFormat(raw) === "script"
          ? readScreenplayStoryboardSource(raw)
          : raw,
      filename: filename || "粘贴的原文",
    });
  const upload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file)
      void handle(
        async () => importText(await readStoryboardUpload(file)),
        "upload"
      );
  };
  const skillUpload = (
    event: ChangeEvent<HTMLInputElement>,
    key: "custom" | "extra"
  ) =>
    void handle(async () => {
      const file = selectFile(event, 20000);
      if (!file) return;
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        await file.arrayBuffer()
      );
      if (text.length > 5000 || text.includes("\0"))
        throw new Error("Skill 请使用 5,000 字以内的纯文本");
      setOptions({ [key]: text });
      setFeedback(`已读取 ${file.name}`);
    });
  const withBoards = (boards: TimedEpisode[]): TimedDocument => {
    const merged = new Map(
      current.boards.map((entry) => [entry.episodeId, entry])
    );
    boards.forEach((entry) => merged.set(entry.episodeId, entry));
    const order = ids.length ? ids : boards.map((entry) => entry.episodeId);
    return {
      ...current,
      boards: order.flatMap((id) => {
        const value = merged.get(id);
        return value ? [value] : [];
      }),
    };
  };
  const showCandidate = (boards: TimedEpisode[]) => {
    setCandidate({ base: current, boards });
    setTool("");
    requestAnimationFrame(() => {
      const element = document.getElementById("timed-candidate");
      element?.scrollIntoView({ block: "start" });
      element?.focus({ preventScroll: true });
    });
  };
  const resegment = async () => {
    if (!board) return;
    const next = resegmentBoard(board, clipSec);
    const count = next.scenes.flatMap((scene) => scene.segments).length;
    await store(
      { ...withBoards([next]), options: { ...current.options, clipSec } },
      `按每段最长 ${clipSec} 秒重新分成了 ${count} 段，镜头内容没有动。已经导入视频页的片段不会跟着变。`
    );
  };
  const generate = async (all: boolean) => {
    if (hasOpenEdit) throw new Error("请先保存或取消正在改的镜头。");
    const options = checkedOptions(current.options);
    const targets = all
      ? bulkTargets
      : generatable.filter((entry) => entry.id === selected);
    if (!targets.length) throw new Error("没有可以拆的原文");
    if (!all && everySceneLocked(board))
      throw new Error("每一场都有锁定的镜头，解锁后才能重排。");
    const generated = targets.map((entry) =>
      keepLockedScenes(
        buildTimedEpisode(entry, seedance ? options : { ...options, clipSec }),
        current.boards.find(({ episodeId }) => episodeId === entry.id)
      )
    );
    if ((all && regenerate) || (!all && board)) {
      showCandidate(generated);
      return;
    }
    setHits(null);
    setTool("");
    await store(
      withBoards(generated),
      `${targets.length > 1 ? `按规则拆好了 ${targets.length} ${unitLabel}` : "按规则拆好了"}。这是简单的草稿，镜头比较平，想要更好的可以在“更多”里让导演重做。${
        !current.screenplay &&
        targets.every(({ scenes }) => scenes.every((scene) => !scene.location))
          ? "原文没有写场号和地点，人物和台词可能认不准，请看一遍。"
          : ""
      }`
    );
  };
  const replace = (boards: TimedEpisode[], message: string) =>
    store(withBoards(boards), message);
  /** 先放进页面再保存。没存上时页面里的内容还在，可以再存一次。 */
  const store = async (document: TimedDocument, message = "已保存") => {
    checkedOptions(document.options);
    validateStoryboardDocument(document);
    setCurrent(document);
    setDirty(true);
    const savedDocument = portableTimedDocument(document);
    const result = (await (
      await request(endpoint, {
        action: "save",
        expectedVersion: version,
        document: savedDocument,
      })
    ).json()) as { version: number };
    pick([]);
    setVersion(result.version);
    setCurrent(savedDocument);
    setDirty(false);
    queryClient.setQueryData(["timed-storyboard", endpoint], {
      ...initial,
      version: result.version,
      document: savedDocument,
    });
    void queryClient.invalidateQueries({
      queryKey: ["timed-storyboard", "works"],
    });
    setFeedback(message);
    return result.version;
  };
  const save = (message?: string) => {
    if (hasOpenEdit) throw new Error("请先保存或取消正在改的镜头。");
    if (sourceChanged)
      throw new Error("原文改了还没用上，请先点“用这份原文”。");
    return store(current, message);
  };
  const restore = async (restoreVersion: number) => {
    if (!guardEdit()) return;
    const separator = endpoint.includes("?") ? "&" : "?";
    const result = (await (
      await request(`${endpoint}${separator}version=${restoreVersion}`)
    ).json()) as Workspace;
    setRaw(result.document.source);
    setMode(result.document.mode);
    setFilename(result.document.filename);
    setHits(null);
    setTool("");
    await store(
      result.document,
      `已经换回版本 ${result.version}，存成了新的一版。`
    );
  };
  const direct = async () => {
    if (!board || !model.configId || directorBlock) return;
    const targetVersion =
      (seedance || episodeDirector) && (dirty || !version)
        ? await save()
        : version;
    await submitDirector(board.episodeId, targetVersion);
  };
  const submitDirector = async (episodeId: string, targetVersion: number) => {
    try {
      await request(endpoint, {
        action: "direct",
        expectedVersion: targetVersion,
        episodeId,
        ...(episodeDirector && { background: true }),
        settings: timedDirectorOptionsSchema.parse(current.options),
        ...model,
      });
      setFeedback(
        episodeDirector
          ? "导演开始拆了。可以离开这页，回来接着看。"
          : "新分镜做好了，看过再决定换不换。"
      );
    } finally {
      await directorQuery.refetch();
    }
  };
  const applyBoards = async (boards: TimedEpisode[], receiptId?: string) => {
    await replace(boards, "分镜拆好了，已经保存。");
    if (receiptId) setDismissedReceipt(receiptId);
    setCandidate(null);
    void queryClient.invalidateQueries({
      queryKey: directorBatchKey(endpoint),
    });
  };
  // 第一次拆完没有旧内容可比，直接放进页面。已有分镜时先给作者看。
  const applyFirst = useEffectEvent((id: string, first: TimedEpisode) => {
    if (busy || dirty || readOnly || candidate || autoApplied.current === id)
      return;
    autoApplied.current = id;
    void handle(() => applyBoards([first], id), "apply-candidate");
  });
  const firstResult = !board ? currentReceipt?.board : undefined;
  const firstResultId = firstResult ? currentReceipt?.id : undefined;
  useEffect(() => {
    if (firstResult && firstResultId) applyFirst(firstResultId, firstResult);
  }, [firstResult, firstResultId, pending]);
  const submitDirectorBatch = async (episodeIds: string[]) => {
    const targetVersion = dirty || !version ? await save() : version;
    await request(endpoint, {
      action: "direct-batch",
      expectedVersion: targetVersion,
      episodeIds,
      settings: timedDirectorOptionsSchema.parse(current.options),
      ...model,
    });
  };
  const reviewDirectorBatch = (boards: TimedEpisode[]) => {
    // 候选区在当前集里显示，先切到其中一集，再把焦点移过去。
    if (!boards.some(({ episodeId }) => episodeId === selected))
      setActive(boards[0].episodeId);
    showCandidate(boards);
  };
  const generateFromSource = async () => {
    if (!episode || !canGenerateSelected || !model.configId || directorBlock)
      return;
    const targetVersion = dirty || !version ? await save() : version;
    setHits(null);
    await submitDirector(episode.id, targetVersion);
  };
  const commitEdit = async () => {
    let value: unknown;
    try {
      value = JSON.parse(rawBoard || "");
    } catch {
      throw new Error(
        "代码格式不对，多半是少了引号、逗号或括号。原来的分镜没有动。"
      );
    }
    const checked = timedEpisodeSchema.safeParse(value);
    if (!checked.success)
      throw new Error(
        `代码里“${checked.error.issues[0]?.path.join(".") || "开头"}”这一项不对。原来的分镜没有动。`
      );
    const edited = checked.data;
    if (!board || edited.episodeId !== board.episodeId)
      throw new Error("集号 episodeId 不能改");
    assertBoardTiming(edited);
    validateStoryboardDocument({ ...current, boards: [edited] });
    setRawBoard(null);
    await replace([edited], "已保存");
  };
  const editShot = async (shot: TimedShot, edit: ShotEdit) => {
    if (!board) return;
    const revised = applyShotEdits(
      board,
      { [shot.id]: edit },
      current.mode === "table" && !current.screenplay
    );
    validateStoryboardDocument({ ...current, boards: [revised] });
    setEditingShot(null);
    await replace([revised], "改好了，已保存");
  };
  const scriptHref = current.screenplay
    ? `/screenplays/${current.screenplay.workspaceId}?stage=script&unit=${encodeURIComponent(current.screenplay.unitKey)}`
    : undefined;
  const totalMs = current.boards.reduce(
    (sum, entry) => sum + entry.durationMs,
    0
  );
  const combinedText = () =>
    [
      `${interactive ? "节点合计" : "已做好"} ${totalMs / 1000} 秒 · ${current.boards.length}/${ids.length}`,
      `还没做 ${ids.filter((id) => !current.boards.some((item) => item.episodeId === id)).join("、") || "无"}`,
      ...current.boards.map(timedEpisodeText),
    ].join("\n\n");
  const currentLink = new URL(endpoint, "http://localhost");
  currentLink.searchParams.delete("version");
  if (selected) currentLink.searchParams.set("episodeId", selected);
  const applied = board?.options;
  const settingsChanged =
    !!applied &&
    [
      "clipSec",
      "minSec",
      "maxSec",
      "rhythm",
      "aspect",
      "dynamic",
      "route",
    ].some(
      (key) =>
        applied[key as keyof TimedOptions] !==
        current.options[key as keyof TimedOptions]
    );
  const canGenerateSelected =
    !board &&
    !!episode?.scenes.some((scene) => scene.lines.length) &&
    !sourceChanged &&
    !hasOpenEdit;
  const work = initial.work;
  /** 剧本改了画幅或每集时长，这份分镜还是原来的。 */
  const outdated = !readOnly &&
    work && {
      ...(work.aspect &&
        work.aspect !== current.options.aspect && { aspect: work.aspect }),
      ...(work.minSec &&
        work.maxSec &&
        (work.minSec !== current.options.minSec ||
          work.maxSec !== current.options.maxSec) && {
          minSec: work.minSec,
          maxSec: work.maxSec,
        }),
    };
  const lockedShot = frameList.find(({ shot }) => shot.locked)?.shot;
  const editBlock = sourceChanged
    ? "原文改了还没用上，请先点“用这份原文”。"
    : hasOpenEdit
      ? "请先保存或取消正在改的镜头。"
      : undefined;
  const lockBlock = everySceneLocked(board)
    ? "每一场都有锁定的镜头，解锁后才能重新拆。"
    : undefined;
  const directorBlock =
    editBlock ??
    (seedance && current.mode === "table"
      ? "即梦 15 秒的排法要有剧本原文，请先上传剧本。"
      : undefined) ??
    (seedance && lockedShot
      ? "即梦 15 秒的排法要整集重排，请先解锁镜头。"
      : episodeDirector
        ? lockBlock
        : undefined) ??
    (!seedance && !episodeDirector && (dirty || !version)
      ? "先保存分镜，再让导演细化。"
      : undefined);
  /** 只改了设置就直接生成，生成前会一起存上。 */
  const generateDirty =
    dirty &&
    canGenerateSelected &&
    !!model.configId &&
    !directorBlock &&
    !error;
  const replanBlock = editBlock ?? lockBlock;
  const productionBlock =
    editBlock ??
    (directorRunning
      ? "导演正在拆这一集，拆完再进行下一步。"
      : candidate
        ? "先决定要不要换成新分镜。"
        : undefined);
  const openProduction = async () => {
    if (!board || productionBlock || readOnly) return;
    const expectedVersion = dirty || !version ? await save() : version;
    const response = await request(endpoint, {
      action: "prepare-video-board",
      expectedVersion,
      episodeId: board.episodeId,
    });
    const result = (await response.json()) as { href: string };
    setFeedback("正在打开这一集的拍摄页…");
    router.push(result.href);
  };
  // 模型列表读出来之前不换主按钮，免得按钮在手指底下变成别的。
  const loadingModels =
    useIsFetching({ queryKey: ["ai-configs"] }) > 0 && !model.configId;
  const directorModel = (
    <ModelSelector
      category="LLM"
      size="sm"
      value={model.configId}
      autoSelect
      disabled={busy || directorRunning}
      onChange={(configId, modelId) =>
        setModel((previous) =>
          previous.configId === configId && previous.modelId === modelId
            ? previous
            : { configId, modelId }
        )
      }
    />
  );
  const showDirectorCandidate = () => {
    if (!currentReceipt?.board) return;
    showCandidate([currentReceipt.board]);
  };
  const jumpTo = (id: string) => {
    const element = document.getElementById(`timed-${id}`);
    element?.scrollIntoView({ block: "center" });
    element?.focus({ preventScroll: true });
  };
  const running = pending === "direct" || directorRunning;
  const choosing = canGenerateSelected && !running && !readOnly;
  const shotCount = board
    ? board.scenes.reduce(
        (sum, scene) =>
          sum + scene.segments.reduce((n, { shots }) => n + shots.length, 0),
        0
      )
    : 0;
  const shotName = new Map(
    frameList.map(({ shot, label }) => [shot.id, label])
  );
  const conflicts = unverified.filter(({ status }) => status === "FAIL");
  const unsure = unverified.filter(({ status }) => status === "PENDING");
  const notes = (board?.warnings ?? []).filter(
    (warning) => !isTimedDurationWarning(warning)
  );
  const otherLong = chaptersOutsideTarget.filter(
    ({ episodeId }) => episodeId !== selected
  );
  const checkCount =
    issues.length +
    cutIssues.length +
    conflicts.length +
    (durationWarning ? 1 : 0) +
    (canResegment && overLimit ? 1 : 0);
  const episodeTitle = board?.title || episode?.title || "";
  const workTitle =
    filename.replace(/\.[^.]+$/, "") ||
    (initial.title === "时间分镜" ? "空白分镜" : initial.title);
  const unchosen = candidate && !readOnly;
  const resumable =
    currentReceipt?.status === "invalid" ||
    currentReceipt?.status === "unknown";
  const allTools: Tool[] = [
    ...(readOnly ? [] : (["settings"] as const)),
    ...(board && !readOnly ? (["redo"] as const) : []),
    ...(ids.length > 1 && !readOnly ? (["batch"] as const) : []),
    ...(version > 1 && !readOnly ? (["history"] as const) : []),
    ...(ids.length ? (["search"] as const) : []),
    ...(ids.length ? (["source"] as const) : []),
    ...(board && !readOnly ? (["code"] as const) : []),
  ];
  const openedTool = tool && allTools.includes(tool) ? tool : "";
  const leave = () =>
    !busy &&
    (!(dirty || sourceChanged || hasOpenEdit) ||
      window.confirm("还有没保存的修改。确定离开吗？"));
  const uploadLabel = (style: string, text = "上传文件") => (
    <label
      className={`${style} focus-within:ring-primary inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 focus-within:ring-2`}
    >
      {pending === "upload" ? (
        <Loader2 size={16} className="animate-spin" aria-hidden />
      ) : (
        <Upload size={16} aria-hidden />
      )}
      {pending === "upload" ? "正在读取文件…" : text}
      <input
        type="file"
        className="sr-only"
        aria-label={text}
        accept={STORYBOARD_FILE_TYPES}
        disabled={busy}
        onChange={upload}
      />
    </label>
  );
  const pasteBox = (
    <div className="space-y-3">
      <textarea
        id="timed-source"
        aria-label="剧本或分镜原文"
        className={`${input} min-h-40 text-sm`}
        value={raw}
        disabled={busy}
        onChange={(event) => setRaw(event.target.value)}
        placeholder={"第一集\n1-1 宴会厅\n△她拿起协议。\n林秀兰：这是谁签的？"}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={`${ids.length ? button : primary} min-h-11`}
          disabled={busy || !raw.trim()}
          onClick={() => void handle(importSource, "import")}
        >
          {pending === "import" ? "正在读取…" : "用这份原文"}
        </button>
        {sourceChanged && !!ids.length && (
          <button
            type="button"
            className={`${button} min-h-11`}
            disabled={busy}
            onClick={() => {
              setRaw(current.source);
              setMode(current.mode);
              setFilename(current.filename);
            }}
          >
            不改了
          </button>
        )}
        <span className="text-muted-foreground text-xs">
          {raw.length.toLocaleString()} 字
        </span>
      </div>
    </div>
  );

  /** 整页只有这一个主按钮，位置不变，内容跟着进度走。 */
  const main: { text: ReactNode; action?: ReactNode; side?: ReactNode } =
    readOnly
      ? {
          text: "这是历史版本，只能看。",
          action: (
            <Link
              className={`${primary} inline-flex min-h-11 items-center justify-center`}
              href={`/storyboards?${currentLink.searchParams}`}
            >
              回到现在这版
            </Link>
          ),
        }
      : hasOpenEdit
        ? { text: "有一镜正在改，保存或取消后继续。" }
        : sourceChanged && ids.length
          ? {
              text: "原文改了，还没用上。",
              action: (
                <button
                  type="button"
                  className={`${primary} min-h-11`}
                  disabled={busy}
                  onClick={() => openTool("source", "timed-source")}
                >
                  去看原文
                </button>
              ),
            }
          : running
            ? {
                text: `导演正在拆${episodeTitle ? `“${episodeTitle}”` : "这一集"}${currentReceipt?.checkpoint ? `，拆好了${currentReceipt.checkpoint}` : ""}。可以离开这页，回来接着看。`,
                action: (
                  <button
                    type="button"
                    className={`${primary} inline-flex min-h-11 items-center gap-2`}
                    disabled
                    aria-busy
                  >
                    <Loader2 size={16} className="animate-spin" aria-hidden />
                    正在拆分镜…
                  </button>
                ),
              }
            : unchosen
              ? {
                  text:
                    candidate.base === current
                      ? "看看新分镜，满意再换。原来的会留在历史版本里。"
                      : "这期间分镜又改过，请重做一次再换。",
                  action: (
                    <button
                      type="button"
                      className={`${primary} min-h-11`}
                      disabled={busy || candidate.base !== current}
                      aria-busy={pending === "apply-candidate" || undefined}
                      onClick={() =>
                        void handle(
                          () =>
                            applyBoards(candidate.boards, currentReceipt?.id),
                          "apply-candidate"
                        )
                      }
                    >
                      {pending === "apply-candidate" ? "正在换…" : "换成新分镜"}
                    </button>
                  ),
                  side: (
                    <button
                      type="button"
                      className={`${button} min-h-11`}
                      disabled={busy}
                      onClick={() => {
                        setCandidate(null);
                        if (currentReceipt?.board)
                          setDismissedReceipt(currentReceipt.id);
                      }}
                    >
                      不换
                    </button>
                  ),
                }
              : dirty && !generateDirty
                ? {
                    text:
                      settingsChanged && !error
                        ? "设置改了。保存后重做这一集就按新的来。"
                        : "有修改还没保存上。",
                    action: (
                      <button
                        type="button"
                        className={`${primary} min-h-11`}
                        disabled={busy}
                        aria-busy={pending === "save" || undefined}
                        onClick={() => void handle(() => save(), "save")}
                      >
                        {busy ? "正在保存…" : "保存分镜更改"}
                      </button>
                    ),
                  }
                : currentReceipt?.board && board
                  ? {
                      text: "新分镜拆好了，看过再决定换不换。",
                      action: (
                        <button
                          type="button"
                          className={`${primary} min-h-11`}
                          disabled={busy}
                          onClick={showDirectorCandidate}
                        >
                          看新分镜
                        </button>
                      ),
                    }
                  : canGenerateSelected
                    ? model.configId
                      ? {
                          text: resumable
                            ? (currentReceipt?.issue ??
                              "上次没拆完，接着做会从没拆完的那场继续。")
                            : "剧本准备好了。导演会一场一场拆成镜头，用你自己的文字模型。",
                          action: (
                            <button
                              type="button"
                              className={`${primary} min-h-11`}
                              disabled={busy || !!directorBlock}
                              onClick={() =>
                                void handle(generateFromSource, "direct")
                              }
                            >
                              {resumable ? "接着拆没拆完的" : "生成这集分镜"}
                            </button>
                          ),
                          side: dirty && (
                            <button
                              type="button"
                              className={`${button} min-h-11`}
                              disabled={busy}
                              aria-busy={pending === "save" || undefined}
                              onClick={() => void handle(() => save(), "save")}
                            >
                              保存分镜更改
                            </button>
                          ),
                        }
                      : loadingModels
                        ? {
                            text: "剧本准备好了，正在读取你的文字模型…",
                            action: (
                              <button
                                type="button"
                                className={`${primary} min-h-11`}
                                disabled
                                aria-busy
                              >
                                生成这集分镜
                              </button>
                            ),
                          }
                        : {
                            text: (
                              <>
                                还没有能用的文字模型。可以先按规则拆一版，或者
                                <Link
                                  href="/settings/ai-models"
                                  className="text-primary underline"
                                >
                                  去配置模型
                                </Link>
                                让导演来拆。
                              </>
                            ),
                            action: (
                              <button
                                type="button"
                                className={`${primary} min-h-11`}
                                disabled={busy}
                                onClick={() =>
                                  void handle(
                                    () => generate(false),
                                    "generate-one"
                                  )
                                }
                              >
                                先按规则拆一版
                              </button>
                            ),
                          }
                    : board
                      ? {
                          text: `分镜做好了，${shotCount} 个镜头，约 ${spokenTime(board.durationMs)}。接下来给人物、场景和道具配图。`,
                          action: (
                            <Link
                              className={`${primary} inline-flex min-h-11 items-center justify-center`}
                              href={storyboardAssetsHref(
                                `/storyboards${currentLink.search}`
                              )}
                            >
                              去做参考图
                            </Link>
                          ),
                          side: (
                            <button
                              type="button"
                              className={`${button} min-h-11`}
                              disabled={busy || !!productionBlock}
                              aria-busy={pending === "production" || undefined}
                              onClick={() =>
                                void handle(openProduction, "production")
                              }
                            >
                              {pending === "production"
                                ? "正在打开…"
                                : "去拍视频"}
                            </button>
                          ),
                        }
                      : {
                          text: ids.length
                            ? "这一集没有可以拍的内容。"
                            : STORYBOARD_FILE_HINT,
                          action: current.screenplay
                            ? undefined
                            : uploadLabel(primary),
                        };
  const failed =
    !running && !dirty && board && currentReceipt?.status === "invalid"
      ? currentReceipt.issue
      : !running && currentReceipt?.status === "unknown"
        ? "上次的结果没核对上，可能已经用过一次文字模型。请先看模型那边的记录，再决定要不要重做。"
        : "";

  return (
    <main className="mx-auto max-w-[96rem] space-y-4 px-4 pt-6 pb-44 sm:px-6 lg:pb-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            href="/storyboards"
            className="text-muted-foreground hover:text-foreground inline-flex min-h-9 items-center gap-1 text-sm"
            onClick={(event) => {
              if (!leave()) event.preventDefault();
            }}
          >
            <ArrowLeft size={15} aria-hidden />
            全部分镜
          </Link>
          <h1 className="text-xl font-bold break-words">{workTitle}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {readOnly
              ? `历史版本 ${version}`
              : dirty
                ? "有修改还没保存"
                : version
                  ? "已保存"
                  : "还没有内容"}
            {current.screenplay && (
              <>
                {" · "}
                <Link
                  className="text-primary underline underline-offset-4"
                  href={scriptHref!}
                >
                  看剧本
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {!!current.boards.length && (
            <StoryboardDownload
              busy={busy}
              single={ids.length === 1 || !board ? undefined : episodeTitle}
              onDownload={(content, one) =>
                void handle(async () => {
                  const boards = one && board ? [board] : current.boards;
                  const name =
                    one || ids.length === 1 ? episodeTitle : workTitle;
                  if (content === "text")
                    download(
                      one || ids.length === 1
                        ? boards.map(timedEpisodeText).join("\n\n")
                        : combinedText(),
                      `${name}-分镜.txt`
                    );
                  else if (content === "backup")
                    downloadBoards(one ? board : undefined);
                  else if (content === "assets")
                    download(
                      timedAssetsCsv(boards),
                      `${name}-要准备的素材.csv`
                    );
                  else if (content === "table")
                    download(boardTableCsv(boards), `${name}-分镜表.csv`);
                  else if (content === "script" && board)
                    download(
                      planFromStoryboard(board, episode),
                      `${name}-剧本.txt`
                    );
                  else if (content === "zip")
                    download(
                      await (
                        await request(endpoint, {
                          action: "zip",
                          document: one
                            ? {
                                ...current,
                                mode: "table",
                                source: "",
                                screenplay: undefined,
                                boards,
                              }
                            : current,
                        })
                      ).blob(),
                      `${name}-分镜.zip`
                    );
                }, "download")
              }
            />
          )}
          {!!allTools.length && (
            <button
              type="button"
              className={`${button} min-h-11`}
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((open) => !open)}
            >
              {moreOpen ? "收起更多" : "更多"}
            </button>
          )}
        </div>
      </header>

      {moreOpen && (
        <nav
          aria-label="更多功能"
          className={`${panel} grid gap-2 sm:grid-cols-2 lg:grid-cols-4`}
        >
          {allTools.map((key) => (
            <button
              key={key}
              type="button"
              className="hover:bg-accent rounded-lg px-3 py-2 text-left text-sm"
              onClick={() => openTool(key)}
            >
              {tools[key].label}
              <span className="text-muted-foreground block text-xs">
                {tools[key].hint}
              </span>
            </button>
          ))}
          {current.screenplay && selected && (
            <Link
              className="hover:bg-accent rounded-lg px-3 py-2 text-left text-sm"
              href={assetsHref({
                work: current.screenplay.workspaceId,
                episode: selected,
                tool: "list",
              })}
              onClick={(event) => {
                if (!leave()) event.preventDefault();
              }}
            >
              这一集要用的素材
              <span className="text-muted-foreground block text-xs">
                去素材页看清单和原文出处
              </span>
            </Link>
          )}
          {!readOnly && (
            <button
              type="button"
              className="hover:bg-accent rounded-lg px-3 py-2 text-left text-sm"
              disabled={busy}
              onClick={() => {
                if (leave())
                  router.push(`/storyboards?board=${crypto.randomUUID()}`);
              }}
            >
              新建空白分镜
              <span className="text-muted-foreground block text-xs">
                另开一份，不影响这份
              </span>
            </button>
          )}
        </nav>
      )}

      {/* 手机上固定在底部，电脑上就在标题下面。 */}
      <section
        aria-label="下一步"
        className={`border-border bg-card fixed inset-x-0 bottom-0 z-30 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.08)] max-lg:mb-0 lg:static lg:rounded-xl lg:border lg:py-4 lg:shadow-none ${moreOpen ? "max-lg:hidden" : ""}`}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <p
            className="min-w-0 flex-1 text-sm break-words"
            role="status"
            aria-live="polite"
          >
            {main.text}
          </p>
          <div className="flex flex-wrap items-center gap-2 *:flex-1 sm:*:flex-none">
            {linked && !dirty && !unchosen && (
              <button
                type="button"
                className={`${button} min-h-11 lg:hidden`}
                onClick={() => openDirector(true)}
              >
                {picked.length ? `让导演改 ${picked.length} 镜` : "导演"}
              </button>
            )}
            {main.side}
            {main.action}
          </div>
        </div>
      </section>

      {outdated && !!Object.keys(outdated).length && (
        <p
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/50 bg-amber-500/5 p-3 text-sm"
        >
          <span className="min-w-0 flex-1">
            剧本现在定的是
            {[
              outdated.aspect && ASPECT_LABELS[outdated.aspect],
              outdated.minSec &&
                `每集 ${outdated.minSec} 到 ${outdated.maxSec} 秒`,
            ]
              .filter(Boolean)
              .join("，")}
            ，和这份分镜的设置不一样。
            {board && "改过来不动现在的镜头，重做时才按新的来。"}
          </span>
          <button
            type="button"
            className={`${button} min-h-10`}
            disabled={busy || running}
            onClick={() => setOptions(outdated)}
          >
            改成和剧本一样
          </button>
        </p>
      )}
      {choosing && (
        <section aria-label="怎么拆" className={`${panel} space-y-3 text-sm`}>
          <StoryboardBasics
            options={current.options}
            videoLimit={videoLimit}
            disabled={busy}
            onChange={setOptions}
          />
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
            <span className="inline-flex items-center gap-2">
              文字模型 {directorModel}
            </span>
            <DefaultModel
              category="VIDEO"
              disabled={busy}
              onChanged={() => void handle(readVideoLimit, "video-limit")}
            />
            <button
              type="button"
              className="min-h-9 underline underline-offset-4"
              onClick={() => openTool("settings")}
            >
              更多分镜设置
            </button>
            {model.configId && (
              <button
                type="button"
                className="min-h-9 underline underline-offset-4"
                disabled={busy}
                onClick={() =>
                  void handle(() => generate(false), "generate-one")
                }
              >
                不用模型，按规则拆一版
              </button>
            )}
          </div>
        </section>
      )}

      {(error || productionError) && (
        <p
          className="border-destructive/40 text-destructive rounded-xl border p-4 text-sm break-words"
          role="alert"
        >
          {error || productionError}
          {/文字模型/.test(error) && (
            <span className="mt-3 flex flex-wrap gap-2">
              <Link
                href="/settings/ai-models"
                className={`${button} text-foreground inline-flex min-h-11 items-center`}
              >
                去模型配置
              </Link>
              {canGenerateSelected && (
                <button
                  type="button"
                  className={`${button} text-foreground min-h-11`}
                  disabled={busy}
                  onClick={() =>
                    void handle(() => generate(false), "generate-one")
                  }
                >
                  先按规则拆一版
                </button>
              )}
            </span>
          )}
        </p>
      )}
      {!error && failed && (
        <p className={`${panel} text-sm break-words`} role="alert">
          {failed}
        </p>
      )}
      {!error && !productionError && feedback && (
        <p className="text-primary text-sm break-words" role="status">
          {feedback}
        </p>
      )}

      {openedTool && (
        <section
          ref={toolPanel}
          tabIndex={-1}
          aria-label={tools[openedTool].label}
          className={`${panel} space-y-4`}
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-semibold">{tools[openedTool].label}</h2>
            <button
              type="button"
              className={button}
              onClick={() => {
                if (openedTool === "code" && !guardEdit()) return;
                setRawBoard(null);
                setTool("");
              }}
            >
              收起
            </button>
          </div>
          {openedTool === "settings" && (
            <fieldset disabled={busy || running} className="space-y-3">
              <p className="text-muted-foreground text-sm">
                {running
                  ? "导演正在拆这一集，拆完再改设置。"
                  : board
                    ? "改完不会动现在的镜头，重做这一集时才按新的来。"
                    : "生成分镜时按这里的来。不改也行，已经按剧本填好了。"}
              </p>
              {current.screenplay && (
                <p className="text-sm">
                  画风跟着剧本走，现在是“
                  {VISUAL_STYLES.find(
                    ({ value }) =>
                      value === (work?.style ?? current.screenplay?.style)
                  )?.label ??
                    work?.style ??
                    current.screenplay.style}
                  ”，出图和拍视频都用它。
                </p>
              )}
              <StoryboardOptions
                options={current.options}
                videoLimit={videoLimit}
                basics={!choosing}
                onChange={setOptions}
              />
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["custom", "导演说明"],
                    ["extra", "附加规则文件"],
                  ] as const
                ).map(([key, label]) => (
                  <span key={key} className="flex gap-2">
                    <label className={`${button} cursor-pointer`}>
                      {current.options[key] ? `换${label}` : `上传${label}`}
                      <input
                        className="sr-only"
                        type="file"
                        accept=".md,.txt"
                        onChange={(event) => skillUpload(event, key)}
                      />
                    </label>
                    {current.options[key] && (
                      <button
                        type="button"
                        className={button}
                        onClick={() => setOptions({ [key]: "" })}
                      >
                        去掉{label}
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </fieldset>
          )}
          {openedTool === "redo" && (
            <div className="space-y-3 text-sm">
              <p>
                {current.mode === "table"
                  ? "导演会补好构图、站位、灯光和声音，不改台词和时间。"
                  : "导演会按原文重新拆这一集。"}
                {lockedShot && !lockBlock && "有锁定镜头的场次整场保持不动。"}
                做好先给你看，同意才换。
              </p>
              <StoryboardBasics
                options={current.options}
                videoLimit={videoLimit}
                disabled={busy || running}
                onChange={setOptions}
              />
              {canResegment && (
                <div className="space-y-2 rounded border p-3 text-sm">
                  <p>
                    {overLimit
                      ? `这一集有一段 ${longestSec} 秒，现在的视频模型 ${videoLimit!.model} 一次最多拍 ${videoLimit!.maxSec} 秒。`
                      : `这一集是按每段最长 ${board.options.clipSec} 秒分的。`}
                    重新分段只改哪几镜放在一段，镜头内容和你改过的字都不动，也不花积分。
                  </p>
                  <button
                    type="button"
                    className={`${button} min-h-11`}
                    disabled={hasOpenEdit || sourceChanged}
                    onClick={() => void handle(resegment, "resegment")}
                  >
                    按每段最长 {clipSec} 秒重新分段
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <span>文字模型</span>
                {directorModel}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={`${button} min-h-11`}
                  disabled={
                    busy || running || !!directorBlock || !model.configId
                  }
                  onClick={() => void handle(direct, "direct")}
                >
                  {running
                    ? "正在拆…"
                    : current.mode === "table"
                      ? "让导演细化这一集"
                      : "让导演重做这一集"}
                </button>
                {episode && !seedance && (
                  <button
                    type="button"
                    className={`${button} min-h-11`}
                    disabled={busy || running || !!replanBlock}
                    onClick={() =>
                      void handle(() => generate(false), "generate-one")
                    }
                  >
                    按规则重排，不用模型
                  </button>
                )}
              </div>
              {(directorBlock || !model.configId) && (
                <p className="text-muted-foreground">
                  {directorBlock ?? "请先选一个能用的文字模型。"}
                  {lockedShot && directorBlock !== editBlock && (
                    <button
                      type="button"
                      className="text-primary ml-2 underline"
                      onClick={() => jumpTo(lockedShot.id)}
                    >
                      看锁定的镜头
                    </button>
                  )}
                </p>
              )}
            </div>
          )}
          {openedTool === "batch" && (
            <div className="space-y-4">
              <DirectorBatchPanel
                endpoint={endpoint}
                enabled={version > 0}
                unit={interactive ? "节点" : "集"}
                episodes={ids.map((id) => {
                  const source = parsed.episodes.find(
                    (entry) => entry.id === id
                  );
                  const entry = current.boards.find(
                    ({ episodeId }) => episodeId === id
                  );
                  return {
                    id,
                    title: entry?.title ?? source!.title,
                    disabledReason: lockedIds.has(id)
                      ? "每一场都有锁定的镜头，解锁后可以做"
                      : !entry &&
                          !source!.scenes.some(({ lines }) => lines.length)
                        ? "没有可以拍的内容"
                        : undefined,
                  };
                })}
                model={directorModel}
                hasModel={!!model.configId}
                block={
                  editBlock ??
                  (seedance && current.mode === "table"
                    ? "即梦 15 秒的排法要有剧本原文，请先上传剧本。"
                    : undefined)
                }
                reviewBlock={
                  editBlock ??
                  (dirty
                    ? "请先保存现在的修改，再看新分镜。"
                    : candidate
                      ? "先决定正在看的新分镜换不换。"
                      : undefined)
                }
                busy={busy}
                onSubmit={submitDirectorBatch}
                onReview={reviewDirectorBatch}
              />
              {!!generatable.length && (
                <div className="space-y-2 text-sm">
                  <button
                    type="button"
                    className={`${button} min-h-11`}
                    aria-busy={pending === "generate-all" || undefined}
                    disabled={busy || !!editBlock || !bulkTargets.length}
                    onClick={() =>
                      void handle(() => generate(true), "generate-all")
                    }
                  >
                    {pending === "generate-all" ? "正在拆…" : bulkLabel}
                  </button>
                  <p className="text-muted-foreground text-xs">
                    不用文字模型，很快，但镜头比较简单。{lockedNotice}
                  </p>
                </div>
              )}
            </div>
          )}
          {openedTool === "history" && (
            <div className="space-y-4">
              <p className="text-muted-foreground text-sm">
                现在是第 {version}{" "}
                版。换回旧版会另存成新的一版，哪一版都不会丢。
              </p>
              <StoryboardVersionCompare
                endpoint={endpoint}
                version={version}
                current={current}
                dirty={dirty}
                busy={busy || running}
                onRestore={(value) =>
                  void handle(() => restore(value), "restore")
                }
              />
            </div>
          )}
          {openedTool === "search" && (
            <div className="space-y-3">
              {current.screenplay && (
                <p className="text-muted-foreground text-sm">
                  只找这一集。别的集请先切过去再搜。
                </p>
              )}
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setHits(
                    term.trim()
                      ? searchTimedStoryboard(
                          parsed.episodes,
                          current.boards,
                          term
                        )
                      : null
                  );
                }}
              >
                <input
                  aria-label="搜索原文和分镜"
                  className={input}
                  placeholder="人名、道具、一句台词"
                  value={term}
                  onChange={(event) => {
                    setTerm(event.target.value);
                    if (!event.target.value) setHits(null);
                  }}
                />
                <button className={`${button} shrink-0`}>搜索</button>
              </form>
              {hits && (
                <ul className="max-h-72 space-y-2 overflow-auto text-sm">
                  {hits.length ? (
                    hits.map((hit) => (
                      <li key={`${hit.episodeId}/${hit.id}`}>
                        <button
                          type="button"
                          className="text-left underline-offset-2 hover:underline"
                          onClick={() => {
                            if (!selectEpisode(hit.episodeId)) return;
                            if (hit.kind === "原文") setTool("source");
                            setFocusId(`timed-${hit.id}`);
                            requestAnimationFrame(() => jumpTo(hit.id));
                          }}
                        >
                          {parsed.episodes.find(
                            ({ id }) => id === hit.episodeId
                          )?.title ?? hit.episodeId}{" "}
                          · {hit.kind} · {hit.text}
                        </button>
                      </li>
                    ))
                  ) : (
                    <li>没有找到</li>
                  )}
                </ul>
              )}
            </div>
          )}
          {openedTool === "source" && (
            <div className="space-y-4">
              {episode && <SourceLines episode={episode} />}
              {current.screenplay ? (
                <p className="text-sm">
                  这份分镜跟着剧本走。要改原文，请{" "}
                  <Link className="text-primary underline" href={scriptHref!}>
                    去剧本里改
                  </Link>
                  ，改完回来点“按新剧本做”。
                </p>
              ) : (
                !readOnly && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <h3 className="text-sm font-medium">改原文，或换一份</h3>
                      {uploadLabel(button)}
                    </div>
                    {current.mode === "table" && !raw ? (
                      <p className="text-muted-foreground text-sm">
                        这份分镜是分镜表，没有剧本原文。{STORYBOARD_FILE_HINT}
                      </p>
                    ) : (
                      pasteBox
                    )}
                  </div>
                )
              )}
            </div>
          )}
          {openedTool === "code" && board && (
            <div className="space-y-3">
              <textarea
                aria-label="这一集的分镜代码"
                className={`${input} min-h-64 font-mono text-xs`}
                value={rawBoard ?? JSON.stringify(board, null, 2)}
                disabled={busy || running}
                onChange={(event) => setRawBoard(event.target.value)}
              />
              <button
                type="button"
                className={button}
                disabled={busy || running || rawBoard === null}
                onClick={() => void handle(commitEdit, "code")}
              >
                保存代码
              </button>
            </div>
          )}
        </section>
      )}

      {!ids.length ? (
        <section className="border-border mx-auto max-w-2xl space-y-5 rounded-2xl border border-dashed p-6 sm:p-10">
          <div className="text-center">
            <h2 className="font-semibold">把剧本或分镜放进来</h2>
            <p className="text-muted-foreground mt-2 text-sm">
              上传文件会自动认格式，也可以直接粘贴。
            </p>
          </div>
          {!readOnly && pasteBox}
        </section>
      ) : (
        <div
          className={`grid grid-cols-1 items-start gap-4 ${
            linked && !directorCollapsed
              ? "lg:grid-cols-[11rem_minmax(0,1fr)_21rem]"
              : "lg:grid-cols-[12rem_minmax(0,1fr)]"
          }`}
        >
          <div className="lg:sticky lg:top-20">
            <button
              className={`${button} flex min-h-11 w-full items-center justify-between lg:hidden`}
              type="button"
              aria-expanded={mobileChapters}
              onClick={() => setMobileChapters((value) => !value)}
            >
              <span className="min-w-0 truncate">{episodeTitle}</span>
              <span className="text-primary shrink-0 pl-3">
                换一集或跳到某场
              </span>
            </button>
            <aside
              className={`${panel} ${mobileChapters ? "mt-2 block" : "hidden"} !p-2 lg:mt-0 lg:block`}
              aria-label="集和场"
            >
              <StoryboardEpisodes
                workspaceId={current.screenplay?.workspaceId}
                order={Number(selected)}
                local={ids.map((id) => {
                  const entry = current.boards.find(
                    ({ episodeId }) => episodeId === id
                  );
                  return {
                    id,
                    title:
                      parsed.episodes.find((item) => item.id === id)?.title ||
                      entry?.title ||
                      id,
                    note: entry ? `${framesOf(entry).length} 镜` : "还没做",
                    current: id === selected,
                  };
                })}
                scenes={(board?.scenes ?? []).map(({ id, location }, n) => ({
                  id,
                  title: `第 ${n + 1} 场 ${location}`,
                }))}
                leave={leave}
                onSelect={selectEpisode}
                onScene={(id) => {
                  setMobileChapters(false);
                  requestAnimationFrame(() =>
                    document
                      .getElementById(`timed-${id}`)
                      ?.scrollIntoView({ block: "start" })
                  );
                }}
              />
            </aside>
          </div>
          <article className={`${panel} min-w-0 space-y-5 sm:p-6`}>
            <div>
              <h2
                ref={chapterHeading}
                tabIndex={-1}
                className="text-lg font-semibold wrap-anywhere"
              >
                {episodeTitle}
              </h2>
              {board && (
                <p className="text-muted-foreground mt-1 text-sm">
                  {board.scenes.length} 场，{shotCount} 镜，约{" "}
                  {spokenTime(board.durationMs)}
                </p>
              )}
            </div>
            {interactive && (
              <>
                {parsed.choices[selected]?.map((choice) => (
                  <p
                    className="text-sm"
                    key={`${choice.target}-${choice.text}`}
                  >
                    观众选“{choice.text}” 会到{" "}
                    <button
                      type="button"
                      className="text-primary underline"
                      disabled={!ids.includes(choice.target)}
                      onClick={() => selectEpisode(choice.target)}
                    >
                      {choice.target}
                    </button>
                    {choice.condition ? `，条件是${choice.condition}` : ""}
                  </p>
                ))}
                <InteractivePathPanel
                  document={current}
                  onSelect={selectEpisode}
                />
              </>
            )}
            {unchosen && (
              <section
                id="timed-candidate"
                tabIndex={-1}
                className="border-primary/50 bg-primary/5 scroll-mt-20 space-y-3 rounded-xl border p-4"
                aria-label="新分镜"
              >
                <h3 className="font-semibold">
                  新分镜
                  {candidate.boards.length > 1 &&
                    `，共 ${candidate.boards.length} ${unitLabel}`}
                </h3>
                {candidate.boards.map((entry) => {
                  const old = new Map(
                    current.boards
                      .filter(({ episodeId }) => episodeId === entry.episodeId)
                      .flatMap(framesOf)
                      .map(({ shot }) => [shot.id, shot])
                  );
                  const change = (shot: TimedShot) => {
                    const before = old.get(shot.id);
                    if (!old.size) return "";
                    if (!before) return "新增";
                    return before.visual === shot.visual &&
                      before.dialogue === shot.dialogue &&
                      before.endMs - before.startMs ===
                        shot.endMs - shot.startMs
                      ? "没变"
                      : "有变化";
                  };
                  return (
                    <details
                      key={entry.episodeId}
                      open={candidate.boards.length === 1}
                    >
                      <summary className="cursor-pointer text-sm font-medium">
                        {entry.title} · {framesOf(entry).length} 镜，约{" "}
                        {spokenTime(entry.durationMs)}
                      </summary>
                      <ol className="mt-2 max-h-[60dvh] space-y-2 overflow-y-auto text-sm">
                        {framesOf(entry).map(({ shot, label }) => (
                          <li key={shot.id} className="break-words">
                            <span className="text-muted-foreground text-xs">
                              {label} · {(shot.endMs - shot.startMs) / 1000} 秒
                              {change(shot) && (
                                <span
                                  className={
                                    change(shot) === "没变"
                                      ? ""
                                      : "text-primary"
                                  }
                                >
                                  {" · "}
                                  {change(shot)}
                                </span>
                              )}
                            </span>
                            <br />
                            {shot.visual}
                            {shot.dialogue && (
                              <>
                                <br />
                                <strong className="font-medium">
                                  {shot.speaker}：{shot.dialogue}
                                </strong>
                              </>
                            )}
                          </li>
                        ))}
                      </ol>
                    </details>
                  );
                })}
              </section>
            )}
            {board && (
              <details className="border-border rounded-xl border px-4 py-3 text-sm">
                <summary className="cursor-pointer font-medium">
                  {checkCount
                    ? `有 ${checkCount} 处要看一眼`
                    : "检查过了，没发现问题"}
                </summary>
                <ul
                  className="mt-3 max-h-72 space-y-2 overflow-y-auto"
                  aria-label="要看一眼的地方"
                >
                  {canResegment && overLimit && (
                    <li>
                      <p>
                        有一段 {longestSec} 秒，现在的视频模型{" "}
                        {videoLimit!.model} 一次最多拍 {videoLimit!.maxSec}{" "}
                        秒，要重新分段。
                      </p>
                      <button
                        type="button"
                        className="text-primary mt-1 underline"
                        onClick={() => openTool("redo")}
                      >
                        去重新分段
                      </button>
                    </li>
                  )}
                  {durationWarning && (
                    <li>
                      <p>{durationWarning}</p>
                      <div className="mt-1 flex flex-wrap gap-3">
                        {current.screenplay ? (
                          <Link
                            className="text-primary underline"
                            href={scriptHref!}
                          >
                            去改剧本
                          </Link>
                        ) : (
                          episode && (
                            <button
                              type="button"
                              className="text-primary underline"
                              onClick={() => openTool("source", "timed-source")}
                            >
                              去改原文
                            </button>
                          )
                        )}
                        {!readOnly && (
                          <button
                            type="button"
                            className="text-primary underline"
                            onClick={() =>
                              openTool(
                                "settings",
                                board.durationMs > current.options.maxSec * 1000
                                  ? "timed-max-seconds"
                                  : "timed-min-seconds"
                              )
                            }
                          >
                            改每集时长
                          </button>
                        )}
                      </div>
                    </li>
                  )}
                  {issues.map((issue) => {
                    const speech = issue.kind === "speech";
                    const target = speech ? issue.shotId : issue.sceneId;
                    return (
                      <li key={target}>
                        <button
                          type="button"
                          className="text-primary text-left underline"
                          onClick={() => jumpTo(target)}
                        >
                          {speech
                            ? `${shotName.get(target) ?? target}：这句话${issue.measured ? "实际" : "估计"}要念 ${issue.requiredMs / 1000} 秒，镜头只有 ${issue.availableMs / 1000} 秒`
                            : `第 ${board.scenes.findIndex(({ id }) => id === target) + 1} 场改过，看看人物和道具能不能接上`}
                        </button>
                      </li>
                    );
                  })}
                  {conflicts.map((check) => (
                    <li key={"plan-" + check.shotId}>
                      <button
                        type="button"
                        className="text-primary text-left underline"
                        onClick={() => jumpTo(check.shotId)}
                      >
                        {shotName.get(check.shotId) ?? check.shotId}：
                        {
                          check.issues.find(({ status }) => status === "FAIL")
                            ?.message
                        }
                      </button>
                    </li>
                  ))}
                  {cutIssues.map(({ shotId, previousId, details }) => (
                    <li key={`cut-${shotId}`}>
                      <button
                        type="button"
                        className="text-primary text-left underline"
                        onClick={() => jumpTo(shotId)}
                      >
                        {previousId &&
                          `${shotName.get(previousId) ?? previousId}接`}
                        {shotName.get(shotId) ?? shotId}：{details.join("，")}
                      </button>
                    </li>
                  ))}
                  {!checkCount && (
                    <li className="text-muted-foreground">
                      台词念得完，时间接得上，前后没有对不上的地方。
                    </li>
                  )}
                </ul>
                {(!!unsure.length || !!notes.length || !!otherLong.length) && (
                  <details className="mt-3">
                    <summary className="text-muted-foreground cursor-pointer text-xs">
                      其他说明
                    </summary>
                    <ul className="mt-2 max-h-60 list-disc space-y-1 overflow-y-auto pl-5 text-xs">
                      {otherLong.map((entry) => (
                        <li key={entry.episodeId}>
                          <button
                            type="button"
                            className="text-primary text-left underline"
                            onClick={() => {
                              selectEpisode(entry.episodeId);
                              requestAnimationFrame(() =>
                                chapterHeading.current?.focus()
                              );
                            }}
                          >
                            {entry.title}
                          </button>
                          ：
                          {timedDurationWarning(
                            entry.durationMs,
                            current.options
                          )}
                        </li>
                      ))}
                      {!!unsure.length && (
                        <li>
                          有 {unsure.length}{" "}
                          镜没写全人物状态，没法自动核对前后连不连得上。
                        </li>
                      )}
                      {notes.map((note) => (
                        <li key={note}>{note}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <details className="mt-3">
                  <summary className="text-muted-foreground cursor-pointer text-xs">
                    每场用多少时间
                  </summary>
                  <TimingBreakdown board={board} />
                </details>
              </details>
            )}
            {board ? (
              <StoryboardShots
                picker={linked ? { picked, choose: chooseFrames } : undefined}
                references={initial.references}
                board={board}
                promptVersion={version}
                promptBlocked={
                  dirty || !version || hasOpenEdit || sourceChanged
                    ? "先保存分镜，再复制。"
                    : undefined
                }
                episode={episode}
                issues={issues}
                editingShot={editingShot}
                scriptHref={scriptHref}
                editableDialogue={
                  current.mode === "table" && !current.screenplay
                }
                busy={busy || running || readOnly || rawBoard !== null}
                onEdit={(id) => {
                  if (id === null || editingShot === null || guardEdit())
                    setEditingShot(id);
                }}
                modelId={model.modelId}
                modelConfigId={model.configId}
                onSave={(shot, edit) =>
                  void handle(() => editShot(shot, edit), "save")
                }
                onReview={(sceneId) =>
                  void handle(
                    () =>
                      replace(
                        [verifyStoryboardContinuity(board, sceneId)],
                        "记下了"
                      ),
                    "save"
                  )
                }
              />
            ) : (
              episode &&
              openedTool !== "source" && <SourceLines episode={episode} />
            )}
          </article>
          {linked && board && current.screenplay && (
            <ScreenplayDirectorPanel
              workspaceId={current.screenplay.workspaceId}
              episode={Number(selected)}
              dirty={dirty || hasOpenEdit || sourceChanged || !!candidate}
              dirtyScript={false}
              select={() => {
                lastPicked.current = picked;
                pick([]);
              }}
              jump={(_ep, n) =>
                document
                  .getElementById("timed-" + board.scenes[n - 1]?.id)
                  ?.scrollIntoView()
              }
              open={directorOpen}
              show={openDirector}
              collapsed={directorCollapsed}
              onCollapse={collapseDirector}
              raised
              storyboard={{
                revisionId: current.screenplay.revisionId,
                selection: { version, ids: picked },
                restoreSelection: () =>
                  pick(
                    lastPicked.current.filter((id) =>
                      frameList.some(({ shot }) => shot.id === id)
                    )
                  ),
                label: picked.length
                  ? frameList
                      .filter((f) => picked.includes(f.shot.id))
                      .map((f) => f.label)
                      .join("、")
                  : "点镜头上的“选给导演”，再点另一镜可以连着选",
                jump: (id) => {
                  openDirector(false);
                  jumpTo(id);
                },
                updated: () => {
                  pick([]);
                  void handle(async () => {
                    const updated = (await (
                      await request(endpoint)
                    ).json()) as Workspace;
                    setCurrent(updated.document);
                    setVersion(updated.version);
                    queryClient.setQueryData(
                      ["timed-storyboard", endpoint],
                      updated
                    );
                    setFeedback(
                      "导演改好了，这里已经是新的。拍过的视频没有动。"
                    );
                  });
                },
              }}
            />
          )}
        </div>
      )}
    </main>
  );
}

type DownloadContent =
  | "text"
  | "table"
  | "backup"
  | "assets"
  | "script"
  | "zip";

/** 一个下载入口。先选下载什么，多集时再选这一集还是全部。 */
function StoryboardDownload({
  busy,
  single,
  onDownload,
}: {
  busy: boolean;
  /** 一份里有多集时，这一集的名字。 */
  single?: string;
  onDownload: (content: DownloadContent, one: boolean) => void;
}) {
  const [content, setContent] = useState<DownloadContent>("text");
  const [range, setRange] = useState("one");
  return (
    <details className="relative">
      <summary
        className={`${button} flex min-h-11 cursor-pointer list-none items-center`}
      >
        下载
      </summary>
      <div className="border-border bg-card absolute right-0 z-40 mt-2 w-72 space-y-3 rounded-xl border p-4 text-sm shadow-lg">
        {single && (
          <label className="block">
            下载哪些
            <select
              className={`${input} mt-1 min-h-11`}
              value={range}
              onChange={(event) => setRange(event.target.value)}
            >
              <option value="one">{single}</option>
              <option value="all">全部</option>
            </select>
          </label>
        )}
        <label className="block">
          下载什么
          <select
            className={`${input} mt-1 min-h-11`}
            value={content}
            onChange={(event) =>
              setContent(event.target.value as DownloadContent)
            }
          >
            <option value="text">分镜文字稿（TXT）</option>
            <option value="table">分镜表格（可用 Excel 打开）</option>
            <option value="backup">分镜备份，可以再上传（JSON）</option>
            <option value="assets">要准备的素材（表格）</option>
            <option value="script">整理成剧本（TXT，只含这一集）</option>
            <option value="zip">全部打包（ZIP）</option>
          </select>
        </label>
        <button
          type="button"
          className={`${primary} min-h-11 w-full`}
          disabled={busy}
          onClick={() => onDownload(content, !!single && range === "one")}
        >
          下载
        </button>
      </div>
    </details>
  );
}
