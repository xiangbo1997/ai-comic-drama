"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { VideoQualityPanel } from "@/components/video-board/VideoQualityPanel";
import { Button } from "@/components/ui/button";
import {
  VIDEO_EDIT_TRIM_REQUIRED,
  isVideoEditCopy,
  videoEditDuration,
  videoEditTransitions,
  type VideoEditAction,
  type VideoEditClip,
  type VideoEditTimelineData,
  type VideoEditWorkspaceData,
} from "@/lib/video-edit";
import type { ProjectDetail } from "@/types";
import { useExport } from "../hooks/use-export";
import { ExportDialog } from "../components/ExportDialog";
import { BgmDialog } from "../components/BgmDialog";
import { SubtitleStyleDialog } from "../components/SubtitleStyleDialog";
import { WatermarkDialog } from "../components/WatermarkDialog";
import { StickerDialog } from "../components/StickerDialog";
import { TransitionDialog } from "../components/TransitionDialog";
import { buildSubtitleSourceText } from "@/lib/subtitle-segments";
import { MAX_SUBTITLE_TEXT_LENGTH } from "@/lib/subtitle-overrides";
import { MaterialPanel, type BatchAdoption } from "./material-panel";

const card = "min-w-0 space-y-4 rounded-xl border bg-card p-4";
const input = "block w-full rounded-md border bg-background px-3 py-2";
type VideoEditSettings = Pick<
  ProjectDetail,
  "generationParams" | "coverImageUrl" | "seriesId"
>;
type Settings = "bgm" | "subtitles" | "watermark" | "stickers" | "transitions";
type GenerationParams = NonNullable<ProjectDetail["generationParams"]>;
const filters = [
  ["bw", "黑白"],
  ["vivid", "鲜艳"],
  ["sepia", "棕褐"],
  ["cold", "冷色"],
  ["warm", "暖色"],
  ["vignette", "暗角"],
  ["blur", "模糊"],
  ["oldfilm", "老电影"],
  ["sharpen", "锐化"],
  ["vintage", "复古"],
  ["tealorange", "青橙"],
  ["dreampurple", "梦幻紫"],
] as const;

async function readResponse<T>(
  response: Response,
  fallback: string
): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw Object.assign(new Error(data?.error || fallback), {
      code: data?.code as string | undefined,
    });
  return data as T;
}

const clipName = (clip: VideoEditClip) =>
  (clip.importedMedia?.name ?? `片段 ${clip.sourceOrder}`) +
  (isVideoEditCopy(clip) ? "（副本）" : "");

