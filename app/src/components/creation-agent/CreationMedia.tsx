"use client";

import { useState } from "react";
import { ArrowRight, Film, ImageIcon } from "lucide-react";
import { AssistantExecutionPanel } from "@/components/project-assistant/AssistantExecutionPanel";
import { videoGenerationHref } from "@/lib/video-workspaces";

export type CreationMediaEpisode = {
  projectId: string;
  title: string;
  sceneCount: number;
  assetCount: number;
};

export function CreationMedia({
  episodes,
  llmConfigId,
  screenplayId,
  storyboardId,
}: {
  episodes: CreationMediaEpisode[];
  llmConfigId?: string;
  screenplayId?: string;
  storyboardId?: string;
}) {
  const [selectedProjectId, setSelectedProjectId] = useState(
    episodes[0]?.projectId ?? ""
  );
  const selectedId = episodes.some(
    (episode) => episode.projectId === selectedProjectId
  )
    ? selectedProjectId
    : (episodes[0]?.projectId ?? "");
  const selected = episodes.find((episode) => episode.projectId === selectedId);

  return (
    <section
      aria-label="Agent 媒体制作"
      className="border-border bg-card space-y-4 rounded-xl border p-4"
    >
      <div className="space-y-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Film size={18} aria-hidden />
          Agent 媒体制作
        </h2>
        <p className="text-muted-foreground text-sm">
          剧本、分镜和资产已经自动保存。选择一集后确认图片与视频制作计划，后台会继续执行。
        </p>
      </div>

      {episodes.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border p-3 text-sm">
          暂无可制作的分镜。先完成剧本和分镜，再进入媒体制作。
        </p>
      ) : (
        <>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">选择制作集</span>
            <select
              aria-label="选择制作集"
              value={selectedId}
              onChange={(event) => setSelectedProjectId(event.target.value)}
              className="border-border bg-background min-h-10 w-full rounded-lg border p-2"
            >
              {episodes.map((episode) => (
                <option key={episode.projectId} value={episode.projectId}>
                  {episode.title} · {episode.sceneCount} 镜 ·{" "}
                  {episode.assetCount} 项资产
                </option>
              ))}
            </select>
          </label>

          {selected && (
            <div className="bg-background border-border grid gap-2 rounded-lg border p-3 text-sm sm:grid-cols-3">
              <p className="flex items-center gap-2">
                <Film size={15} aria-hidden />
                {selected.sceneCount} 个分镜
              </p>
              <p className="flex items-center gap-2">
                <ImageIcon size={15} aria-hidden />
                {selected.assetCount} 项资产
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <a
                  href={videoGenerationHref(selected.projectId)}
                  className="text-primary inline-flex items-center gap-1 hover:underline"
                >
                  查看现有媒体
                  <ArrowRight size={15} aria-hidden />
                </a>
                <a
                  href={`/assets/project/${encodeURIComponent(selected.projectId)}`}
                  className="text-primary inline-flex items-center gap-1 hover:underline"
                >
                  查看资产
                </a>
              </div>
            </div>
          )}

          {selected && (
            <div className="border-border overflow-hidden rounded-lg border">
              <AssistantExecutionPanel
                target={{ projectId: selected.projectId }}
                title={selected.title}
                llmConfigId={llmConfigId}
              />
            </div>
          )}

          <div className="text-muted-foreground flex flex-wrap gap-3 text-xs">
            {screenplayId && (
              <a
                className="text-primary hover:underline"
                href={`/screenplays/${encodeURIComponent(screenplayId)}`}
              >
                打开剧本工作区
              </a>
            )}
            {storyboardId && <span>分镜版本：{storyboardId}</span>}
          </div>
        </>
      )}
    </section>
  );
}
