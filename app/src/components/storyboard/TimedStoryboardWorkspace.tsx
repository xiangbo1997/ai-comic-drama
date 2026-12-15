"use client";

import { ProjectDramaWorkspace } from "@/components/screenplay/ProjectDramaWorkspace";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { assetRequest } from "@/components/assets/asset-api";
import { projectAssetsHref, type AssetSet } from "@/lib/assets/sets";
import { readWritingDocx } from "@/lib/screenplay/reference-import";
import { readTimedStoryboardFile } from "@/lib/timed-storyboard-file";
import {
  readScreenplayStoryboardSource,
  screenplayStoryboardHref,
  TIMED_SOURCE_LIMIT,
  type StoryboardScreenplayUnit,
} from "@/lib/screenplay/storyboard-source";
import { StoryboardShotForm } from "./StoryboardShotForm";
import { TimedSegmentPrompt } from "./StoryboardPromptPreview";
import {
  applyShotEdits,
  inspectStoryboardTiming,
  timedDirectorProductionIssue,
  updateStoryboardSource,
  verifyStoryboardContinuity,
  type ShotEdit,
  type StoryboardIssue,
} from "@/lib/timed-storyboard-editing";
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
  timedEpisodeSchema,
  timedEpisodeText,
  timedShotDirectionVisual,
  timedOptionsSchema,
  timedSkills,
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
  scope?: string;
  writingCoverage?: { saved: number; expected: number };
  source: string;
  version: number;
  sourceOverflow?: boolean;
  sourceStale?: boolean;
  handoffs?: Record<string, string>;
  document: TimedDocument;
};
type DirectorReceipt = {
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
type ScreenplaySource = {
  id: string;
  title: string;
  scriptUnits: StoryboardScreenplayUnit[];
};
const providerLabels = { 15: "15 秒", 30: "30 秒" };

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

function InternalScreenplayPicker({
  busy,
  unsaved,
}: {
  busy: boolean;
  unsaved: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [writingId, setWritingId] = useState("");
  const [unitKey, setUnitKey] = useState("");
  const works = useQuery({
    queryKey: ["screenplays-for-storyboard"],
    queryFn: async () =>
      (await request("/api/screenplays")).json() as Promise<ScreenplaySource[]>,
    enabled: open,
    retry: false,
  });
  const available =
    works.data?.filter((work) => work.scriptUnits?.length) ?? [];
  const selected = available.find((work) => work.id === writingId);
  return (
    <div className="space-y-2">
      <button
        className={button}
        type="button"
        disabled={busy}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        关联内部剧本
      </button>
      {open && (
        <div className="space-y-2 rounded-lg border p-3 text-sm">
          {works.isPending ? (
            <p role="status">正在读取已保存剧本…</p>
          ) : works.isError ? (
            <div className="space-y-2">
              <p role="alert">{works.error.message}</p>
              <button className={button} onClick={() => void works.refetch()}>
                重新读取内部剧本
              </button>
            </div>
          ) : available.length ? (
            <>
              <label className="block space-y-1">
                内部剧本
                <select
                  className={input}
                  value={writingId}
                  onChange={(event) => {
                    setWritingId(event.target.value);
                    setUnitKey("");
                  }}
                >
                  <option value="">请选择剧本</option>
                  {available.map((work) => (
                    <option key={work.id} value={work.id}>
                      {work.title}
                    </option>
                  ))}
                </select>
              </label>
              {selected && (
                <>
                  <label className="block space-y-1">
                    导入范围
                    <select
                      className={input}
                      value={unitKey}
                      onChange={(event) => setUnitKey(event.target.value)}
                    >
                      <option value="">
                        全部已保存正文（{selected.scriptUnits.length}）
                      </option>
                      {selected.scriptUnits.map((unit) => (
                        <option key={unit.key} value={unit.key}>
                          第{unit.order}
                          {unit.unitType === "episode"
                            ? "集"
                            : unit.unitType === "scene"
                              ? "场"
                              : "段"}{" "}
                          · {unit.title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Link
                    className={button}
                    href={screenplayStoryboardHref(selected.id, unitKey)}
                    onClick={(event) => {
                      if (
                        unsaved &&
                        !window.confirm(
                          "当前分镜有未保存修改。确定打开所选内部剧本？"
                        )
                      )
                        event.preventDefault();
                    }}
                  >
                    {unitKey ? "打开所选章节分镜" : "打开全剧分镜"}
                  </Link>
                </>
              )}
            </>
          ) : (
            <p role="status">
              还没有已保存的剧本正文。
              <Link className="text-primary underline" href="/screenplays">
                前往剧本撰写
              </Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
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
  initialAssetSetId,
  initialEpisodeId,
}: {
  query: string;
  initialAssetSetId?: string;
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
      projectId={new URLSearchParams(query).get("project") ?? undefined}
      initialAssetSetId={initialAssetSetId}
      initialEpisodeId={initialEpisodeId}
    />
  );
}

function BoardEditor({
  endpoint,
  initial,
  projectId,
  initialAssetSetId,
  initialEpisodeId,
}: {
  projectId?: string;
  initialAssetSetId?: string;
  initialEpisodeId?: string;
  endpoint: string;
  initial: Workspace;
}) {
  const router = useRouter();
  const [current, setCurrent] = useState(initial.document);
  const [version, setVersion] = useState(initial.version);
  const [restoreVersion, setRestoreVersion] = useState("");
  const [dirty, setDirty] = useState(false);
  const [setChoice, setSetChoice] = useState(
    initialAssetSetId ?? initial.document.assetSet?.id ?? ""
  );
  const assetSets = useQuery({
    queryKey: ["asset-sets"],
    queryFn: () =>
      assetRequest<Pick<AssetSet, "id" | "name" | "projectTitle">[]>(
        "/api/assets/sets"
      ),
    enabled: !!projectId,
    retry: false,
  });
  const assetSet = useQuery({
    queryKey: ["asset-sets", setChoice],
    queryFn: () =>
      assetRequest<AssetSet>(
        `/api/assets/sets?id=${encodeURIComponent(setChoice)}`
      ),
    enabled: !!projectId && !!setChoice,
    retry: false,
  });
  const assetSetBlocked = !!projectId && (!assetSet.data || assetSet.isError);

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
  const [pending, setPending] = useState("");
  const busy = !!pending;
  const [rawBoard, setRawBoard] = useState<string | null>(null);
  const [editingShot, setEditingShot] = useState<string | null>(null);
  const [model, setModel] = useState({ configId: "", modelId: "" });
  const [confirmHandoff, setConfirmHandoff] = useState(false);
  const [handoffs, setHandoffs] = useState(initial.handoffs ?? {});
  const [acknowledgedSource, setAcknowledgedSource] = useState(false);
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
    enabled: !!board && version > 0 && !readOnly,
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
  const sourceStale = initial.sourceStale && !acknowledgedSource;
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
  const issues = board
    ? inspectStoryboardTiming(board, { forProduction: true })
    : [];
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
  const assetCreationHref = (episodeId?: string) => {
    const scope =
      initial.scope ??
      (projectId ? `project:${projectId}` : "standalone:default");
    const query = new URLSearchParams({ scope, version: String(version) });
    if (projectId) query.set("projectId", projectId);
    if (episodeId) query.set("episodeId", episodeId);
    return `/asset-creation?${query}`;
  };
  const downloadBoards = (single?: TimedEpisode) => {
    const contents = single
      ? { ...current, mode: "table", source: "", boards: [single] }
      : current;
    download(
      new Blob([JSON.stringify(contents, null, 2)], {
        type: "application/json;charset=utf-8",
      }),
      `${single?.title ?? "全剧"}-分镜.json`
    );
  };
  const update = (document: TimedDocument) => {
    setCurrent(document);
    setDirty(true);
    setConfirmHandoff(false);
  };
  const setOptions = (patch: Partial<TimedOptions>) =>
    update({ ...current, options: { ...current.options, ...patch } });
  const guardEdit = () =>
    !hasOpenEdit ||
    window.confirm("镜头编辑尚未应用。确定放弃输入？选择取消可继续编辑。");
  const selectEpisode = (id: string) => {
    if (id !== selected && !guardEdit()) return false;
    if (id === selected) {
      setMobileChapters(false);
      return true;
    }
    setActive(id);
    setMobileChapters(false);
    setRawBoard(null);
    setEditingShot(null);
    setConfirmHandoff(false);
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
    setFeedback("");
    setPending(action || "处理");
    try {
      await run();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "操作未完成");
    } finally {
      setPending("");
    }
  };
  const importSource = (review = false) => {
    if (!guardEdit()) return;
    if (!raw.trim()) throw new Error("请粘贴原文或上传文件");
    const portable =
      mode === "table" && raw.trimStart().startsWith("{")
        ? timedDocumentSchema.safeParse(JSON.parse(raw))
        : undefined;
    const source =
      mode === "script" ? readScreenplayStoryboardSource(raw) : raw;
    if (!portable?.success && source.length > TIMED_SOURCE_LIMIT)
      throw new Error("原文超过 18 万字，请按章节分批导入。");
    const incoming = portable?.success
      ? portable.data
      : timedDocumentSchema.parse({
          ...current,
          source,
          mode,
          filename,
          boards: mode === "table" ? parseBoardTable(raw) : [],
        });
    const incremental =
      !portable?.success &&
      current.mode === "script" &&
      incoming.mode === "script";
    const result = incremental
      ? updateStoryboardSource(current, incoming)
      : undefined;
    const document = result?.document ?? incoming;
    validateStoryboardDocument(document);
    const preview = storyboardSource(document);
    if (mode !== "table" && !preview.episodes.length)
      throw new Error("未识别到章节");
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
    setAcknowledgedSource(document.source.trim() === initial.source.trim());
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
          : type === "table" && /\.zip$/i.test(file.name)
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
    const generated = targets.map((entry) =>
      buildTimedEpisode(entry, options, assetSet.data)
    );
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
    if (setChoice && assetSetBlocked)
      throw new Error("请等资产套装关联完成后再保存。");
    validateStoryboardDocument(document);
    const savedDocument = assetSet.data
      ? {
          ...document,
          assetSet: { id: assetSet.data.id, name: assetSet.data.name },
        }
      : document;
    const result = (await (
      await request(endpoint, {
        action: "save",
        expectedVersion: version,
        document: savedDocument,
      })
    ).json()) as { version: number };
    if (result.version !== version) setHandoffs({});
    setVersion(result.version);
    setCurrent(savedDocument);
    setDirty(false);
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
    setSetChoice(result.document.assetSet?.id ?? "");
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
      (seedance || motionComic) && (dirty || !version) ? await save() : version;
    await submitDirector(board.episodeId, targetVersion);
  };
  const submitDirector = async (episodeId: string, targetVersion: number) => {
    try {
      await request(endpoint, {
        action: "direct",
        expectedVersion: targetVersion,
        episodeId,
        ...(motionComic && { background: true }),
        settings: timedDirectorOptionsSchema.parse(current.options),
        ...model,
      });
      setFeedback(
        motionComic
          ? "已提交本集分镜生成，完成后可查看候选。"
          : "已收到导演回执，可查看本集分镜结果。"
      );
    } finally {
      await directorQuery.refetch();
    }
  };
  const generateMotionComic = async () => {
    if (!episode || !canGenerateSelected || !model.configId || directorBlock)
      return;
    const options = timedOptionsSchema.parse(current.options);
    const draft = buildTimedEpisode(episode, options, assetSet.data);
    const targetVersion = await save(withBoards([draft]));
    setHits(null);
    setFeedback("时序已保存，正在生成镜头画面、表演和接镜。");
    await submitDirector(draft.episodeId, targetVersion);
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
      current.mode === "table"
    );
    validateStoryboardDocument({ ...current, boards: [revised] });
    replace([revised]);
    setEditingShot(null);
    setFeedback("镜头已更新，保存后生成新版本。");
  };
  const handoff = async () => {
    if (!board) return;
    const result = (await (
      await request(endpoint, {
        action: "handoff",
        expectedVersion: version,
        episodeId: board.episodeId,
        confirmed: confirmHandoff,
      })
    ).json()) as { id: string };
    setHandoffs((previous) => ({ ...previous, [board.episodeId]: result.id }));
    setConfirmHandoff(false);
    setFeedback("已创建制作草稿。");
    router.push(`/editor/${encodeURIComponent(result.id)}`);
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
  const existingHandoff = selected ? handoffs[selected] : undefined;
  const issueMessage =
    issues[0] &&
    (issues[0].kind === "speech"
      ? `${issues[0].shotId} 对白需 ${issues[0].requiredMs / 1000} 秒，可用 ${issues[0].availableMs / 1000} 秒`
      : `${issues[0].sceneId} 连戏待核对`);
  const shotCount =
    board?.scenes.reduce(
      (total, scene) =>
        total +
        scene.segments.reduce(
          (count, segment) => count + segment.shots.length,
          0
        ),
      0
    ) ?? 0;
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
  const assetCreationBlock =
    directorRunning || pending === "direct"
      ? "本集分镜生成中，请等待处理完成。"
      : (editBlock ??
        (dirty || !version
          ? "请先保存分镜更改。"
          : sourceStale
            ? "来源正文已更新，请读取来源并重新导入。"
            : busy
              ? "请等待当前操作完成。"
              : undefined));
  const lockBlock = lockedShot
    ? `${lockedShot.id} 已锁定。请解除锁定后重新生成本集。`
    : undefined;
  const directorBlock =
    editBlock ??
    (motionComic && sourceStale
      ? "来源正文已更新，请先重新导入。"
      : undefined) ??
    (seedance && current.mode === "table"
      ? "请先导入剧本原文，再按即梦预设生成。"
      : undefined) ??
    (seedance || motionComic ? lockBlock : undefined) ??
    ((seedance || motionComic) &&
    (dirty || !version || !board) &&
    setChoice &&
    assetSetBlocked
      ? "请先完成资产套装关联。"
      : undefined) ??
    (!seedance && !motionComic && (dirty || !version)
      ? "保存分镜后可细化。"
      : undefined);
  const replanBlock = editBlock ?? lockBlock;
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
      autoSelect={seedance || motionComic}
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
  const blockedHandoff = sourceChanged
    ? "请先导入正在编辑的原文"
    : hasOpenEdit
      ? "请先应用或取消镜头编辑"
      : dirty || !version
        ? "请先保存分镜更改"
        : sourceStale
          ? "来源正文已更新，请读取来源并重新导入"
          : (issueMessage ??
            (board && timedDirectorProductionIssue(board)) ??
            (shotCount > 150 ? "超过 150 镜，请分批制作" : ""));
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
            {readOnly ? " · 制作采用版" : dirty ? " · 有未保存变更" : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!projectId && !readOnly && (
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
      {!readOnly && version > 1 && (
        <details className={`${panel} text-sm`}>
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
        </details>
      )}
      {initial.sourceOverflow && (
        <p role="status" className="text-sm">
          来源正文超过 18 万字，请按篇幅拆分导入。来源项目中的正文可完整下载。
        </p>
      )}
      {initial.writingCoverage &&
        initial.writingCoverage.saved < initial.writingCoverage.expected && (
          <p role="status" className="text-muted-foreground text-sm">
            内部剧本已保存 {initial.writingCoverage.saved}/
            {initial.writingCoverage.expected} 个正文。
            {initial.writingCoverage.saved
              ? "可先转换已保存的正文。"
              : "请先在剧本撰写中完成正文并保存。"}
          </p>
        )}
      {initial.source &&
        initial.source !== current.source &&
        !sourceChanged &&
        !endpoint.includes("board=") && (
          <p className="text-muted-foreground text-xs">
            当前分镜使用已保存的原文快照。可在导入区读取项目或写作工作区的当前正文。
          </p>
        )}
      {(error || feedback) && (
        <p
          className={`${panel} ${error ? "text-red-600 dark:text-red-300" : "text-foreground"} text-sm break-words`}
          role={error ? "alert" : "status"}
        >
          {error || feedback}
        </p>
      )}
      {projectId && !readOnly && (
        <details className={panel}>
          <summary className="cursor-pointer font-medium">生成短剧脚本</summary>
          <ProjectDramaWorkspace
            projectId={projectId}
            mode="storyboard"
            onApplyAsInput={(text) => {
              if (
                (dirty || sourceChanged) &&
                !window.confirm("当前分镜有未保存修改。确定加载这份短剧脚本？")
              )
                return;
              setRaw(text);
              setMode("script");
              setFilename("短剧脚本.txt");
              setFeedback("已加载短剧脚本。请展开剧本来源，核对并导入。");
            }}
          />
        </details>
      )}
      {!readOnly && (
        <details
          ref={sourceSettings}
          className={panel}
          open={ids.length ? undefined : true}
        >
          <summary className="cursor-pointer font-medium">
            {ids.length ? "剧本来源" : "选择剧本"}
          </summary>
          <div className="mt-4 space-y-4">
            <InternalScreenplayPicker
              busy={busy}
              unsaved={dirty || sourceChanged || hasOpenEdit}
            />
            <div className="flex flex-wrap gap-2">
              {(Object.keys(formatLabels) as StoryboardMode[]).map((key) => (
                <label className={`${button} cursor-pointer`} key={key}>
                  {pending === `upload-${key}`
                    ? `正在读取${formatLabels[key]}…`
                    : key === "table"
                      ? "导入分镜表"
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
              {initial.source && raw !== initial.source && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setRaw(initial.source);
                    setMode("script");
                    setFilename("");
                  }}
                >
                  读取来源正文
                </button>
              )}
            </div>
            <p className="text-muted-foreground text-xs">
              可上传单集或全剧 TXT、DOCX，也可使用剧本撰写下载的 JSON。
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
                {pending === "import" ? "正在解析剧本…" : "解析并导入"}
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
      {projectId && !readOnly && (
        <section className={`${panel} space-y-2`} aria-label="分镜资产">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">关联资产套装</span>
            <select
              className={input}
              value={setChoice}
              disabled={busy || assetSets.isPending}
              onChange={(event) => {
                setSetChoice(event.target.value);
                update({ ...current, assetSet: undefined });
              }}
            >
              <option value="">
                {assetSets.isPending ? "正在读取资产套装…" : "请选择资产套装"}
              </option>
              {assetSets.data?.map((set) => (
                <option key={set.id} value={set.id}>
                  {set.name} · {set.projectTitle}
                </option>
              ))}
            </select>
          </label>
          {assetSets.error && (
            <div className="space-y-2">
              <p role="alert" className="text-destructive text-sm">
                {assetSets.error.message}
              </p>
              <button
                className={button}
                onClick={() => void assetSets.refetch()}
              >
                重新读取套装
              </button>
            </div>
          )}
          {setChoice && assetSet.isPending && (
            <p role="status" className="text-sm">
              正在关联资产套装…
            </p>
          )}
          {assetSet.error && (
            <div className="space-y-2">
              <p role="alert" className="text-destructive text-sm">
                {assetSet.error.message}
              </p>
              <button
                className={button}
                onClick={() => void assetSet.refetch()}
              >
                重试关联
              </button>
            </div>
          )}
          {assetSet.data ? (
            <p className="text-sm" role="status">
              已关联「{assetSet.data.name}」 · {assetSet.data.members.length}{" "}
              项资产
            </p>
          ) : (
            !setChoice && (
              <p className="text-muted-foreground text-sm">
                可先生成时序草稿。制作引用图片时需关联套装。
                <Link
                  className="text-primary underline"
                  href={projectAssetsHref(projectId)}
                >
                  前往剧内资产
                </Link>
              </p>
            )
          )}
        </section>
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
          {!!current.boards.length && !assetCreationBlock && (
            <Link className={button} href={assetCreationHref()}>
              去创建剧集资产
            </Link>
          )}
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
            当前是制作采用版。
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
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]">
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
                      计划段长 {board.options.clipSec}s ·{" "}
                      {timedSkills[board.options.skill].label}
                      {board.assetSet && ` · 资产套装 ${board.assetSet.name}`}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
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
                      {assetCreationBlock ? (
                        <div className="space-y-1">
                          <button
                            className={primary}
                            type="button"
                            disabled
                            aria-describedby="timed-asset-creation-block"
                          >
                            创建本集资产
                          </button>
                          <p
                            id="timed-asset-creation-block"
                            className="text-muted-foreground text-xs"
                          >
                            {assetCreationBlock}
                          </p>
                        </div>
                      ) : (
                        <Link
                          className={primary}
                          href={assetCreationHref(board.episodeId)}
                        >
                          创建本集资产
                        </Link>
                      )}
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
                    {motionComic &&
                    (pending === "direct" || directorRunning) ? (
                      <button
                        className={primary}
                        type="button"
                        disabled
                        aria-busy
                      >
                        正在生成本集分镜…
                      </button>
                    ) : motionComic &&
                      currentReceipt?.board &&
                      !candidate &&
                      !dirty ? (
                      <button
                        className={primary}
                        type="button"
                        disabled={busy || !!editBlock || sourceStale}
                        onClick={showDirectorCandidate}
                      >
                        查看本集分镜候选
                      </button>
                    ) : motionComic && canGenerateSelected && episode ? (
                      <button
                        className={primary}
                        type="button"
                        disabled={busy || !model.configId || !!directorBlock}
                        onClick={() =>
                          void handle(generateMotionComic, "direct")
                        }
                      >
                        生成本集分镜
                      </button>
                    ) : motionComic &&
                      board &&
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
                    ) : canGenerateSelected && episode ? (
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
                    ) : existingHandoff ? (
                      <Link
                        className={primary}
                        href={`/editor/${encodeURIComponent(existingHandoff)}`}
                      >
                        打开制作草稿
                      </Link>
                    ) : board && current.mode !== "interactive" ? (
                      <button
                        className={primary}
                        disabled={busy || !!blockedHandoff}
                        aria-busy={pending === "handoff" || undefined}
                        onClick={() => setConfirmHandoff(true)}
                      >
                        {pending === "handoff"
                          ? "正在创建制作草稿…"
                          : "创建本集制作草稿"}
                      </button>
                    ) : null}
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
                  {motionComic &&
                    canGenerateSelected &&
                    pending !== "direct" && (
                      <details className="text-sm">
                        <summary className="text-muted-foreground cursor-pointer">
                          {model.configId ? "分镜模型" : "分镜模型与时序草稿"}
                        </summary>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {directorModel}
                          <button
                            className={button}
                            disabled={busy}
                            onClick={() =>
                              void handle(() => generate(false), "generate-one")
                            }
                          >
                            仅生成时序草稿
                          </button>
                        </div>
                      </details>
                    )}
                  {motionComic && canGenerateSelected && !busy && (
                    <p className="text-muted-foreground text-xs">
                      {directorBlock ??
                        (!model.configId
                          ? "需要已通过连通性测试的文字模型。"
                          : "生成后可先预览候选，再应用到本集。")}
                    </p>
                  )}
                  {blockedHandoff &&
                    (board || sourceChanged || hasOpenEdit) && (
                      <p className="text-muted-foreground text-sm">
                        {blockedHandoff}
                      </p>
                    )}
                  {dirty && (
                    <p className="text-muted-foreground text-xs">
                      保存当前工作区中修改的集、原文和设置。
                    </p>
                  )}
                  {board && current.mode === "interactive" && (
                    <p className="text-sm">制作前请整理成单条路线。</p>
                  )}
                  {confirmHandoff && board && !blockedHandoff && (
                    <div
                      role="group"
                      aria-label="确认制作交接"
                      className="space-y-2 text-sm"
                    >
                      <p>
                        将从「{board.title}」已保存版本 {version}{" "}
                        创建独立制作草稿。
                      </p>
                      <p className="text-muted-foreground">
                        素材、首帧和视频通道将在制作中核对。
                      </p>
                      <button
                        className={primary}
                        disabled={busy}
                        onClick={() => void handle(handoff, "handoff")}
                      >
                        {pending === "handoff"
                          ? "正在创建制作草稿…"
                          : "确认并创建制作草稿"}
                      </button>{" "}
                      <button
                        className={button}
                        disabled={busy}
                        onClick={() => setConfirmHandoff(false)}
                      >
                        取消
                      </button>
                    </div>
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
              {board && !readOnly && currentReceipt?.status === "invalid" && (
                <p role="status" className="text-sm">
                  {currentReceipt.issue}
                </p>
              )}
              {candidate && !readOnly && (
                <section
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
                        if (motionComic) {
                          await save(withBoards(candidate.boards));
                        } else {
                          replace(candidate.boards);
                          setFeedback("已应用候选。请保存分镜更改。");
                        }
                        if (currentReceipt)
                          setDismissedReceipt(currentReceipt.id);
                        setCandidate(null);
                      }, "apply-candidate")
                    }
                  >
                    {motionComic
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
                  {issues.length ? (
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
                    </ul>
                  ) : (
                    <p className="text-muted-foreground mt-1 text-xs">
                      当前未发现对白超时或待复核的连戏。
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
                  assetSet={
                    board.assetSet?.id === assetSet.data?.id
                      ? assetSet.data
                      : undefined
                  }
                  board={board}
                  promptVersion={version}
                  promptBlocked={
                    sourceChanged ||
                    sourceStale ||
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
                  editableDialogue={current.mode === "table"}
                  busy={busy || readOnly || rawBoard !== null}
                  onEdit={(id) => {
                    if (id === null || editingShot === null || guardEdit())
                      setEditingShot(id);
                  }}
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
      </section>
      <Link
        href={
          projectId
            ? `/editor/${encodeURIComponent(projectId)}`
            : currentLink.searchParams.has("writing")
              ? `/screenplays/${encodeURIComponent(currentLink.searchParams.get("writing")!)}`
              : "/screenplays"
        }
        className="text-muted-foreground text-sm underline"
      >
        {projectId ? "返回原项目" : "返回剧本撰写"}
      </Link>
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
              onChange({ clipSec: event.target.value === "30" ? 30 : 15 })
            }
          >
            {Object.entries(providerLabels).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </select>
        </label>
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
  episode,
  issues,
  editingShot,
  editableDialogue,
  busy,
  onEdit,
  onSave,
  onReview,
  assetSet,
  promptVersion,
  promptBlocked,
}: {
  promptVersion: number;
  promptBlocked?: string;
  assetSet?: AssetSet;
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
      {board.scenes.map((scene) => (
        <section
          className="border-border space-y-3 rounded-lg border p-3"
          key={scene.id}
          id={`timed-${scene.id}`}
        >
          <div className="space-y-1 text-xs break-words">
            <h3 className="mb-1 text-base font-semibold">
              {scene.id} · {scene.location}
            </h3>
            <p>人物 {scene.characters.join("、") || "待核对"}</p>
            <p>道具 {scene.props.join("、") || "无已列道具"}</p>
            {assetSet && scene.assetIds && (
              <p>
                关联资产{" "}
                {assetSet.members
                  .filter(({ assetId }) => scene.assetIds?.includes(assetId))
                  .map(({ name }) => name)
                  .join("、") || "本场未匹配到套装资产"}
              </p>
            )}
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
          {scene.segments.map((segment) => (
            <div
              className="bg-muted/40 space-y-2 rounded-lg p-3"
              key={segment.id}
            >
              <h4 className="text-sm font-medium">
                {segment.id} · {(segment.endMs - segment.startMs) / 1000}s
              </h4>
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
                      <p>出镜道具 {shot.direction.props.join("、") || "无"}</p>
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
          ))}
        </section>
      ))}
    </div>
  );
}
