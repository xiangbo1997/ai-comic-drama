import { segmentShots } from "./segment-planning";
import { resolveIdentity } from "./episode-identity";
import { inspectShotCut, inspectShotState } from "./shot-continuity";
import { estimateSpeechSeconds } from "./shot-timing";
import { SPEECH_RATE_PLAN } from "./speech-rate";
import {
  assertBoardTiming,
  buildTimedEpisode,
  isTimedDurationWarning,
  parseTraditionalScript,
  timedDurationWarning,
  timedEpisodeSchema,
  timedSpeechDelivery,
  beatDurationMs,
  timedSpeechBudgetMs,
  type SourceScene,
  type TimedDocument,
  type TimedEpisode,
  type TimedScene,
  type TimedSegment,
  type TimedShot,
} from "./timed-storyboard";

export type ShotEdit = Partial<
  Pick<
    TimedShot,
    | "visual"
    | "shotSize"
    | "camera"
    | "lighting"
    | "sound"
    | "continuity"
    | "dialogue"
    | "speaker"
    | "locked"
  >
> & { durationMs?: number; measuredSpeechMs?: number | null };

function duration(shot: TimedShot) {
  return shot.endMs - shot.startMs;
}

export function timedProductionSeconds(shot: TimedShot) {
  return Math.max(
    1,
    Math.round(shot.endMs / 1000) - Math.round(shot.startMs / 1000)
  );
}

export type StoryboardIssue =
  | {
      kind: "speech";
      sceneId: string;
      shotId: string;
      sourceLine?: number;
      requiredMs: number;
      availableMs: number;
      measured: boolean;
    }
  | { kind: "continuity"; sceneId: string };

export function inspectStoryboardTiming(
  board: TimedEpisode,
  { forProduction = false } = {}
): StoryboardIssue[] {
  return board.scenes.flatMap((scene) => {
    const issues: StoryboardIssue[] = scene.reviewAfterEdit
      ? [{ kind: "continuity", sceneId: scene.id }]
      : [];
    for (const segment of scene.segments)
      for (const shot of segment.shots) {
        if (!shot.dialogue?.trim()) continue;
        const rate = shot.direction?.speechRate;
        const speechMs = Math.round(
          estimateSpeechSeconds(shot.dialogue) *
            1000 *
            (rate ? SPEECH_RATE_PLAN / rate : 1)
        );
        const beatMs = shot.direction
          ? (shot.dialogue.match(/[，、,：:；;。？！?!…]/gu) ?? []).length * 130
          : 0;
        const requiredMs = shot.measuredSpeechMs ?? speechMs + beatMs;
        const availableMs = forProduction
          ? Math.min(duration(shot), timedProductionSeconds(shot) * 1000)
          : duration(shot);
        if (requiredMs > availableMs + (shot.measuredSpeechMs ? 0 : 20))
          issues.push({
            kind: "speech",
            sceneId: scene.id,
            shotId: shot.id,
            sourceLine: shot.sourceLine,
            requiredMs,
            availableMs,
            measured: shot.measuredSpeechMs !== undefined,
          });
      }
    return issues;
  });
}

export function inspectStoryboardCuts(board: TimedEpisode) {
  const issues: {
    shotId: string;
    previousId?: string;
    timeMs: number;
    details: string[];
  }[] = [];
  let coveredUntil = 0;
  for (const scene of board.scenes) {
    let previous: TimedShot | undefined;
    for (const current of scene.segments.flatMap(({ shots }) => shots)) {
      const details: string[] = [];
      if (current.startMs !== coveredUntil)
        details.push(
          current.startMs > coveredUntil
            ? `画面缺口 ${(current.startMs - coveredUntil) / 1000}s`
            : `画面重叠 ${(coveredUntil - current.startMs) / 1000}s`
        );
      const notes = inspectShotState(current.stateBefore, current.stateAfter);
      if (previous)
        notes.push(
          ...inspectShotCut(
            {
              axis: previous.direction?.axisSide,
              stateAfter: previous.stateAfter,
            },
            {
              axis: current.direction?.axisSide,
              stateBefore: current.stateBefore,
            }
          )
        );
      details.push(...notes.map(({ message }) => message));
      if (details.length)
        issues.push({
          shotId: current.id,
          previousId: previous?.id,
          timeMs: current.startMs,
          details,
        });
      coveredUntil = Math.max(coveredUntil, current.endMs);
      previous = current;
    }
  }
  return issues;
}

