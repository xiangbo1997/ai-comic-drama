"use client";

import { useEffect, useMemo, useState } from "react";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  videoBoardDirectionSchema,
  type VideoBoardDirection,
  type VideoBoardShot,
} from "@/lib/video-board-direction";

const button =
  "min-h-9 rounded-md border border-border bg-background px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-60";

type BlockingPreviewPanelProps = {
  cards: VideoBoardCard[];
  onChangeShot?: (
    cardId: string,
    shotIndex: number,
    direction: VideoBoardDirection
  ) => void;
};

type SceneActor = { name: string; position: string; facing: string };

function directionOf(card: VideoBoardCard) {
  const parsed = videoBoardDirectionSchema.safeParse(card.direction);
  return parsed.success ? parsed.data : undefined;
}

function shotDuration(shot: VideoBoardShot) {
  return Math.max(0.1, shot.seconds ?? 4);
}

function parsePlacement(position: string | undefined, index: number) {
  const normalized = (position ?? "").toLowerCase();
  if (normalized.includes("左")) return 18;
  if (normalized.includes("右")) return 82;
  if (normalized.includes("中") || normalized.includes("center")) return 50;
  return 20 + ((index * 29) % 60);
}

function currentState(shot: VideoBoardShot | undefined) {
  return shot?.stateBefore ?? shot?.continuityPlan?.offscreenBefore;
}

function blockingActors(shot: VideoBoardShot | undefined): SceneActor[] {
  return (currentState(shot)?.characters ?? []).map((actor) => ({
    name: actor.name,
    position: actor.position,
    facing: actor.facing,
  }));
}

/**
 * 免费的走位与机位预演。它直接读取并写回画板里的导演状态，不调用生成通道。
 * 预演图使用相对位置，输入文字仍保留原始站位描述，便于后续 C6/D7 继续核对。
 */
