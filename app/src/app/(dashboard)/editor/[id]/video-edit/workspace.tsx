"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  videoEditDuration,
  videoEditTransitions,
  type VideoEditAction,
  type VideoEditClip,
  type VideoEditTimelineData,
  type VideoEditWorkspaceData,
} from "@/lib/video-edit";
import type { ProjectDetail } from "@/types";
import { videoEditExportCoverage } from "@/lib/video-edit";
import { useExport } from "../hooks/use-export";
import { ExportDialog } from "../components/ExportDialog";
import { BgmDialog } from "../components/BgmDialog";
import { SubtitleStyleDialog } from "../components/SubtitleStyleDialog";
import { WatermarkDialog } from "../components/WatermarkDialog";
import { StickerDialog } from "../components/StickerDialog";
import { TransitionDialog } from "../components/TransitionDialog";

const card = "min-w-0 space-y-4 rounded-xl border bg-card p-4";
const input = "block w-full rounded-md border bg-background px-3 py-2";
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
  if (!response.ok || !data) throw new Error(data?.error || fallback);
  return data as T;
}

function ClipForm({
  clip,
  saving,
  busy,
  onSave,
}: {
  clip: VideoEditClip;
  saving: boolean;
  busy: boolean;
  onSave: (
    patch: Pick<
      VideoEditClip,
      "startMs" | "endMs" | "speed" | "filter" | "speechStartMs"
    >
  ) => void;
}) {
  const [start, setStart] = useState(String(clip.startMs / 1000));
  const [end, setEnd] = useState(String(clip.endMs / 1000));
  const [speed, setSpeed] = useState(String(clip.speed));
  const [filter, setFilter] = useState<string>(clip.filter ?? "");
  const [speechStart, setSpeechStart] = useState(
    String((clip.speechStartMs ?? 0) / 1_000)
  );
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSave({
      startMs: Math.round(Number(start) * 1000),
      endMs: Math.round(Number(end) * 1000),
      speed: Number(speed),
      filter: filters.find(([name]) => name === filter)?.[0] ?? null,
      ...(clip.audioUrl && {
        speechStartMs: Math.round(Number(speechStart) * 1_000),
      }),
    });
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
      <Button type="submit" disabled={busy} aria-busy={saving}>
        {saving ? "正在保存片段设置…" : "保存片段设置"}
      </Button>
    </form>
  );
}