export function timedDirectorProductionIssue(board: TimedEpisode) {
  const preset = board.options.skill === "seedance_15";
  if (preset && board.scenes.some(({ initialState }) => !initialState))
    return "请先生成并保存即梦 15 秒导演稿。";
  if (!board.scenes.some(({ initialState }) => initialState)) return;
  if (timedDurationWarning(board.durationMs, board.options))
    return "分镜时长超出制作目标，请先重排镜头。";
  for (const { segments } of board.scenes) {
    for (const segment of segments) {
      if (
        preset &&
        (segment.endMs - segment.startMs !== 15000 ||
          segment.shots.length < 3 ||
          segment.shots.length > 5 ||
          segment.shots.some(
            (shot) => duration(shot) < 2500 || duration(shot) > 5000
          ))
      )
        return `${segment.id} 需要 15 秒、3–5 镜，单镜 2.5–5 秒。请重排本段。`;
      for (const shot of segment.shots) {
        if (shot.evidenceLayers?.some(({ endMs }) => endMs > duration(shot)))
          return `${shot.id} 的文字图层超出镜长，请重排或调整图层时间。`;
      }
    }
  }
}

export function verifyStoryboardContinuity(
  board: TimedEpisode,
  sceneId: string
) {
  return {
    ...board,
    scenes: board.scenes.map((scene) =>
      scene.id === sceneId ? { ...scene, reviewAfterEdit: undefined } : scene
    ),
  };
}

export function rebaseBoard(board: TimedEpisode): TimedEpisode {
  let cursor = 0;
  const cap = board.options.clipSec * 1000;
  const scenes = board.scenes.map((scene): TimedScene => {
    const segments: TimedSegment[] = [];
    const reserved = new Set(scene.segments.map((segment) => segment.id));
    let nextId = 1;
    for (const origin of scene.segments) {
      let open: TimedSegment | undefined;
      for (const shot of origin.shots) {
        const length = duration(shot);
        if (!Number.isInteger(length) || length <= 0 || length > cap)
          throw new Error(
            `${shot.id} 镜长须大于 0，且在 ${board.options.clipSec} 秒的段长内。`
          );
        if (!open || cursor + length - open.startMs > cap) {
          let id = origin.id;
          if (open) {
            do id = `${origin.id}/P${nextId++}`;
            while (reserved.has(id));
            reserved.add(id);
          }
          open = { ...origin, id, startMs: cursor, endMs: cursor, shots: [] };
          segments.push(open);
        }
        open.shots.push({ ...shot, startMs: cursor, endMs: cursor + length });
        cursor += length;
        open.endMs = cursor;
      }
    }
    return { ...scene, segments };
  });
  const warnings = board.warnings.filter(
    (text) => !isTimedDurationWarning(text)
  );
  const durationWarning = timedDurationWarning(cursor, board.options);
  if (durationWarning) warnings.push(durationWarning);
  const result = timedEpisodeSchema.parse({
    ...board,
    scenes,
    durationMs: cursor,
    warnings,
  });
  assertBoardTiming(result);
  return result;
}