export function BlockingPreviewPanel({
  cards,
  onChangeShot,
}: BlockingPreviewPanelProps) {
  const entries = useMemo(
    () =>
      cards.flatMap((card) => {
        const direction = directionOf(card);
        return direction
          ? direction.shots.map((shot, shotIndex) => ({
              card,
              direction,
              shot,
              shotIndex,
            }))
          : [];
      }),
    [cards]
  );
  const [entryIndex, setEntryIndex] = useState(0);
  const [mode, setMode] = useState<"flat" | "space">("flat");
  const [playing, setPlaying] = useState(false);
  const entry = entries[Math.min(entryIndex, Math.max(0, entries.length - 1))];
  const actors = blockingActors(entry?.shot);
  const props = currentState(entry?.shot)?.props ?? [];

  useEffect(() => {
    if (!playing || entries.length < 2) return;
    const timer = window.setTimeout(
      () => {
        setEntryIndex((value) => (value + 1) % entries.length);
      },
      shotDuration(entry?.shot) * 1000
    );
    return () => window.clearTimeout(timer);
  }, [playing, entry?.shot, entries.length]);

  if (!entries.length)
    return (
      <section className="border-border bg-card rounded-xl border p-4 text-sm">
        <h2 className="font-medium">走位与机位预演</h2>
        <p className="text-muted-foreground mt-2">
          先在导演设置中补充至少一镜的站位、道具和机位，保存后可在这里免费预演。
        </p>
      </section>
    );

  const updateShot = (patch: Partial<VideoBoardShot>) => {
    if (!entry || !onChangeShot) return;
    const direction = {
      ...entry.direction,
      shots: entry.direction.shots.map((shot, index) =>
        index === entry.shotIndex ? { ...shot, ...patch } : shot
      ),
    };
    onChangeShot(entry.card.id, entry.shotIndex, direction);
  };
  const updateActorPosition = (name: string, position: string) => {
    if (!entry || !onChangeShot) return;
    const state = currentState(entry.shot);
    if (!state) return;
    const nextState = {
      ...state,
      characters: state.characters.map((actor) =>
        actor.name === name ? { ...actor, position } : actor
      ),
    };
    updateShot({ stateBefore: nextState });
  };

  return (
    <section
      aria-label="走位与机位预演"
      className="border-border bg-card space-y-3 rounded-xl border p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">走位与机位预演</h2>
          <p className="text-muted-foreground mt-1 text-xs">
            免费读取当前导演状态，检查人物左右、道具持有和镜头位置。修改后会标记为未保存。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            className={button}
            onClick={() => setPlaying((value) => !value)}
          >
            {playing ? "暂停预演" : "按时间播放"}
          </button>
          <button
            className={button}
            onClick={() =>
              setMode((value) => (value === "flat" ? "space" : "flat"))
            }
          >
            {mode === "flat" ? "切换空间视图" : "切换平面视图"}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label>
          预演镜头
          <select
            className="border-border bg-background ml-2 rounded border px-2 py-1"
            value={entryIndex}
            onChange={(event) => {
              setPlaying(false);
              setEntryIndex(Number(event.target.value));
            }}
          >
            {entries.map((item, index) => (
              <option key={`${item.card.id}-${item.shotIndex}`} value={index}>
                {item.card.title} · 镜 {item.shotIndex + 1}
              </option>
            ))}
          </select>
        </label>
        <span className="text-muted-foreground">
          {entry ? `${shotDuration(entry.shot).toFixed(1)} 秒` : ""}
        </span>
      </div>
      <div
        className={`border-border relative min-h-64 overflow-hidden rounded-lg border bg-gradient-to-b from-slate-700 to-slate-950 ${
          mode === "space" ? "[perspective:700px]" : ""
        }`}
      >
        <div
          className={`absolute inset-5 rounded border border-white/20 ${
            mode === "space" ? "[transform:rotateX(55deg)_translateY(15%)]" : ""
          }`}
        />
        <div className="absolute top-3 left-3 rounded bg-black/50 px-2 py-1 text-xs text-white">
          机位 · {entry?.shot.position || "待补充"}
        </div>
        {actors.map((actor, index) => (
          <div
            key={`${actor.name}-${index}`}
            className="absolute bottom-10 -translate-x-1/2 text-center text-white"
            style={{ left: `${parsePlacement(actor.position, index)}%` }}
          >
            <div className="mx-auto h-10 w-10 rounded-full border-2 border-sky-200 bg-sky-500/80" />
            <div className="mt-1 rounded bg-black/60 px-2 py-1 text-xs">
              {actor.name}
              <br />
              <span className="text-sky-200">{actor.facing || "朝向待核"}</span>
            </div>
          </div>
        ))}
        {props.map((prop, index) => (
          <div
            key={`${prop.name}-${index}`}
            className="absolute bottom-24 -translate-x-1/2 rounded bg-amber-500/80 px-2 py-1 text-xs text-black"
            style={{
              left: `${parsePlacement(prop.position, index + actors.length)}%`,
            }}
          >
            {prop.name}
            {prop.holder ? ` · ${prop.holder}持有` : ""}
          </div>
        ))}
        {entry?.shot.continuityPlan?.dialogue && (
          <div className="absolute right-3 bottom-3 left-3 rounded bg-black/70 px-3 py-2 text-center text-xs text-white">
            {entry.shot.continuityPlan.dialogue}
          </div>
        )}
        <div className="absolute top-3 right-3 rounded bg-black/50 px-2 py-1 text-xs text-white">
          {entry?.shot.axis === "neutral"
            ? "中性轴"
            : `轴线 ${entry?.shot.axis || "待补"}`}
        </div>
      </div>
      {entry && (
        <div className="grid gap-3 text-sm md:grid-cols-2">
          <label>
            机位描述
            <input
              className="border-border bg-background mt-1 w-full rounded border px-2 py-1.5"
              value={entry.shot.position ?? ""}
              disabled={!onChangeShot}
              onChange={(event) => updateShot({ position: event.target.value })}
              placeholder="例如：桌边平视，朝向窗户"
            />
          </label>
          <label>
            走位说明
            <input
              className="border-border bg-background mt-1 w-full rounded border px-2 py-1.5"
              value={entry.shot.blocking ?? ""}
              disabled={!onChangeShot}
              onChange={(event) => updateShot({ blocking: event.target.value })}
              placeholder="例如：她从左侧走到桌前停下"
            />
          </label>
          {actors.map((actor) => (
            <label key={actor.name}>
              {actor.name}站位
              <input
                className="border-border bg-background mt-1 w-full rounded border px-2 py-1.5"
                value={actor.position}
                disabled={!onChangeShot}
                onChange={(event) =>
                  updateActorPosition(actor.name, event.target.value)
                }
              />
            </label>
          ))}
        </div>
      )}
    </section>
  );
}
