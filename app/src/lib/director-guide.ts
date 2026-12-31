import {
  stages,
  type ProductionState,
  type Stage,
} from "./director-production";

export type GuideIntent =
  | "assets"
  | "storyboard"
  | "plan"
  | "review"
  | "delivery"
  | "writing";
type Guide = { action: GuideIntent; label: string; next: string };
const guides: Record<Stage, Guide> = {
  brief: {
    action: "writing",
    label: "核对故事方向",
    next: "先确认故事方向、集数和时长，再开始写作。",
  },
  script: {
    action: "writing",
    label: "查看剧本进度",
    next: "先核对本集正文和审核意见，再继续写作。",
  },
  look: {
    action: "assets",
    label: "查看视觉设定",
    next: "先确定主角造型和画风，再核对角色、场景及关键道具的主图。",
  },
  board: {
    action: "storyboard",
    label: "核对分镜",
    next: "按定稿拆分镜头，核对构图、道具交接和每镜起始画面。",
  },
  sample: {
    action: "review",
    label: "查看样片与预算",
    next: "先试最难拍的一场，核对样片和整集报价后再决定是否拍摄。",
  },
  video: {
    action: "review",
    label: "查看拍摄与审片",
    next: "核对整集拍摄范围和已采用片段。付费拍摄前需单独确认报价。",
  },
  film: {
    action: "delivery",
    label: "查看成片",
    next: "完整观看成片，核对声音、字幕和片头编号后再决定是否采用。",
  },
};

// 入口只定位已有操作，不能把导航或进度查询当作执行授权。
export function directorGuide(state: ProductionState): Guide {
  const first = (Object.keys(stages) as Stage[])
    .map((k) => state.stages[k])
    .find((s) => s && s.status !== "ready");
  const active = state.inFlight?.[0];
  if (state.inFlight?.some((j) => j.unknown))
    return {
      action: "plan",
      label: "核对原任务",
      next: "上次调用结果未知，请核对原任务和用量，暂不重复提交。",
    };
  if (active || state.working)
    return {
      action: "plan",
      label: "查看任务进度",
      next:
        (state.working || active?.label) + "，完成后会更新进度，无需重复提交。",
    };
  if (!first)
    return {
      action: "delivery",
      label: "查看交付结果",
      next: "成片已确认，查看交付版本和下载入口。发布仍需你决定。",
    };
  const guide = guides[first.target];
  if (first.status === "blocked" || first.status === "stale")
    return {
      ...guide,
      next:
        first.target === "board" && state.affected?.length
          ? "先核对受影响的镜头：" +
            state.affected.slice(0, 4).join("、") +
            "。其他镜头保留。"
          : first.reason,
    };
  if (
    first.target === "script" &&
    state.episodes?.some((e) => e.ready && !e.confirmed)
  )
    return {
      action: "writing",
      label: "查看交稿和建议",
      next: "本版已通过终审，请阅读关键场次并决定是否定稿。",
    };
  if (first.target === "script" && first.status === "reviewing")
    return { ...guide, next: state.activity };
  if (first.target === "look" && first.status === "draft")
    return {
      ...guide,
      label: "核对角色和场景主图",
      next: "已有视觉资料，请逐项选择主图，确认人物、服装和场景保持一致。",
    };
  if (first.target === "board" && first.status === "draft")
    return { ...guide, next: first.reason };
  if (first.target === "video" && first.status === "reviewing")
    return { ...guide, next: state.decision || first.reason };
  if (first.target === "film" && first.status === "reviewing")
    return { ...guide, next: "正在导出成片，请在原任务查看进度。" };
  return guide;
}
