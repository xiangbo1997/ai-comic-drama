import type {
  SceneImpact,
  SceneMotion,
  SubtitleStyle,
} from "@/types/export-style";

export type MotionDirectionInput = {
  shotSize?: string | null;
  beat?: string | null;
  motion?: string | null;
  impact?: string | null;
};
export type MotionSceneDirection = {
  cameraMovement: "static" | "zoom_in" | "zoom_out" | "pan_left" | "pan_right";
  motion: SceneMotion | null;
  impact: SceneImpact | null;
};

const cameraMovement: Record<
  SceneMotion,
  MotionSceneDirection["cameraMovement"]
> = {
  zoomIn: "zoom_in",
  zoomOut: "zoom_out",
  panLeft: "pan_left",
  panRight: "pan_right",
};
const fallbackMotion: SceneMotion[] = [
  "zoomIn",
  "panLeft",
  "zoomOut",
  "panRight",
];
const impacts = new Set<string>(["shake", "freeze", "flash"]);

// 字号采用项目已有1080高度基准；720×1280成片约50px，375宽手机约26px。
export const MOTION_COMIC_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: 42,
  fontColor: "#FFFFFF",
  outlineColor: "#151515",
  outlineWidth: 3,
  position: "bottom",
  defaultX: 0.5,
  defaultY: 0.74,
  bold: true,
  backgroundBox: false,
  animation: "pop",
};

export function buildMotionSceneDirection(
  shot: MotionDirectionInput,
  index: number,
  count: number
): MotionSceneDirection {
  const total = Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1;
  const position = Number.isFinite(index)
    ? Math.max(0, Math.min(total - 1, Math.floor(index)))
    : 0;
  let motion: SceneMotion | null;
  if (shot.motion === null) motion = null;
  else if (shot.motion && Object.hasOwn(cameraMovement, shot.motion))
    motion = shot.motion as SceneMotion;
  else if (shot.shotSize === "closeup") motion = "zoomOut";
  else if (shot.shotSize === "detail") motion = "zoomIn";
  else if (shot.shotSize === "wide")
    motion = position % 2 ? "panRight" : "panLeft";
  else motion = fallbackMotion[position % fallbackMotion.length];

  // 普通镜头不自动震屏；反转一记重音、最后包袱镜尾停顿，闪白只接受明确指令。
  let impact: SceneImpact | null = null;
  if (shot.impact === null) impact = null;
  else if (shot.impact && impacts.has(shot.impact))
    impact = shot.impact as SceneImpact;
  else if (shot.beat === "reversal" && position > 0 && total > 2)
    impact = "shake";
  else if (shot.beat === "payoff" && total > 2 && position === total - 1)
    impact = "freeze";
  return {
    cameraMovement: motion ? cameraMovement[motion] : "static",
    motion,
    impact,
  };
}
