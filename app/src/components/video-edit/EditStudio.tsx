"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExportDeliveryPanel } from "@/app/(dashboard)/editor/[id]/components/export-dialog/ExportDeliveryPanel";
import { JianyingDraftPanel } from "@/app/(dashboard)/editor/[id]/components/export-dialog/JianyingDraftPanel";
import { assetRequest } from "@/components/assets/asset-api";
import { DirectorOpening } from "@/components/creation-agent/DirectorOpening";
import { ScreenplayDirectorPanel } from "@/components/screenplay/ScreenplayDirectorPanel";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import { boardApi } from "@/components/video-board/studio-api";
import { LAST_VIDEO, VideoPicker } from "@/components/video-board/VideoPicker";
import { VideoQualityPanel } from "@/components/video-board/VideoQualityPanel";
import {
  VIDEO_EDIT_TRIM_REQUIRED,
  isVideoEditCopy,
  videoEditDuration,
  type VideoEditAction,
  type VideoEditClip,
  type VideoEditTimelineData,
  type VideoEditWorkspaceData,
} from "@/lib/video-edit";
import { buildSubtitleSourceText } from "@/lib/subtitle-segments";
import { shortFilmNotice } from "@/lib/publish-preflight";
import type { GenerationParams } from "@/types/project";
import { ClipMaterials } from "./ClipMaterials";
import {
  EditError,
  editApi,
  editRequest,
  projectApi,
  readEdit,
  readEditPage,
  readFilmSettings,
  sendEdit,
  type FilmSettings,
} from "./edit-api";
import { EditClipForm, type ClipChange } from "./EditClipForm";
import { EditPlayer, isTall } from "./EditPlayer";
import { downloadHref, exportedAt, FinishedFilm } from "./FinishedFilm";
import { ClipSound } from "./ClipSound";
import { PerformanceForm } from "./PerformanceForm";
import { FilmStyle, STYLE_TOOLS, type StyleTool } from "./FilmStyle";

const MORE = [
  ["upload", "上传视频来剪", "把电脑或手机里的视频加进来"],
  ["materials", "挑镜头放进来", "看每个镜头放进来没有，换成新拍的"],
  ["verify", "核对传来的视频", "逐段检查，标出哪一秒有问题"],
  ["draft", "导出到剪映", "打成剪映草稿，用剪映接着剪"],
  ["delivery", "交付资料和制作证明", "送平台审核时要用的资料"],
  ["exports", "以前导出的成片", "看一看，或者再下载"],
  ["data", "发布以后的播放数据", "填一填哪里掉人，写下一集时会参考"],
] as const;
type MoreTool = (typeof MORE)[number][0];
type Tool = MoreTool | StyleTool | "export";
/** 网址里带的功能名，认不出就不打开。 */
const editTool = (name?: string): Tool | undefined =>
  name === "export"
    ? name
    : (MORE.find(([key]) => key === name)?.[0] ??
      STYLE_TOOLS.find(([key]) => key === name)?.[0]);
const isStyle = (tool?: Tool): tool is StyleTool =>
  STYLE_TOOLS.some(([key]) => key === tool);

const clipLabel = (clip: VideoEditClip, index: number) =>
  `第 ${index + 1} 段${isVideoEditCopy(clip) ? "（复制的）" : ""}`;
/** 这一段改过什么，在片段列表里就看得到。 */
const changed = (clip: VideoEditClip) =>
  [
    (clip.startMs > 0 || clip.endMs < clip.sourceDurationMs) && "掐过",
    clip.speed !== 1 && `${clip.speed} 倍`,
    clip.filter && "有滤镜",
    clip.subtitleText === "" && clip.dialogue && "不显示字幕",
  ]
    .filter(Boolean)
    .join("，");

/** 撤销一步，返回怎么重做。 */
type Undo = { label: string; run: () => Promise<Undo | undefined> };
type Quality = "1080p" | "720p" | "480p";

