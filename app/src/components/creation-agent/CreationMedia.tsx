"use client";

import { useState } from "react";
import { ArrowRight, Film, ImageIcon } from "lucide-react";
import { AssistantExecutionPanel } from "@/components/project-assistant/AssistantExecutionPanel";

export type CreationMediaEpisode = {
  projectId: string;
  title: string;
  sceneCount: number;
  assetCount: number;
};

export function CreationMedia({
  episodes,
  llmConfigId,
}: {
  episodes: CreationMediaEpisode[];
  llmConfigId?: string;
}) {
  const [selectedProjectId, setSelectedProjectId] = useState(
    episodes[0]?.projectId ?? ""
  );
  const selected = episodes.find(
    (episode) => episode.projectId === selectedProjectId
  );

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
          选择已完成分镜的一集，先查看图片、参考资产和视频的费用计划，再确认后台自动执行。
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
              value={selectedProjectId}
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
              <a
                href={`/editor/${encodeURIComponent(selected.projectId)}?legacy=1`}
                className="text-primary inline-flex items-center gap-1 hover:underline"
              >
                查看现有媒体
                <ArrowRight size={15} aria-hidden />
              </a>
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
        </>
      )}
    </section>
  );
}
