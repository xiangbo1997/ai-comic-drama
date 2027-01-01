"use client";

import { Loader2, Clapperboard, Trash2 } from "lucide-react";
import Link from "next/link";
import type { ProjectListItem, SeriesSummary } from "@/types";
import { ProjectCard } from "./ProjectCard";

export interface SeriesSectionProps {
  series: SeriesSummary;
  episodes: ProjectListItem[];
  deletingId: string | null;
  dissolving: boolean;
  onDeleteProject: (e: React.MouseEvent, project: ProjectListItem) => void;
  onDissolve: (series: SeriesSummary) => void;
}

export function SeriesSection({
  series,
  episodes,
  deletingId,
  dissolving,
  onDeleteProject,
  onDissolve,
}: SeriesSectionProps) {
  // 集数升序展示（无编号的老数据排最后）
  const sorted = [...episodes].sort(
    (a, b) => (a.episodeNumber ?? Infinity) - (b.episodeNumber ?? Infinity)
  );
  const workspace = sorted.find(
    (episode) => episode.writingWorkspaceId
  )?.writingWorkspaceId;
  return (
    <section className="mb-10">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Clapperboard size={18} className="text-primary" />
          <h2 className="text-foreground text-lg font-semibold">
            {series.title}
          </h2>
          <span className="text-muted-foreground text-sm">
            {series.genre ? `${series.genre} · ` : ""}共 {episodes.length} 集
          </span>
          {workspace && (
            <Link
              className="hover:bg-secondary inline-flex min-h-10 items-center rounded-lg border px-3 text-sm"
              href={`/screenplays/${encodeURIComponent(workspace)}/series`}
              prefetch={false}
            >
              全剧成片
            </Link>
          )}
        </div>
        <button
          onClick={() => onDissolve(series)}
          disabled={dissolving}
          className="text-muted-foreground hover:text-destructive flex items-center gap-1 rounded-lg px-2 py-1 text-xs transition"
          title="解散系列（各集变为独立项目，内容不删除）"
        >
          {dissolving ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <Trash2 size={14} />
          )}
          解散系列
        </button>
      </div>

      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {sorted.map((project) => (
          <ProjectCard
            key={project.id}
            project={project}
            deleting={deletingId === project.id}
            onDelete={onDeleteProject}
          />
        ))}
      </div>
    </section>
  );
}