/** 只重新决定哪几镜放一段。镜头内容、时长和编号都不动，也不调用模型。 */
export function resegmentBoard(
  board: TimedEpisode,
  clipSec: number
): TimedEpisode {
  const long = board.scenes
    .flatMap(({ segments }) => segments.flatMap(({ shots }) => shots))
    .find((shot) => duration(shot) > clipSec * 1000);
  if (long)
    throw new Error(
      `${long.id} 一镜就有 ${duration(long) / 1000} 秒，放不进 ${clipSec} 秒的一段。请先把这一镜改短或拆开。`
    );
  const result = timedEpisodeSchema.parse({
    ...board,
    options: { ...board.options, clipSec },
    scenes: board.scenes.map((scene) => ({
      ...scene,
      segments: segmentShots(
        scene.id,
        scene.segments.flatMap(({ shots }) => shots),
        clipSec
      ),
    })),
  });
  assertBoardTiming(result);
  return result;
}

export function applyShotEdits(
  board: TimedEpisode,
  edits: Record<string, ShotEdit>,
  dialogueEditable: boolean
) {
  const scenes = board.scenes.map((scene) => ({
    ...scene,
    reviewAfterEdit:
      scene.reviewAfterEdit ||
      (scene.initialState &&
        scene.segments.some(({ shots }) =>
          shots.some((shot) => {
            const edit = edits[shot.id];
            return edit && Object.keys(edit).some((key) => key !== "locked");
          })
        )) ||
      undefined,
    segments: scene.segments.map((segment) => ({
      ...segment,
      shots: segment.shots.map((shot) => {
        const edit = Object.hasOwn(edits, shot.id) ? edits[shot.id] : undefined;
        if (!edit) return shot;
        const { durationMs, measuredSpeechMs, ...fields } = edit;
        if (
          !dialogueEditable &&
          (fields.dialogue !== undefined || fields.speaker !== undefined)
        )
          throw new Error("此镜的对白来自原文，请先改剧本正文。");
        const changedText =
          (fields.dialogue !== undefined &&
            fields.dialogue !== shot.dialogue) ||
          (fields.speaker !== undefined && fields.speaker !== shot.speaker);
        const revised: TimedShot = {
          ...shot,
          ...fields,
          endMs: shot.startMs + (durationMs ?? duration(shot)),
          measuredSpeechMs: changedText
            ? undefined
            : measuredSpeechMs === null
              ? undefined
              : (measuredSpeechMs ?? shot.measuredSpeechMs),
        };
        if (changedText && (shot.speakerId || shot.castIdentities)) {
          revised.speakerId = revised.dialogue
            ? resolveIdentity(revised.speaker ?? "", shot.castIdentities ?? [])
                ?.id
            : undefined;
        }
        const direction = revised.direction;
        if (
          measuredSpeechMs !== undefined &&
          !changedText &&
          revised.dialogue &&
          durationMs === undefined
        ) {
          const oldSpeech = timedSpeechBudgetMs(shot, direction?.speechRate);
          const speech = timedSpeechBudgetMs(revised, direction?.speechRate);
          const nonSpeech =
            direction?.performanceMs ?? Math.max(0, duration(shot) - oldSpeech);
          revised.endMs =
            shot.startMs +
            beatDurationMs(speech, nonSpeech, direction?.pauseMs ?? 0);
        }
        if (
          direction?.audio &&
          (changedText || measuredSpeechMs !== undefined)
        ) {
          const delivery = timedSpeechDelivery(
            revised.speaker,
            revised.dialogue,
            direction.characters.map((actor) => actor.name),
            revised.castIdentities
          );
          const start = direction.audio.speechStartMs ?? 0;
          revised.direction = {
            ...direction,
            audio: {
              ...direction.audio,
              delivery,
              speechStartMs: delivery === "silent" ? undefined : start,
              speechEndMs:
                delivery === "silent"
                  ? undefined
                  : start + timedSpeechBudgetMs(revised, direction.speechRate),
            },
          };
        }
        return revised;
      }),
    })),
  }));
  return rebaseBoard({ ...board, scenes });
}

function sceneLines(scene: SourceScene) {
  return scene.lines.map(({ kind, text, speaker }) => [kind, text, speaker]);
}

const sceneLocked = (scene: TimedScene) =>
  scene.segments.some(({ shots }) => shots.some(({ locked }) => locked));