export function EditStudio({
  projectId,
  initialClip,
  initialScene,
  initialTool,
  initialView,
  full = false,
}: {
  projectId: string;
  /** 从 1 数的第几段。 */
  initialClip?: number;
  initialScene?: string;
  initialTool?: string;
  /** 从“查看成片”进来时直接放成片。 */
  initialView?: "film";
  /** 在创作 Agent 里打开：要求全部镜头都在，并核对片头信息。 */
  full?: boolean;
}) {
  const router = useRouter();
  const client = useQueryClient();
  const keys = useMemo(
    () => ({
      edit: ["video-edit", projectId],
      page: ["edit-page", projectId],
      settings: ["video-edit-settings", projectId],
    }),
    [projectId]
  );
  const [selected, select] = useState<string>();
  const [tool, setTool] = useState(() => editTool(initialTool));
  const [more, setMore] = useState(false);
  const [director, showDirector] = useState(false);
  const [collapsed, collapse] = useState(false);
  const [saving, setSaving] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [past, setPast] = useState<Undo[]>([]);
  const [future, setFuture] = useState<Undo[]>([]);
  /** 看剪辑还是看成片。没选过时，成片是最新的就看成片。 */
  const [view, setView] = useState<"edit" | "film" | undefined>(initialView);
  const [shorten, setShorten] = useState<VideoEditAction>();
  const [uploads, setUploads] = useState<
    { file: File; operationId: string; message: string }[]
  >([]);
  const [uploading, setUploading] = useState("");
  const [verified, setVerified] = useState(!full);
  const [options, setOptions] = useState({
    quality: "1080p" as Quality,
    format: "mp4",
    includeSubtitles: true,
    includeAudio: true,
  });
  const position = useRef(0);
  const [still, setStill] = useState(0);
  const toolArea = useRef<HTMLDivElement>(null);
  /** 一个接一个地存，后一个总用最新的版本。 */
  const queue = useRef(Promise.resolve());

  const workspace = useQuery({
    queryKey: keys.edit,
    queryFn: () => readEdit(projectId),
  });
  const settings = useQuery({
    queryKey: keys.settings,
    queryFn: () => readFilmSettings(projectId),
  });
  const page = useQuery({
    queryKey: keys.page,
    queryFn: () => readEditPage(projectId),
    refetchInterval: ({ state }) =>
      state.data?.exports[0]?.status === "processing"
        ? 3_000
        : state.data?.shooting
          ? 15_000
          : false,
  });
  const clips = workspace.data?.timeline.clips ?? [];
  const wanted =
    clips.find(({ sceneId }) => sceneId === selected) ??
    (selected
      ? undefined
      : (clips.find(
          (clip) =>
            clip.sceneId === initialScene ||
            (!!initialScene && clip.sourceSceneIds?.includes(initialScene))
        ) ?? clips[(initialClip ?? 1) - 1]));
  const clip = wanted ?? clips[0];
  const at = clips.findIndex(({ sceneId }) => sceneId === clip?.sceneId);
  const work = page.data?.work;
  const embedded = full;

  useEffect(() => {
    if (work && !embedded)
      localStorage.setItem(LAST_VIDEO, `${work.id}:${work.episode}`);
  }, [work, embedded]);

  const put = useCallback(
    (timeline: VideoEditTimelineData) => {
      client.setQueryData<VideoEditWorkspaceData>(
        keys.edit,
        (old) => old && { ...old, timeline }
      );
      void client.invalidateQueries({ queryKey: keys.page });
    },
    [client, keys]
  );
  const refresh = useCallback(
    () =>
      Promise.all(
        Object.values(keys).map((queryKey) =>
          client.invalidateQueries({ queryKey })
        )
      ),
    [client, keys]
  );
  /** 排队做一件会改剪辑的事。 */
  const run = useCallback(
    (job: () => Promise<void>) => {
      setError("");
      setNotice("");
      setSaving((count) => count + 1);
      queue.current = queue.current
        .then(job)
        .catch((cause: unknown) => {
          setError(cause instanceof Error ? cause.message : "没有存上");
          void refresh();
        })
        .finally(() => setSaving((count) => count - 1));
    },
    [refresh]
  );
  const latest = () =>
    client.getQueryData<VideoEditWorkspaceData>(keys.edit)!.timeline;
  const undoStep = (
    { undo: token }: VideoEditTimelineData,
    label: string
  ): Undo | undefined =>
    token
      ? {
          label,
          run: async () => {
            const back = await sendEdit(projectId, { action: "undo", token });
            put(back);
            return undoStep(back, label);
          },
        }
      : undefined;
  /** 做了一件新的事：能撤销它，原来撤掉的就不能再重做了。 */
  const did = (step?: Undo) => {
    setPast((steps) => (step ? [...steps, step].slice(-20) : []));
    setFuture([]);
  };
  const forget = () => did();
  const travel = (back: boolean) => {
    const from = back ? past : future;
    const target = from.at(-1);
    if (!target) return;
    run(async () => {
      try {
        const reverse = await target.run();
        (back ? setPast : setFuture)((steps) => steps.slice(0, -1));
        (back ? setFuture : setPast)((steps) =>
          reverse ? [...steps, reverse] : []
        );
      } catch (cause) {
        forget();
        throw cause;
      }
    });
  };
  const act = (
    label: string,
    make: (timeline: VideoEditTimelineData) => VideoEditAction | undefined,
    after?: (timeline: VideoEditTimelineData) => void
  ) =>
    run(async () => {
      const action = make(latest());
      if (!action) return;
      await client.cancelQueries({ queryKey: keys.edit });
      try {
        const timeline = await sendEdit(projectId, action);
        setShorten(undefined);
        put(timeline);
        did(undoStep(timeline, label));
        after?.(timeline);
      } catch (cause) {
        if (
          cause instanceof EditError &&
          cause.code === VIDEO_EDIT_TRIM_REQUIRED
        ) {
          setShorten(action);
          return;
        }
        throw cause;
      }
    });
  const change = (sceneId: string, patch: ClipChange) =>
    act("这一段的修改", ({ clips: now, version }) => {
      const target = now.find((item) => item.sceneId === sceneId);
      return (
        target && {
          action: "edit",
          sceneId,
          expectedVersion: version,
          startMs: target.startMs,
          endMs: target.endMs,
          speed: target.speed,
          filter: target.filter ?? null,
          ...patch,
          ...(patch.speechStartMs === undefined &&
            target.audioUrl &&
            target.speechStartMs !== undefined && {
              speechStartMs: target.speechStartMs,
            }),
        }
      );
    });
  const patchSettings = async (
    label: string,
    make: (base: Partial<GenerationParams>) => Partial<GenerationParams>
  ): Promise<Undo> => {
    const base =
      client.getQueryData<FilmSettings>(keys.settings)?.generationParams ?? {};
    const saved = await editRequest<FilmSettings>(
      projectApi(projectId),
      { generationParams: make(base), generationParamsBase: base },
      "PATCH"
    );
    client.setQueryData<FilmSettings>(
      keys.settings,
      (old) => old && { ...old, generationParams: saved.generationParams }
    );
    void client.invalidateQueries({ queryKey: keys.page });
    return { label, run: () => patchSettings(label, () => base) };
  };
  const saveSettings = (patch: Partial<GenerationParams>, label: string) =>
    run(async () =>
      did(await patchSettings(label, (base) => ({ ...base, ...patch })))
    );

  const listen = useMutation({
    mutationFn: async (sceneId: string) => {
      await queue.current;
      return editRequest<VideoEditTimelineData>(
        editApi(projectId) + "/subtitles",
        { sceneId, expectedVersion: latest().version }
      );
    },
    onSuccess: (timeline) => {
      put(timeline);
      did(undoStep(timeline, "写字幕"));
      setNotice("字幕写好了，对着声音核对一遍。");
    },
    onError: (cause) => {
      setError(cause.message);
      void refresh();
    },
  });
  const fill = useMutation({
    mutationFn: () =>
      editRequest<{ added: number; checking: number[]; notes: string[] }>(
        editApi(projectId),
        { action: "fill" }
      ),
    onSuccess: async ({ added, checking, notes }) => {
      if (added) forget();
      setNotice(
        checking.length
          ? "正在检查画面和声音，检查完自动放进来，大约半分钟。"
          : notes.length
            ? `放好了。${notes.join("；")}`
            : added
              ? "放好了，从头看一遍。"
              : ""
      );
      await refresh();
    },
    onError: (cause) => setError(cause.message),
  });
  // 刚拍好的要先检查，检查完自动放进来，作者不用再点。
  const { mutate: fillAgain } = fill;
  const checking = !!fill.data?.checking.length && !fill.isError;
  const tries = useRef(0);
  useEffect(() => {
    if (!checking || fill.isPending) return;
    if (tries.current >= 40) return;
    const timer = setTimeout(() => {
      tries.current += 1;
      fillAgain();
    }, 5_000);
    return () => clearTimeout(timer);
  }, [checking, fill.isPending, fillAgain]);
  const adopt = useMutation({
    mutationFn: (resultId: string) =>
      assetRequest<{ state: "checking" | "used"; concern?: string }>(
        boardApi(projectId) + "/adopt",
        { action: "use", resultId }
      ),
    onSuccess: async (answer) => {
      forget();
      setError("");
      setNotice(
        answer.state === "checking"
          ? "正在检查画面和声音，大约半分钟后再点一次。"
          : answer.concern
            ? `换好了。自动检查提醒：${answer.concern}`
            : "换好了。"
      );
      await refresh();
    },
    onError: (cause) => setError(cause.message),
  });
  const film = page.data?.exports[0];
  const make = useMutation({
    mutationFn: async () => {
      await queue.current;
      const params =
        client.getQueryData<FilmSettings>(keys.settings)?.generationParams ??
        {};
      return editRequest<{ taskId?: string }>(
        projectApi(projectId) + "/export",
        {
          ...options,
          ...(params.subtitleStyle && { subtitleStyle: params.subtitleStyle }),
          ...(params.watermark && { watermark: params.watermark }),
          ...(params.colorGrade && { colorGrade: params.colorGrade }),
          videoEditVersion: latest().version,
          videoEditScope: full ? "full" : "timeline",
        }
      );
    },
    onSuccess: () => {
      setTool(undefined);
      setView(undefined);
    },
    onError: (cause) => setError(cause.message),
    onSettled: () => client.invalidateQueries({ queryKey: keys.page }),
  });
  // 合成要几分钟，提交以后就去看进度，不等它做完。
  const submitted = make.isPending;
  useEffect(() => {
    if (!submitted) return;
    const timer = setInterval(
      () => void client.invalidateQueries({ queryKey: keys.page }),
      3_000
    );
    return () => clearInterval(timer);
  }, [submitted, client, keys]);

  const upload = async (files: { file: File; operationId: string }[]) => {
    if (!files.length || uploading) return;
    setUploads([]);
    setError("");
    const failed: typeof uploads = [];
    let count = 0;
    for (const { file, operationId } of files) {
      setUploading(file.name);
      try {
        const { timeline, clipId } = await editRequest<{
          timeline: VideoEditTimelineData;
          clipId: string;
        }>(
          `${editApi(projectId)}/media?${new URLSearchParams({ name: file.name, operationId })}`,
          file
        );
        put(timeline);
        open(clipId);
        count++;
      } catch (cause) {
        failed.push({
          file,
          operationId,
          message: cause instanceof Error ? cause.message : "没传上",
        });
      }
    }
    setUploading("");
    setUploads(failed);
    forget();
    if (count) {
      setNotice(`传好了 ${count} 个，放在最后。`);
      if (!failed.length) setTool(undefined);
    }
  };

  const open = (sceneId?: string) => {
    select(sceneId);
    setView("edit");
  };
  const openTool = (next?: Tool) => {
    setMore(false);
    setTool(next);
    setStill(position.current);
    if (next && !isStyle(next) && next !== "export")
      requestAnimationFrame(() =>
        toolArea.current?.scrollIntoView({ block: "start" })
      );
  };

  if (workspace.isPending || page.isPending || settings.isPending)
    return (
      <p className="p-6" role="status">
        正在打开剪辑…
      </p>
    );
  const failed = workspace.error ?? page.error ?? settings.error;
  if (!workspace.data || !page.data || !settings.data)
    return (
      <div className="space-y-3 p-6">
        <p role="alert">{failed?.message}</p>
        <button
          type="button"
          className={`${button} min-h-11`}
          onClick={() => void refresh()}
        >
          再试一次
        </button>
      </div>
    );

  const { project } = workspace.data;
  const state = page.data;
  const seconds = clips.reduce((sum, item) => sum + videoEditDuration(item), 0);
  const blocked = state.checks.some(({ stop }) => stop);
  const exporting = film?.status === "processing" || submitted;
  const finished = state.exports.find(({ status }) => status === "completed");
  const watching = !!finished && (view ? view === "film" : finished.current);
  const main = `${primary} inline-flex min-h-11 w-full items-center justify-center sm:w-auto`;
  const second = `${button} min-h-11 w-full sm:w-auto`;
  const working = !!uploading || adopt.isPending || listen.isPending;
  const confirming = tool === "export" && !!clips.length && !exporting;
  const edition = settings.data.generationParams?.titleCards?.credentials;
  const short =
    edition?.edition === "review" || (!edition?.edition && edition?.programNo)
      ? shortFilmNotice(seconds)
      : null;
  const newer = new Map(state.newer.map((item) => [item.clipId, item]));

  let step: { text: ReactNode; action?: ReactNode; side?: ReactNode };
  if (exporting)
    step = {
      text: `正在合成成片，${film?.progress ?? 0}%。一般几分钟，关掉页面也会接着做。`,
      action: (
        <button type="button" className={main} disabled aria-busy>
          正在合成 {film?.progress ?? 0}%
        </button>
      ),
    };
  else if (confirming)
    step = {
      text: blocked
        ? "有一段打不开，先处理好才能合成。"
        : state.checks.length
          ? `检查了一遍，有 ${state.checks.length} 处要看一眼。不改也能合成。`
          : "检查过了，没发现问题。不花积分，一般几分钟做好。",
      action: (
        <button
          type="button"
          className={main}
          disabled={blocked || !verified || !!saving}
          onClick={() => {
            setError("");
            make.mutate();
          }}
        >
          开始合成
        </button>
      ),
      side: (
        <button
          type="button"
          className={second}
          onClick={() => openTool(undefined)}
        >
          再改改
        </button>
      ),
    };
  else if (state.ready.length || checking)
    step = {
      text: clips.length
        ? `视频页有 ${state.ready.length} 段拍好了，还没放进来：第 ${state.ready.join("、")} 段。`
        : `拍好了 ${state.ready.length} 段，按顺序放进来就是一条能看的片子。`,
      action: (
        <button
          type="button"
          className={main}
          disabled={fill.isPending || checking}
          onClick={() => {
            tries.current = 0;
            setError("");
            fill.mutate();
          }}
        >
          {fill.isPending || checking
            ? "正在检查并放进来…"
            : `把拍好的 ${state.ready.length} 段放进来`}
        </button>
      ),
    };
  else if (!clips.length)
    step = {
      text: state.shooting
        ? `正在拍 ${state.shooting} 段，拍好就能放进来剪。`
        : state.shootHref
          ? "还没有拍好的片段。拍好以后按顺序放进来，就是一条能看的片子。"
          : "还没有视频。传几段上来，就能开始剪。",
      action: state.shootHref ? (
        <Link className={main} href={state.shootHref}>
          {state.shooting ? "去看拍到哪了" : "去拍视频"}
        </Link>
      ) : (
        <button
          type="button"
          className={main}
          onClick={() => openTool("upload")}
        >
          上传视频
        </button>
      ),
    };
  else if (film?.current && film.status === "completed" && film.videoUrl)
    step = {
      text: "成片做好了，看一遍，满意就下载。之后再改，要重新导出。发布以后，可以在“更多”里填播放数据。",
      action: (
        <a className={main} href={downloadHref(film.videoUrl)} download>
          下载成片
        </a>
      ),
      side: (
        <button
          type="button"
          className={second}
          onClick={() => openTool("export")}
        >
          重新导出
        </button>
      ),
    };
  else
    step = {
      text:
        film?.status === "failed"
          ? `上次没合成：${film.error ?? "原因没有记下来"}`
          : `${clips.length} 段，一共 ${Math.round(seconds)} 秒。从头看一遍，满意就导出。${finished ? "上次导出以后又改过。" : ""}`,
      action: (
        <button
          type="button"
          className={main}
          onClick={() => openTool("export")}
        >
          {film?.status === "failed" ? "再导出一次" : "导出成片"}
        </button>
      ),
    };
  const tools = MORE.filter(
    ([key]) =>
      (key !== "materials" || workspace.data.scenes.length) &&
      (key !== "exports" || state.exports.length) &&
      (key !== "data" || finished) &&
      (key !== "verify" || clips.some(({ importedMedia }) => importedMedia)) &&
      (key === "upload" || key === "materials" || clips.length)
  );
  const count = { page: state.planned, missing: state.planned - state.shot };
  return (
    <section
      aria-label="剪辑"
      className={`text-foreground mx-auto max-w-[110rem] space-y-4 px-4 pb-44 sm:px-6 lg:pb-8 ${embedded ? "pt-4" : "pt-6"}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">剪辑</h1>
          <p className="text-muted-foreground text-sm break-words">
            {work ? `${work.title}，第 ${work.episode} 集` : project.title}
            <span className="ml-2 text-xs" role="status">
              {saving
                ? "正在保存…"
                : past.length || future.length
                  ? "已保存"
                  : ""}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className={`${button} min-h-11`}
            aria-expanded={more}
            onClick={() => setMore((open) => !open)}
          >
            {more ? "收起更多" : "更多"}
          </button>
        </div>
      </header>
      {more && (
        <nav
          aria-label="更多功能"
          className="border-border bg-card grid gap-2 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {tools.map(([key, label, hint]) => (
            <button
              key={key}
              type="button"
              className="hover:bg-accent rounded-lg px-3 py-2 text-left text-sm"
              onClick={() => openTool(key)}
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
            {confirming && (
              <div className="max-h-[45dvh] space-y-3 overflow-y-auto text-sm">
                {!!state.checks.length && (
                  <ul aria-label="导出前检查" className="space-y-1">
                    {state.checks.map(({ clip: number, text, stop }) => (
                      <li
                        key={`${number}:${text}`}
                        className={
                          stop
                            ? "text-destructive"
                            : "text-amber-700 dark:text-amber-300"
                        }
                      >
                        {number && `第 ${number} 段：`}
                        {text}{" "}
                        {number && (
                          <button
                            type="button"
                            className="underline"
                            onClick={() => {
                              open(clips[number - 1]?.sceneId);
                              openTool(undefined);
                            }}
                          >
                            去看这一段
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {!!newer.size && (
                  <p className="text-amber-700 dark:text-amber-300">
                    有 {newer.size}{" "}
                    段在视频页重拍过，这里用的还是旧的。想用新的，先在片段那里换上。
                  </p>
                )}
                {!!count.missing && count.missing > 0 && (
                  <p className="text-amber-700 dark:text-amber-300">
                    这一集分成 {count.page} 段，还有 {count.missing} 段没拍。
                  </p>
                )}
                {short && (
                  <p className="text-amber-700 dark:text-amber-300">{short}</p>
                )}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <label className="flex min-h-11 items-center gap-2">
                    清晰度
                    <select
                      className="border-border bg-background min-h-10 rounded-lg border px-2"
                      value={options.quality}
                      onChange={(event) =>
                        setOptions({
                          ...options,
                          quality: event.target.value as Quality,
                        })
                      }
                    >
                      <option value="1080p">1080p，发布用</option>
                      <option value="720p">720p，文件小一些</option>
                      <option value="480p">480p，快速看一眼</option>
                    </select>
                  </label>
                  {(
                    [
                      ["includeSubtitles", "带字幕"],
                      ["includeAudio", "带声音"],
                    ] as const
                  ).map(([key, label]) => (
                    <label
                      key={key}
                      className="flex min-h-11 items-center gap-2"
                    >
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={options[key]}
                        onChange={(event) =>
                          setOptions({
                            ...options,
                            [key]: event.target.checked,
                          })
                        }
                      />
                      {label}
                    </label>
                  ))}
                  <label className="flex min-h-11 items-center gap-2">
                    格式
                    <select
                      className="border-border bg-background min-h-10 rounded-lg border px-2"
                      value={options.format}
                      onChange={(event) =>
                        setOptions({ ...options, format: event.target.value })
                      }
                    >
                      <option value="mp4">MP4，哪里都能放</option>
                      <option value="webm">WebM</option>
                    </select>
                  </label>
                </div>
                <p className="text-muted-foreground text-xs">
                  想在剪映里接着剪，可以{" "}
                  <button
                    type="button"
                    className="underline"
                    onClick={() => openTool("draft")}
                  >
                    导出到剪映
                  </button>
                  ，不用先合成。
                </p>
                {full && (
                  <DirectorOpening
                    projectId={projectId}
                    offline={false}
                    refresh={() => void refresh()}
                    onVerified={setVerified}
                  />
                )}
              </div>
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
      {shorten && shorten.action === "replace" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm"
        >
          新拍的比较短，换上以后这一段会变短。
          <span className="flex gap-2">
            <button
              type="button"
              className={`${button} min-h-10`}
              onClick={() =>
                act("换片段", ({ version }) => ({
                  ...shorten,
                  allowTrim: true,
                  expectedVersion: version,
                }))
              }
            >
              换上
            </button>
            <button
              type="button"
              className={`${button} min-h-10`}
              onClick={() => setShorten(undefined)}
            >
              还用旧的
            </button>
          </span>
        </div>
      ) : (
        error && (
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
          </p>
        )
      )}
      {notice && (
        <p role="status" className="bg-primary/10 rounded-lg p-3 text-sm">
          {notice}
        </p>
      )}
      <div
        className={`grid items-start gap-4 lg:grid-cols-[15rem_minmax(0,1fr)] ${work && !collapsed && !embedded ? "xl:grid-cols-[15rem_minmax(0,1fr)_22rem]" : ""}`}
      >
        <div className="min-w-0 space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:overflow-y-auto">
          {!embedded && (
            <VideoPicker
              edit
              work={work?.id}
              episode={work?.episode}
              projectId={projectId}
            />
          )}
          {!!clips.length && (
            <nav
              aria-label="片段"
              className="border-border bg-card rounded-xl border p-3"
            >
              <p className="text-muted-foreground mb-2 text-xs">
                片段，{clips.length} 段共 {Math.round(seconds)} 秒
                {clips.length > 2 && (
                  <span className="lg:hidden">，左右滑动看全部</span>
                )}
              </p>
              <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:pb-0">
                {clips.map((item, index) => {
                  const number = state.numbers[item.sceneId];
                  const wrong = state.checks.some(
                    (check) => check.clip === index + 1
                  );
                  const note = newer.has(item.sceneId)
                    ? "有新拍的，还没换"
                    : wrong
                      ? "要看一眼"
                      : "";
                  return (
                    <button
                      key={item.sceneId}
                      type="button"
                      aria-label={`看第 ${index + 1} 段`}
                      aria-current={index === at ? "step" : undefined}
                      className="aria-[current=step]:bg-primary/15 hover:bg-accent min-h-11 w-36 shrink-0 rounded-lg px-3 py-1.5 text-left text-sm lg:w-auto"
                      onClick={() => open(item.sceneId)}
                    >
                      {clipLabel(item, index)}
                      <span className="text-muted-foreground ml-1 text-xs">
                        {videoEditDuration(item).toFixed(1)} 秒
                      </span>
                      <span
                        className={`block truncate text-xs ${note ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}
                      >
                        {note ||
                          changed(item) ||
                          (item.importedMedia?.name ??
                            (buildSubtitleSourceText(item) ||
                              (number
                                ? `视频页的第 ${number} 段`
                                : "没有台词")))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </nav>
          )}
          {!!state.removed.length && (
            <details className="border-border bg-card rounded-xl border p-3 text-sm">
              <summary className="text-muted-foreground cursor-pointer text-xs">
                去掉的，{state.removed.length} 段
              </summary>
              {state.removed.map(({ number, resultId }) => (
                <p
                  key={resultId}
                  className="flex items-center justify-between gap-2 pt-2"
                >
                  视频页的第 {number} 段
                  <button
                    type="button"
                    className={`${button} min-h-10`}
                    disabled={working}
                    onClick={() => adopt.mutate(resultId)}
                  >
                    放回来
                  </button>
                </p>
              ))}
            </details>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          {tool && !isStyle(tool) && tool !== "export" && (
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
              {tool === "upload" && (
                <UploadClips
                  uploading={uploading}
                  failed={uploads}
                  onUpload={(files) => void upload(files)}
                />
              )}
              {tool === "materials" && (
                <ClipMaterials
                  data={workspace.data}
                  busy={!!saving || fill.isPending}
                  onFill={() => fill.mutate()}
                  onAction={(make) => act("放片段", make)}
                  onLocate={open}
                />
              )}
              {tool === "verify" && (
                <VideoQualityPanel
                  projectId={projectId}
                  clips={clips}
                  expanded
                />
              )}
              {tool === "draft" && (
                <JianyingDraftPanel
                  key={workspace.data.timeline.version}
                  projectId={projectId}
                  videoEditVersion={workspace.data.timeline.version}
                  videoEditScope={full ? "full" : "timeline"}
                />
              )}
              {tool === "delivery" && (
                <ExportDeliveryPanel projectId={projectId} />
              )}
              {tool === "data" && (
                <PerformanceForm
                  projectId={projectId}
                  episode={work?.episode}
                />
              )}
              {tool === "exports" && (
                <ul className="divide-border divide-y text-sm">
                  {state.exports.map((item) => (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2"
                    >
                      <span>
                        {exportedAt(item.createdAt)}
                        {item.quality && `，${item.quality}`}
                        <span className="text-muted-foreground block text-xs">
                          {item.status === "completed"
                            ? item.current
                              ? "和现在的剪辑一样"
                              : "导出以后又改过"
                            : item.status === "failed"
                              ? `没合成：${item.error ?? "原因没有记下来"}`
                              : `正在合成 ${item.progress}%`}
                        </span>
                      </span>
                      {item.videoUrl && (
                        <span className="flex gap-2">
                          <a
                            className={`${button} inline-flex min-h-10 items-center`}
                            href={item.videoUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            看
                          </a>
                          <a
                            className={`${button} inline-flex min-h-10 items-center`}
                            href={downloadHref(item.videoUrl)}
                            download
                          >
                            下载
                          </a>
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {clip && (
            <div
              className={`grid items-start gap-4 ${isTall(project.aspectRatio) ? "lg:grid-cols-[20rem_minmax(0,1fr)]" : ""}`}
            >
              <section
                aria-label="预览"
                className={`border-border bg-card z-10 min-w-0 space-y-2 rounded-xl border p-3 max-lg:shadow-lg sm:p-4 ${watching ? "" : "sticky top-0 lg:top-20"}`}
              >
                {(finished || past.length > 0 || future.length > 0) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {finished &&
                      (
                        [
                          [false, "剪辑"],
                          [true, finished.current ? "成片" : "上次的成片"],
                        ] as const
                      ).map(([film, label]) => (
                        <button
                          key={label}
                          type="button"
                          aria-pressed={watching === film}
                          className={`${button} aria-pressed:border-primary aria-pressed:bg-primary/10 min-h-10`}
                          onClick={() => setView(film ? "film" : "edit")}
                        >
                          {label}
                        </button>
                      ))}
                    <span className="ml-auto flex gap-2">
                      {!!past.length && (
                        <button
                          type="button"
                          className={`${button} min-h-10`}
                          disabled={!!saving}
                          title={`撤销${past.at(-1)!.label}`}
                          onClick={() => travel(true)}
                        >
                          撤销
                        </button>
                      )}
                      {!!future.length && (
                        <button
                          type="button"
                          className={`${button} min-h-10`}
                          disabled={!!saving}
                          title={`重做${future.at(-1)!.label}`}
                          onClick={() => travel(false)}
                        >
                          重做
                        </button>
                      )}
                    </span>
                  </div>
                )}
                {watching && finished ? (
                  <FinishedFilm projectId={projectId} film={finished} />
                ) : (
                  <>
                    <EditPlayer
                      clips={clips}
                      current={clip}
                      onCurrent={select}
                      aspectRatio={project.aspectRatio}
                      params={settings.data.generationParams}
                      positionRef={position}
                    />
                    <p className="text-muted-foreground text-xs max-lg:hidden">
                      字幕、转场、配乐都按现在的设置放。片头片尾导出后才看得到。
                    </p>
                  </>
                )}
              </section>
              <div className="min-w-0 space-y-4">
                <section
                  aria-label="这一段怎么剪"
                  className="border-border bg-card space-y-4 rounded-xl border p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-semibold">
                      {clipLabel(clip, at)}怎么剪
                      {!!clip.importedMedia && (
                        <span className="text-muted-foreground ml-2 text-xs font-normal break-all">
                          {clip.importedMedia.name}
                        </span>
                      )}
                    </h2>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          ["往前", "earlier", at === 0],
                          ["往后", "later", at === clips.length - 1],
                        ] as const
                      ).map(([label, direction, off]) => (
                        <button
                          key={direction}
                          type="button"
                          className={`${button} min-h-10`}
                          disabled={off}
                          onClick={() =>
                            act("换顺序", ({ version }) => ({
                              action: "move",
                              sceneId: clip.sceneId,
                              direction,
                              expectedVersion: version,
                            }))
                          }
                        >
                          {label}
                        </button>
                      ))}
                      <button
                        type="button"
                        className={`${button} min-h-10`}
                        onClick={() => {
                          const copyId = crypto.randomUUID();
                          act(
                            "复制",
                            ({ version }) => ({
                              action: "duplicate",
                              sceneId: clip.sceneId,
                              copyId,
                              expectedVersion: version,
                            }),
                            () => select(`copy:${copyId}`)
                          );
                        }}
                      >
                        复制一份
                      </button>
                      <button
                        type="button"
                        className={`${button} text-destructive ml-2 min-h-10`}
                        onClick={() => {
                          const next = clips[at + 1] ?? clips[at - 1];
                          act(
                            "去掉",
                            ({ version }) => ({
                              action: "remove",
                              sceneId: clip.sceneId,
                              expectedVersion: version,
                            }),
                            () => {
                              select(next?.sceneId);
                              setNotice(
                                clip.importedMedia
                                  ? "去掉了。点错了就按“撤销”。"
                                  : "去掉了，视频页里还留着。点错了就按“撤销”。"
                              );
                            }
                          );
                        }}
                      >
                        去掉
                      </button>
                    </div>
                  </div>
                  {newer.has(clip.sceneId) && (
                    <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/50 bg-amber-500/5 p-3 text-sm">
                      视频页里这一段重拍过，这里用的还是旧的。
                      <button
                        type="button"
                        className={`${button} min-h-10`}
                        disabled={working}
                        onClick={() =>
                          adopt.mutate(newer.get(clip.sceneId)!.resultId)
                        }
                      >
                        换成新拍的
                      </button>
                    </p>
                  )}
                  {state.checks
                    .filter((check) => check.clip === at + 1)
                    .map(({ text, stop }) => (
                      <p
                        key={text}
                        className={`rounded-lg border p-3 text-sm ${stop ? "border-destructive/40 text-destructive" : "border-amber-500/50 bg-amber-500/5"}`}
                      >
                        {text}
                      </p>
                    ))}
                  <EditClipForm
                    key={clip.sceneId}
                    clip={clip}
                    disabled={listen.isPending || adopt.isPending}
                    recognizing={listen.isPending}
                    positionRef={position}
                    onChange={(patch) => change(clip.sceneId, patch)}
                    onRecognize={() => {
                      setError("");
                      setNotice("");
                      listen.mutate(clip.sceneId);
                    }}
                  />
                  <ClipSound
                    key={`sound:${clip.sceneId}`}
                    clip={clip}
                    params={settings.data.generationParams}
                    disabled={!!saving}
                    positionRef={position}
                    onSave={saveSettings}
                  />
                </section>
                <FilmStyle
                  projectId={projectId}
                  title={project.title}
                  aspectRatio={project.aspectRatio}
                  clips={clips}
                  current={clip}
                  settings={settings.data}
                  still={still}
                  tool={isStyle(tool) ? tool : undefined}
                  onTool={openTool}
                  fixedOpening={full}
                  shots={!!workspace.data.scenes.length}
                  onSave={saveSettings}
                  onTransitions={(transitions) =>
                    act("转场", ({ version }) => ({
                      action: "transitions",
                      transitions,
                      expectedVersion: version,
                    }))
                  }
                  onCover={() =>
                    void client.invalidateQueries({ queryKey: keys.settings })
                  }
                />
              </div>
            </div>
          )}
        </div>
        {work && !embedded && (
          <div
            className={`min-w-0 lg:col-start-2 xl:col-start-3 xl:row-start-1 ${collapsed ? "xl:contents" : ""}`}
          >
            <ScreenplayDirectorPanel
              edit={{
                clip: at < 0 ? undefined : at + 1,
                updated: () => {
                  forget();
                  void refresh();
                },
              }}
              workspaceId={work.id}
              episode={work.episode}
              select={() => undefined}
              dirty={false}
              dirtyScript={false}
              jump={(target) =>
                router.push(`/screenplays/${work.id}?episode=${target}`)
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

function UploadClips({
  uploading,
  failed,
  onUpload,
}: {
  uploading: string;
  failed: { file: File; operationId: string; message: string }[];
  onUpload: (files: { file: File; operationId: string }[]) => void;
}) {
  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        支持 MP4 和 WebM，一个最大 200 MB，可以一次选几个。传好排在最后。
      </p>
      <label
        className={`${button} inline-flex min-h-11 cursor-pointer items-center`}
        aria-busy={!!uploading}
      >
        {uploading ? `正在传 ${uploading}…` : "选视频"}
        <input
          type="file"
          aria-label="选视频"
          className="sr-only"
          accept=".mp4,.webm"
          multiple
          disabled={!!uploading}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            onUpload(
              files.map((file) => ({
                file,
                operationId: crypto.randomUUID(),
              }))
            );
          }}
        />
      </label>
      {!!failed.length && (
        <div role="alert" className="text-destructive space-y-2">
          {failed.map(({ file, operationId, message }) => (
            <p key={operationId}>
              {file.name}：{message}
            </p>
          ))}
          <button
            type="button"
            className={`${button} min-h-10`}
            onClick={() => onUpload(failed)}
          >
            没传上的再传一次
          </button>
        </div>
      )}
    </div>
  );
}
