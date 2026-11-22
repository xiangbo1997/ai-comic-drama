/**
 * SettingsPanel — 编辑器顶部设置条（Stage 3.8 抽出）
 *
 * 从 page.tsx 的 inline JSX 抽出，保持同目录同风格（类似 EditorHeader / WorkflowPanel）。
 * 仅负责"风格 + 画面比例"两项项目级设置；真正的字段读写 / mutation 由父组件决定。
 */

"use client";

import {
  FULL_STYLE_PACK_OPTIONS,
  LEGACY_STYLE_PACK_OPTIONS,
  STYLE_GROUP_LABELS,
} from "@/lib/prompts/style-packs";

const ASPECT_RATIOS: Array<{ value: string; label: string }> = [
  { value: "9:16", label: "9:16 (竖屏)" },
  { value: "16:9", label: "16:9 (横屏)" },
  { value: "1:1", label: "1:1 (方形)" },
];

export interface SettingsPanelProps {
  style: string;
  aspectRatio: string;
  onStyleChange: (style: string) => void;
  onAspectRatioChange: (aspectRatio: string) => void;
  /** 出片策略；缺省 full，兼容已有项目。 */
  renderStrategy?: "full" | "hybrid" | "motion";
  onRenderStrategyChange: (strategy: "full" | "hybrid" | "motion") => void;
}

export function SettingsPanel({
  style,
  aspectRatio,
  onStyleChange,
  onAspectRatioChange,
  renderStrategy,
  onRenderStrategyChange,
}: SettingsPanelProps) {
  return (
    <div className="border-border bg-card/50 flex flex-wrap items-center gap-6 border-b px-4 py-3">
      <div className="flex items-center gap-2">
        <label className="text-muted-foreground text-sm">风格:</label>
        <select
          value={style}
          onChange={(e) => onStyleChange(e.target.value)}
          className="bg-secondary rounded px-2 py-1 text-sm"
        >
          <optgroup label={STYLE_GROUP_LABELS.full}>
            {FULL_STYLE_PACK_OPTIONS.map((s) => (
              <option key={s.value} value={s.value} title={s.description}>
                {s.label}
              </option>
            ))}
          </optgroup>
          <optgroup label={STYLE_GROUP_LABELS.legacy}>
            {LEGACY_STYLE_PACK_OPTIONS.map((s) => (
              <option key={s.value} value={s.value} title={s.description}>
                {s.label}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      <div className="flex items-center gap-2">
        <label className="text-muted-foreground text-sm">比例:</label>
        <select
          value={aspectRatio}
          onChange={(e) => onAspectRatioChange(e.target.value)}
          className="bg-secondary rounded px-2 py-1 text-sm"
        >
          {ASPECT_RATIOS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-0 space-y-1">
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">出片模式:</span>
          <select
            aria-label="出片模式"
            className="bg-secondary min-w-0 rounded px-2 py-1 text-sm"
            value={renderStrategy ?? "full"}
            onChange={(e) =>
              onRenderStrategyChange(
                e.target.value as "full" | "hybrid" | "motion"
              )
            }
          >
            <option value="full">完整视频</option>
            <option value="hybrid">混合出片（经济模式）</option>
            <option value="motion">图片动态漫（无需视频模型）</option>
          </select>
        </label>
        {renderStrategy === "motion" && (
          <p className="text-muted-foreground max-w-xl text-xs">
            连续分镜图片配合运镜、配音合成成片，不生成视频素材；图片与配音仍可能计费。人物不会自动完成连续动作。
          </p>
        )}
      </div>
    </div>
  );
}
