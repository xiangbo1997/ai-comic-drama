"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  angle,
  cameraEnd,
  orbitOf,
  sensor,
  type DirectorStage,
  type StageFrame,
  type StageMark,
} from "@/lib/director-stage";

const RAD = Math.PI / 180;
export type Picked =
  | { kind: "person"; id: string; end?: boolean }
  | { kind: "prop"; id: string }
  | { kind: "camera" }
  | { kind: "target" };
export const samePick = (a: Picked, b: Picked) =>
  a.kind === b.kind &&
  ("id" in a ? a.id : "") === ("id" in b ? b.id : "") &&
  ("end" in a ? !!a.end : false) === ("end" in b ? !!b.end : false);

type Spot = { x: number; z: number };
type Drag = {
  pick: Picked;
  mode: "move" | "turn";
  from: Spot;
  start: Spot;
  key: string;
};

/**
 * 俯视图，不用 3D 也能拖。画面下方是观众这边，镜头通常在下面。
 * 人和家具是能用键盘操作的按钮：方向键挪，中括号转。
 */
export function PlanView({
  stage,
  index,
  aspect,
  picked,
  frame,
  walking,
  onPick,
  onMove,
  onTurn,
}: {
  stage: DirectorStage;
  index: number;
  aspect: number;
  picked: Picked;
  /** 播放时的位置。停着时不传。 */
  frame?: StageFrame;
  /** 拍摄导演台才画走位和镜头运动的终点。 */
  walking: boolean;
  onPick: (pick: Picked) => void;
  /** key 相同的几次改动算同一步，撤销时一起退回。 */
  onMove: (pick: Picked, spot: Spot, key?: string) => void;
  onTurn: (pick: Picked, turn: number, key?: string) => void;
}) {
  const [drag, setDrag] = useState<Drag>();
  const [zoom, setZoom] = useState(1);
  const shot = stage.shots[index];
  const camera = frame?.camera ?? shot.camera;
  const end = cameraEnd(shot);
  const spots = [
    ...shot.people.flatMap(({ from, to }) => (to ? [from, to] : [from])),
    { x: shot.camera.x, z: shot.camera.z },
    { x: shot.camera.tx, z: shot.camera.tz },
  ];
  // 拖着的时候画面不跟着缩放，不然手指底下的东西会跑。
  const fit = {
    left: Math.min(-2.4, ...spots.map(({ x }) => x)) - 0.7,
    right: Math.max(2.4, ...spots.map(({ x }) => x)) + 0.7,
    top: Math.min(-2.6, ...spots.map(({ z }) => z)) - 0.5,
    bottom: Math.max(2.2, ...spots.map(({ z }) => z)) + 0.8,
  };
  const [held, setHeld] = useState(fit);
  const view = drag ? held : fit;
  const middle = {
    x: (view.left + view.right) / 2,
    z: (view.top + view.bottom) / 2,
  };
  const w = (view.right - view.left) / zoom;
  const h = (view.bottom - view.top) / zoom;
  // 手机上图小，字也不能跟着小到看不清。
  const svg = useRef<SVGSVGElement>(null);
  const hint = useId();
  const [box, setBox] = useState({ w: 600, h: 600 });
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect }]) =>
      setBox({ w: contentRect.width || 1, h: contentRect.height || 1 })
    );
    observer.observe(svg.current!);
    return () => observer.disconnect();
  }, []);
  const pixel = 1 / Math.min(box.w / w, box.h / h);
  const font = (size: number, least = 11) => Math.max(size, least * pixel);

  function spotOf(event: PointerEvent<SVGElement>) {
    const { currentTarget: item } = event;
    const matrix = (item.ownerSVGElement ?? (item as SVGSVGElement))
      .getScreenCTM()!
      .inverse();
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix
    );
    return { x: at.x, z: at.y };
  }
  const placeOf = (pick: Picked): Spot => {
    if (pick.kind === "camera") return { x: shot.camera.x, z: shot.camera.z };
    if (pick.kind === "target") return { x: shot.camera.tx, z: shot.camera.tz };
    if (pick.kind === "prop")
      return stage.props.find(({ id }) => id === pick.id) ?? { x: 0, z: 0 };
    const person = shot.people.find(({ id }) => id === pick.id);
    return (pick.end ? person?.to : person?.from) ?? { x: 0, z: 0 };
  };
  const turnOf = (pick: Picked) => {
    if (pick.kind === "prop")
      return stage.props.find(({ id }) => id === pick.id)?.turn ?? 0;
    if (pick.kind !== "person") return 0;
    const person = shot.people.find(({ id }) => id === pick.id);
    return ((pick.end ? person?.to : person?.from) ?? { turn: 0 }).turn;
  };
  function grab(
    event: PointerEvent<SVGElement>,
    pick: Picked,
    mode: Drag["mode"]
  ) {
    event.stopPropagation();
    onPick(pick);
    event.currentTarget.ownerSVGElement!.setPointerCapture(event.pointerId);
    setHeld(fit);
    setDrag({
      pick,
      mode,
      from: spotOf(event),
      start: placeOf(pick),
      key: "drag" + event.timeStamp,
    });
  }
  function follow(event: PointerEvent<SVGElement>, settle = false) {
    if (!drag) return;
    const at = spotOf(event);
    if (drag.mode === "turn") {
      const { start } = drag;
      onTurn(
        drag.pick,
        Math.round(Math.atan2(at.x - start.x, at.z - start.z) / RAD / 5) * 5,
        drag.key
      );
    } else {
      const snap = (value: number) => Math.round(value * 20) / 20;
      const moved = {
        x: snap(drag.start.x + at.x - drag.from.x),
        z: snap(drag.start.z + at.z - drag.from.z),
      };
      // 只点了一下，没有拖，就只是选中。
      if (Math.hypot(at.x - drag.from.x, at.z - drag.from.z) > 0.04)
        onMove(drag.pick, moved, drag.key);
    }
    if (settle) setDrag(undefined);
  }
  function keys(event: KeyboardEvent, pick: Picked) {
    const step = event.shiftKey ? 0.5 : 0.1;
    const move = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key];
    if (event.key === "Enter" || event.key === " ") onPick(pick);
    else if (move) {
      const at = placeOf(pick);
      onPick(pick);
      onMove(pick, { x: at.x + move[0], z: at.z + move[1] });
    } else if (event.key === "[" || event.key === "]")
      onTurn(pick, angle(turnOf(pick) + (event.key === "[" ? 15 : -15)));
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const handle = (pick: Picked, label: string) => ({
    role: "button",
    tabIndex: 0,
    "aria-label": label,
    "aria-pressed": samePick(pick, picked),
    onKeyDown: (event: KeyboardEvent) => keys(event, pick),
    onPointerDown: (event: PointerEvent<SVGElement>) =>
      grab(event, pick, "move"),
    className:
      "cursor-grab outline-none focus-visible:[&_.ring]:opacity-100 [touch-action:none]",
  });
  const turner = (pick: Picked, at: Spot, turn: number, far: number) => {
    const x = at.x + Math.sin(turn * RAD) * far;
    const z = at.z + Math.cos(turn * RAD) * far;
    return (
      <g
        className="cursor-pointer [touch-action:none]"
        onPointerDown={(event) => grab(event, pick, "turn")}
        aria-hidden
      >
        <line
          x1={at.x}
          y1={at.z}
          x2={x}
          y2={z}
          className="stroke-foreground/60"
          strokeWidth={0.02}
          strokeDasharray="0.06 0.05"
        />
        <circle cx={x} cy={z} r={0.24} fill="transparent" />
        <circle
          cx={x}
          cy={z}
          r={0.1}
          className="fill-background stroke-foreground"
          strokeWidth={0.03}
        />
      </g>
    );
  };
  const personShape = (
    color: string,
    mark: StageMark,
    options: { ghost?: boolean; selected?: boolean }
  ) => (
    <g
      transform={`translate(${mark.x} ${mark.z}) rotate(${-mark.turn})`}
      opacity={options.ghost ? 0.45 : 1}
    >
      <circle
        className="stroke-foreground ring"
        r={0.42}
        fill="none"
        strokeWidth={0.035}
        opacity={options.selected ? 1 : 0}
      />
      <circle r={0.5} fill="transparent" />
      <ellipse rx={0.3} ry={0.17} fill={color} />
      <path d="M -0.13 0.15 L 0 0.34 L 0.13 0.15 Z" fill={color} />
      <circle r={0.13} fill={color} stroke="white" strokeWidth={0.03} />
    </g>
  );
  const orbit = orbitOf(camera);
  const reach = Math.max(1.2, orbit.distance);
  const half = Math.atan(sensor(aspect).w / 2 / camera.mm) / RAD;
  const ray = (off: number) => ({
    x: camera.x - Math.sin((orbit.turn + off) * RAD) * reach * 1.25,
    z: camera.z - Math.cos((orbit.turn + off) * RAD) * reach * 1.25,
  });
  const edges = [ray(-half), ray(half)];
  const marks = new Map(frame?.people.map(({ id, mark }) => [id, mark]));
  const cameraPick: Picked = { kind: "camera" };
  const targetPick: Picked = { kind: "target" };
  return (
    <div className="relative h-full min-h-0 w-full">
      <svg
        ref={svg}
        role="group"
        aria-label="俯视图"
        aria-describedby={hint}
        viewBox={`${middle.x - w / 2} ${middle.z - h / 2} ${w} ${h}`}
        className="bg-muted/40 h-full w-full select-none"
        onPointerMove={(event) => follow(event)}
        onPointerUp={(event) => follow(event, true)}
        onPointerCancel={() => setDrag(undefined)}
      >
        <defs>
          <pattern
            id="stage-grid"
            width={1}
            height={1}
            patternUnits="userSpaceOnUse"
          >
            <path
              d="M 1 0 L 0 0 0 1"
              fill="none"
              className="stroke-border"
              strokeWidth={0.015}
            />
          </pattern>
        </defs>
        <rect
          x={-50}
          y={-50}
          width={100}
          height={100}
          fill="url(#stage-grid)"
        />
        {stage.props
          .filter(({ holder }) => !holder)
          .map((prop) => {
            const pick: Picked = { kind: "prop", id: prop.id };
            const selected = samePick(pick, picked);
            return (
              <g key={prop.id} {...handle(pick, `${prop.name}，可以拖`)}>
                <g
                  transform={`translate(${prop.x} ${prop.z}) rotate(${-prop.turn})`}
                >
                  <rect
                    x={-Math.max(prop.w, 0.35) / 2}
                    y={-Math.max(prop.d, 0.35) / 2}
                    width={Math.max(prop.w, 0.35)}
                    height={Math.max(prop.d, 0.35)}
                    fill="transparent"
                  />
                  <rect
                    x={-prop.w / 2}
                    y={-prop.d / 2}
                    width={prop.w}
                    height={prop.d}
                    rx={0.05}
                    className={`ring ${selected ? "fill-primary/25 stroke-primary" : "fill-foreground/12 stroke-foreground/45"}`}
                    strokeWidth={0.025}
                  />
                  {/* 粗线是靠背那一边。 */}
                  {["bed", "sofa", "chair", "cabinet"].includes(prop.shape) && (
                    <line
                      x1={-prop.w / 2}
                      x2={prop.w / 2}
                      y1={-prop.d / 2}
                      y2={-prop.d / 2}
                      className="stroke-foreground/60"
                      strokeWidth={0.07}
                    />
                  )}
                </g>
                <text
                  x={prop.x + (prop.d > 0.6 ? 0.1 - prop.w / 2 : 0)}
                  y={prop.z + (prop.d > 0.6 ? prop.d / 2 - 0.09 : 0.3)}
                  textAnchor={prop.d > 0.6 ? "start" : "middle"}
                  fontSize={font(0.19)}
                  className="fill-foreground/75 pointer-events-none"
                >
                  {prop.name}
                </text>
                {selected &&
                  !frame &&
                  turner(pick, prop, prop.turn, prop.d / 2 + 0.35)}
              </g>
            );
          })}
        <polygon
          points={`${camera.x},${camera.z} ${edges.map(({ x, z }) => `${x},${z}`).join(" ")}`}
          className="fill-primary/10 stroke-primary/40 pointer-events-none"
          strokeWidth={0.02}
        />
        {walking && shot.move !== "fixed" && !frame && (
          <g className="pointer-events-none">
            {shot.move === "orbit" ? (
              <path
                d={`M ${shot.camera.x} ${shot.camera.z} A ${Math.hypot(shot.camera.x - shot.camera.tx, shot.camera.z - shot.camera.tz)} ${Math.hypot(shot.camera.x - shot.camera.tx, shot.camera.z - shot.camera.tz)} 0 0 0 ${end.x} ${end.z}`}
                fill="none"
                className="stroke-primary"
                strokeWidth={0.04}
                strokeDasharray="0.1 0.08"
              />
            ) : (
              <line
                x1={shot.move === "pan" ? shot.camera.tx : shot.camera.x}
                y1={shot.move === "pan" ? shot.camera.tz : shot.camera.z}
                x2={shot.move === "pan" ? end.tx : end.x}
                y2={shot.move === "pan" ? end.tz : end.z}
                className="stroke-primary"
                strokeWidth={0.04}
                strokeDasharray="0.1 0.08"
              />
            )}
            <circle
              cx={shot.move === "pan" ? end.tx : end.x}
              cy={shot.move === "pan" ? end.tz : end.z}
              r={0.1}
              className="fill-primary"
            />
          </g>
        )}
        {shot.people.map(({ id, from, to }) => {
          const person = stage.people.find((item) => item.id === id);
          if (!person) return null;
          const pick: Picked = { kind: "person", id };
          const endPick: Picked = { kind: "person", id, end: true };
          const now = marks.get(id) ?? from;
          const selected = samePick(pick, picked);
          return (
            <g key={id}>
              {walking && to && !frame && (
                <>
                  <line
                    x1={from.x}
                    y1={from.z}
                    x2={to.x}
                    y2={to.z}
                    stroke={person.color}
                    strokeWidth={0.06}
                    strokeDasharray="0.14 0.1"
                    className="pointer-events-none"
                  />
                  <g {...handle(endPick, `${person.name}走到这里，可以拖`)}>
                    {personShape(person.color, to, {
                      ghost: true,
                      selected: samePick(endPick, picked),
                    })}
                    <text
                      x={to.x}
                      y={to.z + 0.62}
                      textAnchor="middle"
                      fontSize={font(0.19)}
                      className="fill-foreground/75 pointer-events-none"
                    >
                      走到这里
                    </text>
                    {samePick(endPick, picked) &&
                      turner(endPick, to, to.turn, 0.75)}
                  </g>
                </>
              )}
              <g {...handle(pick, `${person.name}，可以拖`)}>
                {personShape(person.color, now, { selected })}
                <text
                  x={now.x}
                  y={now.z - 0.48}
                  textAnchor="middle"
                  fontSize={font(0.23, 13)}
                  fontWeight={600}
                  className="fill-foreground stroke-background pointer-events-none"
                  strokeWidth={0.06}
                  paintOrder="stroke"
                >
                  {person.name}
                </text>
                {selected && !frame && turner(pick, now, now.turn, 0.75)}
              </g>
            </g>
          );
        })}
        {picked.kind !== "person" && picked.kind !== "prop" && !frame && (
          <g {...handle(targetPick, "镜头对着这里，可以拖")}>
            <circle cx={camera.tx} cy={camera.tz} r={0.3} fill="transparent" />
            <circle
              cx={camera.tx}
              cy={camera.tz}
              r={0.13}
              fill="none"
              className="stroke-primary ring"
              strokeWidth={0.04}
            />
            <circle
              cx={camera.tx}
              cy={camera.tz}
              r={0.035}
              className="fill-primary"
            />
          </g>
        )}
        <g {...handle(cameraPick, "镜头，可以拖")}>
          <circle cx={camera.x} cy={camera.z} r={0.45} fill="transparent" />
          <g
            transform={`translate(${camera.x} ${camera.z}) rotate(${-orbit.turn})`}
          >
            <circle
              className="stroke-foreground ring"
              r={0.34}
              fill="none"
              strokeWidth={0.035}
              opacity={samePick(cameraPick, picked) ? 1 : 0}
            />
            <rect
              x={-0.16}
              y={-0.08}
              width={0.32}
              height={0.3}
              rx={0.05}
              className="fill-primary"
            />
            <path
              d="M -0.13 -0.24 L 0.13 -0.24 L 0.06 -0.06 L -0.06 -0.06 Z"
              className="fill-primary"
            />
          </g>
          <text
            x={camera.x}
            y={camera.z + 0.55}
            textAnchor="middle"
            fontSize={font(0.2)}
            className="fill-primary pointer-events-none"
          >
            镜头
          </text>
        </g>
      </svg>
      <p id={hint} className="sr-only">
        选中后按方向键挪，按中括号转，按住 Shift 挪得更远。
      </p>
      <div className="absolute right-2 bottom-2 flex gap-1">
        {(
          [
            ["缩小", "−", 1 / 1.25],
            ["放大", "+", 1.25],
          ] as const
        ).map(([label, sign, by]) => (
          <button
            key={label}
            type="button"
            aria-label={`俯视图${label}`}
            className="bg-background/90 border-border size-9 rounded-md border text-base"
            onClick={() =>
              setZoom((value) => Math.min(3, Math.max(0.5, value * by)))
            }
          >
            {sign}
          </button>
        ))}
      </div>
    </div>
  );
}
