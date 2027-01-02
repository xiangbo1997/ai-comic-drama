"use client";

import { useState } from "react";
import { type Transition, type TransitionType } from "@/types/export-style";

/**
 * 弹窗内「新衔接」的缺省转场：硬切（剪辑节奏回归 · 批2）。
 * 漫剧惯例 ~90% 硬切，故新建/未配置的衔接默认硬切，而非旧 fade 0.3s。
 * 注意：不改共享的 DEFAULT_TRANSITION（导出/预览把它当「有存储配置」时的
 * 回落值），仅弹窗初始化用此本地默认。
 */
const DIALOG_DEFAULT_TRANSITION: Transition = { type: "none", duration: 0 };
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

interface SceneOption {
  id: string;
  order: number;
  description: string;
}

/**
 * 转场类型选项（与 video-synthesis 的 XFADE_TYPES 白名单一致）。
 * "none" 为硬切（导出侧用极短淡化近似）。
 */
const TRANSITION_OPTIONS: { value: TransitionType; label: string }[] = [
  { value: "none", label: "直接切，没有转场" },
  { value: "fade", label: "淡入淡出" },
  { value: "fadeblack", label: "黑场过渡" },
  { value: "fadewhite", label: "白场过渡" },
  { value: "dissolve", label: "溶解" },
  { value: "wipeleft", label: "擦除 ←" },
  { value: "wiperight", label: "擦除 →" },
  { value: "wipeup", label: "擦除 ↑" },
  { value: "wipedown", label: "擦除 ↓" },
  { value: "slideleft", label: "滑动 ←" },
  { value: "slideright", label: "滑动 →" },
  { value: "slideup", label: "滑动 ↑" },
  { value: "slidedown", label: "滑动 ↓" },
  { value: "circleopen", label: "圆形展开" },
  { value: "circleclose", label: "圆形收拢" },
  { value: "radial", label: "径向" },
  { value: "smoothleft", label: "平滑 ←" },
  { value: "smoothright", label: "平滑 →" },
];

/**
 * 分镜间转场配置弹窗。
 * transitions[k] 描述第 k 与第 k+1 分镜之间的转场，因此项数 = scenes.length - 1。
 * 本地 draft state，点「完成」一次性保存——与字幕/水印/贴图弹窗同模式。
 */
export function TransitionDialog({
  initialTransitions,
  scenes,
  onSave,
  onClose,
}: {
  initialTransitions?: Transition[];
  scenes: SceneOption[];
  onSave: (transitions: Transition[]) => void;
  onClose: () => void;
}) {
  // 衔接数量 = 分镜数 - 1；缺省项用默认转场补齐，保证每个衔接都有可编辑项
  const gapCount = Math.max(0, scenes.length - 1);
  const [transitions, setTransitions] = useState<Transition[]>(() =>
    Array.from(
      { length: gapCount },
      (_, k) => initialTransitions?.[k] ?? { ...DIALOG_DEFAULT_TRANSITION }
    )
  );

  const updateGap = (index: number, patch: Partial<Transition>) => {
    setTransitions((prev) =>
      prev.map((t, i) => (i === index ? { ...t, ...patch } : t))
    );
  };

  // 一键应用到全部衔接（取第一项作为模板）
  const applyToAll = () => {
    if (transitions.length === 0) return;
    const tpl = transitions[0];
    setTransitions((prev) => prev.map(() => ({ ...tpl })));
  };

  // 组件仅在父级为真时挂载，故恒为打开；关闭统一走 onClose。
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[88vh] max-w-lg flex-col p-0">
        <DialogHeader className="border-border shrink-0 border-b px-5 py-4 text-left">
          <DialogTitle>转场</DialogTitle>
          <DialogDescription className="sr-only">
            选择每两段之间怎么接
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {gapCount === 0 ? (
            <p className="text-muted-foreground py-4 text-center text-sm">
              至少要有两段才用得到转场
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <p className="text-muted-foreground text-xs">
                  共 {gapCount} 处，一处一处选，或者一次全改
                </p>
                <button
                  onClick={applyToAll}
                  className="text-primary hover:bg-secondary rounded px-2 py-1 text-xs transition"
                >
                  全部用第一处的
                </button>
              </div>

              {/* 漫剧剪辑惯例提示（批2）：硬切为主，闪白留爆点，叠化仅用于时间流逝 */}
              <p className="bg-secondary/40 text-muted-foreground rounded-lg px-3 py-2 text-[11px] leading-relaxed">
                大多数地方直接切最利落。情绪最强的那一下用黑场或白场，淡入淡出留给时间过去了。整集都淡入淡出会拖沓。
              </p>

              {transitions.map((t, k) => (
                <div
                  key={k}
                  className="bg-secondary/40 space-y-2 rounded-lg p-3"
                >
                  <p className="text-xs font-medium">
                    第 {k + 1} 段接第 {k + 2} 段
                  </p>

                  <div className="flex items-center gap-3">
                    <span className="text-muted-foreground w-10 text-xs">
                      类型
                    </span>
                    <select
                      value={t.type}
                      onChange={(e) =>
                        updateGap(k, {
                          type: e.target.value as TransitionType,
                          // 从直接切换过来时没有时长，不补上就看不出转场。
                          duration: t.duration || 0.3,
                        })
                      }
                      className="bg-card focus:ring-primary min-w-0 flex-1 rounded px-2 py-1.5 text-xs focus:ring-2 focus:outline-none"
                    >
                      {TRANSITION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 硬切无时长 */}
                  {t.type !== "none" && (
                    <div className="flex items-center gap-3">
                      <span className="text-muted-foreground w-10 text-xs">
                        时长
                      </span>
                      <input
                        type="range"
                        min="0.1"
                        max="2"
                        step="0.1"
                        value={t.duration}
                        onChange={(e) =>
                          updateGap(k, { duration: Number(e.target.value) })
                        }
                        className="flex-1"
                      />
                      <span className="text-muted-foreground w-10 text-right text-xs">
                        {t.duration.toFixed(1)}s
                      </span>
                    </div>
                  )}
                </div>
              ))}
            </>
          )}
        </div>

        <DialogFooter className="border-border shrink-0 justify-end gap-2 border-t px-5 py-3">
          <button
            onClick={onClose}
            className="hover:bg-secondary min-h-11 rounded-lg px-4 text-sm"
          >
            取消
          </button>
          <button
            onClick={() => {
              onSave(transitions);
              onClose();
            }}
            className="bg-primary text-primary-foreground hover:bg-primary/90 min-h-11 rounded-lg px-4 text-sm"
          >
            完成
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