export function VideoEditWorkspace({
  projectId,
  initialSceneId,
}: {
  projectId: string;
  initialSceneId?: string;
}) {
  const id = encodeURIComponent(projectId);
  const projectEndpoint = "/api/projects/" + id;
  const endpoint = projectEndpoint + "/video-edit";
  const storyboardHref = "/storyboards?project=" + id;
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState(initialSceneId);
  const [settings, setSettings] = useState<Settings>();
  const [exportOpen, setExportOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [previewRun, setPreviewRun] = useState(0);
  const sequence = useRef(false);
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
    refetchInterval: ({ state }) =>
      state.data?.scenes.some((scene) => scene.videoStatus === "PROCESSING")
        ? 3000
        : false,
  });
  const details = useQuery({
    queryKey: ["video-edit-settings", projectId],
    queryFn: async () =>
      readResponse<ProjectDetail>(
        await fetch(projectEndpoint),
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
      queryClient.setQueryData<ProjectDetail>(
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
      setFeedback(
        action.action === "adopt" ? "分镜已加入时间线" : "时间线已保存"
      );
    },
  });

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
    scenes,
    timeline: { clips, version },
  } = workspace.data;
  const clip = clips.find((item) => item.sceneId === selected) ?? clips[0];
  const clipIndex = clips.findIndex((item) => item.sceneId === clip?.sceneId);
  const byId = new Map(clips.map((item) => [item.sceneId, item]));
  const busy = mutation.isPending;
  const active = mutation.variables;
  const values = details.data?.generationParams;
  const orderedScenes = clips.map((item, index) => ({
    id: item.sceneId,
    order: index + 1,
    description:
      scenes.find((scene) => scene.id === item.sceneId)?.description ?? "",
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

  const coverage = videoEditExportCoverage(scenes, clips);
  const videoEditScope = coverage.missing.length ? "preview" : "full";

  return (
    <main className="mx-auto w-full max-w-screen-2xl space-y-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-muted-foreground text-sm">{project.title}</p>
          <h1 className="text-2xl font-semibold">视频编辑</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="text-primary text-sm underline underline-offset-4"
            href={storyboardHref}
          >
            返回分镜画布
          </Link>
          <Button
            disabled={!clips.length || busy || saveSettings.isPending}
            onClick={() => setExportOpen(true)}
          >
            {exportStatus.isExporting
              ? "查看导出进度"
              : videoEditScope === "preview"
                ? "导出部分预览"
                : "导出时间线"}
          </Button>
        </div>
      </header>
      <p className="text-muted-foreground text-sm">
        已加入 {coverage.adopted}/{coverage.planned} 镜
        {coverage.missing.length > 0 &&
          ` · 待加入 ${coverage.missing.join("、")}`}
      </p>
      {feedback && (
        <p role="status" className="text-sm">
          {feedback}
        </p>
      )}
      {mutation.isError && (
        <div
          role="alert"
          className="border-destructive/40 flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
        >
          {mutation.error.message}
          <Button
            variant="outline"
            disabled={workspace.isFetching}
            onClick={() => void workspace.refetch()}
          >
            {workspace.isFetching ? "正在重新读取时间线…" : "重新读取时间线"}
          </Button>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className={card} aria-label="时间线预览">
          {clip ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-medium">
                  预览 ·{" "}
                  {clip.sceneId.startsWith("segment:")
                    ? `制作段（${clip.sourceSceneIds?.length ?? 1} 镜）`
                    : `分镜 ${clip.sourceOrder}`}
                </h2>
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
                aria-label={"分镜 " + clip.sourceOrder + " 视频"}
                controls
                playsInline
                preload="metadata"
                onError={() =>
                  setFeedback(
                    "这段视频暂时无法播放，请重新读取或选择另一个片段。"
                  )
                }
                onLoadedMetadata={(event) => {
                  const video = event.currentTarget;
                  video.currentTime = clip.startMs / 1000;
                  video.playbackRate = clip.speed;
                  if (sequence.current)
                    void video.play().catch(() => {
                      sequence.current = false;
                      setFeedback(
                        "浏览器暂停了连续预览，请点击播放器继续播放当前片段。"
                      );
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
            </>
          ) : (
            <>
              <h2 className="font-medium">时间线还没有片段</h2>
              <p className="text-muted-foreground text-sm">
                从下方选择已生成的分镜视频，加入后即可裁剪和排序。
              </p>
              <Link
                className="text-primary text-sm underline underline-offset-4"
                href={storyboardHref}
              >
                前往分镜画布
              </Link>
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
              ].join(":")}
              clip={clip}
              busy={busy}
              saving={
                busy &&
                active?.action === "edit" &&
                active.sceneId === clip.sceneId
              }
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
                  {item.sceneId.startsWith("segment:")
                    ? `制作段（${item.sourceSceneIds?.length ?? 1} 镜）`
                    : `分镜 ${item.sourceOrder}`}{" "}
                  · {videoEditDuration(item).toFixed(2)} 秒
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

      <section className={card} aria-label="分镜视频素材">
        <h2 className="font-medium">分镜视频素材</h2>
        {!scenes.length && (
          <p className="text-muted-foreground text-sm">项目暂无分镜。</p>
        )}
        <ul className="divide-y">
          {scenes.map((scene) => {
            const pinned = byId.get(scene.id);
            const url =
              scene.videoStatus === "COMPLETED" ? scene.videoUrl : null;
            const waiting =
              busy &&
              (active?.action === "adopt" || active?.action === "replace") &&
              active.sceneId === scene.id;
            const label = pinned ? "替换为新视频" : "加入时间线";
            const status = {
              PENDING: "待生成",
              PROCESSING: "正在生成视频…",
              FAILED: "生成失败",
              COMPLETED: "视频待核对",
            }[scene.videoStatus];
            return (
              <li
                key={scene.id}
                className="flex flex-wrap items-center justify-between gap-2 py-3"
              >
                <div className="max-w-full min-w-0">
                  <p className="font-medium">分镜 {scene.order}</p>
                  <p className="text-muted-foreground truncate text-sm">
                    {scene.description}
                  </p>
                </div>
                {url && pinned?.videoUrl !== url ? (
                  <Button
                    variant="outline"
                    disabled={busy}
                    aria-busy={waiting}
                    onClick={() =>
                      mutation.mutate(
                        pinned
                          ? {
                              action: "replace",
                              sceneId: scene.id,
                              videoUrl: url,
                              expectedVersion: version,
                            }
                          : {
                              action: "adopt",
                              sceneId: scene.id,
                              videoUrl: url,
                            }
                      )
                    }
                  >
                    {waiting ? "正在" + label + "…" : label}
                  </Button>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    {pinned ? "已加入时间线" : status}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </section>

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
              ? [{ url: item.imageUrl, label: "分镜 " + item.sourceOrder }]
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
