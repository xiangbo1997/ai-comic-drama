"use client";

import { useState, useRef, useEffect, useCallback, useMemo, memo } from "react";
import {
  Loader2,
  RotateCw,
  Users,
  Wand2,
  List,
  LayoutGrid,
  Grid3x3,
  Film,
  Link2,
  MapPin,
  Stethoscope,
  Sparkles,
  ChevronDown,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { getMediaBatchState } from "@/lib/editor-readiness";
import type { BatchProgress } from "../hooks/use-generation-actions";
import type { Scene, ProjectDetail } from "@/types";
import type { UseMutationResult } from "@tanstack/react-query";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
  rectSortingStrategy,
} from "@dnd-kit/sortable";
import { SceneCard, type ChainState } from "./SceneCard";
import { SceneVideoDialog } from "./SceneVideoDialog";
import { SuggestLinksDialog } from "./SuggestLinksDialog";
import { LocationsDialog } from "./LocationsDialog";
import { ContinuityCheckDialog } from "./ContinuityCheckDialog";
import { BatchActionsBar } from "./BatchActionsBar";
import { ProjectAssistantButton } from "@/components/project-assistant/ProjectAssistantButton";

/** 单个媒体类型（图/视/音）的配置控制三元组 */
export interface MediaConfigControl {
  /** 当前选中的 AI 配置 ID */
  selected?: string;
  /** 切换配置 */
  onChange: (id: string | undefined) => void;
  /** 打开多配置批量生成对话框 */
  onOpenMultiSelect: () => void;
}

/** 图/视/音三类媒体配置控制集合（收口原先分散的 9 个 props） */
export interface MediaConfigControls {
  image: MediaConfigControl;
  video: MediaConfigControl;
  audio: MediaConfigControl;
}

interface SceneListProps {
  project: ProjectDetail;
  selectedSceneId: string | null;
  onSceneSelect: (id: string) => void;
  onManageCharacters: () => void;
  generateImageMutation: UseMutationResult<
    unknown,
    Error,
    { sceneId: string; scene: Scene; imageConfigId?: string }
  >;
  generateVideoMutation: UseMutationResult<
    unknown,
    Error,
    { sceneId: string; scene: Scene; videoConfigId?: string }
  >;
  generateAudioMutation: UseMutationResult<
    unknown,
    Error,
    { sceneId: string; scene: Scene; ttsConfigId?: string }
  >;
  batchGenerateImagesMutation?: UseMutationResult<
    unknown,
    Error,
    { scenes: Scene[]; imageConfigId?: string }
  >;
  batchGenerateVideosMutation?: UseMutationResult<
    unknown,
    Error,
    { scenes: Scene[]; videoConfigId?: string }
  >;
  batchGenerateAudiosMutation?: UseMutationResult<
    unknown,
    Error,
    { scenes: Scene[]; ttsConfigId?: string }
  >;
  /** 当前批量进度（无批量运行时为 null） */
  batchProgress?: BatchProgress | null;
  /** 停止批量的后续排队（已发出的请求会继续完成） */
  onCancelBatch?: () => void;
  /**
   * 批量出图前的定妆锚关口（包 B · B3）：返回 Promise<false> 表示中止本次批量。
   * 检测到角色缺定妆锚时会弹窗让用户选择「补拍定妆照 / 不补直接出图 / 取消」，
   * 选补则就地生成完再放行。缺省时视为放行。顶部「批量生成」与底部「批量图片」
   * 都走这一个关口（两处语义必须一致，否则底部就成了绕过检查的后门）。
   */
  onBeforeBatchImages?: () => Promise<boolean>;
  updateScene: (sceneId: string, data: Partial<Scene>) => void;
  /** 图/视/音三类媒体配置控制（收口原先 9 个分散 props） */
  mediaConfig: MediaConfigControls;
  queryClient: { invalidateQueries: (opts: { queryKey: string[] }) => void };
  projectId: string;
  /**
   * 按建议重生成（AI 场记体检用，计划 §5 · 2.3）：走编辑器同一 iterate+note
   * 迭代生成 mutation。上层在 page.tsx 用 generateImageMutation.mutateAsync({iterate:true,note})
   * 实现，回传 Promise 供体检弹窗逐行展示成功/失败终态。
   * 第 4 参为前镜当前图（一致性锚），provider 支持多参考图时注入。
   */
  onIterateScene: (
    sceneId: string,
    scene: Scene,
    note: string,
    anchorImageUrl?: string
  ) => Promise<unknown>;
}

