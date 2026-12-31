import type { WritingStopCode } from "./screenplay/stop-reason";

type Suggestion = { label: string } & ({ message: string } | { href: string });

/** 作者手动接着做的入口。已有产物保留，只补缺的部分。 */
const again = (label = "继续做到分镜"): Suggestion => ({
  label,
  message: "继续一路做到分镜，已有分镜保留",
});

const film = (label = "继续做到成片"): Suggestion => ({
  label,
  message: "继续一路做到成片，已有图片和片段保留",
});

/**
 * 写作以外各阶段停下的原因（文档 F0.1）。写作沿用 A18 的原因代码。
 * autoFix 只给确定已经返回、只是内容不能用的情况。不知道是否计费的一律不自动重试。
 */
export const STAGE_STOPS = {
  storyboard_invalid: { autoFix: true, next: again() },
  storyboard_truncated: { autoFix: true, next: again() },
  storyboard_unknown: { autoFix: false, next: again("核对用量后继续") },
  storyboard_config: {
    autoFix: false,
    next: { label: "去设置文字模型", href: "/settings/ai-models" },
  },
  storyboard_failed: { autoFix: false, next: again() },
  list_failed: { autoFix: true, next: film("清单更新后继续") },
  image_unknown: {
    autoFix: false,
    next: { label: "查看出图回执", href: "/asset-creation" },
  },
  image_failed: { autoFix: true, next: film("重新核价并继续") },
  image_config: {
    autoFix: false,
    next: { label: "去设置图像模型", href: "/settings/ai-models" },
  },
  shoot_config: {
    autoFix: false,
    next: { label: "去设置视频模型", href: "/settings/ai-models" },
  },
  shoot_blocked: { autoFix: false, next: film("处理后继续") },
  shoot_failed: { autoFix: false, next: film() },
} as const satisfies Record<string, { autoFix: boolean; next: Suggestion }>;
export type StageStopCode = keyof typeof STAGE_STOPS;

/** 审核意见有写明的改法，或审核没说清楚。其余原因都要作者处理或核对。 */
export const writingAutoFix = (code?: WritingStopCode) =>
  code === "issues_left" || code === "evidence_missing";

/** 按最后一次调用的结果归类。没有发出调用时才可能是模型没有配置。 */
export function storyboardStop(
  last: { outcome?: string } | undefined,
  message: string
): StageStopCode {
  if (last?.outcome === "rejected") return "storyboard_invalid";
  if (last?.outcome === "truncated") return "storyboard_truncated";
  // 有调用却没有登记结果，同样不能确定是否计费。
  if (last && (!last.outcome || last.outcome === "unknown"))
    return "storyboard_unknown";
  return !last && message.includes("启用对话模型")
    ? "storyboard_config"
    : "storyboard_failed";
}

/** 清单返回了但不能用时可以重新整理。超时、断线、限流和配置问题不自动重试。 */
export const listAutoFix = (error?: string) =>
  !!error &&
  /引文|未返回完整|格式/u.test(error) &&
  !/超时|限流|无法连接|配置|拒绝/u.test(error);
