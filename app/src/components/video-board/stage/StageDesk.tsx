"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, Plus, Redo2, Undo2, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import {
  SHAPES,
  STAGE_COLORS,
  aspectOf,
  draftStage,
  fromOrbit,
  openStage,
  orbitOf,
  personAt,
  setMark,
  shapeNames,
  stageAt,
  stageIssues,
  stageLines,
  stageSeconds,
  type DirectorStage,
  type Shape,
  type StageCamera,
} from "@/lib/director-stage";
import { saveStage } from "@/lib/stage-change";
import { directClip } from "@/lib/video-clip-assets";
import type { VideoBoardCard } from "@/lib/video-board";
import { PlanView, samePick, type Picked } from "./PlanView";
import { SceneView, useStageScene } from "./SceneView";
import { StageActions, type StageChannel } from "./StageActions";
import { StageInspector } from "./StageInspector";
import type { StageView } from "./scene";

export type DeskMode = "stage" | "shoot";
const DESKS: [DeskMode, string][] = [
  ["stage", "站位"],
  ["shoot", "拍摄"],
];
const VIEWS: ["plan" | StageView, string][] = [
  ["plan", "俯视"],
  ["space", "立体"],
  ["front", "正面"],
  ["side", "侧面"],
];

/** 撤销和重做。拖动、拉滑块时同一个 key 算一步。 */
function useHistory(first: () => DirectorStage) {
  const [state, setState] = useState(() => ({
    past: [] as DirectorStage[],
    now: first(),
    next: [] as DirectorStage[],
    key: undefined as string | undefined,
  }));
  const change = useCallback(
    (now: DirectorStage, key?: string) =>
      setState((old) =>
        JSON.stringify(old.now) === JSON.stringify(now)
          ? { ...old, key }
          : {
              past:
                key && key === old.key
                  ? old.past
                  : [...old.past.slice(-80), old.now],
              now,
              next: [],
              key,
            }
      ),
    []
  );
  const undo = () =>
    setState((old) =>
      old.past.length
        ? {
            past: old.past.slice(0, -1),
            now: old.past.at(-1)!,
            next: [old.now, ...old.next],
            key: undefined,
          }
        : old
    );
  const redo = () =>
    setState((old) =>
      old.next.length
        ? {
            past: [...old.past, old.now],
            now: old.next[0],
            next: old.next.slice(1),
            key: undefined,
          }
        : old
    );
  return { ...state, change, undo, redo };
}

/** 作者在拍摄导演台改过的秒数先叠在片段上，保存时才写回。 */
function withSeconds(card: VideoBoardCard, seconds: Record<number, number>) {
  const keys = Object.keys(seconds).map(Number);
  if (!keys.length) return card;
  const shots = [...(card.direction?.shots ?? [])];
  for (let i = shots.length; i <= Math.max(...keys); i++) shots.push({});
  return {
    ...card,
    direction: {
      shots: shots.map((shot, i) =>
        seconds[i] === undefined ? shot : { ...shot, seconds: seconds[i] }
      ),
    },
  };
}

/**
 * 站位导演台和拍摄导演台。站位定一个画面，拍摄定一个过程，
 * 同一份摆位、同一个窗口，随时能换过去。
 */
