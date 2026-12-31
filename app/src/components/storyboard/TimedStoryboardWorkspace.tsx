"use client";

import { framesOf } from "@/lib/storyboard-edit";
import { ScreenplayDirectorPanel } from "../screenplay/ScreenplayDirectorPanel";
import { EpisodeListPanel } from "../assets/EpisodeListPanel";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { readWritingDocx } from "@/lib/screenplay/reference-import";
import { storyboardAssetsHref } from "@/lib/assets/saved-storyboard";
import {
  downloadableTimedDocument,
  portableTimedDocument,
  readTimedStoryboardFile,
} from "@/lib/timed-storyboard-file";
import type { ScreenplayStoryboardReferences } from "@/services/screenplay/storyboard-references";
import {
  readScreenplayStoryboardSource,
  TIMED_SOURCE_LIMIT,
} from "@/lib/screenplay/storyboard-source";
import { reviewTimedContinuity } from "@/lib/video-board-continuity";
import { StoryboardShotForm } from "./StoryboardShotForm";
import { TimedSegmentPrompt } from "./StoryboardPromptPreview";
import {
  applyShotEdits,
  inspectStoryboardTiming,
  inspectStoryboardCuts,
  updateStoryboardSource,
  verifyStoryboardContinuity,
  type ShotEdit,
  type StoryboardIssue,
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
  additionalTimedSkills,
  assertBoardTiming,
  buildTimedEpisode,
  exportTimedAssets,
  isTimedDurationWarning,
  parseBoardTable,
  planFromStoryboard,
  searchTimedStoryboard,
  storyboardSource,
  storyboardTime,
  timedDocumentSchema,
  timedDirectorOptionsSchema,
  timedDurationWarning,
  beatSummary,
  timedEpisodeSchema,
  timedEpisodeText,
  timedShotDirectionVisual,
  timedOptionsSchema,
  timedSkills,
  timedClipDurations,
  validateStoryboardDocument,
  type SourceEpisode,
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
};
type SavedWorkspace = { href: string; title: string; version: number };
const savedWorkspacesEndpoint = "/api/timed-storyboard?list=1";
type DirectorReceipt = {
  checkpoint?: string;
  id: string;
  version: number;
  model: string;
  status: "running" | "ready" | "invalid" | "unknown";
  issue?: string;
  board?: TimedEpisode;
};
const rhythmLabels = { standard: "标准", quick: "紧凑", hold: "留白" };
const panel = "border-border bg-card rounded-xl border p-4";
const formatLabels = {
  script: "普通剧本",
  interactive: "互动剧本",
  table: "分镜表",
};

