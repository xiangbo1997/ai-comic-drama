"use client";

import { useState } from "react";
import { Grid3x3, Loader2, ImageIcon } from "lucide-react";
import { ModelSelector } from "@/components/ai-models";
import {
  buildStoryboardSourceBasis,
  inspectStoryboardCoverage,
} from "@/lib/storyboard-coverage";
import type { StoryboardCell, StoryboardTableArtifact } from "@/types";
import {
  useDramaScript,
  type ShortDramaScriptRecord,
} from "../hooks/use-drama-script";

interface StoryboardTablePanelProps {
  projectId: string;
  /** 当前操作的脚本（来自 DramaScriptPanel 的最新脚本） */
  script: ShortDramaScriptRecord;
}

/**
 * 九宫格分镜表面板（阶段2 + 阶段3）
 * - 生成/编辑 9 格分镜表（镜头/对白/特写/转场）
 * - 一键生成九宫格合成图
 */
export function StoryboardTablePanel({
  projectId,
  script,
}: StoryboardTablePanelProps) {
  const {
    generateStoryboardMutation,
    updateStoryboardMutation,
    generateGridImageMutation,
  } = useDramaScript(projectId);

  const remoteCells =
    (script.storyboard as StoryboardTableArtifact | null)?.cells ?? [];
  const [cells, setCells] = useState<StoryboardCell[]>(remoteCells);
  const [imageConfigId, setImageConfigId] = useState<string | undefined>();

  // 远端分镜表变化时同步本地（生成完成后）。
  // 同步键用 storyboard 内容的序列化——生成分镜表（POST）只更新 storyboard 不 bump
  // version，若仅看 script.version 则新分镜表到了 props 也不会同步到本地 cells，
  // 界面空白需手动刷新。改为监听 storyboard 实际内容（9 格数据量小，序列化开销可忽略）。
  // 用 React 官方的「渲染期间调整 state」写法替代 effect 内 setState：同一次渲染即
  // 拿到新值，比 effect 少一轮级联渲染，时机与原来一致（都在 props 变化后立即生效）。
  const syncKey = `${script.id}::${JSON.stringify(remoteCells)}`;
  const [syncedKey, setSyncedKey] = useState(syncKey);
  if (syncKey !== syncedKey) {
    setSyncedKey(syncKey);
    setCells(remoteCells);
  }

  const hasCells = cells.length === 9;
  const hasUnsavedChanges =
    JSON.stringify(cells) !== JSON.stringify(remoteCells);
  const sourceScenes = Array.isArray(script.scriptDoc.scenes)
    ? (script.scriptDoc.scenes as Array<{ index: number; title: string }>)
    : [];
  const coverage = inspectStoryboardCoverage(script.scriptDoc, {
    cells,
    sourceBasis: (script.storyboard as StoryboardTableArtifact | null)
      ?.sourceBasis,
  });

  const updateCell = (index: number, patch: Partial<StoryboardCell>) => {
    setCells((prev) =>
      prev.map((c) => (c.index === index ? { ...c, ...patch } : c))
    );
  };

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Grid3x3 size={16} className="text-blue-500" />
        <h3 className="text-sm font-semibold">九宫格分镜表</h3>
      </div>
      {hasCells && (
        <div
          role="status"
          className="bg-secondary space-y-1 rounded-lg p-2 text-xs"
        >
          <p>
            {coverage.status === "current"
              ? "概览来源已对应当前剧本"
              : coverage.status === "stale"
                ? "剧本已更新，概览已过期；旧内容不会合入分镜"
                : coverage.status === "invalid"
                  ? "概览存在无法对应的来源，请核对后保存"
                  : "历史概览缺少版本依据，请逐格核对后保存"}
          </p>
          <p>
            展示{coverage.representedSceneIndices.length}个原镜；未展示的
            {coverage.unrepresentedSceneIndices.length}个原镜仍保留在生产分镜。
          </p>
          {!!coverage.ambiguousSceneIndices.length && (
            <p>
              原镜{coverage.ambiguousSceneIndices.join("、")}
              有多个概览，打磨不会自动合入该镜。
            </p>
          )}
          {coverage.issues.map((issue, i) => (
            <p key={i}>{issue.message}</p>
          ))}
        </div>
      )}

      {/* 阶段2：生成分镜表 */}
      <button
        onClick={() => generateStoryboardMutation.mutate(script.id)}
        disabled={generateStoryboardMutation.isPending}
        className="disabled:bg-secondary flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm transition hover:bg-blue-700 disabled:cursor-not-allowed"
      >
        {generateStoryboardMutation.isPending ? (
          <Loader2 size={16} className="animate-spin" />
        ) : (
          <Grid3x3 size={16} />
        )}
        {generateStoryboardMutation.isPending
          ? "生成中..."
          : hasCells
            ? "重新生成分镜表"
            : "生成九宫格分镜表"}
      </button>

      {generateStoryboardMutation.isError && (
        <p className="text-center text-xs text-red-400">
          {(generateStoryboardMutation.error as Error)?.message ?? "生成失败"}
        </p>
      )}

      {/* 9 格编辑 */}
      {hasCells && (
        <>
          <div className="grid grid-cols-3 gap-2">
            {cells.map((cell) => (
              <div
                key={cell.index}
                className="border-border bg-card/50 space-y-1 rounded-lg border p-2"
              >
                <div className="text-muted-foreground text-[10px] font-medium">
                  {cell.index}. {cell.sceneTitle}
                  {cell.sourceSceneIndex !== undefined &&
                    `（原镜${cell.sourceSceneIndex}）`}
                </div>
                <select
                  aria-label={`第${cell.index}格来源镜头`}
                  value={cell.sourceSceneIndex ?? ""}
                  onChange={(e) =>
                    updateCell(cell.index, {
                      sourceSceneIndex: Number(e.target.value),
                    })
                  }
                  className="bg-card w-full rounded px-1 py-1 text-[11px]"
                >
                  <option value="" disabled>
                    选择原稿镜头
                  </option>
                  {sourceScenes.map((scene) => (
                    <option key={scene.index} value={scene.index}>
                      原镜{scene.index}：{scene.title}
                    </option>
                  ))}
                </select>
                <input
                  value={cell.shot}
                  onChange={(e) =>
                    updateCell(cell.index, { shot: e.target.value })
                  }
                  placeholder="镜头"
                  className="bg-card w-full rounded px-1.5 py-1 text-[11px] focus:outline-none"
                />
                <input
                  value={cell.closeup}
                  onChange={(e) =>
                    updateCell(cell.index, { closeup: e.target.value })
                  }
                  placeholder="特写"
                  className="bg-card w-full rounded px-1.5 py-1 text-[11px] focus:outline-none"
                />
                <input
                  value={cell.transition}
                  onChange={(e) =>
                    updateCell(cell.index, { transition: e.target.value })
                  }
                  placeholder="转场"
                  className="bg-card w-full rounded px-1.5 py-1 text-[11px] focus:outline-none"
                />
              </div>
            ))}
          </div>

          <button
            onClick={() =>
              updateStoryboardMutation.mutate({
                scriptId: script.id,
                cells,
                expectedSourceBasis: buildStoryboardSourceBasis(
                  script.scriptDoc
                ),
                expectedVersion: script.version,
              })
            }
            disabled={
              updateStoryboardMutation.isPending ||
              coverage.status === "invalid" ||
              coverage.status === "stale"
            }
            className="bg-secondary hover:bg-secondary/80 w-full rounded-lg px-3 py-1.5 text-xs transition"
          >
            {updateStoryboardMutation.isPending
              ? "保存中..."
              : "保存分镜表打磨"}
          </button>
          {updateStoryboardMutation.isError && (
            <p role="alert" className="text-xs text-red-400">
              {updateStoryboardMutation.error.message}
            </p>
          )}
          <p className="text-muted-foreground text-[10px] leading-relaxed">
            九宫格用于全片概览，不限制成片镜数。仅能唯一对应原稿镜头的打磨内容会在「直接生成分镜列表」时合入
          </p>

          {/* 阶段3：一键九宫格图 */}
          <div className="border-border space-y-2 border-t pt-3">
            <ModelSelector
              category="IMAGE"
              value={imageConfigId}
              onChange={(configId) => setImageConfigId(configId)}
              size="sm"
            />
            <button
              onClick={() =>
                generateGridImageMutation.mutate({
                  scriptId: script.id,
                  imageConfigId,
                })
              }
              disabled={
                generateGridImageMutation.isPending ||
                coverage.status !== "current" ||
                hasUnsavedChanges
              }
              className="disabled:bg-secondary flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed"
            >
              {generateGridImageMutation.isPending ? (
                <Loader2 size={16} className="animate-spin" />
              ) : (
                <ImageIcon size={16} />
              )}
              {generateGridImageMutation.isPending
                ? "生成九宫格图中..."
                : "一键生成九宫格图（5 积分）"}
            </button>
            {generateGridImageMutation.isError && (
              <p className="text-center text-xs text-red-400">
                {(generateGridImageMutation.error as Error)?.message ??
                  "生成失败"}
              </p>
            )}
            <p className="text-muted-foreground text-center text-[10px]">
              九宫格图为整体氛围预览，不进入分镜与成片导出
            </p>
            {hasUnsavedChanges && (
              <p className="text-xs">请先保存本次概览修改，再生成九宫格图。</p>
            )}
            {script.gridImageUrl && (
              <img
                src={script.gridImageUrl}
                alt="九宫格分镜图"
                className="border-border w-full rounded-lg border"
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
