"use client";

import { useState, type ReactNode } from "react";
import { Copy, RotateCcw, RotateCw, Trash2 } from "lucide-react";
import {
  ANGLES,
  EVERYONE,
  HEIGHTS,
  MOVES,
  POSES,
  SHAPES,
  SIZES,
  STAGE_COLORS,
  angle,
  changeCamera,
  changePerson,
  faceTurn,
  lookSpot,
  moveNames,
  orbitOf,
  personAt,
  poseNames,
  readCamera,
  setMark,
  shapeNames,
  stageSummary,
  type CameraAngle,
  type CameraChange,
  type CameraHeight,
  type DirectorStage,
  type PersonChange,
  type Pose,
  type Shape,
  type StageMark,
} from "@/lib/director-stage";
import type { VideoBoardReference } from "@/lib/video-board";
import type { Picked } from "./PlanView";

const field =
  "border-border bg-background min-h-9 w-full min-w-0 rounded-md border px-2 text-sm";
const small =
  "border-border bg-background hover:bg-secondary min-h-9 rounded-md border px-2.5 text-sm disabled:opacity-40";

export function Choices<T extends string>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value?: T;
  onPick: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1">
      <p className="text-muted-foreground text-xs">{label}</p>
      <div className="flex flex-wrap gap-1">
        {options.map(([key, text]) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === value}
            className={`min-h-9 rounded-md border px-2.5 text-sm ${key === value ? "border-primary bg-primary/10 text-primary font-medium" : "border-border bg-background hover:bg-secondary"}`}
            onClick={() => onPick(key)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1">
      <span className="text-muted-foreground block text-xs">{label}</span>
      {children}
    </label>
  );
}
function NumberField({
  label,
  value,
  step = 0.1,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  step?: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  // 输入到一半（空、负号）时先留着，合法了才改。
  const [text, setText] = useState<string>();
  return (
    <Row label={label}>
      <input
        type="number"
        inputMode="decimal"
        className={field}
        value={text ?? value}
        step={step}
        min={min}
        max={max}
        onChange={(event) => {
          setText(event.target.value);
          const next = Number(event.target.value);
          if (
            event.target.value &&
            Number.isFinite(next) &&
            next >= min &&
            next <= max
          )
            onChange(next);
        }}
        onBlur={() => setText(undefined)}
      />
    </Row>
  );
}

/** 右边的设置。选中什么就显示什么，镜头是默认项。 */
export function StageInspector({
  stage,
  index,
  ratio,
  mode,
  picked,
  only,
  pictures,
  onOnly,
  onPick,
  onChange,
  onError,
}: {
  stage: DirectorStage;
  index: number;
  ratio: string;
  mode: "stage" | "shoot";
  picked: Picked;
  only: boolean;
  pictures: VideoBoardReference[];
  onOnly: (value: boolean) => void;
  onPick: (pick: Picked) => void;
  onChange: (next: DirectorStage, key?: string) => void;
  onError: (message: string) => void;
}) {
  const shot = stage.shots[index];
  const [w, h] = ratio.split(":").map(Number);
  const aspect = w / h;
  const attempt = (run: () => DirectorStage, key?: string) => {
    try {
      onChange(run(), key);
    } catch (error) {
      onError((error as Error).message);
    }
  };
  if (picked.kind === "person") {
    const person = stage.people.find(({ id }) => id === picked.id);
    const item = personAt(shot, picked.id);
    if (!person) return null;
    if (!item)
      return (
        <div className="space-y-3">
          <h3 className="font-medium">{person.name}</h3>
          <p className="text-muted-foreground text-sm">
            这一镜里没有{person.name}。
          </p>
          <button
            type="button"
            className={small}
            onClick={() => {
              const before = [...stage.shots.slice(0, index)]
                .reverse()
                .map((one) => personAt(one, person.id))
                .find(Boolean);
              const from = before?.to ??
                before?.from ?? {
                  x: 0,
                  z: 0.6,
                  turn: 0,
                  pose: "stand" as const,
                };
              onChange({
                ...stage,
                shots: stage.shots.map((one, i) =>
                  i === index
                    ? {
                        ...one,
                        people: [...one.people, { id: person.id, from }],
                      }
                    : one
                ),
              });
            }}
          >
            放进这一镜
          </button>
        </div>
      );
    const end = mode === "shoot" && !!picked.end && !!item.to;
    const mark = end ? item.to! : item.from;
    const change = (next: Partial<StageMark>, key?: string) => {
      const merged = { ...mark, ...next };
      if (!merged.look) delete merged.look;
      onChange(setMark(stage, index, person.id, merged, { end, only }), key);
    };
    const patch = (next: Partial<typeof person>, key?: string) =>
      onChange(
        {
          ...stage,
          people: stage.people.map((one) =>
            one.id === person.id ? { ...one, ...next } : one
          ),
        },
        key
      );
    const shift = (move: PersonChange["move"]) =>
      attempt(() =>
        changePerson(stage, index, {
          who: person.name,
          move,
          walk: end,
          only,
          steps: 0.6,
        })
      );
    const others = shot.people.filter(({ id }) => id !== person.id);
    const faces = [
      ...others.map(({ id }) => stage.people.find((one) => one.id === id)!),
      ...stage.props,
    ];
    const extra = !pictures.some(({ name }) => name === person.name);
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex min-w-0 items-center gap-2 font-medium">
            <span
              aria-hidden
              className="size-3 shrink-0 rounded-full"
              style={{ background: person.color }}
            />
            <span className="truncate">{person.name}</span>
          </h3>
          <button
            type="button"
            className={small}
            onClick={() => {
              onPick({ kind: "camera" });
              onChange({
                ...stage,
                shots: stage.shots.map((one, i) =>
                  i === index
                    ? {
                        ...one,
                        people: one.people.filter(({ id }) => id !== person.id),
                      }
                    : one
                ),
              });
            }}
          >
            这一镜不出现
          </button>
        </div>
        {mode === "shoot" && (
          <div className="space-y-2">
            <Choices
              label="这一镜里走不走动"
              options={[
                ["from", "开头站这里"],
                ["to", item.to ? "走到这里" : "走到别处"],
              ]}
              value={end ? "to" : "from"}
              onPick={(key) => {
                if (key === "to" && !item.to) {
                  // 先给一个看得见的终点，再让作者拖。
                  const spots = [
                    [1.2, 0],
                    [-1.2, 0],
                    [0, 1.2],
                    [0, -1.2],
                  ].map(([x, z]) => ({
                    x: item.from.x + x,
                    z: item.from.z + z,
                  }));
                  // 挑一个不撞到别人的地方。
                  const away = ({ x, z }: { x: number; z: number }) =>
                    Math.min(
                      3,
                      ...others.map(({ from }) =>
                        Math.hypot(from.x - x, from.z - z)
                      )
                    );
                  const spot = spots.sort((a, b) => away(b) - away(a))[0];
                  onChange(
                    setMark(
                      stage,
                      index,
                      person.id,
                      {
                        ...item.from,
                        ...spot,
                        pose: item.from.pose.startsWith("sit")
                          ? "stand"
                          : item.from.pose,
                      },
                      { end: true, only }
                    )
                  );
                }
                onPick({
                  kind: "person",
                  id: person.id,
                  ...(key === "to" && { end: true }),
                });
              }}
            />
            {item.to && (
              <button
                type="button"
                className={small}
                onClick={() => {
                  onPick({ kind: "person", id: person.id });
                  onChange(
                    setMark(stage, index, person.id, undefined, {
                      end: true,
                      only,
                    })
                  );
                }}
              >
                改成不走动
              </button>
            )}
          </div>
        )}
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">
            挪一挪，也可以直接在俯视图里拖
          </p>
          <div className="grid grid-cols-4 gap-1">
            {(
              [
                ["left", "往左"],
                ["right", "往右"],
                ["closer", "靠近镜头"],
                ["farther", "远离镜头"],
              ] as const
            ).map(([move, text]) => (
              <button
                key={move}
                type="button"
                className={small + " px-1 text-xs"}
                onClick={() => shift(move)}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
        <Row label="姿势">
          <select
            className={field}
            value={mark.pose}
            onChange={(event) => change({ pose: event.target.value as Pose })}
          >
            {poseNames.map((key) => (
              <option key={key} value={key}>
                {POSES[key]}
              </option>
            ))}
          </select>
        </Row>
        <Row label="看着谁">
          <select
            className={field}
            value={mark.look ?? ""}
            onChange={(event) => {
              const look = event.target.value;
              const spot = lookSpot(stage, shot, look);
              const turn = spot
                ? faceTurn(stage, shot, { ...mark, look })
                : mark.turn;
              const sitting = ["sit", "sitTalk", "lie"].includes(mark.pose);
              // 站着的人整个转过去，坐着的人只扭头。
              const whole = spot
                ? angle(
                    (Math.atan2(spot.x - mark.x, spot.z - mark.z) * 180) /
                      Math.PI
                  )
                : turn;
              change({
                look: look || undefined,
                ...(!sitting && { turn: whole }),
              });
            }}
          >
            <option value="">看前方</option>
            <option value="camera">看镜头</option>
            {faces.map(({ id, name }) => (
              <option key={id} value={id}>
                看{name}
              </option>
            ))}
          </select>
        </Row>
        <div className="space-y-1">
          <p className="text-muted-foreground text-xs">身子朝向</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="向左转"
              className={small}
              onClick={() => change({ turn: angle(mark.turn - 15) })}
            >
              <RotateCw size={15} />
            </button>
            <input
              type="range"
              aria-label="身子朝向"
              className="accent-primary min-w-0 flex-1"
              min={-180}
              max={180}
              step={5}
              value={angle(mark.turn)}
              onChange={(event) =>
                change({ turn: Number(event.target.value) }, "turn")
              }
            />
            <button
              type="button"
              aria-label="向右转"
              className={small}
              onClick={() => change({ turn: angle(mark.turn + 15) })}
            >
              <RotateCcw size={15} />
            </button>
          </div>
        </div>
        <Row label="对应哪张图">
          <select
            className={field}
            value={person.referenceId ?? ""}
            onChange={(event) =>
              patch({ referenceId: event.target.value || undefined })
            }
          >
            <option value="">没有图，只用来占位置</option>
            {pictures
              .filter(({ kind }) => kind === "character")
              .map((ref) => (
                <option key={ref.id} value={ref.id}>
                  {ref.name}
                  {ref.purpose ? `，${ref.purpose}` : ""}
                </option>
              ))}
          </select>
        </Row>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="accent-primary size-4"
            checked={only}
            onChange={(event) => onOnly(event.target.checked)}
          />
          只改这一镜，别的镜头不跟着动
        </label>
        <details className="border-border rounded-md border p-2.5">
          <summary className="cursor-pointer text-sm">身高、颜色和数字</summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <NumberField
                label="左右（米）"
                value={mark.x}
                min={-50}
                max={50}
                onChange={(x) => change({ x }, "x")}
              />
              <NumberField
                label="前后（米）"
                value={mark.z}
                min={-50}
                max={50}
                onChange={(z) => change({ z }, "z")}
              />
              <NumberField
                label="身高（米）"
                value={person.height}
                step={0.05}
                min={0.5}
                max={2.3}
                onChange={(height) => patch({ height }, "height")}
              />
            </div>
            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label="假人颜色"
            >
              {STAGE_COLORS.map(([value, name]) => (
                <button
                  key={value}
                  type="button"
                  aria-label={name}
                  aria-pressed={person.color === value}
                  className={`size-8 rounded-full border-2 ${person.color === value ? "border-foreground" : "border-transparent"}`}
                  style={{ background: value }}
                  onClick={() => patch({ color: value })}
                />
              ))}
            </div>
          </div>
        </details>
        {extra && (
          <div className="grid grid-cols-2 gap-2">
            <Row label="叫什么">
              <input
                className={field}
                value={person.name}
                maxLength={40}
                onChange={(event) => {
                  const name = event.target.value.replace(/[@＠]/gu, "");
                  if (name.trim()) patch({ name }, "name");
                }}
              />
            </Row>
            <button
              type="button"
              className={small + " text-destructive self-end"}
              onClick={() => {
                onPick({ kind: "camera" });
                onChange({
                  ...stage,
                  people: stage.people.filter(({ id }) => id !== person.id),
                  props: stage.props.map(({ holder, ...prop }) =>
                    holder && holder !== person.id ? { ...prop, holder } : prop
                  ),
                  shots: stage.shots.map((one) => ({
                    ...one,
                    people: one.people.filter(({ id }) => id !== person.id),
                  })),
                });
              }}
            >
              删掉
            </button>
          </div>
        )}
      </div>
    );
  }
  if (picked.kind === "prop") {
    const prop = stage.props.find(({ id }) => id === picked.id);
    if (!prop) return null;
    const patch = (next: Partial<typeof prop>, key?: string) => {
      const merged = { ...prop, ...next };
      if (!merged.holder) delete merged.holder;
      onChange(
        {
          ...stage,
          props: stage.props.map((one) => (one.id === prop.id ? merged : one)),
        },
        key
      );
    };
    return (
      <div className="space-y-4">
        <h3 className="font-medium">{prop.name}</h3>
        <p className="text-muted-foreground text-xs">
          家具在每一镜都在同一个地方。粗线那边是靠背。
        </p>
        <div className="grid grid-cols-2 gap-2">
          <Row label="叫什么">
            <input
              className={field}
              value={prop.name}
              maxLength={40}
              onChange={(event) => {
                const name = event.target.value.replace(/[@＠]/gu, "");
                if (name.trim()) patch({ name }, "name");
              }}
            />
          </Row>
          <Row label="形状">
            <select
              className={field}
              value={prop.shape}
              onChange={(event) => {
                const shape = event.target.value as Shape;
                const [pw, ph, pd] = SHAPES[shape].size;
                patch({ shape, w: pw, h: ph, d: pd });
              }}
            >
              {shapeNames.map((key) => (
                <option key={key} value={key}>
                  {SHAPES[key].label}
                </option>
              ))}
            </select>
          </Row>
        </div>
        <Row label="拿在谁手里">
          <select
            className={field}
            value={prop.holder ?? ""}
            onChange={(event) =>
              patch({ holder: event.target.value || undefined })
            }
          >
            <option value="">放着，没人拿</option>
            {stage.people.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}拿着
              </option>
            ))}
          </select>
        </Row>
        {!prop.holder && (
          <>
            <div className="space-y-1">
              <p className="text-muted-foreground text-xs">朝向</p>
              <input
                type="range"
                aria-label="家具朝向"
                className="accent-primary w-full"
                min={-180}
                max={180}
                step={5}
                value={angle(prop.turn)}
                onChange={(event) =>
                  patch({ turn: Number(event.target.value) }, "turn")
                }
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <NumberField
                label="宽（米）"
                value={prop.w}
                min={0.02}
                max={30}
                onChange={(value) => patch({ w: value }, "w")}
              />
              <NumberField
                label="深（米）"
                value={prop.d}
                min={0.02}
                max={30}
                onChange={(value) => patch({ d: value }, "d")}
              />
              <NumberField
                label="高（米）"
                value={prop.h}
                min={0.02}
                max={20}
                onChange={(value) => patch({ h: value }, "h")}
              />
              <NumberField
                label="左右（米）"
                value={prop.x}
                min={-50}
                max={50}
                onChange={(value) => patch({ x: value }, "x")}
              />
              <NumberField
                label="前后（米）"
                value={prop.z}
                min={-50}
                max={50}
                onChange={(value) => patch({ z: value }, "z")}
              />
              <NumberField
                label="离地（米）"
                value={prop.y ?? 0}
                min={0}
                max={10}
                onChange={(value) => patch({ y: value }, "y")}
              />
            </div>
          </>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            className={small + " flex items-center gap-1"}
            disabled={stage.props.length >= 60}
            onClick={() => {
              let n = 1;
              while (stage.props.some(({ id }) => id === "o" + n)) n++;
              const { holder: _holder, ...copy } = prop;
              onChange({
                ...stage,
                props: [
                  ...stage.props,
                  { ...copy, id: "o" + n, x: copy.x + 0.6, z: copy.z + 0.4 },
                ],
              });
              onPick({ kind: "prop", id: "o" + n });
            }}
          >
            <Copy size={14} />
            再来一个
          </button>
          <button
            type="button"
            className={small + " text-destructive flex items-center gap-1"}
            onClick={() => {
              onPick({ kind: "camera" });
              onChange({
                ...stage,
                props: stage.props.filter(({ id }) => id !== prop.id),
                shots: stage.shots.map((one) => ({
                  ...one,
                  people: one.people.map((person) => ({
                    ...person,
                    from: withoutLook(person.from, prop.id),
                    ...(person.to && { to: withoutLook(person.to, prop.id) }),
                  })),
                })),
              });
            }}
          >
            <Trash2 size={14} />
            删掉
          </button>
        </div>
      </div>
    );
  }
  const read = readCamera(stage, shot, aspect);
  const orbit = orbitOf(shot.camera);
  const change = (next: CameraChange, key?: string) =>
    attempt(() => changeCamera(stage, index, ratio, next), key);
  const patch = (next: Partial<typeof shot>, key?: string) =>
    onChange(
      {
        ...stage,
        shots: stage.shots.map((one, i) =>
          i === index ? { ...one, ...next } : one
        ),
      },
      key
    );
  const camera = (next: Partial<typeof shot.camera>, key: string) =>
    patch({ camera: { ...shot.camera, ...next } }, key);
  const cast = shot.people.flatMap(
    ({ id }) => stage.people.find((one) => one.id === id) ?? []
  );
  const moves = (
    <div className="space-y-3">
      <Choices
        label="镜头怎么动"
        options={moveNames.map((key) => [key, MOVES[key]] as const)}
        value={shot.move}
        onPick={(move) => patch({ move })}
      />
      {shot.move !== "fixed" &&
        !(shot.move === "follow" && shot.people.some(({ to }) => to)) && (
          <Row label="动多少">
            <input
              type="range"
              className="accent-primary w-full"
              min={0.3}
              max={2}
              step={0.1}
              value={shot.amount}
              onChange={(event) =>
                patch({ amount: Number(event.target.value) }, "amount")
              }
            />
          </Row>
        )}
      {shot.move === "follow" && !shot.people.some(({ to }) => to) && (
        <p className="text-muted-foreground text-xs">
          这一镜还没有人走动。先选一个人，点“走到别处”，镜头才有人可跟。
        </p>
      )}
    </div>
  );
  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-medium">镜头</h3>
        <p className="text-muted-foreground mt-1 text-xs leading-5">
          {stageSummary(stage, index, ratio).camera}
        </p>
      </div>
      {mode === "shoot" && moves}
      {cast.length > 1 && (
        <Choices
          label="主要拍谁"
          options={[
            ["all", "都拍"] as const,
            ...cast.map(({ id, name }) => [id, name] as const),
          ]}
          value={read.group.length > 1 ? "all" : read.subject}
          onPick={(id) =>
            change({
              subject:
                id === "all"
                  ? EVERYONE
                  : cast.find((one) => one.id === id)!.name,
            })
          }
        />
      )}
      <Choices
        label="拍多大"
        options={SIZES.slice(1).map(([name]) => [name, name] as const)}
        value={read.size}
        onPick={(size) => change({ size })}
      />
      <Choices
        label="从哪个方向拍"
        options={(Object.entries(ANGLES) as [CameraAngle, string][]).filter(
          ([key]) => key !== "over" || cast.length > 1
        )}
        value={read.angle}
        onPick={(key) => change({ angle: key })}
      />
      <Choices
        label="高低"
        options={Object.entries(HEIGHTS) as [CameraHeight, string][]}
        value={read.height}
        onPick={(height) => change({ height })}
      />
      <Row label="镜头焦段，数字越小拍得越宽">
        <select
          className={field}
          value={shot.camera.mm}
          onChange={(event) => change({ mm: Number(event.target.value) })}
        >
          {[...new Set([18, 24, 35, 50, 85, 135, shot.camera.mm])]
            .sort((a, b) => a - b)
            .map((value) => (
              <option key={value} value={value}>
                {value}mm
              </option>
            ))}
        </select>
      </Row>
      {mode === "stage" && (
        <p className="text-muted-foreground text-xs">
          镜头要推近、跟着走，去“拍摄导演台”里排。
        </p>
      )}
      <details className="border-border rounded-md border p-2.5">
        <summary className="cursor-pointer text-sm">填数字</summary>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <NumberField
            label="左右（米）"
            value={shot.camera.x}
            min={-50}
            max={50}
            onChange={(x) => camera({ x }, "cx")}
          />
          <NumberField
            label="前后（米）"
            value={shot.camera.z}
            min={-50}
            max={50}
            onChange={(z) => camera({ z }, "cz")}
          />
          <NumberField
            label="离地（米）"
            value={shot.camera.y}
            min={0.05}
            max={30}
            onChange={(y) => camera({ y }, "cy")}
          />
          <NumberField
            label="对着，左右"
            value={shot.camera.tx}
            min={-50}
            max={50}
            onChange={(tx) => camera({ tx }, "tx")}
          />
          <NumberField
            label="对着，前后"
            value={shot.camera.tz}
            min={-50}
            max={50}
            onChange={(tz) => camera({ tz }, "tz")}
          />
          <NumberField
            label="对着，高低"
            value={shot.camera.ty}
            min={-5}
            max={30}
            onChange={(ty) => camera({ ty }, "ty")}
          />
        </div>
        <p className="text-muted-foreground mt-2 text-xs">
          离对着的地方 {orbit.distance.toFixed(1)} 米。
        </p>
      </details>
    </div>
  );
}
function withoutLook(mark: StageMark, id: string): StageMark {
  const { look, ...rest } = mark;
  return look && look !== id ? { ...rest, look } : rest;
}
