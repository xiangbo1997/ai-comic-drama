/** Muse Video 2 官方模型名。旧网关别名仍可继续使用。 */
export const MUSE_VIDEO_MODEL = "muse-video-2.0";
export const MUSE_VIDEO_MODEL_ALIASES = ["muse-video", "muse-video-2"] as const;
export const MUSE_VIDEO_MODELS = [
  MUSE_VIDEO_MODEL,
  ...MUSE_VIDEO_MODEL_ALIASES,
] as const;

export function isMuseVideoModel(value: string | null | undefined): boolean {
  const model = value?.trim();
  return !!model && (MUSE_VIDEO_MODELS as readonly string[]).includes(model);
}

/** 空模型采用新官方名，已有旧别名配置原样保留以便平滑升级。 */
export function museVideoModelForRequest(value?: string | null): string {
  const model = value?.trim();
  return model && isMuseVideoModel(model) ? model : MUSE_VIDEO_MODEL;
}

export const MUSE_VIDEO_MAX_REFERENCES = 10;
export const MUSE_VIDEO_TIMEOUT_MS = 900_000;
// 后台单镜可等待网关默认的一小时排队，另给生成及原任务续查各一个轮询窗口。
export const MUSE_QUEUE_WAIT_MS = 3_600_000;
export const MUSE_ASSISTANT_VIDEO_TIMEOUT_MS =
  MUSE_QUEUE_WAIT_MS + 2 * MUSE_VIDEO_TIMEOUT_MS + 240_000;

/** 仅网关明确返回原任务失败或取消时使用；本地超时、断线一律待核对。 */
export class MuseTerminalFailure extends Error {}

/** 固定账号不可用时的说明。页面靠这句话判断能不能给出“换账号继续”。 */
export const MUSE_ACCOUNT_UNAVAILABLE =
  "这部作品固定使用的 Muse 账号暂时不能出片，可能是额度用完或登录失效。";
export const MUSE_SWITCH_CONFIRM =
  "换账号后，人物的声音可能和前面的片段不一样，之后的片段也会改用新账号。确定换账号继续？";
export function museAccountBlocked(error?: string | null): boolean {
  return !!error?.includes(MUSE_ACCOUNT_UNAVAILABLE);
}

// 这些是界面常用快捷值。服务端实际接受 4–30 秒的任意整数。
export const MUSE_DURATION_TIERS = [4, 5, 6, 8, 10, 15, 20, 25, 30] as const;
export const MUSE_MIN_SECONDS = 4;
export const MUSE_MAX_SECONDS = 30;

/**
 * Muse 任务合并策略：同一场景的相邻镜头合并时长上限
 *
 * 用户可配置。默认 20s（给 Muse 足够空间完成镜头衔接，避免过度复杂）：
 * - 低于 15s：保守策略，每 2-3 镜头一个任务（质量高，请求多）
 * - 15-20s：平衡策略（推荐），约 3-5 个镜头一个任务
 * - 高于 20s：激进策略，尽量减少请求数（可能牺牲质量）
 *
 * 实际合并还受其他条件约束（同场景、同轴线、连贯性检查等），
 * 此值仅作上限参考。
 */
export const MUSE_GROUPING_MAX_MS = 20000; // 20 秒
export const MUSE_GROUPING_MAX_SHOTS = 5; // 单任务最多 5 个镜头

// 分镜保留原时长，仅在请求时选择能覆盖目标的最小档。不能以请求档位替代实际成片时长。
export function museRequestDuration(seconds: number) {
  if (!Number.isFinite(seconds)) return undefined;
  const rounded = Math.round(seconds);
  return rounded >= MUSE_MIN_SECONDS && rounded <= MUSE_MAX_SECONDS
    ? rounded
    : undefined;
}
export function museInputIssue(seconds: number, images: number) {
  if (!museRequestDuration(seconds))
    return `Muse 单次支持 ${MUSE_MIN_SECONDS}–${MUSE_MAX_SECONDS} 秒，请调整目标时长。`;
  if (images > MUSE_VIDEO_MAX_REFERENCES)
    return `Muse 最多接收 ${MUSE_VIDEO_MAX_REFERENCES} 张图，开场画面也算一张。`;
  return null;
}
