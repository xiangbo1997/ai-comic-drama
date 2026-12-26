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