function SceneListImpl({
  project,
  selectedSceneId,
  onSceneSelect,
  onManageCharacters,
  generateImageMutation,
  generateVideoMutation,
  generateAudioMutation,
  batchGenerateImagesMutation,
  batchGenerateVideosMutation,
  batchGenerateAudiosMutation,
  batchProgress,
  onCancelBatch,
  onBeforeBatchImages,
  updateScene,
  mediaConfig,
  queryClient,
  projectId,
  onIterateScene,
}: SceneListProps) {
  const toast = useToast();
  // 任一批量在跑时禁用全部批量入口：串行批量互斥，避免图/视/音批量叠加
  const anyBatchPending = Boolean(
    batchGenerateImagesMutation?.isPending ||
    batchGenerateVideosMutation?.isPending ||
    batchGenerateAudiosMutation?.isPending
  );
  const missingImages = getMediaBatchState(project.scenes, "image").targets;
  const [expandedScenes, setExpandedScenes] = useState<Set<string>>(new Set());
  // 视图密度：列表 / 2 列网格 / 3 列网格
  const [viewMode, setViewMode] = useState<"list" | "grid2" | "grid3">("list");
  // 当前打开三点菜单的分镜 id
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  // 当前在弹窗查看视频的分镜（null=弹窗关闭）
  const [viewingVideoScene, setViewingVideoScene] = useState<Scene | null>(
    null
  );
  // AI 衔接建议弹窗开合（计划 §5 · 2.1 · 任务 C）
  const [showSuggestLinks, setShowSuggestLinks] = useState(false);
  // 场景地点弹窗开合（计划 §5 · 2.2 · 地点空景板）
  const [showLocations, setShowLocations] = useState(false);
  // AI 场记连贯性体检弹窗开合（计划 §5 · 2.3）
  const [showContinuityCheck, setShowContinuityCheck] = useState(false);
  const [showAutomaticTools, setShowAutomaticTools] = useState(false);

  // 每个分镜的衔接链条状态：开了 videoLinkNext 时，下一镜是否已出图。
  // 已衔接=下一镜有图（生成时 FL 尾帧生效）；衔接待出图=下一镜缺图（会回落普通生成）。
  // 在此计算（能看到 project.scenes 全序），逐张 memo 化传给 SceneCard。
  const chainStateById = useMemo(() => {
    const ordered = [...project.scenes].sort((a, b) => a.order - b.order);
    const map = new Map<string, ChainState>();
    for (let i = 0; i < ordered.length; i++) {
      const scene = ordered[i];
      if (!scene.videoLinkNext) continue;
      const next = ordered[i + 1];
      map.set(scene.id, next?.imageUrl ? "linked" : "pending");
    }
    return map;
  }, [project.scenes]);

  // 选中分镜自动滚动入视（ux-editor P0-2）：从时间轴播放/预览/搜索切换
  // 分镜后，把对应卡片滚到可见区，避免分镜多时用户「丢失当前位置」。
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  useEffect(() => {
    if (!selectedSceneId) return;
    itemRefs.current
      .get(selectedSceneId)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [selectedSceneId]);

  const refreshProject = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["project", projectId] }),
    [queryClient, projectId]
  );

  // 复制分镜
  const handleDuplicateScene = useCallback(
    async (sceneId: string) => {
      setOpenMenuId(null);
      try {
        const res = await fetch(
          `/api/projects/${projectId}/scenes/${sceneId}/duplicate`,
          { method: "POST" }
        );
        if (!res.ok) throw new Error();
        refreshProject();
        toast.success("已复制分镜");
      } catch {
        toast.error("复制分镜失败");
      }
    },
    [projectId, refreshProject, toast]
  );

  // 在指定分镜后插入空白分镜
  const handleInsertScene = useCallback(
    async (afterSceneId: string) => {
      setOpenMenuId(null);
      try {
        const res = await fetch(`/api/projects/${projectId}/scenes/insert`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ afterSceneId }),
        });
        if (!res.ok) throw new Error();
        refreshProject();
        toast.success("已插入新分镜");
      } catch {
        toast.error("插入分镜失败");
      }
    },
    [projectId, refreshProject, toast]
  );

  // 删除分镜（需确认）
  const handleDeleteScene = useCallback(
    async (sceneId: string) => {
      setOpenMenuId(null);
      const ok = await toast.confirm("确定删除这个分镜？此操作不可撤销。");
      if (!ok) return;
      try {
        const res = await fetch(
          `/api/projects/${projectId}/scenes/${sceneId}`,
          { method: "DELETE" }
        );
        if (!res.ok) throw new Error();
        refreshProject();
        toast.success("已删除分镜");
      } catch {
        toast.error("删除分镜失败");
      }
    },
    [projectId, refreshProject, toast]
  );

  const toggleSceneExpand = useCallback((sceneId: string) => {
    setExpandedScenes((prev) => {
      const next = new Set(prev);
      if (next.has(sceneId)) {
        next.delete(sceneId);
      } else {
        next.add(sceneId);
      }
      return next;
    });
  }, []);

  // 供卡片登记 DOM 的稳定回调（内联闭包会每次新引用，击穿卡片 memo）
  const registerItemRef = useCallback((id: string, el: HTMLElement | null) => {
    if (el) itemRefs.current.set(id, el);
    else itemRefs.current.delete(id);
  }, []);

  // 三点菜单开合的稳定回调
  const handleMenuToggle = useCallback((id: string | null) => {
    setOpenMenuId(id);
  }, []);

  // 图/视/音单张生成：mutation.mutate 稳定，仅依赖对应 selected 配置 id
  const handleGenerateImage = useCallback(
    (scene: Scene) => {
      generateImageMutation.mutate({
        sceneId: scene.id,
        scene,
        imageConfigId: mediaConfig.image.selected,
      });
    },
    [generateImageMutation, mediaConfig.image.selected]
  );
  const handleGenerateVideo = useCallback(
    (scene: Scene) => {
      generateVideoMutation.mutate({
        sceneId: scene.id,
        scene,
        videoConfigId: mediaConfig.video.selected,
      });
    },
    [generateVideoMutation, mediaConfig.video.selected]
  );
  const handleGenerateAudio = useCallback(
    (scene: Scene) => {
      generateAudioMutation.mutate({
        sceneId: scene.id,
        scene,
        ttsConfigId: mediaConfig.audio.selected,
      });
    },
    [generateAudioMutation, mediaConfig.audio.selected]
  );
  // 查看该分镜视频（弹窗播放）；稳定引用避免击穿 SceneCard 的 memo
  const handleViewVideo = useCallback((scene: Scene) => {
    setViewingVideoScene(scene);
  }, []);

  // 拖拽传感器：8px 移动阈值，避免点击卡片被误判为拖拽
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  // 拖拽结束 → 计算新顺序 → 调 reorder API → 刷新
  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const ids = project.scenes.map((s) => s.id);
    const oldIndex = ids.indexOf(active.id as string);
    const newIndex = ids.indexOf(over.id as string);
    if (oldIndex === -1 || newIndex === -1) return;

    // 本地计算新顺序（用于发送给服务端）
    const reordered = [...ids];
    const [moved] = reordered.splice(oldIndex, 1);
    reordered.splice(newIndex, 0, moved);

    try {
      const res = await fetch(`/api/projects/${projectId}/scenes/reorder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: reordered }),
      });
      if (!res.ok) throw new Error("排序保存失败");
      queryClient.invalidateQueries({ queryKey: ["project", projectId] });
    } catch {
      toast.error("分镜排序保存失败");
    }
  };

  return (
    <div className="border-border flex min-h-0 min-w-0 flex-1 flex-col border-r">
      <div className="border-border flex items-center justify-between gap-2 border-b p-4">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate font-semibold whitespace-nowrap">
            分镜列表 · {project.scenes.length}
          </h2>
          <button
            onClick={onManageCharacters}
            className="text-muted-foreground hover:bg-secondary hover:text-foreground shrink-0 rounded p-1.5 transition"
            title="管理项目角色"
          >
            <Users size={16} />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {batchGenerateImagesMutation && project.scenes.length > 0 && (
            <button
              onClick={async (e) => {
                e.stopPropagation();
                if (missingImages.length === 0) return;
                // 定妆锚关口（包 B · B3 路径 2/4）：缺锚时先补定妆照再批量出图
                if (onBeforeBatchImages && !(await onBeforeBatchImages()))
                  return;
                batchGenerateImagesMutation.mutate({
                  imageConfigId: mediaConfig.image.selected,
                  scenes: missingImages,
                });
              }}
              disabled={anyBatchPending || missingImages.length === 0}
              className="bg-primary text-primary-foreground hover:bg-primary/90 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs whitespace-nowrap transition disabled:opacity-50"
              title="仅补缺失图片，保留已生成内容；已有图片请在对应分镜重新生成"
            >
              {batchGenerateImagesMutation.isPending ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Wand2 size={12} />
              )}
              补齐图片 {missingImages.length}
            </button>
          )}
          {/* AI 工具下拉：收纳「AI 建议衔接 / 场景地点 / AI 场记」三个次级入口，
              各自的显示条件保持原样，三项条件均不满足时整个下拉不渲染。 */}
          {(() => {
            const canSuggestLinks = project.scenes.length >= 2;
            const canLocations = project.scenes.length >= 1;
            const canContinuityCheck =
              project.scenes.filter((s) => s.imageUrl).length >= 2;
            if (!canSuggestLinks && !canLocations && !canContinuityCheck)
              return null;
            return (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    disabled={anyBatchPending}
                    className="bg-secondary hover:bg-secondary/80 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs whitespace-nowrap transition disabled:opacity-50"
                    title="AI 一致性工具"
                  >
                    <Sparkles size={12} />
                    AI 工具
                    <ChevronDown size={12} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuItem
                    className="flex-col items-start gap-0.5"
                    onSelect={() => setShowAutomaticTools(true)}
                  >
                    <span className="font-medium">自动制作 / 一致性检查</span>
                    <span className="text-muted-foreground text-xs">
                      先看计划，确认后自动准备地点、检查及衔接
                    </span>
                  </DropdownMenuItem>
                  {/* AI 建议衔接（计划 §5 · 2.1）：LLM 判断相邻镜是否同场景+动作连续 */}
                  {canSuggestLinks && (
                    <DropdownMenuItem
                      onSelect={() => setShowSuggestLinks(true)}
                      className="flex-col items-start gap-0.5"
                    >
                      <div className="flex items-center gap-2">
                        <Link2 size={14} />
                        <span>AI 建议衔接</span>
                      </div>
                      <span className="text-muted-foreground pl-6 text-xs">
                        判断相邻镜是否适合尾帧衔接
                      </span>
                    </DropdownMenuItem>
                  )}
                  {/* 场景地点（计划 §5 · 2.2）：无人物空景板作背景一致性锚 */}
                  {canLocations && (
                    <DropdownMenuItem
                      onSelect={() => setShowLocations(true)}
                      className="flex-col items-start gap-0.5"
                    >
                      <div className="flex items-center gap-2">
                        <MapPin size={14} />
                        <span>场景地点</span>
                      </div>
                      <span className="text-muted-foreground pl-6 text-xs">
                        空景板锚定背景一致性
                      </span>
                    </DropdownMenuItem>
                  )}
                  {/* AI 场记（计划 §5 · 2.3）：VLM 逐对比对相邻已出图分镜连贯性 */}
                  {canContinuityCheck && (
                    <DropdownMenuItem
                      onSelect={() => setShowContinuityCheck(true)}
                      className="flex-col items-start gap-0.5"
                    >
                      <div className="flex items-center gap-2">
                        <Stethoscope size={14} />
                        <span>AI 场记</span>
                      </div>
                      <span className="text-muted-foreground pl-6 text-xs">
                        逐对体检相邻镜连贯性
                      </span>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            );
          })()}
          {/* 仅补失败镜：workflow 部分成功或批量后有失败时的一键重试入口，
              避免逐张扫红角标手动点（历史遗留候选项）。高优先级入口，不进下拉。 */}
          {batchGenerateImagesMutation &&
            (() => {
              const failedScenes = project.scenes.filter(
                (s) => s.imageStatus === "FAILED"
              );
              if (failedScenes.length === 0) return null;
              return (
                <button
                  onClick={async () => {
                    if (onBeforeBatchImages && !(await onBeforeBatchImages()))
                      return;
                    batchGenerateImagesMutation.mutate({
                      scenes: failedScenes,
                      imageConfigId: mediaConfig.image.selected,
                    });
                  }}
                  disabled={anyBatchPending}
                  className="bg-destructive/20 text-destructive hover:bg-destructive/30 flex shrink-0 items-center gap-1 rounded px-2 py-1 text-xs whitespace-nowrap transition disabled:opacity-50"
                  title="仅重新生成图片失败的分镜"
                >
                  <RotateCw size={12} />
                  重试失败 {failedScenes.length}
                </button>
              );
            })()}
          {/* 视图密度切换：列表 / 2 列 / 3 列 */}
          <div className="bg-secondary flex shrink-0 items-center gap-0.5 rounded p-0.5">
            {(
              [
                ["list", List],
                ["grid2", LayoutGrid],
                ["grid3", Grid3x3],
              ] as const
            ).map(([mode, Icon]) => (
              <button
                key={mode}
                onClick={() => setViewMode(mode)}
                className={`rounded p-1 transition ${
                  viewMode === mode
                    ? "bg-card text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title={
                  mode === "list" ? "列表" : mode === "grid2" ? "2 列" : "3 列"
                }
              >
                <Icon size={14} />
              </button>
            ))}
          </div>
        </div>
      </div>
      <div
        role="region"
        aria-label="分镜列表内容"
        className={`min-h-0 flex-1 overflow-y-auto p-4 ${
          viewMode === "list"
            ? "space-y-3"
            : viewMode === "grid2"
              ? "grid grid-cols-2 gap-3"
              : "grid grid-cols-3 gap-3"
        }`}
      >
        {project.scenes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center">
            <div className="border-border flex flex-col items-center rounded-xl border border-dashed px-8 py-6 text-center">
              <Film size={40} className="text-muted-foreground/40 mb-3" />
              <p className="text-muted-foreground text-sm font-medium">
                暂无分镜
              </p>
              <p className="text-muted-foreground/60 mt-1 text-xs">
                粘贴小说文本并点击「智能拆解分镜」
              </p>
            </div>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={project.scenes.map((s) => s.id)}
              // 网格视图用 rectSortingStrategy（二维落点计算），列表用 vertical。
              // 此前写死 vertical，在 grid2/grid3 下拖拽落点按垂直距离算 → 拖到
              // 右侧卡片却重排到别处，"拖了乱跳"的功能性失效（a5 P0-2）。
              strategy={
                viewMode === "list"
                  ? verticalListSortingStrategy
                  : rectSortingStrategy
              }
            >
              {project.scenes.map((scene, index) => (
                <SceneCard
                  key={scene.id}
                  scene={scene}
                  index={index}
                  isSelected={selectedSceneId === scene.id}
                  isExpanded={expandedScenes.has(scene.id)}
                  isMenuOpen={openMenuId === scene.id}
                  viewMode={viewMode}
                  characters={project.characters}
                  onSelect={onSceneSelect}
                  onToggleExpand={toggleSceneExpand}
                  onMenuToggle={handleMenuToggle}
                  onManageCharacters={onManageCharacters}
                  onDuplicate={handleDuplicateScene}
                  onInsert={handleInsertScene}
                  onDelete={handleDeleteScene}
                  onGenerateImage={handleGenerateImage}
                  onGenerateVideo={handleGenerateVideo}
                  onGenerateAudio={handleGenerateAudio}
                  onViewVideo={handleViewVideo}
                  updateScene={updateScene}
                  registerItemRef={registerItemRef}
                  chainState={chainStateById.get(scene.id)}
                />
              ))}
            </SortableContext>
          </DndContext>
        )}
      </div>

      {/* Batch Actions — 三类批量统一走串行 batch mutation（逐张生成 + 成败
          汇总 + 可停止）。压成单行 split-button，逻辑抽到 BatchActionsBar。

          底部图片批量现在也走 onBeforeBatchImages 定妆锚关口（包 B · B3）：
          原先「保持原语义」不挂关口，让这里成了唯一能绕开定妆锚检查的出图入口。
          而制片人审阅完成的引导正好把新手指向这个按钮——审阅刚做完时所有角色
          都还没定妆照，于是必然产出一整批人物不一致的图，全程零提示。
          四条出图路径（一键 workflow / 顶部批量 / 底部批量 / 逐镜）现已对等。 */}
      {project.scenes.length > 0 && (
        <BatchActionsBar
          scenes={project.scenes}
          batchGenerateImagesMutation={batchGenerateImagesMutation}
          batchGenerateVideosMutation={batchGenerateVideosMutation}
          batchGenerateAudiosMutation={batchGenerateAudiosMutation}
          batchProgress={batchProgress}
          onCancelBatch={onCancelBatch}
          anyBatchPending={anyBatchPending}
          mediaConfig={mediaConfig}
          onBeforeBatchImages={onBeforeBatchImages}
        />
      )}

      {/* 单分镜视频查看弹窗 */}
      <SceneVideoDialog
        open={!!viewingVideoScene}
        videoUrl={viewingVideoScene?.videoUrl ?? null}
        title={`分镜 #${(viewingVideoScene?.order ?? 0) + 1} 视频`}
        aspectRatio={project.aspectRatio}
        onClose={() => setViewingVideoScene(null)}
      />

      {/* AI 衔接建议弹窗 */}
      <SuggestLinksDialog
        open={showSuggestLinks}
        onClose={() => setShowSuggestLinks(false)}
        projectId={projectId}
        scenes={project.scenes}
        onApplied={refreshProject}
      />

      <ProjectAssistantButton
        projectId={projectId}
        title={project.title}
        initialTab="execution"
        open={showAutomaticTools}
        onOpenChange={setShowAutomaticTools}
      />
      {/* 场景地点弹窗（空景板锚图管理） */}
      <LocationsDialog
        open={showLocations}
        onClose={() => setShowLocations(false)}
        projectId={projectId}
        imageConfigId={mediaConfig.image.selected}
      />

      {/* AI 场记连贯性体检弹窗 */}
      <ContinuityCheckDialog
        open={showContinuityCheck}
        onClose={() => setShowContinuityCheck(false)}
        projectId={projectId}
        scenes={project.scenes}
        onIterateScene={onIterateScene}
      />
    </div>
  );
}

// memo：分镜列表含 20+ 卡片，避免编辑器顶层弹窗 state 变化时整列表重渲染。
export const SceneList = memo(SceneListImpl);