/** 每一场都有锁定的镜头，整集没有可以重排的地方。 */
export function everySceneLocked(board?: TimedEpisode) {
  return !!board && board.scenes.every(sceneLocked);
}

/** 重做一集时，有锁定镜头的场次整场照旧，其余场次用新的。 */
export function keepLockedScenes(
  next: TimedEpisode,
  previous?: TimedEpisode
): TimedEpisode {
  const kept = new Map(
    previous?.scenes.filter(sceneLocked).map((scene) => [scene.id, scene])
  );
  if (!kept.size) return next;
  if ([...kept.keys()].some((id) => !next.scenes.some((s) => s.id === id)))
    throw new Error("锁定镜头所在的场次在剧本里找不到了，解锁后才能重做。");
  return rebaseBoard({
    ...next,
    scenes: next.scenes.map((scene) => kept.get(scene.id) ?? scene),
  });
}

function sameScene(left: SourceScene, right: SourceScene) {
  return (
    JSON.stringify([
      left.location,
      left.characters,
      left.props,
      sceneLines(left),
    ]) ===
    JSON.stringify([
      right.location,
      right.characters,
      right.props,
      sceneLines(right),
    ])
  );
}

function rebindScene(
  scene: TimedScene,
  old: SourceScene,
  next: SourceScene
): TimedScene {
  const mapping = new Map(
    old.lines.map((line, index) => [line.line, next.lines[index].line])
  );
  return {
    ...scene,
    segments: scene.segments.map((segment) => ({
      ...segment,
      shots: segment.shots.map((shot) => ({
        ...shot,
        sourceLine:
          shot.sourceLine === undefined
            ? undefined
            : mapping.get(shot.sourceLine),
        actionRefs: shot.actionRefs?.map((reference) => ({
          ...reference,
          line: mapping.get(reference.line) ?? reference.line,
        })),
      })),
    })),
  };
}

function replaceChangedLines(
  previous: TimedScene,
  generated: TimedScene,
  old: SourceScene,
  next: SourceScene
): TimedScene | null {
  const identicalMetadata = sameScene(
    { ...old, lines: [] },
    { ...next, lines: [] }
  );
  if (!identicalMetadata || old.lines.length !== next.lines.length) return null;
  const changed = new Map<number, TimedShot[]>();
  const newShots = generated.segments.flatMap((segment) => segment.shots);
  const oldShots = previous.segments.flatMap((segment) => segment.shots);
  for (const [index, line] of old.lines.entries()) {
    const updated = next.lines[index];
    if (
      line.kind === updated.kind &&
      line.text === updated.text &&
      line.speaker === updated.speaker
    )
      continue;
    if (
      line.kind !== "speech" ||
      updated.kind !== "speech" ||
      line.speaker !== updated.speaker
    )
      return null;
    const replacements = newShots.filter(
      (shot) => shot.sourceLine === updated.line
    );
    const originals = oldShots.filter((shot) => shot.sourceLine === line.line);
    if (
      !replacements.length ||
      replacements.length !== originals.length ||
      originals.some((shot) => shot.actionRefs?.length)
    )
      return null;
    changed.set(updated.line, replacements);
  }
  const rebound = rebindScene(previous, old, next);
  return {
    ...rebound,
    segments: rebound.segments.map((segment) => ({
      ...segment,
      shots: segment.shots.map((shot) => {
        const replacement =
          shot.sourceLine && changed.get(shot.sourceLine)?.shift();
        return replacement ? { ...replacement, id: shot.id } : shot;
      }),
    })),
  };
}

