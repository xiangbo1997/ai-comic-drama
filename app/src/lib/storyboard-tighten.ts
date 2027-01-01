import { segmentShots } from "./segment-planning";
import {
  timedDurationWarning,
  timedEpisodeSchema,
  isTimedDurationWarning,
  type TimedEpisode,
  type TimedShot,
} from "./timed-storyboard";
import { rebaseBoard } from "./timed-storyboard-editing";

// 每处最多缩短三成，停顿和无对白镜头都留够看清的时间（文档 F0.4 第 5 条）。
const SHARE = 0.3;
const MIN_PAUSE = 200;
const MIN_SILENT_SHOT = 1500;

/** 这一镜最多能让出多少停顿和无对白表演。台词、实测配音、图层和锁定的镜头不动。 */
function spare(shot: TimedShot) {
  const d = shot.direction;
  if (!d || shot.locked || shot.measuredSpeechMs || shot.evidenceLayers?.length)
    return { pause: 0, performance: 0 };
  const pause = Math.max(
    0,
    Math.min(Math.floor(d.pauseMs * SHARE), d.pauseMs - MIN_PAUSE)
  );
  if (shot.dialogue?.trim()) return { pause, performance: 0 };
  const length = shot.endMs - shot.startMs;
  const room = Math.max(0, length - MIN_SILENT_SHOT);
  const less = Math.min(pause, room);
  return {
    pause: less,
    // 镜长由动作和停顿相加得出。更长的旧镜头不按动作时长缩，避免算错。
    performance:
      d.performanceMs + d.pauseMs === length
        ? Math.min(Math.floor(d.performanceMs * SHARE), room - less)
        : 0,
  };
}

/** 超出目标上限时收紧节奏。不需要或收不动时返回 undefined。 */
export function tightenBoard(board: TimedEpisode): TimedEpisode | undefined {
  const over = board.durationMs - board.options.maxSec * 1000;
  if (over <= 0) return;
  const total = board.scenes
    .flatMap((s) => s.segments.flatMap((g) => g.shots))
    .map(spare)
    .reduce((sum, s) => sum + s.pause + s.performance, 0);
  if (!total) return;
  const ratio = Math.min(1, over / total);
  const cut = (ms: number) => Math.min(ms, Math.ceil(ms * ratio));
  const shorter = (shot: TimedShot): TimedShot => {
    const s = spare(shot);
    const pause = cut(s.pause);
    const performance = cut(s.performance);
    if (!pause && !performance) return shot;
    return {
      ...shot,
      endMs: shot.endMs - pause - performance,
      direction: {
        ...shot.direction!,
        pauseMs: shot.direction!.pauseMs - pause,
        performanceMs: shot.direction!.performanceMs - performance,
      },
    };
  };
  const next = rebaseBoard({
    ...board,
    scenes: board.scenes.map((scene) => ({
      ...scene,
      segments: scene.segments.map((g) => ({
        ...g,
        shots: g.shots.map(shorter),
      })),
    })),
  });
  // 没有人工段落说明时按新时长重新分段，避免留下过短的生成段。
  return {
    ...next,
    scenes: next.scenes.map((scene) =>
      scene.segments.some((g) => g.hook || g.function || g.blocking)
        ? scene
        : {
            ...scene,
            segments: segmentShots(
              scene.id,
              scene.segments.flatMap((g) => g.shots),
              board.options.clipSec
            ),
          }
    ),
  };
}

/** 作者决定按现在的时长做。只放宽本集上限，不改镜头。 */
export function keepBoardLength(board: TimedEpisode): TimedEpisode {
  const maxSec = Math.ceil(board.durationMs / 1000);
  return timedEpisodeSchema.parse({
    ...board,
    options: { ...board.options, maxSec },
    warnings: board.warnings.filter((w) => !isTimedDurationWarning(w)),
  });
}

export const overLength = (board: TimedEpisode) =>
  timedDurationWarning(board.durationMs, board.options)?.includes("超出")
    ? Math.ceil(board.durationMs / 1000 - board.options.maxSec)
    : 0;
