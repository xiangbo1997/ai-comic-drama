"use client";

import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import {
  videoEditSceneState,
  videoEditSegmentState,
  type VideoEditAction,
  type VideoEditSourceState,
  type VideoEditTimelineData,
  type VideoEditWorkspaceData,
} from "@/lib/video-edit";

/** 按镜头拍的作品：看每个镜头放进来没有，挑着放，或者换成新拍的。 */
export function ClipMaterials({
  data: { scenes, segments = [], timeline },
  busy,
  onFill,
  onAction,
  onLocate,
}: {
  data: VideoEditWorkspaceData;
  busy: boolean;
  onFill: () => void;
  onAction: (make: (now: VideoEditTimelineData) => VideoEditAction) => void;
  onLocate: (clipId: string) => void;
}) {
  const rows: {
    id: string;
    label: string;
    about: string;
    value: VideoEditSourceState;
    adopt: () => VideoEditAction;
    replace?: (now: VideoEditTimelineData) => VideoEditAction;
  }[] = [
    ...scenes.map((scene) => ({
      id: scene.id,
      label: `镜头 ${scene.order}`,
      about: scene.description,
      value: videoEditSceneState(scene, timeline.clips),
      adopt: () => ({
        action: "adopt" as const,
        sceneId: scene.id,
        videoUrl: scene.videoUrl!,
      }),
      replace: ({ version }: VideoEditTimelineData) => ({
        action: "replace" as const,
        sceneId: scene.id,
        videoUrl: scene.videoUrl!,
        expectedVersion: version,
      }),
    })),
    ...segments.map((segment) => ({
      id: segment.taskId,
      label: `镜头 ${segment.orders[0]} 到 ${segment.orders.at(-1)} 连拍`,
      about: "",
      value: videoEditSegmentState(segment, timeline.clips),
      adopt: () => ({
        action: "adopt-segment" as const,
        taskId: segment.taskId,
      }),
    })),
  ];
  return (
    <div className="space-y-3 text-sm">
      {rows.some(({ value }) => value.state === "available") && (
        <button
          type="button"
          className={`${button} min-h-11`}
          disabled={busy}
          onClick={onFill}
        >
          拍好的都放进来
        </button>
      )}
      <ul className="divide-border max-h-80 divide-y overflow-y-auto">
        {rows.map(({ id, label, about, value, adopt, replace }) => (
          <li key={id} className="flex flex-wrap items-center gap-2 py-2">
            <p className="min-w-0 flex-1 basis-40 truncate">
              {label}
              {about && `，${about}`}
            </p>
            {value.state === "unavailable" ? (
              <span className="text-muted-foreground">{value.reason}</span>
            ) : value.state === "available" ? (
              <button
                type="button"
                aria-label={`把${label}放进来`}
                className={`${button} min-h-10`}
                disabled={busy}
                onClick={() => onAction(adopt)}
              >
                放进来
              </button>
            ) : (
              <>
                <button
                  type="button"
                  aria-label={`看${label}在哪一段`}
                  className={`${button} min-h-10`}
                  onClick={() => onLocate(value.clipId)}
                >
                  {value.state === "covered"
                    ? "在别的段里，去看"
                    : "已经放了，去看"}
                </button>
                {value.state === "outdated" && replace && (
                  <button
                    type="button"
                    aria-label={`把${label}换成新拍的`}
                    className={`${button} min-h-10`}
                    disabled={busy}
                    onClick={() => onAction(replace)}
                  >
                    换成新拍的
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