function ClipForm({
  clip,
  saving,
  busy,
  recognizing,
  onSave,
  onRecognize,
}: {
  clip: VideoEditClip;
  saving: boolean;
  busy: boolean;
  recognizing: boolean;
  onSave: (
    patch: Pick<
      VideoEditClip,
      "startMs" | "endMs" | "speed" | "filter" | "speechStartMs"
    > & { subtitleText?: string | null }
  ) => void;
  onRecognize: () => void;
}) {
  const savedSubtitle = buildSubtitleSourceText(clip);
  const [subtitle, setSubtitle] = useState(savedSubtitle);
  const [start, setStart] = useState(String(clip.startMs / 1000));
  const [end, setEnd] = useState(String(clip.endMs / 1000));
  const [speed, setSpeed] = useState(String(clip.speed));
  const [filter, setFilter] = useState<string>(clip.filter ?? "");
  const [speechStart, setSpeechStart] = useState(
    String((clip.speechStartMs ?? 0) / 1_000)
  );
  const dirty =
    subtitle !== savedSubtitle ||
    start !== String(clip.startMs / 1000) ||
    end !== String(clip.endMs / 1000) ||
    speed !== String(clip.speed) ||
    filter !== (clip.filter ?? "") ||
    speechStart !== String((clip.speechStartMs ?? 0) / 1_000);
  const hasSound = Boolean(clip.audioUrl) || clip.hasEmbeddedAudio;
  function save(subtitleText?: string | null) {
    onSave({
      ...(subtitleText !== undefined && { subtitleText }),
      startMs: Math.round(Number(start) * 1000),
      endMs: Math.round(Number(end) * 1000),
      speed: Number(speed),
      filter: filters.find(([name]) => name === filter)?.[0] ?? null,
      ...(clip.audioUrl && {
        speechStartMs: Math.round(Number(speechStart) * 1_000),
      }),
    });
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    save(subtitle === savedSubtitle ? undefined : subtitle);
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-muted-foreground text-sm">
        原片 {(clip.sourceDurationMs / 1000).toFixed(3)} 秒
      </p>
      <label className="block text-sm">
        裁剪起点（秒）
        <input
          className={input}
          required
          type="number"
          min={0}
          max={clip.sourceDurationMs / 1000}
          step="0.001"
          value={start}
          onChange={(event) => setStart(event.target.value)}
        />
      </label>
      <label className="block text-sm">
        裁剪结束（秒）
        <input
          className={input}
          required
          type="number"
          min={0.001}
          max={clip.sourceDurationMs / 1000}
          step="0.001"
          value={end}
          onChange={(event) => setEnd(event.target.value)}
        />
      </label>
      <label className="block text-sm">
        播放倍速
        <input
          className={input}
          required
          type="number"
          min={0.25}
          max={4}
          step="0.01"
          value={speed}
          onChange={(event) => setSpeed(event.target.value)}
        />
      </label>
      {clip.audioUrl && (
        <label className="block text-sm">
          对白起点（秒）
          <input
            className={input}
            required
            type="number"
            min={0}
            step="0.001"
            value={speechStart}
            onChange={(event) => setSpeechStart(event.target.value)}
          />
          <span className="text-muted-foreground block text-xs">
            从剪辑片段开始计时，导出时配音和字幕一起延后。
          </span>
        </label>
      )}
      <label className="block text-sm">
        导出滤镜
        <select
          className={input}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="">无滤镜</option>
          {filters.map(([name, label]) => (
            <option key={name} value={name}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        片段字幕
        <textarea
          className={input}
          rows={3}
          maxLength={MAX_SUBTITLE_TEXT_LENGTH}
          value={subtitle}
          onChange={(event) => setSubtitle(event.target.value)}
        />
        <span className="text-muted-foreground block text-xs">
          只影响这个片段的字幕，不改分镜台词。留空则不显示字幕。
        </span>
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy} aria-busy={saving}>
          {saving ? "正在保存片段设置…" : "保存片段设置"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={busy || !hasSound || dirty}
          aria-busy={recognizing}
          onClick={onRecognize}
        >
          {recognizing ? "正在识别字幕…" : "识别本片段字幕"}
        </Button>
        {clip.subtitleText !== undefined &&
          (clip.dialogue || clip.narration) && (
            <Button
              type="button"
              variant="ghost"
              disabled={busy || dirty}
              onClick={() => save(null)}
            >
              恢复台词字幕
            </Button>
          )}
      </div>
      <p className="text-muted-foreground text-xs">
        {!hasSound
          ? "本片段没有声音，无法识别字幕。"
          : dirty
            ? "请先保存片段设置，再识别字幕。"
            : "识别会调用你配置的文字模型服务一次，由服务商计费。"}
      </p>
    </form>
  );
}

export function VideoEditWorkspace({
  projectId,
  initialSceneId,
  director = false,
}: {
  projectId: string;
  initialSceneId?: string;
  director?: boolean;
}) {
  const id = encodeURIComponent(projectId);
  const projectEndpoint = "/api/projects/" + id;
  const endpoint = projectEndpoint + "/video-edit";
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(initialSceneId);
  const [settings, setSettings] = useState<Settings>();
  const [exportOpen, setExportOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  // 播放提示单独保存，避免盖掉保存、替换的结果
  const [playback, setPlayback] = useState<{ url: string; message: string }>();
  const [previewRun, setPreviewRun] = useState(0);
  const sequence = useRef(false);
  const importFlight = useRef(false);
  const [importing, setImporting] = useState("");
  const [importErrors, setImportErrors] = useState<
    Array<{ file: File; operationId: string; message: string }>
  >([]);
  const { exportStatus, handleExport, resetExport, recoverExport } = useExport(
    projectId,
    true
  );

  const workspace = useQuery({
    queryKey: ["video-edit", projectId],
    queryFn: async () =>
      readResponse<VideoEditWorkspaceData>(
        await fetch(endpoint),
        "读取视频编辑失败"
      ),
  });
  const details = useQuery({
    queryKey: ["video-edit-settings", projectId],
    queryFn: async () =>
      readResponse<VideoEditSettings>(
        await fetch(projectEndpoint + "?view=video-edit-settings"),
        "读取后期设置失败"
      ),
    enabled: (!!settings && settings !== "transitions") || exportOpen,
  });
  const saveSettings = useMutation({
    mutationFn: async (patch: Partial<GenerationParams>) => {
      setFeedback("");
      const base = details.data?.generationParams ?? {};
      return readResponse<ProjectDetail>(
        await fetch(projectEndpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            generationParams: { ...base, ...patch },
            generationParamsBase: base,
          }),
        }),
        "后期设置保存失败"
      );
    },
    onSuccess: (project) => {
      queryClient.setQueryData<VideoEditSettings>(
        ["video-edit-settings", projectId],
        (old) =>
          old ? { ...old, generationParams: project.generationParams } : old
      );
      setFeedback("已保存后期设置");
    },
  });
  const mutation = useMutation({
    onMutate: () =>
      queryClient.cancelQueries({ queryKey: ["video-edit", projectId] }),
    mutationFn: async (action: VideoEditAction) => {
      setFeedback("");
      return readResponse<VideoEditTimelineData>(
        await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action),
        }),
        "保存剪辑失败，请重试"
      );
    },
    onSuccess: (timeline, action) => {
      queryClient.setQueryData<VideoEditWorkspaceData>(
        ["video-edit", projectId],
        (old) => (old ? { ...old, timeline } : old)
      );
      if (action.action === "adopt" || action.action === "replace")
        setSelected(action.sceneId);
      if (action.action === "duplicate") setSelected(`copy:${action.copyId}`);
      setFeedback(
        action.action === "adopt" || action.action === "adopt-segment"
          ? "已加入时间线"
          : action.action === "replace"
            ? "已替换为新版本，字幕文字如有单独修改请核对"
            : action.action === "duplicate"
              ? "已复制片段"
              : "时间线已保存"
      );
    },
  });
  const recognition = useMutation({
    onMutate: () =>
      queryClient.cancelQueries({ queryKey: ["video-edit", projectId] }),
    mutationFn: async (target: {
      sceneId: string;
      expectedVersion: number;
    }) => {
      setFeedback("");
      return readResponse<VideoEditTimelineData>(
        await fetch(endpoint + "/subtitles", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(target),
        }),
        "识别字幕没有完成，请重新读取时间线后核对"
      );
    },
    onSuccess: (timeline) => {
      queryClient.setQueryData<VideoEditWorkspaceData>(
        ["video-edit", projectId],
        (old) => (old ? { ...old, timeline } : old)
      );
      setFeedback("已写入识别结果，请核对文字");
    },
  });
  const [batch, setBatch] = useState<BatchAdoption>();

  /** 逐个加入。每次加入都由服务端去重，中途关闭页面后再点会接着做剩下的。 */
  async function adoptAll(sceneIds: string[]) {
    if (batch?.running || mutation.isPending) return;
    setFeedback("");
    mutation.reset();
    const failures: BatchAdoption["failures"] = [];
    const total = sceneIds.length;
    for (const [done, sceneId] of sceneIds.entries()) {
      setBatch({ done, total, running: true, failures });
      const latest = queryClient.getQueryData<VideoEditWorkspaceData>([
        "video-edit",
        projectId,
      ]);
      const scene = latest?.scenes.find(({ id }) => id === sceneId);
      try {
        if (!scene?.videoUrl) throw new Error("镜头已没有可用视频");
        const timeline = await readResponse<VideoEditTimelineData>(
          await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "adopt",
              sceneId,
              videoUrl: scene.videoUrl,
            } satisfies VideoEditAction),
          }),
          "加入失败，请重试"
        );
        queryClient.setQueryData<VideoEditWorkspaceData>(
          ["video-edit", projectId],
          (old) => (old ? { ...old, timeline } : old)
        );
      } catch (cause) {
        failures.push({
          sceneId,
          order: scene?.order ?? done + 1,
          message: cause instanceof Error ? cause.message : "加入失败",
        });
      }
    }
    setBatch({ done: total, total, running: false, failures });
    if (total > failures.length)
      setFeedback(`已加入 ${total - failures.length} 个镜头`);
    // 失败常见原因是镜头刚换了版本，重新读取后再重试才会用到新地址。
    void workspace.refetch();
  }

  async function importFiles(
    files: Array<{ file: File; operationId: string }>
  ) {
    if (!files.length || importFlight.current || mutation.isPending) return;
    importFlight.current = true;
    setFeedback("");
    setImportErrors([]);
    setImporting(files[0].file.name);
    const failures: typeof importErrors = [];
    let count = 0;
    try {
      for (const { file, operationId } of files) {
        setImporting(file.name);
        try {
          const params = new URLSearchParams({ name: file.name, operationId });
          const response = await readResponse<{
            timeline: VideoEditTimelineData;
            clipId: string;
          }>(
            await fetch(endpoint + "/media?" + params.toString(), {
              method: "POST",
              body: file,
            }),
            "视频导入失败，请重试"
          );
          queryClient.setQueryData<VideoEditWorkspaceData>(
            ["video-edit", projectId],
            (old) => (old ? { ...old, timeline: response.timeline } : old)
          );
          setSelected(response.clipId);
          count++;
        } catch (cause) {
          failures.push({
            file,
            operationId,
            message: cause instanceof Error ? cause.message : "导入失败",
          });
        }
      }
      if (count) setFeedback(`已导入 ${count} 个视频片段`);
      setImportErrors(failures);
    } finally {
      setImporting("");
      importFlight.current = false;
      void workspace.refetch();
    }
  }

  if (workspace.isPending)
    return (
      <p className="p-6" role="status">
        正在读取视频编辑…
      </p>
    );
  if (!workspace.data)
    return (
      <main className="space-y-3 p-6">
        <p role="alert">{workspace.error?.message}</p>
        <Button
          disabled={workspace.isFetching}
          onClick={() => void workspace.refetch()}
        >
          {workspace.isFetching ? "正在重新读取视频编辑…" : "重新读取视频编辑"}
        </Button>
      </main>
    );
  const {
    project,
    timeline: { clips, version },
  } = workspace.data;
  const clip = clips.find((item) => item.sceneId === selected) ?? clips[0];
  const clipIndex = clips.findIndex((item) => item.sceneId === clip?.sceneId);
  const busy =
    mutation.isPending ||
    recognition.isPending ||
    Boolean(batch?.running) ||
    Boolean(importing);
  const active = mutation.isPending ? mutation.variables : undefined;
  const failedAction = mutation.isError ? mutation.variables : undefined;
  const values = details.data?.generationParams;
  const orderedScenes = clips.map((item, index) => ({
    id: item.sceneId,
    order: index + 1,
    description: item.importedMedia ? clipName(item) : "",
  }));
  const closeSettings = () => setSettings(undefined);
  function select(sceneId: string) {
    sequence.current = false;
    setSelected(sceneId);
  }
  function nextClip() {
    const next = clips[clipIndex + 1];
    if (sequence.current && next) setSelected(next.sceneId);
    else sequence.current = false;
  }

  const videoEditScope = director ? "full" : "timeline";

  return (
    <main className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-sm">{project.title}</p>
          <h1 className="text-2xl font-semibold">视频编辑</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label
            className="bg-secondary cursor-pointer rounded-md px-4 py-2 text-sm font-medium"
            aria-busy={Boolean(importing)}
          >
            {importing ? `正在导入 ${importing}…` : "导入视频文件"}
            <input
              type="file"
              aria-label="导入视频文件"
              className="sr-only"
              accept=".mp4,.webm"
              multiple
              disabled={busy}
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void importFiles(
                  files.map((file) => ({
                    file,
                    operationId: crypto.randomUUID(),
                  }))
                );
              }}
            />
          </label>
          <Button
            disabled={!clips.length || busy || saveSettings.isPending}
            onClick={() => setExportOpen(true)}
          >
            {exportStatus.isExporting ? "查看导出进度" : "导出时间线"}
          </Button>
        </div>
      </header>
      <VideoQualityPanel
        projectId={projectId}
        clips={clips}
        disabledReason={busy ? "时间线正在保存，请稍后再试。" : undefined}
      />
      {importErrors.length > 0 && (
        <div
          className="border-destructive/40 space-y-2 rounded-lg border p-3 text-sm"
          role="alert"
        >
          <ul>
            {importErrors.map(({ file, operationId, message }) => (
              <li key={operationId}>
                {file.name} · {message}
              </li>
            ))}
          </ul>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void importFiles(importErrors)}
          >
            重试导入失败的文件
          </Button>
        </div>
      )}
      {feedback && (
        <p role="status" className="text-sm">
          {feedback}
        </p>
      )}
      {mutation.isError &&
      mutation.error &&
      "code" in mutation.error &&
      mutation.error.code === VIDEO_EDIT_TRIM_REQUIRED &&
      failedAction?.action === "replace" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
        >
          {mutation.error.message}
          <span className="flex gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                mutation.mutate({
                  ...failedAction,
                  allowTrim: true,
                  expectedVersion: version,
                })
              }
            >
              缩短并替换
            </Button>
            <Button variant="outline" onClick={() => mutation.reset()}>
              保留旧版本
            </Button>
          </span>
        </div>
      ) : (
        (mutation.isError || recognition.isError) && (
          <div
            role="alert"
            className="border-destructive/40 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
          >
            {mutation.error?.message ?? recognition.error?.message}
            <Button
              variant="outline"
              disabled={workspace.isFetching}
              onClick={() => {
                mutation.reset();
                recognition.reset();
                void workspace.refetch();
              }}
            >
              {workspace.isFetching ? "正在重新读取时间线…" : "重新读取时间线"}
            </Button>
          </div>
        )
      )}
      <MaterialPanel
        projectId={projectId}
        data={workspace.data}
        clips={clips}
        version={version}
        busy={busy}
        active={active}
        batch={batch}
        onAction={(action) => {
          recognition.reset();
          mutation.mutate(action);
        }}
        onAdoptAll={(sceneIds) => void adoptAll(sceneIds)}
        onLocate={select}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className={card} aria-label="时间线预览">
          {clip ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-medium">预览 · {clipName(clip)}</h2>
                <Button
                  variant="outline"
                  onClick={() => {
                    sequence.current = true;
                    setSelected(clips[0].sceneId);
                    setPreviewRun((run) => run + 1);
                  }}
                >
                  从头预览时间线
                </Button>
              </div>
              <video
                key={[
                  clip.sceneId,
                  clip.sourceVersion,
                  clip.startMs,
                  clip.endMs,
                  clip.speed,
                  previewRun,
                ].join(":")}
                className="max-h-[52dvh] min-h-40 w-full rounded-lg bg-black object-contain"
                src={clip.videoUrl}
                aria-label="当前片段视频"
                controls
                playsInline
                preload="metadata"
                onError={() =>
                  setPlayback({
                    url: clip.videoUrl,
                    message:
                      "这段视频暂时无法播放，请重新读取或选择另一个片段。",
                  })
                }
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  setPlayback(undefined);
                  video.currentTime = clip.startMs / 1000;
                  video.playbackRate = clip.speed;
                  if (sequence.current)
                    void video.play().catch(() => {
                      sequence.current = false;
                      setPlayback({
                        url: clip.videoUrl,
                        message:
                          "浏览器暂停了连续预览，请点击播放器继续播放当前片段。",
                      });
                    });
                }}
                onPlay={(event) => {
                  const video = event.currentTarget;
                  if (
                    video.currentTime < clip.startMs / 1000 ||
                    video.currentTime >= clip.endMs / 1000
                  )
                    video.currentTime = clip.startMs / 1000;
                }}
                onTimeUpdate={(event) => {
                  const video = event.currentTarget;
                  if (!video.paused && video.currentTime >= clip.endMs / 1000) {
                    video.pause();
                    nextClip();
                  }
                }}
                onEnded={nextClip}
              />
              {playback?.url === clip.videoUrl && (
                <p aria-live="polite" className="text-sm">
                  {playback.message}
                </p>
              )}
            </>
          ) : (
            <>
              <h2 className="font-medium">时间线还没有片段</h2>
              <p className="text-muted-foreground text-sm">
                {workspace.data.scenes.length
                  ? "从上方项目素材加入已生成的镜头，或导入 MP4、WebM 文件。单个文件最大 200 MB。"
                  : "导入 MP4 或 WebM 文件后可裁剪和排序。单个文件最大 200 MB。"}
              </p>
            </>
          )}
        </section>

        <aside className={card}>
          <h2 className="font-medium">片段设置</h2>
          {clip && (
            <ClipForm
              key={[
                clip.sceneId,
                clip.sourceVersion,
                clip.startMs,
                clip.endMs,
                clip.speed,
                clip.filter,
                clip.speechStartMs,
                clip.subtitleText,
              ].join(":")}
              clip={clip}
              busy={busy}
              saving={
                busy &&
                active?.action === "edit" &&
                active.sceneId === clip.sceneId
              }
              recognizing={
                recognition.isPending &&
                recognition.variables.sceneId === clip.sceneId
              }
              onRecognize={() => {
                mutation.reset();
                recognition.mutate({
                  sceneId: clip.sceneId,
                  expectedVersion: version,
                });
              }}
              onSave={(patch) =>
                mutation.mutate({
                  action: "edit",
                  sceneId: clip.sceneId,
                  expectedVersion: version,
                  ...patch,
                })
              }
            />
          )}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {(
              [
                ["subtitles", "设置字幕"],
                ["bgm", "设置配乐"],
                ["watermark", "设置水印"],
                ["stickers", "管理贴图"],
              ] as const
            ).map(([target, label]) => (
              <Button
                key={target}
                variant="outline"
                disabled={!clips.length || saveSettings.isPending}
                onClick={() => setSettings(target)}
              >
                {label}
              </Button>
            ))}
            <Button
              variant="outline"
              disabled={clips.length < 2 || busy}
              aria-busy={busy && active?.action === "transitions"}
              onClick={() => setSettings("transitions")}
            >
              {busy && active?.action === "transitions"
                ? "正在保存转场…"
                : "设置转场"}
            </Button>
          </div>
          {saveSettings.isPending && (
            <p role="status" className="text-sm">
              正在保存后期设置…
            </p>
          )}
          {saveSettings.isError && saveSettings.variables && (
            <div role="alert" className="space-y-2 text-sm">
              <p>{saveSettings.error.message}</p>
              <Button
                variant="outline"
                onClick={() =>
                  saveSettings.variables &&
                  saveSettings.mutate(saveSettings.variables)
                }
              >
                重试保存后期设置
              </Button>
            </div>
          )}
        </aside>
      </div>

      {clip && (
        <section className={card} aria-label="剪辑时间线">
          <div className="flex flex-wrap justify-between gap-2">
            <h2 className="font-medium">剪辑时间线</h2>
            <p className="text-muted-foreground text-sm">
              {clips.length} 个片段 ·{" "}
              {clips
                .reduce((total, item) => total + videoEditDuration(item), 0)
                .toFixed(2)}{" "}
              秒
            </p>
          </div>
          <ol className="flex gap-2 overflow-x-auto pb-2">
            {clips.map((item) => (
              <li key={item.sceneId} className="shrink-0">
                <Button
                  variant={
                    item.sceneId === clip.sceneId ? "default" : "outline"
                  }
                  aria-pressed={item.sceneId === clip.sceneId}
                  onClick={() => select(item.sceneId)}
                >
                  {clipName(item)} · {videoEditDuration(item).toFixed(2)} 秒
                </Button>
              </li>
            ))}
          </ol>
          <div className="flex flex-wrap gap-2">
            {(["earlier", "later"] as const).map((direction) => {
              const label =
                direction === "earlier" ? "前移所选片段" : "后移所选片段";
              const waiting =
                busy &&
                active?.action === "move" &&
                active.direction === direction;
              return (
                <Button
                  key={direction}
                  variant="outline"
                  disabled={
                    busy ||
                    (direction === "earlier"
                      ? clipIndex === 0
                      : clipIndex === clips.length - 1)
                  }
                  aria-busy={waiting}
                  onClick={() =>
                    mutation.mutate({
                      action: "move",
                      direction,
                      expectedVersion: version,
                      sceneId: clip.sceneId,
                    })
                  }
                >
                  {waiting ? "正在" + label + "…" : label}
                </Button>
              );
            })}
            <Button
              variant="outline"
              disabled={busy || clips.length >= 500}
              aria-busy={busy && active?.action === "duplicate"}
              onClick={() =>
                mutation.mutate({
                  action: "duplicate",
                  copyId: crypto.randomUUID(),
                  expectedVersion: version,
                  sceneId: clip.sceneId,
                })
              }
            >
              {mutation.isPending && active?.action === "duplicate"
                ? "正在复制所选片段…"
                : "复制所选片段"}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              aria-busy={busy && active?.action === "remove"}
              onClick={() =>
                mutation.mutate({
                  action: "remove",
                  expectedVersion: version,
                  sceneId: clip.sceneId,
                })
              }
            >
              {busy && active?.action === "remove"
                ? "正在移出所选片段…"
                : "移出所选片段"}
            </Button>
          </div>
        </section>
      )}

      {((settings && settings !== "transitions") || exportOpen) &&
        details.isPending && <p role="status">正在读取后期设置…</p>}
      {((settings && settings !== "transitions") || exportOpen) &&
        details.isError && (
          <p role="alert">
            {details.error.message}{" "}
            <Button variant="outline" onClick={() => void details.refetch()}>
              重新读取
            </Button>
          </p>
        )}
      {settings === "subtitles" && details.data && (
        <SubtitleStyleDialog
          initialValue={values?.subtitleStyle}
          previewImageUrl={clip?.imageUrl ?? undefined}
          aspectRatio={project.aspectRatio}
          onClose={closeSettings}
          onSave={(subtitleStyle) => saveSettings.mutate({ subtitleStyle })}
        />
      )}
      {settings === "watermark" && details.data && (
        <WatermarkDialog
          initialValue={values?.watermark}
          onClose={closeSettings}
          onSave={(watermark) => saveSettings.mutate({ watermark })}
        />
      )}
      {settings === "bgm" && details.data && (
        <BgmDialog
          projectId={projectId}
          initialValue={values?.backgroundMusic}
          initialAutoSegments={values?.autoBgmSegments}
          onClose={closeSettings}
          onSave={(backgroundMusic, autoBgmSegments) =>
            saveSettings.mutate({ backgroundMusic, autoBgmSegments })
          }
        />
      )}
      {settings === "stickers" && details.data && (
        <StickerDialog
          initialStickers={values?.stickers}
          onClose={closeSettings}
          scenes={orderedScenes}
          onSave={(stickers) => saveSettings.mutate({ stickers })}
        />
      )}
      {settings === "transitions" && (
        <TransitionDialog
          initialTransitions={videoEditTransitions(clips)}
          onClose={closeSettings}
          scenes={orderedScenes}
          onSave={(transitions) =>
            mutation.mutate({
              action: "transitions",
              transitions,
              expectedVersion: version,
            })
          }
        />
      )}
      {exportOpen && details.data && (
        <ExportDialog
          isOpen
          exportStatus={exportStatus}
          projectId={projectId}
          videoEditVersion={version}
          videoEditScope={videoEditScope}
          plannedDurationSec={clips.reduce(
            (total, item) => total + videoEditDuration(item),
            0
          )}
          onClose={() => setExportOpen(false)}
          onExport={(options) =>
            void handleExport({
              ...options,
              videoEditVersion: version,
              videoEditScope,
            })
          }
          onRetry={resetExport}
          onRecover={() => void recoverExport()}
          onJumpToScene={(sceneId) => {
            select(sceneId);
            setExportOpen(false);
          }}
          initialSubtitleStyle={values?.subtitleStyle}
          initialWatermark={values?.watermark}
          initialColorGrade={values?.colorGrade}
          initialTitleCards={values?.titleCards}
          initialAiDisclosure={values?.aiDisclosure}
          isSeries={!!details.data.seriesId}
          onPersist={saveSettings.mutate}
          coverSourceCandidates={clips.flatMap((item) =>
            item.imageUrl
              ? [{ url: item.imageUrl, label: "片段 " + item.sourceOrder }]
              : []
          )}
          coverDefaultTitle={project.title}
          coverDefaultSubtitle=""
          coverImageUrl={details.data.coverImageUrl}
        />
      )}
    </main>
  );
}
