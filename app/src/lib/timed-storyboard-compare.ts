import type {
  TimedDocument,
  TimedEpisode,
  TimedShot,
} from "./timed-storyboard";

/** 比较的内容和顺序，也是界面显示的名称。 */
const SHOT_FIELDS = [
  ["visual", "画面"],
  ["action", "动作"],
  ["shotSize", "景别"],
  ["camera", "运镜"],
  ["lighting", "光线"],
  ["sound", "声音"],
  ["speaker", "说话人"],
  ["dialogue", "对白"],
  ["continuity", "连戏"],
] as const;

export interface ShotFieldChange {
  label: string;
  before: string;
  after: string;
}
export interface ShotChange {
  shotId: string;
  sceneId: string;
  kind: "added" | "removed" | "changed";
  /** 新增和删除时用来认出是哪一镜。 */
  summary: string;
  fields: ShotFieldChange[];
}
export interface EpisodeChange {
  episodeId: string;
  title: string;
  kind: "added" | "removed" | "changed";
  beforeMs: number;
  afterMs: number;
  /** 镜头之外的变化，例如标题和场次说明。 */
  notes: string[];
  shots: ShotChange[];
}
export interface StoryboardComparison {
  beforeMs: number;
  afterMs: number;
  sourceChanged: boolean;
  episodes: EpisodeChange[];
}

type PlacedShot = { sceneId: string; shot: TimedShot };

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;
const spoken = (shot: TimedShot) =>
  shot.dialogueLines?.length
    ? shot.dialogueLines
        .map(({ originalLabel, text }) => `${originalLabel}：${text}`)
        .join("\n")
    : (shot.dialogue ?? "");
const fieldText = (
  shot: TimedShot,
  key: (typeof SHOT_FIELDS)[number][0]
): string =>
  key === "dialogue" ? spoken(shot) : String(shot[key] ?? "").trim();

const placeShots = (board: TimedEpisode): PlacedShot[] =>
  board.scenes.flatMap(({ id, segments }) =>
    segments.flatMap(({ shots }) =>
      shots.map((shot) => ({ sceneId: id, shot }))
    )
  );
const summary = (shot: TimedShot) =>
  (shot.visual || shot.action || spoken(shot)).trim().slice(0, 80);

function compareShot(before: TimedShot, after: TimedShot): ShotFieldChange[] {
  const fields: ShotFieldChange[] = SHOT_FIELDS.flatMap(([key, label]) => {
    const values = [fieldText(before, key), fieldText(after, key)];
    return values[0] === values[1]
      ? []
      : [{ label, before: values[0], after: values[1] }];
  });
  // 只比较时长。前面的镜头变长会让后面所有镜头的起点移动，逐条列出没有意义。
  const lengths = [before, after].map(({ startMs, endMs }) => endMs - startMs);
  if (lengths[0] !== lengths[1])
    fields.push({
      label: "时长",
      before: seconds(lengths[0]),
      after: seconds(lengths[1]),
    });
  if (!!before.locked !== !!after.locked)
    fields.push({
      label: "锁定",
      before: before.locked ? "已锁定" : "未锁定",
      after: after.locked ? "已锁定" : "未锁定",
    });
  return fields;
}

function compareEpisode(before: TimedEpisode, after: TimedEpisode) {
  const oldShots = new Map(
    placeShots(before).map((placed) => [placed.shot.id, placed])
  );
  const nextShots = placeShots(after);
  const nextIds = new Set(nextShots.map(({ shot }) => shot.id));
  const shots: ShotChange[] = nextShots.flatMap(
    ({ sceneId, shot }): ShotChange[] => {
      const old = oldShots.get(shot.id);
      if (!old)
        return [
          {
            shotId: shot.id,
            sceneId,
            kind: "added",
            summary: summary(shot),
            fields: [],
          },
        ];
      const fields = compareShot(old.shot, shot);
      return fields.length
        ? [
            {
              shotId: shot.id,
              sceneId,
              kind: "changed" as const,
              summary: summary(shot),
              fields,
            },
          ]
        : [];
    }
  );
  for (const { sceneId, shot } of oldShots.values())
    if (!nextIds.has(shot.id))
      shots.push({
        shotId: shot.id,
        sceneId,
        kind: "removed",
        summary: summary(shot),
        fields: [],
      });

  const notes: string[] = [];
  if (before.title !== after.title)
    notes.push(`标题由“${before.title}”改为“${after.title}”`);
  const oldScenes = new Map(before.scenes.map((scene) => [scene.id, scene]));
  for (const scene of after.scenes) {
    const old = oldScenes.get(scene.id);
    if (!old) continue;
    const changed = [
      old.location !== scene.location && "地点",
      old.anchor !== scene.anchor && "空间基准",
      old.opening !== scene.opening && "开场状态",
      old.characters.join() !== scene.characters.join() && "人物",
      old.props.join() !== scene.props.join() && "道具",
    ].filter(Boolean);
    if (changed.length) notes.push(`${scene.id} 改了${changed.join("、")}`);
  }
  const kept = nextShots
    .map(({ shot }) => shot.id)
    .filter((id) => oldShots.has(id));
  const previousOrder = [...oldShots.keys()].filter((id) => nextIds.has(id));
  if (kept.join("\n") !== previousOrder.join("\n"))
    notes.push("镜头顺序有调整");
  return { notes, shots };
}

/** 按集编号和镜头编号配对。编号变了的镜头按一删一增列出，不猜测对应关系。 */
export function compareTimedDocuments(
  before: TimedDocument,
  after: TimedDocument
): StoryboardComparison {
  const total = (document: TimedDocument) =>
    document.boards.reduce((sum, { durationMs }) => sum + durationMs, 0);
  const old = new Map(before.boards.map((board) => [board.episodeId, board]));
  const next = new Set(after.boards.map(({ episodeId }) => episodeId));
  const episodes: EpisodeChange[] = after.boards.flatMap(
    (board): EpisodeChange[] => {
      const previous = old.get(board.episodeId);
      const base = {
        episodeId: board.episodeId,
        title: board.title,
        afterMs: board.durationMs,
      };
      if (!previous)
        return [
          {
            ...base,
            kind: "added" as const,
            beforeMs: 0,
            notes: [],
            shots: [],
          },
        ];
      const { notes, shots } = compareEpisode(previous, board);
      return notes.length || shots.length
        ? [
            {
              ...base,
              kind: "changed" as const,
              beforeMs: previous.durationMs,
              notes,
              shots,
            },
          ]
        : [];
    }
  );
  for (const board of before.boards)
    if (!next.has(board.episodeId))
      episodes.push({
        episodeId: board.episodeId,
        title: board.title,
        kind: "removed",
        beforeMs: board.durationMs,
        afterMs: 0,
        notes: [],
        shots: [],
      });
  return {
    beforeMs: total(before),
    afterMs: total(after),
    sourceChanged: before.source !== after.source,
    episodes,
  };
}
