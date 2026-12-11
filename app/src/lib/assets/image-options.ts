import type { AssetKind } from "./types";
import type { AIServiceConfig } from "@/types/ai";

export const PREFERRED_IMAGE_RATIOS = [
  "16:9",
  "9:16",
  "1:1",
  "3:2",
  "2:3",
  "21:9",
] as const;

export const ASSET_IMAGE_RATIOS = [
  "1:1",
  "9:16",
  "16:9",
  "2:3",
  "3:2",
  "4:7",
  "7:4",
  "21:9",
  "4:3",
  "3:4",
] as const;
export type AssetImageRatio = (typeof ASSET_IMAGE_RATIOS)[number];

export const ASSET_FRAMINGS = {
  character: ["正面全身", "侧面全身", "背面全身", "半身", "头像"],
  prop: ["完整物件", "指定视角", "细节特写", "持握尺度"],
  location: ["全景", "中景", "反打机位"],
} as const satisfies Record<AssetKind, readonly string[]>;

/** 角色独立视图只取一个视角；视图表不是三视图拼图。 */
export function characterViewFraming(view: string) {
  const value = view.trim();
  if (/半身/.test(value)) return "半身";
  if (!/全身/.test(value) && /头像|脸部|面部|正脸|侧脸|特写/.test(value))
    return "头像";
  if (/侧面|侧身/.test(value)) return "侧面全身";
  if (/背面|背身/.test(value)) return "背面全身";
  return "正面全身";
}

export interface AssetImageOption {
  value: AssetImageRatio;
  label: string;
  size?: string;
}

export function pixelRatio(width: number, height: number) {
  let a = width;
  let b = height;
  while (b) [a, b] = [b, a % b];
  return a ? `${width / a}:${height / a}` : "";
}

const FLEXIBLE_IMAGE_SIZES: Partial<Record<AssetImageRatio, string>> = {
  "16:9": "1536x864",
  "9:16": "864x1536",
  "1:1": "1024x1024",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
  "21:9": "1680x720",
};

const CHAT2API_IMAGE_SIZES: Partial<Record<AssetImageRatio, string>> = {
  "16:9": "1536x864",
  "9:16": "864x1536",
  "1:1": "1024x1024",
  "4:3": "1536x1152",
  "3:4": "1152x1536",
};

export function flexibleImageSize(
  config: AIServiceConfig,
  ratio: AssetImageRatio
) {
  if ((config.protocol ?? "openai") !== "openai") return;

  // chatgpt2api 的网页线路将像素尺寸换算为固定画幅。
  const model = config.model.toLowerCase();
  if (model === "gpt-image-2.6") return CHAT2API_IMAGE_SIZES[ratio];

  // GPT Image 2 的两边须为 16 的倍数，且总像素和宽高比有范围限制。
  if (!/^gpt-image-2(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return;
  return FLEXIBLE_IMAGE_SIZES[ratio];
}
