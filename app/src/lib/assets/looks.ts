import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_LABEL,
} from "./character-sheet";
import type { AssetKind } from "./types";

/** 主图之外还能做的样子。作者只写一句话，别的由这里补齐。 */
export const LOOK_KINDS = [
  "outfit",
  "angle",
  "sheet",
  "time",
  "camera",
  "state",
  "detail",
  "hold",
] as const;
export type LookKind = (typeof LOOK_KINDS)[number];

type LookChoice = {
  value: LookKind;
  label: string;
  hint: string;
  example: string;
  /** 不写说明也能做。 */
  ready?: string;
};

export const LOOK_CHOICES: Record<AssetKind, readonly LookChoice[]> = {
  character: [
    {
      value: "outfit",
      label: "换一身衣服",
      hint: "人不变，只换衣服、鞋和配饰",
      example: "雨夜穿的深蓝雨衣，黑色胶靴",
    },
    {
      value: "angle",
      label: "换个角度",
      hint: "特写、侧面或背影镜头用",
      example: "侧面全身",
    },
    {
      value: "sheet",
      label: "四个角度拼一张",
      hint: "主图是自己传的单张照片时，补齐正面、侧面和背面",
      example: "",
      ready: CHARACTER_SHEET_LABEL,
    },
  ],
  location: [
    {
      value: "time",
      label: "换时间或天气",
      hint: "布局不变，只换光线",
      example: "深夜，只开一盏台灯",
    },
    {
      value: "camera",
      label: "换个机位",
      hint: "从另一个方向看同一个地方",
      example: "从厨房门口看向大门",
    },
  ],
  prop: [
    {
      value: "state",
      label: "变样之后",
      hint: "打碎、烧坏、打开之后的样子",
      example: "撕成两半",
    },
    {
      value: "detail",
      label: "近看细节",
      hint: "特写镜头用",
      example: "借条右下角的红手印",
    },
    {
      value: "hold",
      label: "拿在手里",
      hint: "看清大小和拿法",
      example: "右手捏着一角",
    },
  ],
};

/** 把一句话补成出图要的完整说明。 */
export function lookAxes(kind: LookKind, said: string): Record<string, string> {
  // 出图要求单项不超过 300 字。
  const text = said.trim().slice(0, 300);
  switch (kind) {
    case "outfit":
      return { axis: "造型", description: text };
    case "angle":
      return { axis: "视角", intent: "character-view", view: text };
    case "sheet":
      return { axis: "视频角色参考", intent: CHARACTER_SHEET_INTENT };
    case "time":
      return {
        axis: "时段",
        intent: "location-time",
        time: text,
        camera: "和主图同一个机位、同一个方向",
        lighting: text,
      };
    case "camera":
      return {
        axis: "机位",
        intent: "location-camera",
        camera: text,
        landmarks: "主图里的门窗和家具，位置不变",
      };
    case "state":
      return { axis: "状态", intent: "prop-state", state: text };
    case "detail":
      return { axis: "视角", intent: "prop-view", view: text };
    case "hold":
      return {
        axis: "持握尺度",
        intent: "prop-hold",
        hand: /左手/u.test(text) ? "左手" : "右手",
        contact: text,
        scale: "按真实大小",
      };
  }
}

/** 空着不写就说不清要什么样子，四个角度那种除外。 */
export const lookNeedsText = (kind: LookKind) => kind !== "sheet";

/** 没起名字时，取说明的头几个字。 */
export const lookName = (kind: LookKind, said: string) =>
  said
    .trim()
    .split(/[，。,；;\n]/u)[0]
    .slice(0, 24) ||
  Object.values(LOOK_CHOICES)
    .flat()
    .find(({ value }) => value === kind)!.label;
