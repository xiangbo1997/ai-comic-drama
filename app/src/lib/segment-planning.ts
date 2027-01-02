import { z } from "zod";
import type { TimedSegment, TimedShot } from "./timed-storyboard";
import { MUSE_MIN_SECONDS, MUSE_MAX_SECONDS } from "./muse2api-settings";

export const clipLimit = z
  .number()
  .int()
  .min(MUSE_MIN_SECONDS)
  .max(MUSE_MAX_SECONDS);
export const clipLimits = Array.from(
  { length: MUSE_MAX_SECONDS - MUSE_MIN_SECONDS + 1 },
  (_, i) => i + MUSE_MIN_SECONDS
);
/** 一次生成的整段视频推荐几秒。试拍里 15 秒四镜两人三句全对，更长的还没有验证。 */
export const RECOMMENDED_CLIP_SECONDS = 15;
/** Muse 官方说明超过 20 秒画质会下降。 */
export const CLIP_QUALITY_SECONDS = 20;
export type VideoClipLimit = { model: string; maxSec: number };
export const videoLimitOf = (
  model: string,
  nativeSeconds: number
): VideoClipLimit => ({
  model,
  maxSec: Math.min(
    MUSE_MAX_SECONDS,
    Math.max(MUSE_MIN_SECONDS, Math.floor(nativeSeconds))
  ),
});
/** 作者选的秒数以模型能拍的为上限。没选时用推荐值。 */
export const clipWithin = (limit?: VideoClipLimit, chosen?: number) =>
  Math.min(
    chosen ?? RECOMMENDED_CLIP_SECONDS,
    limit?.maxSec ?? MUSE_MAX_SECONDS
  );
export const CLIP_LIMIT_LABEL = "每段视频最长几秒";
/** 可选的秒数。已选的超出模型上限时也列出来，让作者看得到再改。 */
export const clipLimitChoices = (value: number, limit?: VideoClipLimit) =>
  clipLimits
    .filter((s) => s === value || s <= (limit?.maxSec ?? MUSE_MAX_SECONDS))
    .map((seconds) => ({
      seconds,
      text:
        seconds +
        " 秒" +
        (limit && seconds > limit.maxSec
          ? "（模型拍不到）"
          : seconds === clipWithin(limit)
            ? "（推荐）"
            : ""),
    }));
export const clipLimitHelp = (value: number, limit?: VideoClipLimit) =>
  [
    "一次生成的整段视频的长度，不是一个镜头的长度。一段里连着放几镜，由导演按剧情定，不会硬凑满。",
    limit && value > limit.maxSec
      ? `现在的视频模型 ${limit.model} 一次最多拍 ${limit.maxSec} 秒，会按 ${limit.maxSec} 秒分段。`
      : limit &&
        `现在的视频模型 ${limit.model} 一次最多拍 ${limit.maxSec} 秒。`,
    value > CLIP_QUALITY_SECONDS &&
      (limit?.maxSec ?? MUSE_MAX_SECONDS) > CLIP_QUALITY_SECONDS &&
      `超过 ${CLIP_QUALITY_SECONDS} 秒画质可能下降。`,
  ]
    .filter(Boolean)
    .join("");
export const paceSchema = z.enum(["dense", "dialogue", "action", "atmosphere"]);
export type Pace = z.infer<typeof paceSchema>;
const ranges = {
  dense: [8, 15],
  dialogue: [12, 20],
  action: [15, 25],
  atmosphere: [20, 30],
};
export const paceGuide =
  "激烈争吵、密集对白 8–15 秒，普通对话 12–20 秒，连续动作、情绪铺垫 15–25 秒，环境、长镜头或无对白 20–30 秒。";
export function paceRange(pace: Pace, cap: number) {
  return ranges[pace].map((s) => Math.min(s, cap));
}
function shotPace(shot: TimedShot): Pace {
  if (shot.pace) return shot.pace;
  if (shot.dialogue)
    return (shot.direction?.speechRate ?? 0) >= 5 ||
      shot.endMs - shot.startMs <= 2200
      ? "dense"
      : "dialogue";
  return shot.direction?.characters.length && shot.action
    ? "action"
    : "atmosphere";
}

// 场内从后往前选择完整镜头的切点。按镜头占用时间加权，宁可略偏离节奏区间，也不留无法独立生成的短尾。
export function segmentShots(
  sceneId: string,
  shots: TimedShot[],
  cap: number,
  classify = shotPace
): TimedSegment[] {
  clipLimit.parse(cap);
  const limit = cap * 1000;
  const costs = Array<number>(shots.length + 1).fill(Infinity);
  const cut: number[] = [];
  costs[shots.length] = 0;
  const bands = shots.map((s) => paceRange(classify(s), cap));
  for (let i = shots.length - 1; i >= 0; i--) {
    let low = 0,
      high = 0;
    for (let j = i; j < shots.length && j - i < 150; j++) {
      const ms = shots[j].endMs - shots[i].startMs;
      if (ms > limit) break;
      const weight = shots[j].endMs - shots[j].startMs;
      low += bands[j][0] * weight;
      high += bands[j][1] * weight;
      const seconds = ms / 1000;
      const outside = Math.max(0, low / ms - seconds, seconds - high / ms);
      const deviation = seconds - (low + high) / (2 * ms);
      const score =
        costs[j + 1] +
        (seconds < MUSE_MIN_SECONDS ? 10000 : 0) +
        outside ** 2 * 8 +
        deviation ** 2 * 0.1 +
        1;
      if (score < costs[i]) {
        costs[i] = score;
        cut[i] = j + 1;
      }
    }
    if (!cut[i]) throw Error("单镜超过生成段规划上限，请先拆开该镜。");
  }
  const result: TimedSegment[] = [];
  for (let i = 0; i < shots.length; i = cut[i]) {
    result.push({
      id: sceneId + "/G" + (result.length + 1),
      startMs: shots[i].startMs,
      endMs: shots[cut[i] - 1].endMs,
      shots: shots.slice(i, cut[i]),
    });
  }
  return result;
}
export const clipSelection = z
  .object({
    turnId: z.string().uuid(),
    clipSec: clipLimit,
    usageChecked: z.literal(true).optional(),
  })
  .strict();
export type ClipSelection = z.infer<typeof clipSelection>;
export function clipAnswer(seconds: number) {
  return "这集每个生成段最多 " + seconds + " 秒，按这个上限生成分镜。";
}