function hasLockedShots(board?: TimedEpisode) {
  return board?.scenes.some((scene) =>
    scene.segments.some((segment) => segment.shots.some((shot) => shot.locked))
  );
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
const optionalText = (value: string) => (value.trim() ? value : "");

export function TimedStoryboardWorkspace({
  query,
  initialEpisodeId,
}: {
  query: string;
  initialEpisodeId?: string;
}) {
  const endpoint = `/api/timed-storyboard${query ? `?${query}` : ""}`;
  const remote = useQuery({
    queryKey: ["timed-storyboard", endpoint],
    queryFn: async () => (await request(endpoint)).json() as Promise<Workspace>,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (remote.isPending)
    return <main className="mx-auto max-w-6xl p-6">正在读取时间分镜…</main>;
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
    />
  );
}

function BoardEditor({
  endpoint,
  initial,
  initialEpisodeId,
}: {
  initialEpisodeId?: string;
  endpoint: string;
  initial: Workspace;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [showWorkspaces, setShowWorkspaces] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const workspaces = useQuery({
    queryKey: ["timed-storyboard", savedWorkspacesEndpoint],
    queryFn: async () =>
      (await request(savedWorkspacesEndpoint)).json() as Promise<{
        items: SavedWorkspace[];
      }>,
    enabled: showWorkspaces,
    retry: false,
  });
  const [current, setCurrent] = useState(initial.document);
  const [version, setVersion] = useState(initial.version);
  const [picked, pick] = useState<string[]>([]);
  const [directorOpen, openDirector] = useState(false);
  const [restoreVersion, setRestoreVersion] = useState("");
  const [dirty, setDirty] = useState(false);
  const [mode, setMode] = useState<StoryboardMode>(initial.document.mode);
  const [raw, setRaw] = useState(initial.document.source);
  const [filename, setFilename] = useState(initial.document.filename);
  const readOnly = new URL(endpoint, "http://localhost").searchParams.has(
    "version"
  );
  const [active, setActive] = useState(initialEpisodeId ?? "");
  const [showRawSource, setShowRawSource] = useState(false);
  const [importPreviewOpen, setImportPreviewOpen] = useState(false);
  const [mobileChapters, setMobileChapters] = useState(false);
  const [focusId, setFocusId] = useState("");
  const [candidate, setCandidate] = useState<{
    base: TimedDocument;
    boards: TimedEpisode[];
  } | null>(null);
  const [dismissedReceipt, setDismissedReceipt] = useState("");
  const settingsPanel = useRef<HTMLDetailsElement>(null);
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
  const sourceSettings = useRef<HTMLDetailsElement>(null);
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
  }, [focusId, selected, showRawSource]);
  const durationWarning =
    board && timedDurationWarning(board.durationMs, board.options);
  const chaptersOutsideTarget = current.boards.filter((entry) =>
    timedDurationWarning(entry.durationMs, entry.options)
  );
  const episode = parsed.episodes.find((item) => item.id === selected);
  const seedance = current.options.skill === "seedance_15";
  const motionComic =
    current.mode === "script" && current.options.skill === "motion_comic";
  const episodeDirector = motionComic || Boolean(current.screenplay);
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
    current.boards.filter(hasLockedShots).map((entry) => entry.episodeId)
  );
  const bulkTargets = regenerate
    ? generatable.filter((entry) => !lockedIds.has(entry.id))
    : missing;
  const lockedCount = regenerate ? generatable.length - bulkTargets.length : 0;
  const unitLabel = current.mode === "interactive" ? "个节点" : "集";
  const lockedNotice = lockedCount
    ? `${lockedCount} ${unitLabel}含锁定镜头，将保留当前分镜。`
    : "";
  const bulkLabel = regenerate
    ? lockedCount && bulkTargets.length
      ? seedance
        ? "重排未锁定时序草稿"
        : "重新生成未锁定分镜"
      : seedance
        ? "重排全部时序草稿"
        : "重新生成全部分镜"
    : current.boards.length
      ? `生成剩余 ${missing.length} ${unitLabel}`
      : "全部生成分镜";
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
    !hasOpenEdit ||
    window.confirm("镜头编辑尚未应用。确定放弃输入？选择取消可继续编辑。");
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
  const openSourceSetting = (field: string) => {
    const settings =
      field === "timed-source" ? sourceSettings.current : settingsPanel.current;
    if (!settings) return;
    settings.open = true;
    const control = settings.querySelector<
      HTMLInputElement | HTMLTextAreaElement
    >(`#${field}`);
    control?.focus();
    if (
      control instanceof HTMLTextAreaElement &&
      current.mode === "script" &&
      !sourceChanged &&
      episode
    ) {
      const line = episode.scenes.find((scene) => scene.lines.length)?.lines[0];
      if (line) {
        const lines = control.value.split("\n");
        const start = lines
          .slice(0, line.line - 1)
          .reduce((offset, text) => offset + text.length + 1, 0);
        control.setSelectionRange(start, start);
      }
    }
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
  const importSource = (review = false) => {
    if (current.screenplay)
      throw new Error("此分镜绑定已保存的剧本正文。请回剧本打开新版分镜。");
    if (!guardEdit()) return;
    if (!raw.trim()) throw new Error("请粘贴原文或上传文件");
    const portable =
      mode === "table" && raw.trimStart().startsWith("{")
        ? timedDocumentSchema.parse(JSON.parse(raw))
        : undefined;
    const source =
      mode === "script" ? readScreenplayStoryboardSource(raw) : raw;
    if (mode !== "table" && source.length > TIMED_SOURCE_LIMIT)
      throw new Error("原文超过 18 万字，请按章节分批导入。");
    const incoming = portable
      ? downloadableTimedDocument(portable)
      : timedDocumentSchema.parse({
          ...current,
          source: mode === "table" ? "" : source,
          mode,
          filename,
          boards: mode === "table" ? parseBoardTable(raw) : [],
        });
    const incremental =
      !portable && current.mode === "script" && incoming.mode === "script";
    const result = incremental
      ? updateStoryboardSource(current, incoming)
      : undefined;
    const document = result?.document ?? incoming;
    validateStoryboardDocument(document);
    const preview = storyboardSource(document);
    if (document.mode !== "table" && !preview.episodes.length)
      throw new Error("未识别到章节");
    if (document.mode === "table" && !document.boards.length)
      throw new Error("文件中没有可导入的分镜");
    if (
      result?.replacedLockedShots &&
      !window.confirm(
        `改稿涉及 ${result.replacedLockedShots} 个已锁定镜头。请先保存现稿以便回看，或确认重排这些镜头。`
      )
    )
      return;
    if (
      !incremental &&
      current.boards.length &&
      sourceChanged &&
      !window.confirm("将从新原文建立当前分镜。已保存的旧版本保留。继续导入？")
    )
      return;
    if (review) {
      setImportPreviewOpen(true);
      setFeedback(
        `识别到 ${document.boards.length || preview.episodes.length} 集，${preview.episodes.reduce((total, entry) => total + entry.scenes.length, 0)} 场。核对后确认导入。${preview.issues.length ? " " + preview.issues.slice(0, 3).join(" ") : ""}`
      );
      return;
    }
    setImportPreviewOpen(false);
    update(document);
    setRawBoard(null);
    setEditingShot(null);
    setRaw(document.source);
    setMode(document.mode);
    setFilename(document.filename);
    setHits(null);
    selectEpisode(selected ?? "");
    setFeedback(
      result && current.boards.length
        ? `已更新原文，保留 ${result.reusedSceneCount} 场，重排 ${result.rebuiltSceneCount} 场。请核对标记的连戏。`
        : `已导入 ${document.boards.length || preview.episodes.length} ${document.mode === "interactive" ? "个节点" : "集"}`
    );
  };
  const upload = (event: ChangeEvent<HTMLInputElement>, type: StoryboardMode) =>
    void handle(async () => {
      const docx =
        type === "script" &&
        /\.docx$/i.test(event.target.files?.[0]?.name ?? "");
      const file = selectFile(event, docx ? 20 * 1024 * 1024 : 4 * 1024 * 1024);
      if (!file) return;
      let text: string;
      try {
        text = docx
          ? await readWritingDocx(file)
          : type === "table" && /\.(zip|json)$/i.test(file.name)
            ? JSON.stringify(await readTimedStoryboardFile(file), null, 2)
            : new TextDecoder("utf-8", { fatal: true }).decode(
                await file.arrayBuffer()
              );
      } catch (failure) {
        if (failure instanceof TypeError)
          throw new Error("文件不是有效 UTF-8，请另存为 UTF-8 TXT 后重试。");
        throw failure;
      }
      const source =
        type === "script" ? readScreenplayStoryboardSource(text) : text;
      if (type !== "table" && source.length > TIMED_SOURCE_LIMIT)
        throw new Error("原文超过 18 万字，请按章节分批导入。");
      setMode(type);
      setFilename(file.name);
      setRaw(source);
      setFeedback("文件已读取，请核对原文后导入");
    }, `upload-${type}`);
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
  const replace = (boards: TimedEpisode[]) => update(withBoards(boards));
  const generate = (all: boolean) => {
    if (hasOpenEdit) throw new Error("请先应用或取消镜头编辑。");
    const options = timedOptionsSchema.parse(current.options);
    const targets = all
      ? bulkTargets
      : generatable.filter((entry) => entry.id === selected);
    if (!targets.length) throw new Error("没有可生成的原文章节");
    if (!all && hasLockedShots(board))
      throw new Error("本集有已锁定镜头。逐镜解锁后可重排本章。");
    const generated = targets.map((entry) => buildTimedEpisode(entry, options));
    if ((all && regenerate) || (!all && board)) {
      setCandidate({ base: current, boards: generated });
      setFeedback("已生成重排候选。当前分镜仍可查看。");
      return;
    }
    replace(generated);
    setHits(null);
    setFeedback(`已生成 ${targets.length} ${unitLabel}时序草稿，可细化和审阅`);
  };
  const save = async (document = current) => {
    if (hasOpenEdit) throw new Error("请先应用或取消镜头编辑。");
    if (sourceChanged) throw new Error("请先导入当前输入区的原稿");
    validateStoryboardDocument(document);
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
      queryKey: ["timed-storyboard", savedWorkspacesEndpoint],
    });
    setFeedback(`已保存版本 ${result.version}`);
    return result.version;
  };
  const restore = async () => {
    if (!guardEdit()) return;
    const separator = endpoint.includes("?") ? "&" : "?";
    const result = (await (
      await request(
        `${endpoint}${separator}version=${encodeURIComponent(restoreVersion)}`
      )
    ).json()) as Workspace;
    update(result.document);
    setRaw(result.document.source);
    setMode(result.document.mode);
    setFilename(result.document.filename);
    selectEpisode("");
    setHits(null);
    setFeedback(`已读取版本 ${result.version}，保存后成为新的当前版本。`);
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
          ? "已提交本集分镜生成，完成后可查看候选。"
          : "已收到导演回执，可查看本集分镜结果。"
      );
    } finally {
      await directorQuery.refetch();
    }
  };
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
    setCandidate({ base: current, boards });
    requestAnimationFrame(() => {
      const element = document.getElementById("timed-candidate");
      element?.scrollIntoView({ block: "center" });
      element?.focus({ preventScroll: true });
    });
  };
  const generateFromSource = async () => {
    if (!episode || !canGenerateSelected || !model.configId || directorBlock)
      return;
    const targetVersion = dirty || !version ? await save() : version;
    setHits(null);
    setFeedback("正在按场拆镜，整集通过核对后可查看候选。");
    await submitDirector(episode.id, targetVersion);
  };
  const commitEdit = () => {
    const edited = timedEpisodeSchema.parse(JSON.parse(rawBoard || ""));
    if (!board || edited.episodeId !== board.episodeId)
      throw new Error("编辑时请保留集 ID");
    assertBoardTiming(edited);
    validateStoryboardDocument({ ...current, boards: [edited] });
    replace([edited]);
    setRawBoard(null);
    setFeedback("本集编辑已应用，保存后生成新版本");
  };
  const editShot = (shot: TimedShot, edit: ShotEdit) => {
    if (!board) return;
    const revised = applyShotEdits(
      board,
      { [shot.id]: edit },
      current.mode === "table" && !current.screenplay
    );
    validateStoryboardDocument({ ...current, boards: [revised] });
    replace([revised]);
    setEditingShot(null);
    setFeedback("镜头已更新，保存后生成新版本。");
  };
  const totalMs = current.boards.reduce(
    (sum, entry) => sum + entry.durationMs,
    0
  );
  const downloadCombined = () =>
    download(
      [
        `${current.mode === "interactive" ? "节点合计" : "全剧已生成"} ${totalMs / 1000}s · ${current.boards.length}/${ids.length}`,
        `未生成 ${ids.filter((id) => !current.boards.some((item) => item.episodeId === id)).join("、") || "无"}`,
        ...current.boards.map(timedEpisodeText),
      ].join("\n\n"),
      "时间分镜.txt"
    );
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
  const lockedShot = board?.scenes
    .flatMap(({ segments }) => segments.flatMap(({ shots }) => shots))
    .find(({ locked }) => locked);
  const editBlock = sourceChanged
    ? "请先解析并导入修改后的原文。"
    : hasOpenEdit
      ? "请先应用或取消正在进行的镜头编辑。"
      : undefined;
  const lockBlock = lockedShot
    ? `${lockedShot.id} 已锁定。请解除锁定后重新生成本集。`
    : undefined;
  const directorBlock =
    editBlock ??
    (seedance && current.mode === "table"
      ? "请先导入剧本原文，再按即梦预设生成。"
      : undefined) ??
    (seedance || episodeDirector ? lockBlock : undefined) ??
    (!seedance && !episodeDirector && (dirty || !version)
      ? "保存分镜后可细化。"
      : undefined);
  const replanBlock = editBlock ?? lockBlock;
  const productionBlock =
    editBlock ??
    (directorRunning
      ? "本集分镜正在生成，完成后请先核对当前稿。"
      : candidate
        ? "请先应用或关闭分镜候选，再进入制作。"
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
    setFeedback("已准备本集视频画板，正在打开。");
    router.push(result.href);
  };
  const directorButton = (
    <button
      className={seedance ? primary : button}
      type="button"
      disabled={busy || directorRunning || !!directorBlock || !model.configId}
      aria-busy={pending === "direct" || directorRunning || undefined}
      onClick={() => void handle(direct, "direct")}
    >
      {pending === "direct" || directorRunning
        ? seedance
          ? "正在重新生成本集分镜…"
          : "正在 AI 导演细化本集…"
        : seedance
          ? "重新生成本集分镜"
          : "AI 导演细化本集"}
    </button>
  );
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
    if (currentReceipt?.board)
      setCandidate({ base: current, boards: [currentReceipt.board] });
  };
  const directorControls = (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>文字模型</span>
        {directorModel}
        {directorButton}
      </div>
      {(directorBlock || (!model.configId && !directorRunning)) && (
        <p className="text-muted-foreground mt-1 text-xs">
          {directorBlock ?? "请选择已通过连通性测试的文字模型。"}
          {directorBlock === lockBlock && lockedShot && (
            <button
              type="button"
              className="text-primary ml-2 underline"
              onClick={() => setFocusId(`timed-${lockedShot.id}`)}
            >
              查看锁定镜头
            </button>
          )}
        </p>
      )}
      {currentReceipt?.board && !candidate && (
        <button
          type="button"
          className={button}
          disabled={busy || dirty || hasOpenEdit || sourceChanged}
          onClick={showDirectorCandidate}
        >
          查看导演候选
        </button>
      )}
    </>
  );
  return (
    <main className="mx-auto max-w-7xl space-y-4 px-4 pt-7 pb-24 sm:px-6 lg:pb-7">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">时间分镜</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {initial.title === "时间分镜"
              ? filename || "独立工作区"
              : initial.title}{" "}
            · {version ? `版本 ${version}` : "尚未保存"}
            {readOnly ? " · 历史版本" : dirty ? " · 有未保存变更" : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!readOnly && (
            <button
              className={button}
              disabled={busy}
              onClick={() => {
                if (
                  (dirty || sourceChanged || hasOpenEdit) &&
                  !window.confirm("当前分镜有未保存修改。确定新建分镜？")
                )
                  return;
                router.push(`/storyboards?board=${crypto.randomUUID()}`);
              }}
            >
              新建空白分镜
            </button>
          )}
          {readOnly && (
            <Link
              className={primary}
              href={`/storyboards?${currentLink.searchParams}`}
            >
              查看当前版
            </Link>
          )}
        </div>
      </header>
      {current.screenplay && (
        <section className={panel} aria-label="分集正文来源">
          <p className="text-sm">
            已载入正文版本 {current.screenplay.revisionNumber} ·{" "}
            {current.options.aspect} · {current.screenplay.style}
          </p>
          <Link
            className="text-primary text-sm underline"
            href={`/screenplays/${current.screenplay.workspaceId}?stage=script&unit=${encodeURIComponent(current.screenplay.unitKey)}`}
          >
            返回分集正文
          </Link>
          {board && selected && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-medium">
                本集资产清单 · 查看判断与逐镜依据
              </summary>
              <EpisodeListPanel
                workspaceId={current.screenplay.workspaceId}
                episode={Number(selected)}
                version={version}
                blocked={dirty || hasOpenEdit || sourceChanged}
              />
            </details>
          )}
          {!!initial.references?.length && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer">核对本集素材</summary>
              <ul className="mt-2 space-y-1">
                {initial.references.map(({ sceneId, entries }) => (
                  <li key={sceneId}>
                    {sceneId} ·{" "}
                    {entries
                      .map(
                        (entry) =>
                          `${entry.name}（${"issue" in entry ? entry.issue : "匹配已审核参考图"}）`
                      )
                      .join("、") || "原文未列出素材"}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
      <details
        className={`${panel} text-sm`}
        onToggle={(event) => setShowWorkspaces(event.currentTarget.open)}
      >
        <summary className="cursor-pointer font-medium">已保存的分镜</summary>
        <div className="mt-3">
          {workspaces.isPending ? (
            <p role="status">正在读取已保存的分镜…</p>
          ) : workspaces.isError ? (
            <>
              <p role="alert">{workspaces.error.message}</p>
              <button
                className={button}
                onClick={() => void workspaces.refetch()}
              >
                重新读取已保存的分镜
              </button>
            </>
          ) : workspaces.data.items.length ? (
            <ul className="max-h-60 space-y-2 overflow-y-auto">
              {workspaces.data.items.map(({ href, title, version }) => (
                <li key={href}>
                  <Link
                    className="text-primary break-words underline"
                    href={href}
                    onClick={(event) => {
                      if (
                        busy ||
                        ((dirty || sourceChanged || hasOpenEdit) &&
                          !window.confirm(
                            "当前分镜有未保存修改。确定打开其他分镜？"
                          ))
                      )
                        event.preventDefault();
                    }}
                  >
                    {title} · 版本 {version}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">尚无已保存的分镜</p>
          )}
        </div>
      </details>
      {!readOnly && version > 1 && (
        <details
          className={`${panel} text-sm`}
          onToggle={(event) => setShowVersions(event.currentTarget.open)}
        >
          <summary className="cursor-pointer">历史版本</summary>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label>
              版本号{" "}
              <input
                className={`${input} !w-24`}
                type="number"
                min={1}
                max={version - 1}
                value={restoreVersion}
                onChange={(event) => setRestoreVersion(event.target.value)}
              />
            </label>
            <button
              className={button}
              disabled={busy || !restoreVersion}
              onClick={() => void handle(restore, "restore")}
            >
              {pending === "restore" ? "正在载入历史稿…" : "载入历史稿"}
            </button>
          </div>
          {showVersions && (
            <div className="border-border mt-4 border-t pt-4">
              <StoryboardVersionCompare
                endpoint={endpoint}
                version={version}
                current={current}
                dirty={dirty}
              />
            </div>
          )}
        </details>
      )}
      {(error || feedback) && (
        <p
          className={`${panel} ${error ? "text-red-600 dark:text-red-300" : "text-foreground"} text-sm break-words`}
          role={error ? "alert" : "status"}
        >
          {error || feedback}
        </p>
      )}
      {!readOnly && !current.screenplay && (
        <details
          ref={sourceSettings}
          className={panel}
          open={ids.length ? undefined : true}
        >
          <summary className="cursor-pointer font-medium">
            {ids.length ? "导入原文或分镜" : "导入剧本或分镜"}
          </summary>
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(formatLabels) as StoryboardMode[]).map((key) => (
                <label className={`${button} cursor-pointer`} key={key}>
                  {pending === `upload-${key}`
                    ? `正在读取${formatLabels[key]}…`
                    : key === "table"
                      ? "上传分镜文件"
                      : key === "script"
                        ? "上传剧本文件"
                        : `上传${formatLabels[key]}`}
                  <input
                    type="file"
                    className="sr-only"
                    accept={
                      key === "table"
                        ? ".csv,.json,.zip"
                        : key === "interactive"
                          ? ".json"
                          : ".txt,.md,.docx,.json"
                    }
                    disabled={busy}
                    onChange={(event) => upload(event, key)}
                  />
                </label>
              ))}
            </div>
            <p className="text-muted-foreground text-xs">
              上传剧本 TXT、Markdown、DOCX 或剧本备份 JSON。已有分镜可导入
              JSON、ZIP 或 CSV。
            </p>
            <label className="block text-sm">
              导入格式{" "}
              <select
                className={`${input} ml-1 !w-auto`}
                value={mode}
                disabled={busy}
                onChange={(event) =>
                  setMode(event.target.value as StoryboardMode)
                }
              >
                {Object.entries(formatLabels).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <textarea
              id="timed-source"
              aria-label="待导入原文"
              className={`${input} min-h-32 font-mono text-xs`}
              value={raw}
              disabled={busy}
              maxLength={
                mode === "table" ? 4 * 1024 * 1024 : TIMED_SOURCE_LIMIT
              }
              onChange={(event) => {
                setImportPreviewOpen(false);
                setRaw(event.target.value);
              }}
              placeholder="第一集\n1-1\n场景：宴会厅\n△她拿起协议。"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button
                className={button}
                disabled={busy || !raw.trim()}
                onClick={() => void handle(importSource, "import")}
              >
                {pending === "import" ? "正在解析并导入…" : "解析并导入"}
              </button>
              <button
                className={button}
                disabled={busy || !raw.trim()}
                onClick={() =>
                  void handle(() => importSource(true), "preview-source")
                }
              >
                预览识别结果
              </button>
              {importPreviewOpen && (
                <span className="text-muted-foreground text-xs">
                  预览完成，可确认导入。
                </span>
              )}
              <span className="text-muted-foreground text-xs">
                {raw.length.toLocaleString()} 字
                {sourceChanged ? " · 待导入" : ""}
              </span>
            </div>
          </div>
        </details>
      )}
      {!readOnly && (
        <details ref={settingsPanel} className={panel}>
          <summary className="cursor-pointer font-medium">分镜设置</summary>
          {applied && (
            <p className="text-muted-foreground mt-2 text-sm">
              本集时序 · {applied.aspect} · {rhythmLabels[applied.rhythm]} ·{" "}
              {applied.clipSec}s{settingsChanged && " · 有设置待重排"}
            </p>
          )}
          <p className="mt-3 text-sm font-medium">下次生成的设置</p>
          <fieldset disabled={busy}>
            <BoardOptions options={current.options} onChange={setOptions} />
            <div className="flex flex-wrap gap-2">
              <label className={`${button} cursor-pointer`}>
                上传导演说明{current.options.custom ? " ✓" : ""}
                <input
                  className="sr-only"
                  type="file"
                  accept=".md,.txt"
                  onChange={(event) => skillUpload(event, "custom")}
                />
              </label>
              {current.options.custom && (
                <button
                  className={button}
                  onClick={() => setOptions({ custom: "" })}
                >
                  移除导演说明
                </button>
              )}
              <label className={`${button} cursor-pointer`}>
                上传附加 Skill{current.options.extra ? " ✓" : ""}
                <input
                  className="sr-only"
                  type="file"
                  accept=".md,.txt"
                  onChange={(event) => skillUpload(event, "extra")}
                />
              </label>
              {current.options.extra && (
                <button
                  className={button}
                  onClick={() => setOptions({ extra: "" })}
                >
                  移除附加 Skill
                </button>
              )}
            </div>
          </fieldset>
        </details>
      )}
      <div
        className={`${panel} flex flex-wrap items-center justify-between gap-3`}
      >
        <p className="text-sm font-medium">
          {current.mode === "interactive" ? "节点时长合计" : "全剧已生成"}{" "}
          {totalMs / 1000}s（{storyboardTime(totalMs)}） ·{" "}
          {current.boards.length}/{ids.length}{" "}
          {current.mode === "interactive" ? "个节点" : "集"}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            className={primary}
            aria-busy={pending === "generate-all" || undefined}
            disabled={
              busy ||
              readOnly ||
              sourceChanged ||
              hasOpenEdit ||
              !bulkTargets.length
            }
            onClick={() => void handle(() => generate(true), "generate-all")}
          >
            {pending === "generate-all" ? `正在${bulkLabel}…` : bulkLabel}
          </button>
          <button
            className={button}
            disabled={busy || !current.boards.length}
            onClick={() => downloadBoards()}
          >
            下载全剧分镜 JSON
          </button>
          <button
            className={button}
            disabled={!current.boards.length}
            onClick={() =>
              download(
                JSON.stringify(exportTimedAssets(current.boards), null, 2),
                "分镜资产需求.json"
              )
            }
          >
            下载分镜资产需求
          </button>
          <button
            className={button}
            disabled={!current.boards.length}
            onClick={downloadCombined}
          >
            下载合并 TXT
          </button>
          <button
            className={button}
            disabled={busy || !current.boards.length}
            onClick={() =>
              void handle(async () => {
                download(
                  await (
                    await request(endpoint, {
                      action: "zip",
                      document: current,
                    })
                  ).blob(),
                  "时间分镜.zip"
                );
              }, "zip")
            }
          >
            {pending === "zip" ? "正在打包全部分镜…" : "下载全部 ZIP"}
          </button>
        </div>
        {sourceChanged ? (
          <p className="text-muted-foreground w-full text-sm">
            请先应用原文改动。{" "}
            <button
              type="button"
              className="text-primary underline"
              onClick={() => openSourceSetting("timed-source")}
            >
              前往导入原文
            </button>
          </p>
        ) : readOnly ? (
          <p className="text-muted-foreground w-full text-sm">
            当前是分镜历史版本。
            <Link
              className="text-primary underline"
              href={`/storyboards?${currentLink.searchParams}`}
            >
              前往当前版重新生成
            </Link>
          </p>
        ) : hasOpenEdit ? (
          <p className="text-muted-foreground w-full text-sm">{editBlock}</p>
        ) : lockedNotice ? (
          <p className="text-muted-foreground w-full text-sm">
            {lockedNotice}
            {!bulkTargets.length && "解锁镜头后可重新生成对应章节。"}
          </p>
        ) : !generatable.length ? (
          <p className="text-muted-foreground w-full text-sm">
            导入有可拍内容的剧本后，即可生成分镜。
          </p>
        ) : null}
      </div>
      {!readOnly && ids.length > 1 && (
        <DirectorBatchPanel
          endpoint={endpoint}
          enabled={version > 0}
          unit={current.mode === "interactive" ? "节点" : "集"}
          episodes={ids.map((id) => {
            const source = parsed.episodes.find((entry) => entry.id === id);
            const entry = current.boards.find(
              ({ episodeId }) => episodeId === id
            );
            return {
              id,
              title: entry?.title ?? source!.title,
              disabledReason: lockedIds.has(id)
                ? "有锁定镜头，解锁后可细化"
                : !entry && !source!.scenes.some(({ lines }) => lines.length)
                  ? "没有可拍内容"
                  : undefined,
            };
          })}
          model={directorModel}
          hasModel={!!model.configId}
          block={
            editBlock ??
            (seedance && current.mode === "table"
              ? "请先导入剧本原文，再按即梦预设生成。"
              : undefined)
          }
          reviewBlock={
            editBlock ??
            (dirty
              ? "请先保存当前修改，再查看候选。"
              : candidate
                ? "请先应用或关闭正在查看的候选。"
                : undefined)
          }
          busy={busy}
          onSubmit={submitDirectorBatch}
          onReview={reviewDirectorBatch}
        />
      )}
      {current.mode === "interactive" && (
        <InteractivePathPanel document={current} onSelect={selectEpisode} />
      )}
      {!!chaptersOutsideTarget.length && (
        <details className={panel}>
          <summary className="cursor-pointer text-sm font-medium">
            {chaptersOutsideTarget.length}{" "}
            {current.mode === "interactive" ? "个节点" : "集"}时长待核对
          </summary>
          <ul className="mt-3 max-h-60 space-y-2 overflow-y-auto">
            {chaptersOutsideTarget.map((entry) => (
              <li key={entry.episodeId}>
                <button
                  type="button"
                  className="text-primary text-left text-sm underline underline-offset-2"
                  onClick={() => {
                    selectEpisode(entry.episodeId);
                    requestAnimationFrame(() =>
                      chapterHeading.current?.focus()
                    );
                  }}
                >
                  查看{entry.title}
                </button>
                <p className="text-muted-foreground text-xs">
                  {timedDurationWarning(entry.durationMs, entry.options)}
                </p>
              </li>
            ))}
          </ul>
        </details>
      )}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setHits(
            term.trim()
              ? searchTimedStoryboard(parsed.episodes, current.boards, term)
              : null
          );
        }}
      >
        <input
          aria-label="搜索全剧"
          className={input}
          placeholder="搜索全剧原文和分镜"
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
            if (!event.target.value) setHits(null);
          }}
        />
        <button className={button}>搜索</button>
      </form>
      {hits && (
        <ul className={`${panel} max-h-64 space-y-2 overflow-auto text-sm`}>
          {hits.length ? (
            hits.map((hit) => (
              <li key={`${hit.episodeId}/${hit.id}`}>
                <button
                  className="text-left underline-offset-2 hover:underline"
                  onClick={() => {
                    if (!selectEpisode(hit.episodeId)) return;
                    if (hit.kind === "原文") setShowRawSource(true);
                    setFocusId(`timed-${hit.id}`);
                    requestAnimationFrame(() => {
                      document.getElementById(`timed-${hit.id}`)?.focus();
                    });
                  }}
                >
                  {parsed.episodes.find(({ id }) => id === hit.episodeId)
                    ?.title ?? hit.episodeId}{" "}
                  · {hit.kind} · {hit.sceneId} · {hit.text}
                </button>
              </li>
            ))
          ) : (
            <li>暂无匹配</li>
          )}
        </ul>
      )}
      <section
        className={
          "grid grid-cols-1 gap-4 " +
          (linked
            ? "lg:grid-cols-[11rem_minmax(0,1fr)_21rem]"
            : "lg:grid-cols-[13rem_minmax(0,1fr)]")
        }
      >
        {selected && (
          <button
            className={`${button} lg:hidden`}
            type="button"
            aria-expanded={mobileChapters}
            onClick={() => setMobileChapters((value) => !value)}
          >
            {board?.title || episode?.title} · 切换集
          </button>
        )}
        <aside
          className={`${panel} ${mobileChapters ? "flex" : "hidden"} flex-wrap content-start gap-2 lg:flex lg:flex-col lg:flex-nowrap`}
          aria-label="章节"
        >
          {ids.length ? (
            ids.map((id) => {
              const generated = current.boards.find(
                (entry) => entry.episodeId === id
              );
              return (
                <button
                  key={id}
                  aria-pressed={id === selected}
                  className={`${button} max-w-full text-left ${id === selected ? "border-primary text-primary" : ""}`}
                  onClick={() => selectEpisode(id)}
                >
                  <span className="block wrap-anywhere">
                    {parsed.episodes.find((entry) => entry.id === id)?.title ||
                      generated?.title}
                  </span>
                  <span className="text-muted-foreground block text-xs">
                    {generated
                      ? `已生成 ${generated.durationMs / 1000}s`
                      : "待生成"}
                  </span>
                </button>
              );
            })
          ) : (
            <p className="text-muted-foreground text-sm">导入剧本后显示章节</p>
          )}
        </aside>
        <article className={`${panel} min-w-0 space-y-4`}>
          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2
                    ref={chapterHeading}
                    tabIndex={-1}
                    className="text-lg font-semibold wrap-anywhere"
                  >
                    {board?.title || episode?.title}
                  </h2>
                  {board && (
                    <p className="text-muted-foreground text-xs">
                      本章 {board.durationMs / 1000}s · 单集目标{" "}
                      {board.options.minSec}–{board.options.maxSec} 秒 ·
                      生成段上限 {board.options.clipSec}s ·{" "}
                      {timedSkills[board.options.skill].label}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {board && <TimingBreakdown board={board} />}
                  {episode && board && !readOnly && !seedance && (
                    <button
                      className={button}
                      disabled={busy || !!replanBlock}
                      aria-describedby={
                        replanBlock ? "timed-chapter-replan-block" : undefined
                      }
                      onClick={() =>
                        void handle(() => generate(false), "generate-one")
                      }
                    >
                      {pending === "generate-one"
                        ? "正在重排本章…"
                        : "重排本章"}
                    </button>
                  )}
                  {board && (
                    <>
                      <details className="relative">
                        <summary className={`${button} cursor-pointer`}>
                          本集更多
                        </summary>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button
                            className={button}
                            onClick={() =>
                              void handle(async () => {
                                await navigator.clipboard.writeText(
                                  timedEpisodeText(board)
                                );
                                setFeedback("已复制本章");
                              })
                            }
                          >
                            复制本章
                          </button>
                          <button
                            className={button}
                            onClick={() =>
                              download(
                                timedEpisodeText(board),
                                `${board.title}.txt`
                              )
                            }
                          >
                            下载本章 TXT
                          </button>
                          <button
                            className={button}
                            disabled={busy}
                            onClick={() => downloadBoards(board)}
                          >
                            下载本章分镜 JSON
                          </button>
                          <button
                            className={button}
                            disabled={readOnly || busy || editingShot !== null}
                            onClick={() =>
                              setRawBoard(
                                rawBoard === null
                                  ? JSON.stringify(board, null, 2)
                                  : null
                              )
                            }
                          >
                            编辑 JSON
                          </button>
                          <button
                            className={button}
                            onClick={() =>
                              download(
                                planFromStoryboard(board, episode),
                                `${board.title}-传统剧本.txt`
                              )
                            }
                          >
                            导出传统剧本
                          </button>
                        </div>
                      </details>
                    </>
                  )}
                </div>
              </div>
              {board && !readOnly && seedance && (
                <div className="border-border space-y-2 rounded-lg border px-3 py-2">
                  {directorControls}
                </div>
              )}
              {episode && board && !readOnly && !seedance && replanBlock && (
                <p
                  id="timed-chapter-replan-block"
                  className="text-muted-foreground text-sm"
                >
                  {replanBlock}
                </p>
              )}
              {durationWarning && (
                <div className="space-y-2 rounded-lg border border-amber-500/40 px-3 py-2 text-sm">
                  <p role="status">{durationWarning}</p>
                  {episode && board && (
                    <>
                      <p className="text-muted-foreground text-xs">
                        修改原文后点「解析并导入」。修改时长目标后点
                        {seedance ? "「重新生成本集分镜」" : "「重排本章」"}。
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          className={button}
                          disabled={busy}
                          onClick={() => openSourceSetting("timed-source")}
                        >
                          编辑导入原文
                        </button>
                        <button
                          className={button}
                          disabled={busy}
                          onClick={() =>
                            openSourceSetting(
                              board.durationMs > board.options.maxSec * 1000
                                ? "timed-max-seconds"
                                : "timed-min-seconds"
                            )
                          }
                        >
                          调整时长目标
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
              {parsed.choices[selected]?.map((choice) => (
                <p className="text-sm" key={`${choice.target}-${choice.text}`}>
                  选择 {choice.text} →{" "}
                  <button
                    className="underline"
                    disabled={!ids.includes(choice.target)}
                    onClick={() => selectEpisode(choice.target)}
                  >
                    {choice.target}
                  </button>
                  {choice.condition ? ` · ${choice.condition}` : ""}
                </p>
              ))}
              {!readOnly && (
                <div className="border-border bg-card sticky bottom-2 z-10 space-y-2 rounded-lg border px-3 py-2 shadow-sm lg:static lg:shadow-none">
                  <div className="flex flex-wrap items-center gap-2">
                    {episodeDirector &&
                    (pending === "direct" || directorRunning) ? (
                      <button
                        className={primary}
                        type="button"
                        disabled
                        aria-busy
                      >
                        正在生成本集分镜…
                        {currentReceipt?.checkpoint &&
                          "已核对" + currentReceipt.checkpoint}
                      </button>
                    ) : episodeDirector &&
                      currentReceipt?.board &&
                      !candidate &&
                      !dirty ? (
                      <button
                        className={primary}
                        type="button"
                        disabled={busy || !!editBlock}
                        onClick={showDirectorCandidate}
                      >
                        查看本集分镜候选
                      </button>
                    ) : episodeDirector &&
                      canGenerateSelected &&
                      episode &&
                      model.configId ? (
                      <button
                        className={primary}
                        type="button"
                        disabled={busy || !model.configId || !!directorBlock}
                        onClick={() =>
                          void handle(generateFromSource, "direct")
                        }
                      >
                        {currentReceipt?.status === "invalid" ||
                        currentReceipt?.status === "unknown"
                          ? "继续生成未完成的场"
                          : "生成本集分镜"}
                      </button>
                    ) : episodeDirector &&
                      board &&
                      model.configId &&
                      !board.directorOptions &&
                      !candidate &&
                      !dirty &&
                      currentReceipt?.status !== "unknown" ? (
                      <button
                        className={primary}
                        type="button"
                        disabled={busy || !model.configId || !!directorBlock}
                        onClick={() => void handle(direct, "direct")}
                      >
                        {currentReceipt?.status === "invalid"
                          ? "重试生成本集分镜"
                          : "生成本集分镜"}
                      </button>
                    ) : !canGenerateSelected &&
                      (dirty ||
                        hasOpenEdit ||
                        sourceChanged ||
                        (board && !version)) ? (
                      <button
                        className={primary}
                        disabled={busy || hasOpenEdit || sourceChanged}
                        aria-busy={pending === "save" || undefined}
                        onClick={() => void handle(save, "save")}
                      >
                        {pending === "save" ? "正在保存版本…" : "保存分镜更改"}
                      </button>
                    ) : canGenerateSelected && episode && !episodeDirector ? (
                      <button
                        className={primary}
                        disabled={
                          busy ||
                          !episode.scenes.some((scene) => scene.lines.length)
                        }
                        onClick={() =>
                          void handle(() => generate(false), "generate-one")
                        }
                      >
                        {pending === "generate-one"
                          ? "正在生成本章…"
                          : `生成${episode.title}时序草稿`}
                      </button>
                    ) : board ? (
                      <button
                        className={primary}
                        disabled={busy}
                        onClick={() => downloadBoards(board)}
                      >
                        下载本集分镜 JSON
                      </button>
                    ) : null}
                    {episodeDirector && canGenerateSelected && (
                      <button
                        type="button"
                        className={model.configId ? button : primary}
                        disabled={busy || directorRunning}
                        onClick={() =>
                          void handle(() => generate(false), "generate-one")
                        }
                      >
                        仅生成时序草稿
                      </button>
                    )}
                    {board && (
                      <button
                        type="button"
                        className={primary}
                        disabled={busy || !!productionBlock}
                        aria-busy={pending === "production" || undefined}
                        onClick={() =>
                          void handle(openProduction, "production")
                        }
                      >
                        {pending === "production"
                          ? "正在进入本集制作…"
                          : dirty || !version
                            ? "保存并进入本集制作"
                            : "进入本集制作"}
                      </button>
                    )}
                    {board && !!version && !dirty && !sourceChanged && (
                      <Link
                        className={button}
                        href={storyboardAssetsHref(
                          `/storyboards${currentLink.search}`
                        )}
                      >
                        制作本集素材
                      </Link>
                    )}
                    {canGenerateSelected && dirty && (
                      <button
                        className={button}
                        disabled={busy}
                        aria-busy={pending === "save" || undefined}
                        onClick={() => void handle(save, "save")}
                      >
                        {pending === "save" ? "正在保存版本…" : "保存分镜更改"}
                      </button>
                    )}
                    {board && episode && (
                      <button
                        className={button}
                        type="button"
                        aria-expanded={showRawSource}
                        onClick={() => setShowRawSource((value) => !value)}
                      >
                        查看本集原文
                      </button>
                    )}
                  </div>
                  {board && (
                    <p className="text-muted-foreground text-xs">
                      {productionBlock ??
                        "按本集当前分镜建立视频画板。同版再次打开会保留手动修改，新版另建画板。此操作不会生成视频。"}
                    </p>
                  )}
                  {productionError && (
                    <p
                      role="alert"
                      className="text-destructive text-sm break-words"
                    >
                      {productionError} 当前分镜仍保留，核对后可重试。
                    </p>
                  )}
                  {episodeDirector &&
                    canGenerateSelected &&
                    pending !== "direct" && (
                      <details className="text-sm">
                        <summary className="text-muted-foreground cursor-pointer">
                          分镜模型
                        </summary>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {directorModel}
                        </div>
                      </details>
                    )}
                  {episodeDirector && canGenerateSelected && !busy && (
                    <p className="text-muted-foreground text-xs">
                      {directorBlock ??
                        (!model.configId
                          ? "时序草稿可直接手动编辑。使用 AI 导演时，请选择已通过连通性测试的文字模型。"
                          : "生成后可先预览候选，再应用到本集。")}
                    </p>
                  )}
                  {dirty && (
                    <p className="text-muted-foreground text-xs">
                      保存当前工作区中修改的集、原文和设置。
                    </p>
                  )}
                </div>
              )}
              {board && !readOnly && !seedance && (
                <details className="border-border rounded-lg border px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    导演细化
                    {directorRunning
                      ? " · 正在处理"
                      : currentReceipt?.status === "unknown"
                        ? " · 结果待核对"
                        : currentReceipt?.status === "ready"
                          ? " · 候选待查看"
                          : ""}
                  </summary>
                  {directorControls}
                </details>
              )}
              {motionComic && currentReceipt?.status === "unknown" && (
                <p role="status" className="text-muted-foreground text-sm">
                  本次生成结果待核对，已保存时序草稿。请查看文字模型通道的任务记录。
                </p>
              )}
              {!readOnly && currentReceipt?.status === "invalid" && (
                <p role="status" className="text-sm">
                  {currentReceipt.issue}
                </p>
              )}
              {candidate && !readOnly && (
                <section
                  id="timed-candidate"
                  tabIndex={-1}
                  className="border-primary/40 space-y-2 rounded-lg border p-3"
                  aria-label="分镜候选"
                >
                  <p className="text-sm font-medium">
                    候选分镜 · {candidate.boards.length} 集
                  </p>
                  {candidate.boards.map((entry) => (
                    <details key={entry.episodeId}>
                      <summary className="cursor-pointer text-sm">
                        {entry.title} · {storyboardTime(entry.durationMs)}
                      </summary>
                      <TimingBreakdown board={entry} />
                      <pre className="text-xs break-words whitespace-pre-wrap">
                        {timedEpisodeText(entry)}
                      </pre>
                    </details>
                  ))}
                  {candidate.base !== current && (
                    <p className="text-sm">
                      当前稿已更改，请基于当前稿重新生成候选。
                    </p>
                  )}
                  <button
                    type="button"
                    className={primary}
                    disabled={
                      busy ||
                      hasOpenEdit ||
                      sourceChanged ||
                      candidate.base !== current
                    }
                    aria-busy={pending === "apply-candidate" || undefined}
                    onClick={() =>
                      void handle(async () => {
                        if (episodeDirector) {
                          await save(withBoards(candidate.boards));
                        } else {
                          replace(candidate.boards);
                          setFeedback("已应用候选。请保存分镜更改。");
                        }
                        if (currentReceipt)
                          setDismissedReceipt(currentReceipt.id);
                        setCandidate(null);
                        void queryClient.invalidateQueries({
                          queryKey: directorBatchKey(endpoint),
                        });
                      }, "apply-candidate")
                    }
                  >
                    {episodeDirector
                      ? pending === "apply-candidate"
                        ? "正在应用并保存分镜…"
                        : "应用并保存分镜"
                      : "应用候选到草稿"}
                  </button>{" "}
                  <button
                    type="button"
                    className={button}
                    onClick={() => setCandidate(null)}
                  >
                    关闭候选
                  </button>
                </section>
              )}
              {board && (
                <section
                  aria-label="制作预检"
                  className="rounded-lg border p-3 text-sm"
                >
                  <h3 className="font-medium">制作预检</h3>
                  <p className="mt-2 text-xs">
                    导演预期连戏 · 通过 {planChecks.length - unverified.length}{" "}
                    镜 · 待确认{" "}
                    {unverified.filter((r) => r.status === "PENDING").length} 镜
                    · 冲突{" "}
                    {unverified.filter((r) => r.status === "FAIL").length} 镜
                  </p>
                  {issues.length || cutIssues.length || unverified.length ? (
                    <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
                      {issues.map((issue) => {
                        const target =
                          issue.kind === "speech"
                            ? issue.shotId
                            : issue.sceneId;
                        return (
                          <li key={target}>
                            <button
                              type="button"
                              className="text-primary text-left underline"
                              onClick={() =>
                                document
                                  .getElementById(`timed-${target}`)
                                  ?.scrollIntoView({ block: "center" })
                              }
                            >
                              {issue.kind === "speech"
                                ? `${target}${issue.sourceLine ? ` · 原文第 ${issue.sourceLine} 行` : ""} · ${issue.measured ? "实读" : "估计"}需 ${issue.requiredMs / 1000}s，镜长 ${issue.availableMs / 1000}s`
                                : `${target} · 改稿后复核人物、道具及信息承接`}
                            </button>
                          </li>
                        );
                      })}
                      {unverified.map((check) => (
                        <li key={"plan-" + check.shotId}>
                          <button
                            type="button"
                            className="text-primary text-left underline"
                            onClick={() =>
                              document
                                .getElementById("timed-" + check.shotId)
                                ?.scrollIntoView({ block: "center" })
                            }
                          >
                            {check.shotId} ·{" "}
                            {check.status === "FAIL" ? "冲突" : "待确认"} ·{" "}
                            {
                              check.issues.find(
                                (n) => n.status === check.status
                              )?.message
                            }
                          </button>
                        </li>
                      ))}
                      {cutIssues.map(
                        ({ shotId, previousId, timeMs, details }) => (
                          <li key={`cut-${shotId}`}>
                            <button
                              type="button"
                              className="text-primary text-left underline"
                              onClick={() => {
                                const shot = document.getElementById(
                                  `timed-${shotId}`
                                );
                                shot?.focus({ preventScroll: true });
                                shot?.scrollIntoView({ block: "center" });
                              }}
                            >
                              {storyboardTime(timeMs)} ·{" "}
                              {previousId ? `${previousId} → ` : ""}
                              {shotId} · 核对剪接
                            </button>
                            <ul className="text-muted-foreground mt-1 space-y-1 pl-3">
                              {details.map((detail) => (
                                <li key={detail}>{detail}</li>
                              ))}
                            </ul>
                          </li>
                        )
                      )}
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-1 text-xs">
                      当前未发现对白超时、时间缺口或待复核的连戏。
                    </p>
                  )}
                </section>
              )}
              {rawBoard !== null && (
                <div className="space-y-2">
                  <textarea
                    aria-label="编辑本章分镜 JSON"
                    className={`${input} min-h-64 font-mono text-xs`}
                    value={rawBoard}
                    onChange={(event) => setRawBoard(event.target.value)}
                  />
                  <button
                    className={primary}
                    onClick={() => void handle(commitEdit)}
                  >
                    应用编辑
                  </button>
                  <button
                    className={button}
                    type="button"
                    onClick={() => setRawBoard(null)}
                  >
                    取消编辑
                  </button>
                </div>
              )}
              {episode && (showRawSource || !board) && (
                <SourceLines episode={episode} />
              )}
              {board ? (
                <BoardDetail
                  picker={linked ? { picked, choose: chooseFrames } : undefined}
                  references={initial.references}
                  board={board}
                  promptVersion={version}
                  promptBlocked={
                    sourceChanged ||
                    dirty ||
                    !version ||
                    hasOpenEdit ||
                    rawBoard !== null
                      ? "请核对原文并保存分镜后，再复制本段模板。"
                      : undefined
                  }
                  episode={episode}
                  issues={issues}
                  editingShot={editingShot}
                  editableDialogue={
                    current.mode === "table" && !current.screenplay
                  }
                  busy={busy || readOnly || rawBoard !== null}
                  onEdit={(id) => {
                    if (id === null || editingShot === null || guardEdit())
                      setEditingShot(id);
                  }}
                  modelId={model.modelId}
                  modelConfigId={model.configId}
                  onSave={(shot, edit) =>
                    void handle(() => editShot(shot, edit))
                  }
                  onReview={(sceneId) =>
                    replace([verifyStoryboardContinuity(board, sceneId)])
                  }
                />
              ) : null}
            </>
          ) : (
            <p className="text-muted-foreground py-8 text-center text-sm">
              从上方导入传统剧本、互动稿或分镜表
            </p>
          )}
        </article>
        {linked && board && current.screenplay && (
          <ScreenplayDirectorPanel
            workspaceId={current.screenplay.workspaceId}
            episode={Number(selected)}
            dirty={dirty || hasOpenEdit || sourceChanged || !!candidate}
            dirtyScript={false}
            select={() => pick([])}
            jump={(_ep, n) =>
              document
                .getElementById("timed-" + board.scenes[n - 1]?.id)
                ?.scrollIntoView()
            }
            open={directorOpen}
            show={openDirector}
            storyboard={{
              revisionId: current.screenplay.revisionId,
              selection: { version, ids: picked },
              label: picked.length
                ? frameList
                    .filter((f) => picked.includes(f.shot.id))
                    .map((f) => f.label)
                    .join("、")
                : "点一镜，再点另一镜可连续选择",
              jump: (id) => {
                openDirector(false);
                document
                  .getElementById("timed-" + id)
                  ?.scrollIntoView({ block: "center" });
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
                  setFeedback("已同步分镜 v" + updated.version + "，未重拍。");
                });
              },
            }}
          />
        )}
      </section>
    </main>
  );
}

function SourceLines({ episode }: { episode: SourceEpisode }) {
  return (
    <section className="bg-muted/40 rounded-lg p-3" aria-label="本集原文">
      <h3 className="mb-2 font-medium">本集原文</h3>
      <ul className="space-y-2 text-sm">
        {episode.scenes.map((scene) => (
          <li key={scene.id}>
            <strong>
              {scene.id} · {scene.location || "地点待核对"}
            </strong>
            {scene.lines.map((line) => (
              <p
                className="break-words"
                key={line.line}
                id={`timed-line-${line.line}`}
                tabIndex={-1}
              >
                {line.speaker ? `${line.speaker}：` : "△"}
                {line.text}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function BoardOptions({
  options,
  onChange,
}: {
  options: TimedOptions;
  onChange: (patch: Partial<TimedOptions>) => void;
}) {
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label>
          分镜 Skill
          <select
            className={input}
            value={options.skill}
            onChange={(event) => {
              const skill = event.target.value as TimedOptions["skill"];
              onChange({
                skill,
                ...(skill === "seedance_15" ? { clipSec: 15 } : {}),
              });
            }}
          >
            {Object.entries(timedSkills).map(([key, skill]) => (
              <option value={key} key={key}>
                {skill.label}
              </option>
            ))}
          </select>
        </label>
        {options.skill === "seedance_15" && (
          <label>
            画面风格
            <select
              className={input}
              value={options.presentation ?? ""}
              onChange={(event) =>
                onChange({
                  presentation:
                    event.target.value === "realistic"
                      ? "realistic"
                      : event.target.value === "3d"
                        ? "3d"
                        : undefined,
                })
              }
            >
              <option value="">沿用原稿或项目</option>
              <option value="realistic">真人写实</option>
              <option value="3d">3D 漫</option>
            </select>
          </label>
        )}
        <label>
          链路
          <select
            className={input}
            value={options.route}
            onChange={(event) =>
              onChange({ route: event.target.value as TimedOptions["route"] })
            }
          >
            <option value="standard">普通链路</option>
            <option value="family_business">家庭经营</option>
            <option value="cinematic">电影叙事</option>
          </select>
        </label>
        <label>
          生成段规划上限
          <select
            className={input}
            value={options.clipSec}
            disabled={options.skill === "seedance_15"}
            onChange={(event) =>
              onChange({
                clipSec: Number(event.target.value) as TimedOptions["clipSec"],
              })
            }
          >
            {timedClipDurations.map((key) => (
              <option key={key} value={key}>
                {key} 秒
              </option>
            ))}
          </select>
        </label>
        <p className="text-muted-foreground text-xs">
          Muse 支持 4–30 秒。按剧情灵活分段，每段不超过所选秒数。即梦 15
          秒预设固定段长。成片以实际时长为准。
        </p>
        <label>
          节奏
          <select
            className={input}
            value={options.rhythm}
            onChange={(event) =>
              onChange({ rhythm: event.target.value as TimedOptions["rhythm"] })
            }
          >
            <option value="standard">标准</option>
            <option value="quick">紧凑</option>
            <option value="hold">留白</option>
          </select>
        </label>
        <label>
          单集目标最短秒数
          <input
            id="timed-min-seconds"
            className={input}
            type="number"
            min={1}
            max={600}
            value={options.minSec}
            onChange={(event) =>
              onChange({ minSec: Number(event.target.value) })
            }
          />
        </label>
        <label>
          单集目标最长秒数
          <input
            id="timed-max-seconds"
            className={input}
            type="number"
            min={1}
            max={600}
            value={options.maxSec}
            onChange={(event) =>
              onChange({ maxSec: Number(event.target.value) })
            }
          />
        </label>
        <label>
          画幅
          <select
            className={input}
            value={options.aspect}
            onChange={(event) =>
              onChange({
                aspect: event.target.value === "16:9" ? "16:9" : "9:16",
              })
            }
          >
            <option value="9:16">竖屏 9:16</option>
            <option value="16:9">横屏 16:9</option>
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-4">
        {(
          [
            ["lighting", "补充灯光设计"],
            ["camera", "设计运镜"],
            ["dynamic", "加强动作表现"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={options[key]}
              onChange={(event) => onChange({ [key]: event.target.checked })}
            />{" "}
            {label}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <span>附加 Skill</span>
        {(Object.keys(additionalTimedSkills) as TimedOptions["additional"]).map(
          (key) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={options.additional.includes(key)}
                onChange={(event) =>
                  onChange({
                    additional: event.target.checked
                      ? [...options.additional, key]
                      : options.additional.filter((item) => item !== key),
                  })
                }
              />{" "}
              {additionalTimedSkills[key].label}
            </label>
          )
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        台词与内心 OS
        保留原语。生成段为剪辑规划，制作模型以实际通道能力为准。上传的 Skill 在
        AI 导演细化时应用。
      </p>
    </div>
  );
}

function BoardDetail({
  board,
  references,
  episode,
  issues,
  editingShot,
  editableDialogue,
  busy,
  onEdit,
  onSave,
  onReview,
  promptVersion,
  promptBlocked,
  modelId,
  modelConfigId,
  picker,
}: {
  picker?: { picked: string[]; choose: (ids: string[]) => void };
  references?: ScreenplayStoryboardReferences;
  promptVersion: number;
  promptBlocked?: string;
  modelId: string;
  modelConfigId: string;
  board: TimedEpisode;
  episode?: SourceEpisode;
  issues: StoryboardIssue[];
  editingShot: string | null;
  editableDialogue: boolean;
  busy: boolean;
  onEdit: (shotId: string | null) => void;
  onSave: (shot: TimedShot, edit: ShotEdit) => void;
  onReview: (sceneId: string) => void;
}) {
  const lines = new Map(
    episode?.scenes.flatMap((scene) =>
      scene.lines.map((line) => [line.line, line] as const)
    )
  );
  const overflow = new Set(
    issues.flatMap((issue) => (issue.kind === "speech" ? [issue.shotId] : []))
  );
  const warnings = board.warnings.filter(
    (warning) => !isTimedDurationWarning(warning)
  );
  const original = (shot: TimedShot) =>
    [
      ...new Set([
        shot.sourceLine,
        ...(shot.actionRefs?.map((ref) => ref.line) ?? []),
      ]),
    ].flatMap((line) => {
      const entry = line && lines.get(line);
      return entry
        ? [
            `第 ${entry.line} 行 · ${entry.speaker ? entry.speaker + "：" : ""}${entry.text}`,
          ]
        : [];
    });
  return (
    <div className="space-y-4">
      {!!warnings.length && (
        <ul className="bg-muted list-disc rounded-lg py-2 pr-2 pl-7 text-xs">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      {board.scenes.map((scene, sceneIndex) => (
        <section
          className="border-border space-y-3 rounded-lg border p-3"
          key={scene.id}
          id={`timed-${scene.id}`}
        >
          <div className="space-y-1 text-xs break-words">
            <h3 className="mb-1 text-base font-semibold">
              {scene.id} · {scene.location}
              {picker && (
                <button
                  className={button + " ml-2"}
                  onClick={() =>
                    picker.choose(
                      scene.segments.flatMap((g) => g.shots.map((s) => s.id))
                    )
                  }
                >
                  选第 {sceneIndex + 1} 场
                </button>
              )}
            </h3>
            <p>人物 {scene.characters.join("、") || "待核对"}</p>
            <p>道具 {scene.props.join("、") || "无已列道具"}</p>
            <p>空间锚点 {scene.anchor}</p>
            <p>初始站位 {scene.opening}</p>
            {scene.axis && <p>空间轴线 {scene.axis}</p>}
            {scene.timingRationale && <p>场次预算 {scene.timingRationale}</p>}
            {scene.reviewAfterEdit && (
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => onReview(scene.id)}
              >
                确认本场连戏
              </button>
            )}
          </div>
          {scene.segments.map((segment) => {
            const pictured = new Set(
              segment.shots.flatMap(
                (shot) =>
                  shot.direction?.characters.map(({ name }) => name) ?? []
              )
            );
            const entries = references
              ?.find(({ sceneId }) => sceneId === scene.id)
              ?.entries.filter(
                (entry) =>
                  entry.kind !== "character" ||
                  pictured.size === 0 ||
                  pictured.has(entry.name)
              );
            return (
              <div
                className="bg-muted/40 space-y-2 rounded-lg p-3"
                key={segment.id}
              >
                <h4 className="text-sm font-medium">
                  {segment.id} · {(segment.endMs - segment.startMs) / 1000}s
                </h4>
                {!!entries?.length && (
                  <ul
                    className="flex flex-wrap gap-x-3 gap-y-1 text-xs"
                    aria-label="本段素材参考"
                  >
                    {entries.map((entry) => (
                      <li key={`${entry.kind}-${entry.name}`}>
                        {"mediaId" in entry ? (
                          <a
                            className="text-primary underline"
                            href={`/api/asset-media/${entry.mediaId}/content`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {entry.assetName} · {entry.variant}
                          </a>
                        ) : (
                          <span className="text-amber-600">
                            {entry.name} · {entry.issue}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {segment.hook && (
                  <p className="text-xs">
                    {segment.hook} · {segment.function}
                  </p>
                )}
                {segment.blocking && (
                  <pre className="text-xs whitespace-pre-wrap">
                    {segment.blocking}
                  </pre>
                )}
                <TimedSegmentPrompt
                  key={promptVersion}
                  version={promptVersion}
                  model={modelId || undefined}
                  modelConfigId={modelConfigId || undefined}
                  blocked={promptBlocked}
                  aspect={board.options.aspect}
                  originMs={segment.startMs}
                  shots={segment.shots.map((shot) => ({
                    ...shot,
                    visual: timedShotDirectionVisual(shot),
                    action: shot.direction?.performance ?? shot.action,
                  }))}
                />
                {segment.shots.map((shot) => (
                  <div
                    className="border-border space-y-1 border-t pt-2 text-sm break-words"
                    key={shot.id}
                    id={`timed-${shot.id}`}
                    tabIndex={-1}
                  >
                    {picker && (
                      <button
                        className={
                          button +
                          " aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                        }
                        aria-pressed={picker.picked.includes(shot.id)}
                        onClick={() => picker.choose([shot.id])}
                      >
                        {picker.picked.includes(shot.id) ? "已选" : "选择"}
                        {
                          framesOf(board).find((f) => f.shot.id === shot.id)
                            ?.label
                        }
                      </button>
                    )}
                    <p className="text-muted-foreground font-mono text-xs">
                      集内 {storyboardTime(shot.startMs)}–
                      {storyboardTime(shot.endMs)} · {shot.id}
                      {shot.locked && " · 已锁定"}
                      {overflow.has(shot.id) && " · 对白超时"}
                      {shot.sourceLine ? ` · 原文第 ${shot.sourceLine} 行` : ""}
                    </p>
                    <p className="text-xs">
                      {[
                        shot.shotSize,
                        shot.camera === "static" ? "固定机位" : shot.camera,
                        shot.lighting,
                      ]
                        .filter(optionalText)
                        .join(" · ")}
                    </p>
                    <p>{shot.visual}</p>
                    {shot.direction && (
                      <details className="text-xs" key={shot.id}>
                        <summary className="cursor-pointer">导演设计</summary>
                        <p>
                          信息与焦点 {shot.direction.intent} ·{" "}
                          {shot.direction.focus}
                        </p>
                        <p>景别理由 {shot.direction.framingReason}</p>
                        <p>
                          机位与动作 {shot.direction.cameraPosition} ·{" "}
                          {shot.direction.performance}
                        </p>
                        <p>
                          出镜人物{" "}
                          {shot.direction.characters
                            .map(({ name, framing }) => `${name} ${framing}`)
                            .join("、") || "无"}
                        </p>
                        <p>
                          出镜道具 {shot.direction.props.join("、") || "无"}
                        </p>
                      </details>
                    )}
                    {shot.evidenceLayers?.map((layer, index) => (
                      <p className="text-xs" key={`${layer.assetId}/${index}`}>
                        证据文字图层 · {layer.prop} · 第 {layer.sourceLine} 行 ·
                        镜内 {layer.startMs}–{layer.endMs}ms
                        <br />
                        {layer.text}
                      </p>
                    ))}
                    {shot.dialogue && (
                      <p className="font-medium">
                        {shot.speaker}：{shot.dialogue}
                      </p>
                    )}
                    {shot.sound && (
                      <p className="text-muted-foreground text-xs">
                        声音 {shot.sound}
                      </p>
                    )}
                    {editingShot === shot.id ? (
                      <StoryboardShotForm
                        shot={shot}
                        editableDialogue={editableDialogue}
                        original={original(shot)}
                        onSave={(edit) => onSave(shot, edit)}
                        onCancel={() => onEdit(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        className={button}
                        aria-label={`编辑镜头 ${shot.id}`}
                        disabled={busy}
                        onClick={() => onEdit(shot.id)}
                      >
                        编辑此镜
                      </button>
                    )}
                    {shot.continuity && (
                      <p className="text-muted-foreground text-xs">
                        连戏 {shot.continuity}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function TimingBreakdown({ board }: { board: TimedEpisode }) {
  const summary = beatSummary(board);
  return (
    <div className="basis-full space-y-1 text-sm">
      <p>
        全集预计 {board.durationMs / 1000} 秒 · {summary.delta}
      </p>
      <p className="text-muted-foreground text-xs">
        {summary.scenes
          .map(
            (s) =>
              "第" +
              s.n +
              "场 " +
              s.ms / 1000 +
              " 秒" +
              (s.measured ? "（" + s.measured + " 镜实测）" : "")
          )
          .join(" · ")}
      </p>
      {summary.solutions.map((text) => (
        <p key={text}>{text}</p>
      ))}
      {summary.scenes.some((s) => s.purpose) && (
        <details>
          <summary className="cursor-pointer">场次意图和关键动作</summary>
          {summary.scenes.map(
            ({ purpose, n }) =>
              purpose && (
                <p key={n}>
                  第{n}场 · {purpose.understand} · {purpose.visibleAction} ·{" "}
                  {purpose.change}
                </p>
              )
          )}
        </details>
      )}
    </div>
  );
}
