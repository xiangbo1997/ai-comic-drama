"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  videoEditSceneState,
  videoEditSegmentState,
  type VideoEditAction,
  type VideoEditClip,
  type VideoEditSourceState,
  type VideoEditWorkspaceData,
} from "@/lib/video-edit";

export interface BatchAdoption {
  done: number;
  total: number;
  running: boolean;
  failures: Array<{ sceneId: string; order: number; message: string }>;
}

const stateLabel = {
  available: "可加入",
  added: "已加入",
  covered: "已包含在其他片段",
  outdated: "有新版本",
} as const;

function StateActions({
  value,
  label,
  busy,
  waiting,
  onAdopt,
  onReplace,
  onLocate,
}: {
  value: VideoEditSourceState;
  label: string;
  busy: boolean;
  waiting: boolean;
  onAdopt: () => void;
  onReplace?: () => void;
  onLocate: (clipId: string) => void;
}) {
  if (value.state === "unavailable")
    return (
      <span className="text-muted-foreground text-sm">{value.reason}</span>
    );
  if (value.state === "available")
    return (
      <Button
        size="sm"
        disabled={busy}
        aria-busy={waiting}
        aria-label={`把${label}加入视频编辑`}
        onClick={onAdopt}
      >
        {waiting ? "正在加入…" : "加入视频编辑"}
      </Button>
    );
  return (
    <>
      <span className="text-muted-foreground text-sm">
        {stateLabel[value.state]}
      </span>
      <Button
        size="sm"
        variant="outline"
        aria-label={`定位${label}所在片段`}
        onClick={() => onLocate(value.clipId)}
      >
        定位片段
      </Button>
      {value.state === "outdated" && onReplace && (
        <Button
          size="sm"
          disabled={busy}
          aria-busy={waiting}
          aria-label={`把${label}替换为新版本`}
          onClick={onReplace}
        >
          {waiting ? "正在替换…" : "替换为新版本"}
        </Button>
      )}
    </>
  );
}

export function MaterialPanel({
  projectId,
  data,
  clips,
  version,
  busy,
  active,
  batch,
  onAction,
  onAdoptAll,
  onLocate,
}: {
  projectId: string;
  data: VideoEditWorkspaceData;
  clips: VideoEditClip[];
  version: number;
  busy: boolean;
  active?: VideoEditAction;
  batch?: BatchAdoption;
  onAction: (action: VideoEditAction) => void;
  onAdoptAll: (sceneIds: string[]) => void;
  onLocate: (clipId: string) => void;
}) {
  const { scenes, segments = [] } = data;
  if (!scenes.length && !segments.length) return null;
  const states = scenes.map((scene) => ({
    scene,
    value: videoEditSceneState(scene, clips),
  }));
  const ready = states.filter(({ value }) => value.state === "available");
  const outdated = states.filter(({ value }) => value.state === "outdated");
  const waitingFor = (id: string) =>
    busy &&
    ((active?.action === "adopt" && active.sceneId === id) ||
      (active?.action === "replace" && active.sceneId === id) ||
      (active?.action === "adopt-segment" && active.taskId === id));

  return (
    <section
      className="bg-card min-w-0 space-y-4 rounded-xl border p-4"
      aria-label="项目素材"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">项目素材</h2>
          <p className="text-muted-foreground text-sm">
            {scenes.length} 个镜头，{ready.length} 个可加入
            {outdated.length > 0 && `，${outdated.length} 个有新版本`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/editor/${encodeURIComponent(projectId)}`}>
              打开视频画板
            </Link>
          </Button>
          <Button
            size="sm"
            disabled={!ready.length || busy}
            aria-busy={Boolean(batch?.running)}
            onClick={() => onAdoptAll(ready.map(({ scene }) => scene.id))}
          >
            {batch?.running
              ? `正在加入 ${Math.min(batch.done + 1, batch.total)}/${batch.total}…`
              : ready.length
                ? `加入全部已完成镜头（${ready.length}）`
                : "没有可加入的镜头"}
          </Button>
        </div>
      </div>
      {batch && !batch.running && batch.failures.length > 0 && (
        <div
          role="alert"
          className="border-destructive/40 space-y-2 rounded-lg border p-3 text-sm"
        >
          <p>
            已加入 {batch.total - batch.failures.length} 个，
            {batch.failures.length} 个没有加入：
          </p>
          <ul>
            {batch.failures.map(({ sceneId, order, message }) => (
              <li key={sceneId}>
                镜头 {order} · {message}
              </li>
            ))}
          </ul>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              onAdoptAll(batch.failures.map(({ sceneId }) => sceneId))
            }
          >
            重试没有加入的镜头
          </Button>
        </div>
      )}
      <ul className="max-h-80 divide-y overflow-y-auto">
        {states.map(({ scene, value }) => (
          <li
            key={scene.id}
            className="flex flex-wrap items-center justify-between gap-2 py-2"
          >
            <p className="min-w-0 flex-1 basis-40 truncate text-sm">
              镜头 {scene.order} · {scene.description || "没有描述"}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <StateActions
                value={value}
                label={`镜头 ${scene.order}`}
                busy={busy}
                waiting={waitingFor(scene.id)}
                onLocate={onLocate}
                onAdopt={() =>
                  scene.videoUrl &&
                  onAction({
                    action: "adopt",
                    sceneId: scene.id,
                    videoUrl: scene.videoUrl,
                  })
                }
                onReplace={() =>
                  scene.videoUrl &&
                  onAction({
                    action: "replace",
                    sceneId: scene.id,
                    videoUrl: scene.videoUrl,
                    expectedVersion: version,
                  })
                }
              />
            </div>
          </li>
        ))}
        {segments.map((segment) => {
          const label = `多镜片段 ${segment.orders[0]}–${segment.orders.at(-1)}`;
          return (
            <li
              key={segment.taskId}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <p className="min-w-0 flex-1 basis-40 truncate text-sm">
                {label} · 共 {segment.sceneIds.length} 镜
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <StateActions
                  value={videoEditSegmentState(segment, clips)}
                  label={label}
                  busy={busy}
                  waiting={waitingFor(segment.taskId)}
                  onLocate={onLocate}
                  onAdopt={() =>
                    onAction({
                      action: "adopt-segment",
                      taskId: segment.taskId,
                    })
                  }
                />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-muted-foreground text-xs">
        重新生成镜头不会改动时间线，需要时点“替换为新版本”。视频画板的结果请在画板里审核后采用。
      </p>
    </section>
  );
}