export function updateStoryboardSource(
  previous: TimedDocument,
  next: TimedDocument
) {
  let rebuiltSceneCount = 0;
  let reusedSceneCount = 0;
  let replacedLockedShots = 0;
  if (previous.mode !== "script" || next.mode !== "script")
    return {
      document: next,
      rebuiltSceneCount,
      reusedSceneCount,
      replacedLockedShots,
    };

  const oldEpisodes = parseTraditionalScript(previous.source).episodes;
  const nextEpisodes = parseTraditionalScript(next.source).episodes;
  const before = new Map(oldEpisodes.map((episode) => [episode.id, episode]));
  const oldBoards = new Map(
    previous.boards.map((board) => [board.episodeId, board])
  );
  const nextEpisodeIds = new Set(nextEpisodes.map((episode) => episode.id));
  const countLocked = (scene: TimedScene) =>
    scene.segments.reduce(
      (sum, segment) =>
        sum + segment.shots.filter((shot) => shot.locked).length,
      0
    );
  for (const board of previous.boards)
    if (!nextEpisodeIds.has(board.episodeId))
      replacedLockedShots += board.scenes.reduce(
        (sum, scene) => sum + countLocked(scene),
        0
      );
  const orderChanged =
    JSON.stringify(oldEpisodes.map((episode) => episode.id)) !==
    JSON.stringify(nextEpisodes.map((episode) => episode.id));

  // 章节间可能承接同一物件或信息。已变更点之后保留镜头并要求复核连戏。
  let downstream = false;
  const boards = nextEpisodes.flatMap((episode) => {
    const existing = oldBoards.get(episode.id);
    const old = before.get(episode.id);
    const nextScenes = episode.scenes.filter((scene) => scene.lines.length);
    if (!old || !existing || !nextScenes.length) {
      const same =
        old &&
        old.scenes.length === episode.scenes.length &&
        old.scenes.every(
          (scene, index) =>
            scene.id === episode.scenes[index].id &&
            sameScene(scene, episode.scenes[index])
        );
      if (!same) downstream = true;
      if (existing && !nextScenes.length)
        replacedLockedShots += existing.scenes.reduce(
          (sum, scene) => sum + countLocked(scene),
          0
        );
      return [];
    }
    const oldScenes = new Map(old.scenes.map((scene) => [scene.id, scene]));
    const oldShots = new Map(existing.scenes.map((scene) => [scene.id, scene]));
    const nextIds = new Set(nextScenes.map((scene) => scene.id));
    replacedLockedShots += existing.scenes
      .filter((scene) => !nextIds.has(scene.id))
      .reduce((sum, scene) => sum + countLocked(scene), 0);
    const reordered =
      existing.scenes
        .filter((scene) => nextIds.has(scene.id))
        .map((scene) => scene.id)
        .join("\n") !==
      nextScenes
        .filter((scene) => oldShots.has(scene.id))
        .map((scene) => scene.id)
        .join("\n");
    if (
      reordered ||
      old.scenes.some((scene) => scene.lines.length && !nextIds.has(scene.id))
    )
      downstream = true;
    let changedHere = false;
    const scenes = nextScenes.map((sourceScene) => {
      const oldSource = oldScenes.get(sourceScene.id);
      const earlier = oldShots.get(sourceScene.id);
      if (oldSource && earlier && sameScene(oldSource, sourceScene)) {
        reusedSceneCount++;
        const retained = rebindScene(earlier, oldSource, sourceScene);
        return downstream || orderChanged
          ? { ...retained, reviewAfterEdit: true }
          : retained;
      }
      downstream = true;
      changedHere = true;
      rebuiltSceneCount++;
      const generated = buildTimedEpisode(
        { ...episode, scenes: [sourceScene] },
        existing.options,
        undefined,
        { fitDuration: false }
      ).scenes[0];
      const revised =
        oldSource && earlier
          ? replaceChangedLines(earlier, generated, oldSource, sourceScene)
          : null;
      if (earlier)
        replacedLockedShots +=
          countLocked(earlier) - (revised ? countLocked(revised) : 0);
      return { ...(revised ?? generated), reviewAfterEdit: true };
    });
    return [
      rebaseBoard({
        ...existing,
        title: episode.title,
        warnings: changedHere ? [] : existing.warnings,
        scenes,
      }),
    ];
  });
  return {
    document: { ...next, boards },
    rebuiltSceneCount,
    reusedSceneCount,
    replacedLockedShots,
  };
}