export function StageDesk({
  mode,
  card,
  previous,
  number,
  endpoint,
  channel,
  onMode,
  onClose,
  onUpdate,
}: {
  mode: DeskMode;
  card: VideoBoardCard;
  previous?: VideoBoardCard;
  number: number;
  endpoint: string;
  channel: StageChannel;
  onMode: (mode: DeskMode) => void;
  onClose: () => void;
  onUpdate: (change: (card: VideoBoardCard) => VideoBoardCard) => void;
}) {
  const history = useHistory(() => openStage(card, previous));
  const { now: stage, change } = history;
  // 写回文字时和它比，只写真正改过的。
  const [base, setBase] = useState(stage);
  const [times, setTimes] = useState<Record<number, number>>({});
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Picked>({ kind: "camera" });
  const [view, setView] = useState<"plan" | StageView>("plan");
  const [only, setOnly] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [asking, setAsking] = useState<"close" | "words">();
  const { scene, failed, loaded } = useStageScene();
  const live = useMemo(() => withSeconds(card, times), [card, times]);
  const aspect = aspectOf(card.aspectRatio);
  const count = stage.shots.length;
  const seconds = useMemo(() => stageSeconds(live, count), [live, count]);
  const lines = useMemo(() => stageLines(live, count), [live, count]);
  const issues = useMemo(() => stageIssues(stage, live), [stage, live]);
  const total = seconds.reduce((sum, item) => sum + item, 0);
  const starts = seconds.map((_, i) =>
    seconds.slice(0, i).reduce((sum, item) => sum + item, 0)
  );
  // 没在播、也没拖过时间轴时为空，显示这一镜的开头。
  const [at, setAt] = useState<number>();
  const [playing, setPlaying] = useState(false);
  const dirty =
    JSON.stringify(base) !== JSON.stringify(stage) ||
    Object.keys(times).length > 0;

  const shown =
    at === undefined
      ? index
      : Math.max(
          0,
          starts.findLastIndex((start) => at >= start - 0.001)
        );
  const inside = at === undefined ? 0 : at - starts[shown];
  const editing = picked.kind === "person" && !!picked.end;
  const frame = useMemo(
    () =>
      stageAt(
        stage,
        shown,
        at === undefined ? (editing ? 1 : 0) : inside / seconds[shown]
      ),
    [stage, shown, at, inside, seconds, editing]
  );
  const line = lines[shown]?.find(
    ({ start, end }) => inside >= start && inside < end
  );

  const clock = useRef({ total, at: 0 });
  useEffect(() => {
    clock.current.total = total;
  }, [total]);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      clock.current.at += (now - last) / 1000;
      last = now;
      if (clock.current.at >= clock.current.total) {
        setPlaying(false);
        setAt(undefined);
        return;
      }
      setAt(clock.current.at);
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [playing]);
  function play() {
    if (playing) {
      setPlaying(false);
      setIndex(shown);
      return;
    }
    clock.current.at = at ?? starts[index];
    setAt(clock.current.at);
    setPlaying(true);
  }
  function seek(value: number) {
    setPlaying(false);
    setAt(value);
    clock.current.at = value;
    setIndex(
      Math.max(
        0,
        starts.findLastIndex((start) => value >= start - 0.001)
      )
    );
  }
  function goShot(next: number) {
    setPlaying(false);
    setAt(undefined);
    setIndex(next);
    if (
      picked.kind === "person" &&
      (picked.end || !personAt(stage.shots[next], picked.id))
    )
      setPicked({ kind: "camera" });
  }
  const update = (next: DirectorStage, key?: string) => {
    setError("");
    setSaved("");
    setAt(undefined);
    setPlaying(false);
    change(next, key);
  };
  const setCamera = (camera: StageCamera, key?: string) =>
    update(
      {
        ...stage,
        shots: stage.shots.map((shot, i) =>
          i === index ? { ...shot, camera } : shot
        ),
      },
      key
    );
  const shot = stage.shots[index];

  function save(overwrite?: boolean) {
    const own = directClip(live, {});
    // 作者亲手改过整段文字，问过再重排，不悄悄盖掉。
    if (own.kept && overwrite === undefined) {
      setAsking("words");
      return false;
    }
    onUpdate(
      (current) =>
        saveStage(withSeconds(current, times), base, stage, overwrite).card
    );
    setBase(stage);
    setTimes({});
    setAsking(undefined);
    setError("");
    setSaved(
      overwrite === false
        ? "存好了。整段文字没动，站位和镜头只写进了“站位和镜头”里。"
        : "存好了，这一段的文字已经跟着改。"
    );
    return true;
  }
  const close = () => (dirty ? setAsking("close") : onClose());

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z")
        return;
      if (/^(?:INPUT|TEXTAREA)$/u.test((event.target as Element).tagName))
        return;
      event.preventDefault();
      if (event.shiftKey) history.redo();
      else history.undo();
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  });

  function addPerson() {
    let n = 1;
    while (stage.people.some(({ id }) => id === "p" + n)) n++;
    let order = 1;
    while (stage.people.some(({ name }) => name === "路人" + order)) order++;
    const used = new Set(stage.people.map(({ color }) => color));
    const person = {
      id: "p" + n,
      name: "路人" + order,
      color: (STAGE_COLORS.find(([value]) => !used.has(value)) ??
        STAGE_COLORS[n % STAGE_COLORS.length])[0],
      height: 1.7,
    };
    const spot = { x: 1.6, z: -0.8 };
    while (
      shot.people.some(
        ({ from }) => Math.hypot(from.x - spot.x, from.z - spot.z) < 0.6
      )
    )
      spot.x += 0.7;
    update({
      ...stage,
      people: [...stage.people, person],
      shots: stage.shots.map((one) => ({
        ...one,
        people: [
          ...one.people,
          { id: person.id, from: { ...spot, turn: 0, pose: "stand" as const } },
        ],
      })),
    });
    setPicked({ kind: "person", id: person.id });
  }
  function addProp(shape: Shape) {
    let n = 1;
    while (stage.props.some(({ id }) => id === "o" + n)) n++;
    const [w, h, d] = SHAPES[shape].size;
    update({
      ...stage,
      props: [
        ...stage.props,
        {
          id: "o" + n,
          name: SHAPES[shape].label,
          shape,
          x: 0,
          z: shape === "item" ? 0.6 : -1.6,
          ...(shape === "window" && { y: 0.9 }),
          turn: 0,
          w,
          h,
          d,
        },
      ],
    });
    setPicked({ kind: "prop", id: "o" + n });
  }
  const own = issues.filter((issue) => issue.shot === index);
  const chip = (active: boolean) =>
    `flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm ${active ? "border-primary bg-primary/10 font-medium" : "border-border bg-background hover:bg-secondary"}`;
  const overlay = (
    <>
      {line && at !== undefined && (
        <p className="pointer-events-none absolute inset-x-3 bottom-[12%] text-center text-sm font-medium text-white [text-shadow:0_1px_3px_rgb(0_0_0/.9)]">
          {line.speaker && `${line.speaker}：`}
          {line.text}
        </p>
      )}
      <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/55 px-2 py-0.5 text-xs text-white">
        镜头里，{card.aspectRatio}
      </span>
    </>
  );
  const scenes = { scene, failed, loaded, stage, index: shown, frame };
  const motion = at ?? 0.4;
  const canTime = !card.shotSources?.length;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[100dvh] w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:max-w-none"
        onPointerDownOutside={(event) => event.preventDefault()}
      >
        <header className="border-border flex flex-wrap items-center gap-2 border-b px-3 py-2">
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-auto">
            <DialogTitle className="truncate text-base">
              {mode === "stage" ? "站位导演台" : "拍摄导演台"}
              <span className="text-muted-foreground ml-2 text-sm font-normal">
                第 {number} 段 {card.title}
              </span>
            </DialogTitle>
            <DialogDescription className="text-muted-foreground hidden text-xs sm:block">
              {mode === "stage"
                ? "定一个画面：谁站哪里、朝哪边、镜头从哪拍。"
                : "定一个过程：人怎么走、镜头怎么动、每镜几秒。"}
              白模只管位置和镜头，长相和光线靠素材图。
            </DialogDescription>
          </div>
          <div
            role="tablist"
            aria-label="换个台"
            className="bg-muted flex rounded-lg p-0.5"
          >
            {DESKS.map(([key, name]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={mode === key}
                className={`min-h-9 rounded-md px-3 text-sm ${mode === key ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}
                onClick={() => {
                  if (picked.kind === "person" && picked.end)
                    setPicked({ kind: "person", id: picked.id });
                  onMode(key);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              aria-label="撤销"
              className="hover:bg-secondary grid size-10 place-items-center rounded-md disabled:opacity-30"
              disabled={!history.past.length}
              onClick={history.undo}
            >
              <Undo2 size={18} />
            </button>
            <button
              type="button"
              aria-label="重做"
              className="hover:bg-secondary grid size-10 place-items-center rounded-md disabled:opacity-30"
              disabled={!history.next.length}
              onClick={history.redo}
            >
              <Redo2 size={18} />
            </button>
            <button
              type="button"
              className={primary}
              disabled={!dirty}
              onClick={() => save()}
            >
              {dirty ? "保存" : "已保存"}
            </button>
            <button
              type="button"
              aria-label="关闭导演台"
              className="hover:bg-secondary grid size-10 place-items-center rounded-md"
              onClick={close}
            >
              <X size={18} />
            </button>
          </div>
        </header>
        {asking && (
          <div
            role="alertdialog"
            aria-label={asking === "close" ? "还没保存" : "整段文字改过"}
            className="border-primary/40 bg-primary/5 flex flex-wrap items-center gap-2 border-b px-3 py-2 text-sm"
          >
            {asking === "close" ? (
              <>
                <p className="min-w-0 flex-1">摆位还没保存。</p>
                <button
                  type="button"
                  className={primary}
                  onClick={() => save() && onClose()}
                >
                  保存再关
                </button>
                <button type="button" className={button} onClick={onClose}>
                  不要这些改动
                </button>
                <button
                  type="button"
                  className={button}
                  onClick={() => setAsking(undefined)}
                >
                  接着摆
                </button>
              </>
            ) : (
              <>
                <p className="min-w-0 flex-1">
                  这一段发给模型的文字你亲手改过。要按导演台的结果重新排，还是留着你写的？
                </p>
                <button
                  type="button"
                  className={primary}
                  onClick={() => save(true)}
                >
                  重新排文字
                </button>
                <button
                  type="button"
                  className={button}
                  onClick={() => save(false)}
                >
                  留着我写的
                </button>
              </>
            )}
          </div>
        )}
        {(saved || error) && (
          <p
            role={error ? "alert" : "status"}
            className={`border-border border-b px-3 py-1.5 text-sm ${error ? "text-destructive" : "text-primary"}`}
          >
            {error || saved}
          </p>
        )}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_21rem] lg:overflow-hidden">
          <section
            aria-label="摆位"
            className="border-border flex shrink-0 flex-col lg:min-h-0 lg:border-r"
          >
            <div className="flex items-center gap-1.5 overflow-x-auto px-3 py-2">
              {stage.people.map((person) => {
                const here = personAt(shot, person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    aria-pressed={
                      picked.kind === "person" && picked.id === person.id
                    }
                    className={`${chip(picked.kind === "person" && picked.id === person.id)} ${here ? "" : "opacity-50"}`}
                    onClick={() => setPicked({ kind: "person", id: person.id })}
                  >
                    <span
                      aria-hidden
                      className="size-2.5 rounded-full"
                      style={{ background: person.color }}
                    />
                    {person.name}
                  </button>
                );
              })}
              {stage.people.length < 20 && (
                <button
                  type="button"
                  className={chip(false)}
                  onClick={addPerson}
                >
                  <Plus size={14} />
                  路人
                </button>
              )}
              <span aria-hidden className="bg-border mx-1 h-5 w-px shrink-0" />
              {stage.props.map((prop) => (
                <button
                  key={prop.id}
                  type="button"
                  aria-pressed={samePick(picked, { kind: "prop", id: prop.id })}
                  className={chip(
                    samePick(picked, { kind: "prop", id: prop.id })
                  )}
                  onClick={() => setPicked({ kind: "prop", id: prop.id })}
                >
                  {prop.name}
                </button>
              ))}
              {stage.props.length < 60 && (
                <select
                  aria-label="加家具"
                  className={chip(false) + " w-24"}
                  value=""
                  onChange={(event) => addProp(event.target.value as Shape)}
                >
                  <option value="" disabled>
                    + 家具
                  </option>
                  {shapeNames.map((key) => (
                    <option key={key} value={key}>
                      {SHAPES[key].label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="relative h-[36dvh] min-h-60 lg:h-auto lg:flex-1">
              {view === "plan" ? (
                <PlanView
                  stage={stage}
                  index={shown}
                  aspect={aspect}
                  picked={picked}
                  frame={at === undefined ? undefined : frame}
                  walking={mode === "shoot"}
                  onPick={setPicked}
                  onMove={(pick, spot, key) => {
                    if (pick.kind === "camera" || pick.kind === "target") {
                      const { camera } = shot;
                      // 挪镜头时对准的地方不变，人不会一下子出画。
                      setCamera(
                        pick.kind === "camera"
                          ? { ...camera, x: spot.x, z: spot.z }
                          : { ...camera, tx: spot.x, tz: spot.z },
                        key
                      );
                    } else if (pick.kind === "prop")
                      update(
                        {
                          ...stage,
                          props: stage.props.map((prop) =>
                            prop.id === pick.id ? { ...prop, ...spot } : prop
                          ),
                        },
                        key
                      );
                    else {
                      const item = personAt(shot, pick.id);
                      const mark = pick.end ? item?.to : item?.from;
                      if (mark)
                        update(
                          setMark(
                            stage,
                            index,
                            pick.id,
                            { ...mark, ...spot },
                            { end: pick.end, only }
                          ),
                          key
                        );
                    }
                  }}
                  onTurn={(pick, turn, key) => {
                    if (pick.kind === "prop")
                      update(
                        {
                          ...stage,
                          props: stage.props.map((prop) =>
                            prop.id === pick.id ? { ...prop, turn } : prop
                          ),
                        },
                        key
                      );
                    else if (pick.kind === "person") {
                      const item = personAt(shot, pick.id);
                      const mark = pick.end ? item?.to : item?.from;
                      if (!mark) return;
                      const { look: _look, ...rest } = mark;
                      update(
                        setMark(
                          stage,
                          index,
                          pick.id,
                          { ...rest, turn },
                          { end: pick.end, only }
                        ),
                        key
                      );
                    }
                  }}
                />
              ) : (
                <SceneView
                  {...scenes}
                  time={motion}
                  view={view}
                  label={`${VIEWS.find(([key]) => key === view)![1]}看`}
                />
              )}
              <div
                role="group"
                aria-label="从哪看"
                className="bg-background/90 border-border absolute top-2 left-2 flex rounded-lg border p-0.5"
              >
                {VIEWS.filter(([key]) => key === "plan" || !failed).map(
                  ([key, name]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={view === key}
                      className={`min-h-8 rounded-md px-2.5 text-xs ${view === key ? "bg-primary text-primary-foreground" : ""}`}
                      onClick={() => setView(key)}
                    >
                      {name}
                    </button>
                  )
                )}
              </div>
            </div>
          </section>
          <section
            aria-label="镜头里的画面"
            className="border-border bg-background sticky top-0 z-10 order-first flex shrink-0 flex-col border-b lg:static lg:order-none lg:min-h-0 lg:border-r lg:border-b-0"
          >
            <div className="h-[33dvh] p-1.5 lg:h-auto lg:flex-1 lg:p-2">
              <SceneView
                {...scenes}
                time={motion}
                view="camera"
                aspect={aspect}
                label="镜头里的画面"
                onOrbit={
                  at === undefined
                    ? (turn, tilt, key) => {
                        const orbit = orbitOf(shot.camera);
                        setCamera(
                          fromOrbit(
                            shot.camera,
                            orbit.turn + turn,
                            Math.min(88, Math.max(-40, orbit.tilt + tilt)),
                            orbit.distance,
                            shot.camera.mm
                          ),
                          key
                        );
                      }
                    : undefined
                }
                onZoom={
                  at === undefined
                    ? (scale) => {
                        const orbit = orbitOf(shot.camera);
                        setCamera(
                          fromOrbit(
                            shot.camera,
                            orbit.turn,
                            orbit.tilt,
                            Math.min(
                              40,
                              Math.max(0.35, orbit.distance * scale)
                            ),
                            shot.camera.mm
                          ),
                          "zoom"
                        );
                      }
                    : undefined
                }
              >
                {overlay}
              </SceneView>
            </div>
            <p className="text-muted-foreground px-3 pb-1.5 text-center text-xs lg:pb-2">
              {failed
                ? "这台设备打不开 3D，先看简图。俯视图照样能拖。"
                : "在画面上拖，镜头绕着转。电脑上滚轮能拉近拉远。"}
            </p>
          </section>
          <section
            aria-label="设置"
            className="border-border border-t p-3 lg:min-h-0 lg:overflow-y-auto lg:border-t-0"
          >
            {own.length > 0 && (
              <ul
                aria-label="这一镜的提醒"
                className="mb-3 space-y-1 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5 text-sm"
              >
                {own.map(({ message }, i) => (
                  <li key={i}>{message}</li>
                ))}
              </ul>
            )}
            <StageInspector
              key={
                index +
                picked.kind +
                ("id" in picked ? picked.id : "") +
                ("end" in picked && picked.end ? "end" : "")
              }
              stage={stage}
              index={index}
              ratio={card.aspectRatio}
              mode={mode}
              picked={picked}
              only={only}
              pictures={card.references.filter(({ type }) => type === "image")}
              onOnly={setOnly}
              onPick={setPicked}
              onChange={(next, key) =>
                update(next, key && JSON.stringify(picked) + index + key)
              }
              onError={setError}
            />
            {picked.kind !== "camera" && (
              <button
                type="button"
                className="text-primary mt-4 min-h-9 text-sm underline"
                onClick={() => setPicked({ kind: "camera" })}
              >
                去调镜头
              </button>
            )}
            <div className="border-border mt-4 border-t pt-4">
              <StageActions
                mode={mode}
                card={live}
                number={number}
                stage={stage}
                index={index}
                scene={scene}
                endpoint={endpoint}
                channel={channel}
                onAttach={(attach) => {
                  const before = base;
                  const after = stage;
                  const length = times;
                  onUpdate((current) =>
                    attach(
                      saveStage(withSeconds(current, length), before, after)
                        .card
                    )
                  );
                  setBase(after);
                  setTimes({});
                }}
              />
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground mt-3 min-h-9 text-sm underline"
                onClick={() => {
                  setPicked({ kind: "camera" });
                  const { stage: _stage, ...plain } = card;
                  update(draftStage(plain, previous));
                }}
              >
                按分镜重新摆一版
              </button>
            </div>
          </section>
        </div>
        <footer className="border-border bg-background border-t px-3 py-2">
          {mode === "shoot" && (
            <div className="mb-2 flex items-center gap-3">
              <button
                type="button"
                className={
                  primary + " flex min-h-10 shrink-0 items-center gap-1.5"
                }
                onClick={play}
              >
                {playing ? <Pause size={16} /> : <Play size={16} />}
                {playing ? "停下" : "从这里播"}
              </button>
              <input
                type="range"
                aria-label="播到哪里"
                className="accent-primary min-w-0 flex-1"
                min={0}
                max={Math.round(total * 100) / 100}
                step={0.05}
                value={at ?? starts[index]}
                onChange={(event) => seek(Number(event.target.value))}
              />
              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                {(at ?? starts[index]).toFixed(1)} / {total.toFixed(1)} 秒
              </span>
            </div>
          )}
          <div
            role="group"
            aria-label="镜头"
            className="flex items-stretch gap-1.5 overflow-x-auto"
          >
            {stage.shots.map((_, i) => {
              const warn = issues.some((issue) => issue.shot === i);
              const words = lines[i].map(({ text }) => text).join(" ");
              return (
                <div
                  key={i}
                  className={`relative min-w-28 rounded-lg border ${shown === i ? "border-primary bg-primary/10" : "border-border"}`}
                  style={{ flexGrow: seconds[i], flexBasis: 0 }}
                >
                  <button
                    type="button"
                    aria-pressed={shown === i}
                    className="w-full min-w-0 px-2.5 py-1.5 text-left"
                    onClick={() => goShot(i)}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      镜头 {i + 1}
                      {warn && (
                        <span
                          className="size-2 rounded-full bg-amber-500"
                          title="有提醒"
                        >
                          <span className="sr-only">，有提醒</span>
                        </span>
                      )}
                      <span className="text-muted-foreground ml-auto text-xs font-normal">
                        {seconds[i]} 秒
                      </span>
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {words || "没有台词"}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          {mode === "shoot" && (
            <p className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-2 text-xs">
              {canTime ? (
                <>
                  <label className="flex items-center gap-1.5">
                    镜头 {index + 1} 拍
                    <input
                      type="number"
                      aria-label={`镜头 ${index + 1} 拍几秒`}
                      className="border-border bg-background min-h-8 w-20 rounded border px-2"
                      min={0.5}
                      max={60}
                      step={0.5}
                      value={seconds[index]}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (value >= 0.5 && value <= 60) {
                          setSaved("");
                          setAt(undefined);
                          setTimes((old) => ({ ...old, [index]: value }));
                        }
                      }}
                    />
                    秒
                  </label>
                  {total > card.duration + 0.01 && (
                    <span className="text-destructive">
                      加起来 {total.toFixed(1)} 秒，超过这一段的 {card.duration}{" "}
                      秒。
                    </span>
                  )}
                </>
              ) : (
                "每镜几秒跟着分镜走，要改去分镜页。"
              )}
            </p>
          )}
        </footer>
      </DialogContent>
    </Dialog>
  );
}
