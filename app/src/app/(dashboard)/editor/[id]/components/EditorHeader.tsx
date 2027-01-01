"use client";

import Link from "next/link";
import {
  ArrowLeft,
  Play,
  Download,
  Settings,
  Clock,
  Music,
  Sparkles,
  Type,
  Stamp,
  Sticker,
  ArrowLeftRight,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { UserMenu } from "@/components/user-menu";
import { CreditsDisplay } from "@/components/credits-display";
import { ProjectAssistantButton } from "@/components/project-assistant/ProjectAssistantButton";
import type { ProjectSeriesInfo } from "@/types";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";

interface EditorHeaderProps {
  title: string;
  editingTitle: boolean;
  showTimeline: boolean;
  showSettings: boolean;
  hasScenes: boolean;
  /** 与导出端一致：至少一个分镜有图片或视频即可导出。 */
  canExport: boolean;
  /** 当前项目 ID（系列内定位当前集，算上/下一集） */
  projectId: string;
  /** 集数（系列内的集才有） */
  episodeNumber?: number | null;
  /** 系列上下文；独立项目为 null，不渲染系列导航 */
  series?: ProjectSeriesInfo | null;
  onTitleChange: (title: string) => void;
  onTitleSave: (title: string) => void;
  onEditTitle: () => void;
  onToggleTimeline: () => void;
  onToggleSettings: () => void;
  onMusic: () => void;
  onPreview: () => void;
  onExport: () => void;
  // 成片装饰入口（此前唯一入口在时间轴，关掉时间轴即消失；聚合到 Header
  // 下拉，与时间轴解耦，让能力可发现、可召回，a5 审计 P0-1）
  onSubtitle: () => void;
  onWatermark: () => void;
  onAiDisclosure?: () => void;
  onSticker: () => void;
  onTransition: () => void;
  onEffect: () => void;
}

export function EditorHeader({
  title,
  editingTitle,
  showTimeline,
  hasScenes,
  canExport,
  projectId,
  episodeNumber,
  series,
  onTitleChange,
  onTitleSave,
  onEditTitle,
  onToggleTimeline,
  onToggleSettings,
  onMusic,
  onPreview,
  onExport,
  onSubtitle,
  onWatermark,
  onAiDisclosure,
  onSticker,
  onTransition,
  onEffect,
}: EditorHeaderProps) {
  // 系列内上/下一集：按集数升序排定位当前集（无编号老数据排最后）
  const episodes = series
    ? [...series.episodes].sort(
        (a, b) => (a.episodeNumber ?? Infinity) - (b.episodeNumber ?? Infinity)
      )
    : [];
  const currentIndex = episodes.findIndex((e) => e.id === projectId);
  const prevEpisode = currentIndex > 0 ? episodes[currentIndex - 1] : null;
  const nextEpisode =
    currentIndex >= 0 && currentIndex < episodes.length - 1
      ? episodes[currentIndex + 1]
      : null;

  return (
    <header className="border-border flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-2 py-2 sm:px-4 sm:py-3">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1 sm:gap-4">
        <Link
          href="/video-generation"
          className="hover:bg-card rounded-lg p-2"
          aria-label="回到视频页"
        >
          <ArrowLeft size={20} />
        </Link>
        {editingTitle ? (
          <input
            type="text"
            value={title}
            onChange={(e) => onTitleChange(e.target.value)}
            onBlur={() => onTitleSave(title)}
            onKeyDown={(e) => e.key === "Enter" && onTitleSave(title)}
            autoFocus
            className="bg-card focus:ring-primary min-w-0 flex-1 rounded px-2 py-1 text-base font-medium focus:ring-2 focus:outline-none sm:text-lg"
          />
        ) : (
          <div className="flex min-w-0 items-center gap-2">
            <button
              onClick={onEditTitle}
              className="hover:bg-card max-w-[55vw] truncate rounded px-2 py-1 text-base font-medium sm:max-w-sm sm:text-lg"
              title={title}
            >
              {title}
            </button>
            <span className="bg-secondary text-muted-foreground shrink-0 rounded px-2 py-0.5 text-xs">
              编辑中
            </span>
          </div>
        )}

        {/* 系列导航：徽标 + 上/下一集跳转（独立项目不渲染） */}
        {series && (
          <div className="border-border flex items-center gap-1 rounded-lg border px-2 py-1">
            <span className="text-muted-foreground max-w-32 truncate text-xs">
              {series.title}
              {episodeNumber != null && ` · 第${episodeNumber}集`}
            </span>
            {prevEpisode ? (
              <Link
                href={`/editor/${prevEpisode.id}`}
                className="hover:bg-card rounded p-1"
                title={`上一集：${prevEpisode.title}`}
                aria-label={`上一集：${prevEpisode.title}`}
              >
                <ChevronLeft size={14} />
              </Link>
            ) : (
              <span className="text-muted-foreground/30 p-1">
                <ChevronLeft size={14} />
              </span>
            )}
            {nextEpisode ? (
              <Link
                href={`/editor/${nextEpisode.id}`}
                className="hover:bg-card rounded p-1"
                title={`下一集：${nextEpisode.title}`}
                aria-label={`下一集：${nextEpisode.title}`}
              >
                <ChevronRight size={14} />
              </Link>
            ) : (
              <span className="text-muted-foreground/30 p-1">
                <ChevronRight size={14} />
              </span>
            )}
          </div>
        )}
      </div>
      <div className="flex w-full shrink-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap sm:gap-2 md:w-auto">
        <ProjectAssistantButton projectId={projectId} title={title} />
        <div className="hidden sm:block">
          <CreditsDisplay />
        </div>
        <button
          onClick={onToggleTimeline}
          className={`rounded-lg p-2 transition ${showTimeline ? "bg-primary hover:bg-primary/90" : "hover:bg-card"}`}
          title="时间轴"
          aria-label="切换时间轴"
          aria-pressed={showTimeline}
        >
          <Clock size={20} />
        </button>
        {/* 成片装饰工具组：字幕/水印/贴图/转场/滤镜/配乐六项统一入口，
            与时间轴解耦——关掉时间轴不再丢失这些功能（a5 P0-1）。时间轴内
            原有入口保留作可视化上下文触发，但不再是唯一入口。 */}
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={!hasScenes}
            className="hover:bg-card flex items-center gap-1.5 rounded-lg px-3 py-2 transition disabled:cursor-not-allowed disabled:opacity-50"
            title="成片装饰（字幕/水印/贴图/转场/滤镜/配乐）"
            aria-label="成片装饰"
          >
            <Sparkles size={18} />
            <span className="hidden text-sm sm:inline">装饰</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuLabel>成片装饰</DropdownMenuLabel>
            {onAiDisclosure && (
              <DropdownMenuItem onClick={onAiDisclosure}>
                <Sparkles size={15} />
                AI 标识
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onSubtitle}>
              <Type size={15} />
              字幕样式
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onWatermark}>
              <Stamp size={15} />
              品牌水印
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onSticker}>
              <Sticker size={15} />
              贴图
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onTransition}>
              <ArrowLeftRight size={15} />
              转场
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onEffect}>
              <SlidersHorizontal size={15} />
              滤镜 / 变速
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onMusic}>
              <Music size={15} />
              配乐 / 背景音乐
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          onClick={onToggleSettings}
          className="hover:bg-card rounded-lg p-2"
          title="设置"
          aria-label="设置"
        >
          <Settings size={20} />
        </button>
        <button
          onClick={onPreview}
          className="border-agent text-agent hover:bg-agent/10 flex items-center gap-2 rounded-lg border px-3 py-2 transition disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
          disabled={!hasScenes}
        >
          <Play size={18} />
          预览
        </button>
        <button
          onClick={onExport}
          disabled={!hasScenes || !canExport}
          title={
            !hasScenes
              ? "请先拆解分镜"
              : !canExport
                ? "至少为一个分镜生成图片或视频后才能导出"
                : "导出成片"
          }
          className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-secondary flex items-center gap-2 rounded-lg px-3 py-2 disabled:cursor-not-allowed"
        >
          <Download size={18} />
          导出
        </button>
        <UserMenu />
      </div>
    </header>
  );
}
