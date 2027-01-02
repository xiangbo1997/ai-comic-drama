"use client";

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  headTop,
  project,
  type DirectorStage,
  type StageFrame,
} from "@/lib/director-stage";
import type { Figure, StageScene, StageView } from "./scene";

/** 打开一台 3D。打不开时返回 failed，页面改用简图。 */
export function useStageScene() {
  const [state, setState] = useState<{
    scene?: StageScene;
    failed?: boolean;
    /** 人物模型到了以后加一，页面重画一次。 */
    loaded: number;
  }>({ loaded: 0 });
  useEffect(() => {
    let scene: StageScene | undefined;
    let gone = false;
    void import("./scene")
      .then(({ StageScene }) => {
        if (gone) return;
        scene = new StageScene();
        setState({ scene, loaded: 0 });
        // 模型没下载到时用圆柱代替，不挡着摆位。
        return scene.load().then(
          () => !gone && setState({ scene, loaded: 1 }),
          () => undefined
        );
      })
      .catch(() => !gone && setState({ failed: true, loaded: 0 }));
    return () => {
      gone = true;
      scene?.dispose();
    };
  }, []);
  return state;
}

/** 画一个视图。四周留出画幅以外的部分不画，看到的就是成片的构图。 */
export function SceneView({
  scene,
  loaded,
  failed,
  stage,
  index,
  frame,
  time,
  view,
  aspect,
  figure = "person",
  label,
  onOrbit,
  onZoom,
  children,
}: {
  scene?: StageScene;
  loaded: number;
  failed?: boolean;
  stage: DirectorStage;
  index: number;
  frame: StageFrame;
  time: number;
  view: StageView;
  /** 给了就按片子的画面比例留框，不给就填满。 */
  aspect?: number;
  figure?: Figure;
  label: string;
  onOrbit?: (turn: number, tilt: number, key: string) => void;
  onZoom?: (scale: number) => void;
  children?: ReactNode;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [free, setFree] = useState({ turn: 35, tilt: 32, distance: 9 });
  const [drag, setDrag] = useState<{ x: number; y: number; key: string }>();
  useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth, clientHeight } = element;
      const w = aspect
        ? Math.min(clientWidth, clientHeight * aspect)
        : clientWidth;
      setBox({
        w: Math.floor(w),
        h: Math.floor(aspect ? w / aspect : clientHeight),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [aspect]);
  useEffect(() => {
    const target = canvas.current;
    if (!scene || !target || box.w < 2 || box.h < 2) return;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(box.w * scale);
    const h = Math.round(box.h * scale);
    scene.pose(stage, index, frame, time, figure);
    const drawn = scene.draw(view, w, h, frame.camera, free);
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
    target.getContext("2d")?.drawImage(drawn, 0, 0);
  }, [scene, loaded, stage, index, frame, time, view, box, free, figure]);
  const own = view === "space";
  function move(event: PointerEvent, settle = false) {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (settle) setDrag(undefined);
    else setDrag({ ...drag, x: event.clientX, y: event.clientY });
    if (own)
      setFree((value) => ({
        ...value,
        turn: value.turn - dx * 0.4,
        tilt: Math.min(85, Math.max(3, value.tilt + dy * 0.3)),
      }));
    else onOrbit?.(-dx * 0.35, dy * 0.25, drag.key);
  }
  return (
    <div
      ref={holder}
      className="bg-foreground/5 grid h-full min-h-0 w-full place-items-center overflow-hidden"
    >
      <div
        role="img"
        aria-label={label}
        className="relative overflow-hidden"
        style={{ width: box.w, height: box.h }}
      >
        {failed ? (
          <FlatShot
            stage={stage}
            index={index}
            frame={frame}
            aspect={box.w / Math.max(1, box.h)}
          />
        ) : (
          <canvas
            ref={canvas}
            className={`h-full w-full [touch-action:none] ${own || onOrbit ? "cursor-grab active:cursor-grabbing" : ""}`}
            onPointerDown={(event) => {
              if (!own && !onOrbit) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({
                x: event.clientX,
                y: event.clientY,
                key: "orbit" + event.timeStamp,
              });
            }}
            onPointerMove={(event) => move(event)}
            onPointerUp={(event) => move(event, true)}
            onPointerCancel={() => setDrag(undefined)}
            onWheel={(event) => {
              const scale = event.deltaY > 0 ? 1.08 : 1 / 1.08;
              if (own)
                setFree((value) => ({
                  ...value,
                  distance: Math.min(25, Math.max(3, value.distance * scale)),
                }));
              else onZoom?.(scale);
            }}
          />
        )}
        {!scene && !failed && (
          <p className="text-muted-foreground absolute inset-0 grid place-items-center text-sm">
            正在打开 3D…
          </p>
        )}
        {children}
      </div>
    </div>
  );
}

/** 打不开 3D 时的镜头画面：只画人站在画面哪里、多大。 */
function FlatShot({
  stage,
  frame,
  aspect,
}: {
  stage: DirectorStage;
  index: number;
  frame: StageFrame;
  aspect: number;
}) {
  return (
    <svg
      viewBox={`${-100 * aspect} -100 ${200 * aspect} 200`}
      className="bg-muted h-full w-full"
    >
      {[...frame.people]
        .map(({ id, mark }) => {
          const person = stage.people.find((item) => item.id === id)!;
          const top = headTop(stage, person, mark);
          const at = (y: number) =>
            project(frame.camera, aspect, { x: mark.x, y, z: mark.z });
          return { person, head: at(top), foot: at(0.02) };
        })
        .filter(({ head, foot }) => head.depth > 0.2 && foot.depth > 0.1)
        .sort((a, b) => b.head.depth - a.head.depth)
        .map(({ person, head, foot }) => {
          const tall = Math.abs(foot.y - head.y) * 100;
          const wide = tall * 0.28;
          return (
            <g key={person.id}>
              <rect
                x={head.x * 100 * aspect - wide / 2}
                y={-head.y * 100}
                width={wide}
                height={tall}
                rx={wide / 2}
                fill={person.color}
              />
              <text
                x={head.x * 100 * aspect}
                y={-head.y * 100 - 4}
                textAnchor="middle"
                fontSize={9}
                className="fill-foreground"
              >
                {person.name}
              </text>
            </g>
          );
        })}
    </svg>
  );
}
