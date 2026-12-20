export const MUSE_VIDEO_MODEL = "muse-video";
export const MUSE_VIDEO_MAX_REFERENCES = 10;
export const MUSE_VIDEO_TIMEOUT_MS = 900_000;
// 后台单镜可等待网关默认的一小时排队，另给生成及原任务续查各一个轮询窗口。
export const MUSE_QUEUE_WAIT_MS = 3_600_000;
export const MUSE_ASSISTANT_VIDEO_TIMEOUT_MS =
  MUSE_QUEUE_WAIT_MS + 2 * MUSE_VIDEO_TIMEOUT_MS + 240_000;

/** 仅网关明确返回原任务失败或取消时使用；本地超时、断线一律待核对。 */
export class MuseTerminalFailure extends Error {}

export const MUSE_DURATION_TIERS = [5, 6, 8, 10] as const;
export const MUSE_MAX_SECONDS = MUSE_DURATION_TIERS[3];

// 分镜保留原时长，仅在请求时选择能覆盖目标的最小档。不能以请求档位替代实际成片时长。
export function museRequestDuration(seconds: number) {
  return Number.isFinite(seconds) && seconds > 0
    ? MUSE_DURATION_TIERS.find((tier) => tier >= seconds)
    : undefined;
}
export function museInputIssue(seconds: number, images: number) {
  if (!museRequestDuration(seconds))
    return "Muse 单次最长 10 秒，请缩短目标时长或拆分镜头。";
  if (images > MUSE_VIDEO_MAX_REFERENCES)
    return "Muse 最多接收 10 张图片，起画图也计入。";
  return null;
}
