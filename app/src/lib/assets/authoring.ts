import type { AssetKind, AssetScope } from "./types";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_LABEL,
} from "./character-sheet";

export type AssetAuthoringKind = Exclude<AssetKind, "character">;

export const ASSET_DEFINITION_FIELDS = {
  prop: [
    ["material", "轮廓、材质与颜色"],
    ["markings", "关键标记"],
    ["scale", "相对尺度与依据"],
    ["interaction", "可交互部位"],
    ["condition", "初始状态与用途"],
    ["displayText", "画面可见文字"],
  ],
  location: [
    ["era", "时代与地点"],
    ["layout", "布局、门窗及出入口"],
    ["fixtures", "固定陈设与通路"],
    ["lighting", "默认光照"],
  ],
} as const;

export const ASSET_QUICK_VARIANTS = {
  [CHARACTER_SHEET_INTENT]: {
    kind: "character",
    axis: "视频角色参考",
    label: "准备四栏视频角色参考图",
    example: CHARACTER_SHEET_LABEL,
    fields: [],
  },
  "character-view": {
    kind: "character",
    axis: "视角",
    label: "补角色视角",
    example: "侧面全身",
    fields: [["view", "视角或取景"]],
  },
  "prop-view": {
    kind: "prop",
    axis: "视角",
    label: "补视角与细节",
    example: "钥匙齿细节",
    fields: [["view", "视角或细节部位"]],
  },
  "prop-state": {
    kind: "prop",
    axis: "状态",
    label: "新增状态",
    example: "断裂后",
    fields: [["state", "变化后的状态"]],
  },
  "prop-hold": {
    kind: "prop",
    axis: "持握尺度",
    label: "制作手持参考",
    example: "右手握钥匙",
    fields: [
      ["hand", "左手／右手"],
      ["contact", "握持点与朝向"],
      ["scale", "相对尺度"],
    ],
  },
  "location-camera": {
    kind: "location",
    axis: "机位",
    label: "补机位",
    example: "货架朝向入口",
    fields: [
      ["camera", "机位与朝向"],
      ["landmarks", "可见门窗与固定陈设"],
    ],
  },
  "location-time": {
    kind: "location",
    axis: "时段",
    label: "新增日夜版本",
    example: "主机位 · 夜景",
    fields: [
      ["time", "时段"],
      ["camera", "沿用的机位与朝向"],
      ["lighting", "光源及亮暗变化"],
    ],
  },
} as const;
export type AssetQuickVariant = keyof typeof ASSET_QUICK_VARIANTS;
export type AssetCardAction =
  | "generate"
  | "upload"
  | "layout"
  | AssetQuickVariant;

export function assetQuickVariant(action?: string) {
  return action && Object.hasOwn(ASSET_QUICK_VARIANTS, action)
    ? ASSET_QUICK_VARIANTS[action as AssetQuickVariant]
    : undefined;
}

export function assetCardAction(action?: string): AssetCardAction | undefined {
  if (action === "generate" || action === "upload" || action === "layout")
    return action;
  if (assetQuickVariant(action)) return action as AssetQuickVariant;
}

export function assetVariantScope(variant: {
  name: string;
  axes: Record<string, unknown>;
}) {
  const structured = assetQuickVariant(
    typeof variant.axes.intent === "string" ? variant.axes.intent : undefined
  );
  const view = variant.axes.camera ?? variant.axes.view;
  const state = variant.axes.time ?? variant.axes.state;
  return {
    purpose: variant.name,
    ...(structured && typeof view === "string" && view.trim()
      ? { view: view.trim().slice(0, 120) }
      : {}),
    ...(structured && typeof state === "string" && state.trim()
      ? { state: state.trim().slice(0, 120) }
      : {}),
  };
}

export function scopeCovers(approved: AssetScope, requested: AssetScope) {
  return (
    approved.purpose === requested.purpose &&
    ["view", "state", "style"].every(
      (k) =>
        (approved as Record<string, unknown>)[k] ===
        (requested as Record<string, unknown>)[k]
    )
  );
}
