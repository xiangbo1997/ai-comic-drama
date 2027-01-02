import {
  MOVES,
  POSES,
  SHAPES,
  type CameraMove,
  type DirectorStage,
  type Pose,
  type Shape,
  type StageCamera,
  type StageMark,
  type StagePerson,
  type StageProp,
  type StageShot,
} from "./director-stage-schema";
import type { VideoBoardCard } from "./video-board";
import {
  videoBoardShotSections,
  type VideoBoardShot,
} from "./video-board-direction";

export * from "./director-stage-schema";

const RAD = Math.PI / 180;
export const round = (value: number) => Math.round(value * 100) / 100;
/** 归到 -180 到 180 度。 */
export const angle = (value: number) =>
  round(((((value + 180) % 360) + 360) % 360) - 180);
export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
export type Spot = { x: number; z: number };
export const gap = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);
export const toward = (from: Spot, to: Spot) =>
  angle(Math.atan2(to.x - from.x, to.z - from.z) / RAD);

export const STAGE_COLORS = [
  ["#4f8ef7", "蓝色"],
  ["#f2784b", "橙色"],
  ["#3fb984", "绿色"],
  ["#c061cb", "紫色"],
  ["#e5b93c", "黄色"],
  ["#e0567a", "粉色"],
  ["#38b6c9", "青色"],
  ["#8d7b6a", "棕色"],
] as const;
export const colorName = (color: string) =>
  STAGE_COLORS.find(([value]) => value === color)?.[1] ?? "彩色";

/** 画幅的高宽，按全画幅底片的长边 36 毫米算。 */
export function sensor(aspect: number) {
  return aspect >= 1 ? { w: 36, h: 36 / aspect } : { w: 36 * aspect, h: 36 };
}
export function aspectOf(ratio: string) {
  const [w, h] = ratio.split(":").map(Number);
  return w / h;
}
/** 画面里能看到多高，单位米。 */
const frameHeight = (distance: number, mm: number, aspect: number) =>
  (distance * sensor(aspect).h) / mm;

/** 景别：画面大约拍到多高。 */
export const SIZES = [
  ["大远景", 11],
  ["远景", 6],
  ["全景", 2.3],
  ["中景", 1.3],
  ["中近景", 0.95],
  ["近景", 0.7],
  ["特写", 0.42],
  ["大特写", 0.2],
] as const;
export type SizeName = (typeof SIZES)[number][0];

const HEAD: Partial<Record<Pose, number>> = {
  sit: 0.75,
  sitTalk: 0.75,
  squat: 0.68,
  kneel: 0.62,
  lie: 0.14,
};
/** 头顶离地多高。 */
export function headTop(
  stage: DirectorStage,
  person: StagePerson,
  mark: StageMark
) {
  return lift(stage, mark) + person.height * (HEAD[mark.pose] ?? 1);
}
/** 坐在、躺在家具上时抬高多少。 */
export function lift(stage: DirectorStage, mark: StageMark) {
  if (!["sit", "sitTalk", "lie"].includes(mark.pose)) return 0;
  const seat = stage.props.find(
    (prop) =>
      ["bed", "sofa", "chair"].includes(prop.shape) &&
      !prop.holder &&
      inside(prop, mark, 0.15)
  );
  if (!seat) return 0;
  return mark.pose === "lie" ? (seat.shape === "bed" ? seat.h : 0.45) : 0;
}
export function inside(prop: StageProp, spot: Spot, margin = 0) {
  const turn = -prop.turn * RAD;
  const dx = spot.x - prop.x;
  const dz = spot.z - prop.z;
  const x = dx * Math.cos(turn) + dz * Math.sin(turn);
  const z = -dx * Math.sin(turn) + dz * Math.cos(turn);
  return (
    Math.abs(x) <= prop.w / 2 + margin && Math.abs(z) <= prop.d / 2 + margin
  );
}

export function orbitOf(camera: StageCamera) {
  const dx = camera.x - camera.tx;
  const dy = camera.y - camera.ty;
  const dz = camera.z - camera.tz;
  const flat = Math.hypot(dx, dz);
  return {
    turn: angle(Math.atan2(dx, dz) / RAD),
    tilt: Math.atan2(dy, flat) / RAD,
    distance: Math.hypot(flat, dy),
  };
}
export function fromOrbit(
  target: { tx: number; ty: number; tz: number },
  turn: number,
  tilt: number,
  distance: number,
  mm: number
): StageCamera {
  const flat = Math.cos(tilt * RAD) * distance;
  return {
    x: round(clamp(target.tx + Math.sin(turn * RAD) * flat, -50, 50)),
    y: round(clamp(target.ty + Math.sin(tilt * RAD) * distance, 0.05, 30)),
    z: round(clamp(target.tz + Math.cos(turn * RAD) * flat, -50, 50)),
    tx: round(target.tx),
    ty: round(target.ty),
    tz: round(target.tz),
    mm,
  };
}

/** 一个点落在画面的哪里。x、y 在 -1 到 1 之间就是在画面里。 */
export function project(
  camera: StageCamera,
  aspect: number,
  point: { x: number; y: number; z: number }
) {
  const { turn, tilt } = orbitOf(camera);
  const sin = Math.sin(turn * RAD);
  const cos = Math.cos(turn * RAD);
  const dx = point.x - camera.x;
  const dy = point.y - camera.y;
  const dz = point.z - camera.z;
  const right = dx * cos - dz * sin;
  const back = dx * sin + dz * cos;
  const up = dy * Math.cos(tilt * RAD) - back * Math.sin(tilt * RAD);
  const depth = -(back * Math.cos(tilt * RAD) + dy * Math.sin(tilt * RAD));
  const { w, h } = sensor(aspect);
  return {
    depth,
    x: depth > 0.01 ? (right * camera.mm * 2) / (depth * w) : NaN,
    y: depth > 0.01 ? (up * camera.mm * 2) / (depth * h) : NaN,
  };
}

/** 从打开时的走位推出这一镜结束时镜头在哪。 */
export function cameraEnd(shot: StageShot): StageCamera {
  const { camera, move, amount } = shot;
  const { turn, tilt, distance } = orbitOf(camera);
  const shift = (x: number, y: number, z: number): StageCamera => ({
    ...camera,
    x: round(camera.x + x),
    y: round(Math.max(0.05, camera.y + y)),
    z: round(camera.z + z),
    tx: round(camera.tx + x),
    ty: round(camera.ty + y),
    tz: round(camera.tz + z),
  });
  const side = { x: Math.cos(turn * RAD), z: -Math.sin(turn * RAD) };
  switch (move) {
    case "push":
      return fromOrbit(
        camera,
        turn,
        tilt,
        Math.max(0.35, distance * Math.max(0.15, 1 - 0.35 * amount)),
        camera.mm
      );
    case "pull":
      return fromOrbit(
        camera,
        turn,
        tilt,
        distance * (1 + 0.5 * amount),
        camera.mm
      );
    case "orbit":
      return fromOrbit(camera, turn + 40 * amount, tilt, distance, camera.mm);
    case "track":
      return shift(side.x * 0.9 * amount, 0, side.z * 0.9 * amount);
    case "follow": {
      const walker = shot.people
        .filter((person) => person.to)
        .sort((a, b) => gap(b.from, b.to!) - gap(a.from, a.to!))[0];
      return walker
        ? shift(walker.to!.x - walker.from.x, 0, walker.to!.z - walker.from.z)
        : shift(side.x * 0.9 * amount, 0, side.z * 0.9 * amount);
    }
    case "rise":
      return { ...camera, y: round(camera.y + 0.9 * amount) };
    case "sink":
      return { ...camera, y: round(Math.max(0.1, camera.y - 0.7 * amount)) };
    case "pan":
      return {
        ...camera,
        tx: round(camera.tx + side.x * 1.2 * amount),
        tz: round(camera.tz + side.z * 1.2 * amount),
      };
    default:
      return camera;
  }
}

// 起幅和落幅各停一会儿，中间缓起缓停。
function ease(t: number) {
  const p = clamp((t - 0.06) / 0.86, 0, 1);
  return p * p * (3 - 2 * p);
}
const mix = (a: number, b: number, p: number) => a + (b - a) * p;
const turnMix = (a: number, b: number, p: number) => a + angle(b - a) * p;

export type StageFrame = {
  camera: StageCamera;
  people: { id: string; mark: StageMark; walking: boolean }[];
};
/** 这一镜播到某处时人和镜头在哪。progress 从 0 到 1。 */
export function stageAt(
  stage: DirectorStage,
  index: number,
  progress: number
): StageFrame {
  const shot = stage.shots[index];
  const p = ease(progress);
  const end = cameraEnd(shot);
  const start = shot.camera;
  let camera: StageCamera = start;
  if (shot.move === "orbit") {
    const orbit = orbitOf(start);
    camera = fromOrbit(
      start,
      orbit.turn + 40 * shot.amount * p,
      orbit.tilt,
      orbit.distance,
      start.mm
    );
  } else if (shot.move !== "fixed")
    camera = Object.fromEntries(
      (Object.keys(start) as (keyof StageCamera)[]).map((key) => [
        key,
        mix(start[key], end[key], p),
      ])
    ) as StageCamera;
  return {
    camera,
    people: shot.people.map(({ id, from, to }) => {
      if (!to) return { id, mark: from, walking: false };
      const far = gap(from, to);
      if (far < 0.15)
        return {
          id,
          walking: false,
          mark: {
            ...(p < 0.5 ? from : to),
            x: mix(from.x, to.x, p),
            z: mix(from.z, to.z, p),
            turn: turnMix(from.turn, to.turn, p),
          },
        };
      const walking = p > 0.01 && p < 0.99;
      const way = toward(from, to);
      const turn =
        p < 0.15
          ? turnMix(from.turn, way, p / 0.15)
          : p > 0.85
            ? turnMix(way, to.turn, (p - 0.85) / 0.15)
            : way;
      const pace: Pose = ["walk", "run", "carry", "push"].includes(from.pose)
        ? from.pose
        : "walk";
      return {
        id,
        walking,
        mark: {
          x: mix(from.x, to.x, p),
          z: mix(from.z, to.z, p),
          turn,
          pose: walking ? pace : p < 0.5 ? from.pose : to.pose,
          ...(p < 0.5
            ? from.look && { look: from.look }
            : to.look && { look: to.look }),
        },
      };
    }),
  };
}

/** 每一镜多少秒。没写的镜头平分剩下的时间。 */
export function stageSeconds(card: VideoBoardCard, count: number) {
  const given = Array.from({ length: count }, (_, i) => {
    const source = card.shotSources?.[i];
    return (
      card.direction?.shots[i]?.seconds ??
      (source && (source.endMs - source.startMs) / 1000)
    );
  });
  const left =
    card.duration - given.reduce<number>((sum, item) => sum + (item ?? 0), 0);
  const open = given.filter((item) => item === undefined).length;
  return given.map((item) => item ?? Math.max(0.5, round(left / open)));
}
export function stageShotCount(card: VideoBoardCard) {
  return Math.min(
    150,
    Math.max(
      1,
      card.direction?.shots.length ?? 0,
      card.shotSources?.length ?? 0,
      videoBoardShotSections(card.prompt).length
    )
  );
}

export type StageLine = {
  speaker: string;
  text: string;
  start: number;
  end: number;
};
/** 每一镜的台词，时间按秒。没有时间窗的按字数排开。 */
export function stageLines(card: VideoBoardCard, count: number): StageLine[][] {
  const seconds = stageSeconds(card, count);
  const views = videoBoardShotSections(card.prompt).map(spokenLines);
  return seconds.map((length, i) => {
    const plan = card.direction?.shots[i]?.continuityPlan;
    if (plan?.dialogueLines?.length)
      return plan.dialogueLines.map((line) => ({
        speaker:
          plan.cast.find(({ id }) => id === line.speakerId)?.name ??
          line.originalLabel,
        text: line.text,
        start: line.startMs / 1000,
        end: line.endMs / 1000,
      }));
    const spoken =
      views[i] ??
      (plan?.dialogue
        ? [{ speaker: plan.speaker ?? "", text: plan.dialogue }]
        : []);
    const total = spoken.reduce((sum, { text }) => sum + text.length, 0) || 1;
    let at = 0;
    return spoken.map(({ speaker, text }) => {
      const start = at;
      at += (length * text.length) / total;
      return { speaker, text, start, end: at };
    });
  });
}

/** 正文里“小满：这块表是谁的？”这样的台词行。 */
const LABEL =
  /^(?:场景|人物|道具|画面|动作|机位|景别|运镜|光线|声音|音效|时长|构图|站位|情绪|台词|对白|字幕|衔接|结束状态|镜头|分镜|空间锚点|初始站位|视线|表演|全片|本镜|本段|参考图)/u;
function spokenLines(section: string) {
  return section.split(/\r?\n/u).flatMap((line) => {
    const said =
      /^([^，。：:“”「」\s]{1,16}?)(?:[（(][^）)]{0,20}[）)])?[：:]\s*(.+)$/u.exec(
        line.trim()
      );
    return said && !LABEL.test(said[1])
      ? [{ speaker: said[1], text: said[2] }]
      : [];
  });
}

// ---------- 按分镜自动摆 ----------

export const FURNITURE: [RegExp, Shape, string][] = [
  [/病床|床(?!单|头柜)/u, "bed", "床"],
  [/沙发/u, "sofa", "沙发"],
  [/柜台|吧台|前台|收银台|灶台/u, "counter", "柜台"],
  [
    /餐桌|饭桌|书桌|办公桌|茶几|桌子|桌边|桌前|桌旁|桌上|桌面/u,
    "table",
    "桌子",
  ],
  [/椅子|椅上|轮椅|凳/u, "chair", "椅子"],
  [/衣柜|冰箱|书架|柜子|货架/u, "cabinet", "柜子"],
  [/门口|房门|大门|门边|门前|门外|推门|开门/u, "door", "门"],
  [/窗/u, "window", "窗"],
  [/轿车|汽车|车门|车旁|出租车/u, "car", "车"],
];
const SEATED = /坐/u;
export function poseOf(text: string): Pose | undefined {
  if (/躺|卧床|昏迷/u.test(text)) return "lie";
  if (SEATED.test(text)) return "sit";
  if (/跪/u.test(text)) return "kneel";
  if (/蹲/u.test(text)) return "squat";
  if (/抱臂|抱着胳膊|双臂交叉|抱胸/u.test(text)) return "fold";
  if (/打电话|接电话|手机贴|通话/u.test(text)) return "phone";
  if (/站/u.test(text)) return "stand";
}
type Actor = NonNullable<VideoBoardShot["stateBefore"]>["characters"][number];

function sideOf(actor: Actor) {
  if (actor.screenSide) return actor.screenSide;
  const text = actor.position;
  if (/左/u.test(text)) return "left";
  if (/右/u.test(text)) return "right";
  return undefined;
}
export const size = (shape: Shape) => {
  const [w, h, d] = SHAPES[shape].size;
  return { w, h, d };
};
/** 占地方、不能走过去的家具。 */
export const solid = ({ shape, holder }: StageProp) =>
  !holder && !["item", "door", "window", "wall"].includes(shape);
/** 坐着的人腿要垂在前沿外面，躺着就在正中。 */
export const seatBack = (shape: Shape, pose: string) =>
  /躺/u.test(pose) ? 0 : SHAPES[shape].size[2] / 2 + 0.05;
export const nextId = (taken: { id: string }[], prefix: string) => {
  for (let n = 1; ; n++)
    if (!taken.some(({ id }) => id === prefix + n)) return prefix + n;
};
export const childHeight = (text: string) =>
  /婴儿|宝宝/u.test(text)
    ? 0.7
    : /小孩|孩子|男孩|女孩|儿童|孙子|孙女/u.test(text)
      ? 1.2
      : 1.7;

/** 按分镜里写的左右、朝向、姿势、景别和运镜摆一版。全是估计，不调用模型。 */
export function draftStage(
  card: VideoBoardCard,
  previous?: VideoBoardCard
): DirectorStage {
  const count = stageShotCount(card);
  const shots = Array.from(
    { length: count },
    (_, i): VideoBoardShot => card.direction?.shots[i] ?? {}
  );
  const sections = videoBoardShotSections(card.prompt);
  const names = [
    ...new Set([
      ...shots.flatMap((shot) => [
        ...(shot.continuityPlan?.visible ?? []),
        ...(shot.stateBefore?.characters ?? []).map(({ name }) => name),
      ]),
      ...(shots.some((shot) => shot.stateBefore || shot.continuityPlan)
        ? []
        : card.references
            .filter(
              ({ kind, type }) => kind === "character" && type === "image"
            )
            .map(({ name }) => name)),
    ]),
  ].slice(0, 12);
  const pictures = card.references.filter(({ type }) => type === "image");
  const people: StagePerson[] = names.map((name, i) => {
    const referenceId = pictures.find(
      (ref) => ref.kind === "character" && ref.name === name
    )?.id;
    return {
      id: "p" + (i + 1),
      name: name.slice(0, 100),
      ...(referenceId && { referenceId }),
      color: STAGE_COLORS[i % STAGE_COLORS.length][0],
      height: childHeight(name),
    };
  });
  const idOf = (name?: string) =>
    name && people.find((person) => person.name === name)?.id;

  // 同一个地方接着上一段最后的样子摆，没有就从头摆。
  const place = (c?: VideoBoardCard, last = false) => {
    const all = c?.direction?.shots ?? [];
    const state = last ? all.at(-1)?.stateAfter : all[0]?.stateBefore;
    return state?.locationId ?? state?.background;
  };
  const before =
    previous?.stage && place(previous, true) === place(card)
      ? previous.stage
      : undefined;
  const memory = new Map<string, StageMark>();
  if (before)
    for (const { id, from, to } of before.shots.at(-1)!.people) {
      const person = before.people.find((item) => item.id === id);
      const mine = idOf(person?.name);
      if (mine) memory.set(mine, to ?? from);
      const own = people.find((item) => item.id === mine);
      if (own && person)
        Object.assign(own, { color: person.color, height: person.height });
    }

  const text = [
    card.prompt,
    ...shots.flatMap((shot) => [
      shot.blocking,
      shot.stateBefore?.background,
      shot.props,
      ...(shot.stateBefore?.characters ?? []).map(
        ({ position, pose }) => position + " " + pose
      ),
      ...(shot.stateBefore?.props ?? []).map(
        ({ name, position }) => name + position
      ),
    ]),
  ]
    .filter(Boolean)
    .join("\n");
  const props: StageProp[] = before
    ? before.props.filter(({ holder }) => !holder)
    : [];

  // 人最全的那一镜决定大家的位置，其他镜头写的位置没变就不动。
  const order = shots
    .map((_, i) => i)
    .sort(
      (a, b) =>
        (shots[b].stateBefore?.characters.length ?? 0) -
        (shots[a].stateBefore?.characters.length ?? 0)
    );
  const placed = new Map(memory);
  const wanted = new Map<string, { actor: Actor; flip: number }>();
  for (const i of order)
    for (const actor of shots[i].stateBefore?.characters ?? []) {
      const id = idOf(actor.name);
      if (id && !wanted.has(id))
        wanted.set(id, { actor, flip: shots[i].axis === "B" ? -1 : 1 });
    }
  people.forEach((person, i) => {
    if (placed.has(person.id)) return;
    const found = wanted.get(person.id);
    const side = found && sideOf(found.actor);
    const near = found?.actor.position ?? "";
    let x =
      side === "left"
        ? -0.75
        : side === "right"
          ? 0.75
          : side === "center"
            ? 0
            : (i - (people.length - 1) / 2) * 1.2;
    let z = /前景|靠前|近处/u.test(near)
      ? 0.6
      : /背景|远处|靠后|靠里|身后/u.test(near)
        ? -0.9
        : 0;
    x *= found?.flip ?? 1;
    z *= found?.flip ?? 1;
    // 站在一起的让开，不能叠着。
    while ([...placed.values()].some((other) => gap(other, { x, z }) < 0.7))
      x += x < 0 ? -0.75 : 0.75;
    placed.set(person.id, {
      x: round(x),
      z: round(z),
      turn: 0,
      pose: poseOf(found?.actor.pose ?? "") ?? "stand",
    });
  });

  if (!before) {
    let wall = 0;
    for (const [pattern, shape, label] of FURNITURE) {
      const hit = pattern.exec(text);
      if (!hit || props.length >= 12) continue;
      const user = [...wanted].find(([, { actor }]) =>
        pattern.test(actor.position + actor.pose)
      );
      const at = user && placed.get(user[0]);
      const on =
        user &&
        ["bed", "sofa", "chair"].includes(shape) &&
        /坐|躺|床上|沙发上|椅上/u.test(
          user[1].actor.position + user[1].actor.pose
        );
      const out = at ? (at.x < 0 ? -1 : 1) : 1;
      const box = size(shape);
      const spot =
        shape === "table"
          ? on || !at
            ? { x: 0, z: -0.1 }
            : { x: round(at.x - out * 0.8), z: at.z }
          : at && on
            ? { x: at.x, z: round(at.z - seatBack(shape, user[1].actor.pose)) }
            : at
              ? {
                  x: round(at.x + out * (box.w / 2 + 0.35)),
                  z: round(at.z - 0.35),
                }
              : { x: round([0, -2.1, 2.1, -3.4, 3.4][wall++ % 5]), z: -2.2 };
      props.push({
        id: nextId(props, "o"),
        name: label,
        shape,
        ...spot,
        ...(shape === "window" && { y: 0.9 }),
        turn: 0,
        ...box,
      });
    }
  }
  const held = new Map<string, string>();
  for (const shot of shots)
    for (const prop of shot.stateBefore?.props ?? [])
      if (
        !held.has(prop.name) &&
        !props.some(({ name }) => prop.name.includes(name)) &&
        props.length < 30
      ) {
        const holder = idOf(prop.holder ?? prop.holders?.[0]?.name);
        held.set(prop.name, holder ?? "");
        const table = props.find(({ shape }) => shape === "table");
        props.push({
          id: nextId(props, "o"),
          name: prop.name.slice(0, 100),
          shape: "item",
          x: table?.x ?? 0,
          ...(table && { y: table.h }),
          z: table?.z ?? 0.5,
          turn: 0,
          ...size("item"),
          ...(holder && { holder }),
        });
      }

  const stage: DirectorStage = { version: 1, people, props, shots: [] };
  const current = new Map(placed);
  const aspect = aspectOf(card.aspectRatio);
  const seen = new Map<string, string>();
  for (const [i, shot] of shots.entries()) {
    const flip = shot.axis === "B" ? 180 : 0;
    const shown = shot.stateBefore?.characters;
    const visible = shot.continuityPlan?.visible ?? [];
    const here = people.filter(
      ({ name }) =>
        !shown ||
        shown.some(
          (actor) => actor.name === name && actor.screenSide !== "out"
        ) ||
        visible.includes(name)
    );
    const marks = here.map((person) => {
      const actor = shown?.find(({ name }) => name === person.name);
      const mark: StageMark = { ...current.get(person.id)! };
      delete mark.look;
      if (actor) {
        mark.pose = poseOf(actor.pose + actor.position) ?? "stand";
        // 写明换了地方才挪，只换镜头时人不动。
        const old = seen.get(person.id);
        const side = sideOf(actor);
        if (
          old !== undefined &&
          old !== actor.position &&
          (side === "left" || side === "right") &&
          /走|跑|来到|移到|退|冲|上前/u.test(
            shots[i - 1]?.continuityPlan?.action ??
              shots[i - 1]?.performance ??
              ""
          )
        )
          mark.x = round((side === "left" ? -1 : 1) * (flip ? -1 : 1) * 0.9);
        seen.set(person.id, actor.position);
      }
      return { person, actor, mark };
    });
    for (const { person, actor, mark } of marks) {
      const others = marks.filter((item) => item.person.id !== person.id);
      const named = (value = "") =>
        others.find((item) => value.includes(item.person.name))?.person.id ??
        props.find(({ name }) => value.includes(name))?.id;
      const facing = actor?.facing ?? "";
      const look =
        named(actor?.gazeTarget) ?? named(actor?.gaze) ?? named(facing);
      const face = named(facing) ?? (/镜头|正面/u.test(facing) ? "" : look);
      if (face) {
        const other = others.find((item) => item.person.id === face)?.mark;
        const prop = props.find(({ id }) => id === face);
        const spot =
          other ??
          (prop?.holder
            ? others.find((item) => item.person.id === prop.holder)?.mark
            : prop);
        if (spot && gap(mark, spot) > 0.05) mark.turn = toward(mark, spot);
      } else if (/背对|背向|背朝/u.test(facing)) mark.turn = angle(180 + flip);
      else if (/镜头|正面/u.test(facing)) mark.turn = angle(flip);
      else if (/右/u.test(facing)) mark.turn = angle(90 + flip);
      else if (/左/u.test(facing)) mark.turn = angle(-90 + flip);
      else if (others.length) {
        const close = [...others].sort(
          (a, b) => gap(mark, a.mark) - gap(mark, b.mark)
        )[0];
        mark.turn = toward(mark, close.mark);
      } else if (!memory.has(person.id)) mark.turn = angle(flip + 20);
      if (look) mark.look = look;
      // 坐在沙发上的人身子朝外，扭头看人，不会横着坐。
      const seat = ["sit", "sitTalk", "lie"].includes(mark.pose)
        ? props.find(
            (prop) =>
              ["bed", "sofa", "chair"].includes(prop.shape) &&
              !prop.holder &&
              inside(prop, mark, 0.15)
          )
        : undefined;
      if (seat)
        mark.turn =
          mark.pose === "lie"
            ? seat.turn
            : angle(seat.turn + clamp(angle(mark.turn - seat.turn), -35, 35));
    }
    const entry: StageShot = {
      people: marks.map(({ person, mark }) => ({ id: person.id, from: mark })),
      camera: { x: 0, y: 1.5, z: 4, tx: 0, ty: 1.2, tz: 0, mm: 35 },
      move: "fixed",
      amount: 1,
    };
    // 镜末写了不同的位置和依据，就是这一镜走了过去。
    for (const { person, actor, mark } of marks) {
      const end = shot.stateAfter?.characters.find(
        ({ name }) => name === person.name
      );
      if (!actor || !end) continue;
      const pose = poseOf(end.pose + end.position) ?? mark.pose;
      const side = sideOf(end);
      const moved =
        end.position !== actor.position &&
        (side === "left" || side === "right") &&
        (!!end.movementReason || side !== sideOf(actor));
      if (!moved && pose === mark.pose) continue;
      entry.people.find(({ id }) => id === person.id)!.to = {
        ...mark,
        pose,
        ...(moved && {
          x: round((side === "left" ? -1 : 1) * (flip ? -1 : 1) * 1.1),
        }),
      };
    }
    stage.shots.push(entry);
    const words = [
      shot.size,
      shot.position,
      shot.movement,
      shot.composition,
      !shot.size && sections[i]?.split("\n")[0],
    ]
      .filter(Boolean)
      .join("，");
    const sizeName =
      [...SIZES]
        .reverse()
        .find(([name]) => (shot.size ?? words).includes(name))?.[0] ??
      (here.length > 1 ? "全景" : "中景");
    const speaker = shot.continuityPlan?.speaker;
    const subject =
      idOf(names.find((name) => shot.focus?.includes(name))) ??
      idOf(visible.length === 1 ? visible[0] : undefined) ??
      (/双人|两人|合影|群像/u.test(words) ||
      ["全景", "中景", "远景", "大远景"].includes(sizeName)
        ? undefined
        : (idOf(speaker) ?? entry.people[0]?.id));
    const lens = Number(/(\d{2,3})\s*(?:mm|毫米)/iu.exec(shot.lens ?? "")?.[1]);
    entry.camera = solveCamera(stage, i, aspect, {
      size: sizeName,
      subject,
      height: /正顶|鸟瞰|俯瞰/u.test(words)
        ? "top"
        : /俯/u.test(words)
          ? "high"
          : /仰|低机位/u.test(words)
            ? "low"
            : "eye",
      angle: /过肩/u.test(words)
        ? "over"
        : /背面|背后|跟在/u.test(words)
          ? "back"
          : /侧面|正侧/u.test(words)
            ? "side"
            : /正面|正对/u.test(words) && here.length < 2
              ? "front"
              : "threeQuarter",
      base: flip,
      mm: lens >= 12 && lens <= 300 ? lens : undefined,
    });
    entry.move = moveOf(shot.movement ?? "");
    for (const item of entry.people) current.set(item.id, item.to ?? item.from);
  }
  return stage;
}
function moveOf(text: string): CameraMove {
  if (/跟/u.test(text)) return "follow";
  if (/推/u.test(text)) return "push";
  if (/拉/u.test(text)) return "pull";
  if (/环绕|绕/u.test(text)) return "orbit";
  if (/摇/u.test(text)) return "pan";
  if (/降/u.test(text) && !/升/u.test(text)) return "sink";
  if (/升/u.test(text)) return "rise";
  if (/横移|平移|移动/u.test(text)) return "track";
  return "fixed";
}

// ---------- 镜头 ----------

export const ANGLES = {
  front: "正面",
  threeQuarter: "侧前方",
  side: "侧面",
  back: "背后",
  over: "过肩",
} as const;
export type CameraAngle = keyof typeof ANGLES;
export const HEIGHTS = {
  low: "低处仰拍",
  eye: "平视",
  high: "高处俯拍",
  top: "头顶正俯拍",
} as const;
export type CameraHeight = keyof typeof HEIGHTS;
const TILT: Record<CameraHeight, number> = {
  low: -18,
  eye: 2,
  high: 28,
  top: 82,
};

export function personAt(shot: StageShot, id?: string) {
  return shot.people.find((person) => person.id === id);
}
export function lookSpot(
  stage: DirectorStage,
  shot: StageShot,
  look?: string
): Spot | undefined {
  if (!look || look === "camera") return look ? shot.camera : undefined;
  const prop = stage.props.find(({ id }) => id === look);
  return (
    personAt(shot, prop?.holder ?? look)?.from ??
    (prop?.holder ? undefined : prop)
  );
}
/** 脸朝哪边。身子不动也能扭头看人，镜头和检查都按脸算。 */
export function faceTurn(
  stage: DirectorStage,
  shot: StageShot,
  mark: StageMark
) {
  const spot = lookSpot(stage, shot, mark.look);
  if (!spot || gap(spot, mark) < 0.05 || mark.pose === "lie") return mark.turn;
  return angle(
    mark.turn + clamp(angle(toward(mark, spot) - mark.turn), -60, 60)
  );
}
const people = (stage: DirectorStage) =>
  new Map(stage.people.map((person) => [person.id, person]));

export type CameraWish = {
  size: SizeName;
  subject?: string;
  height?: CameraHeight;
  angle?: CameraAngle;
  /** 镜头在哪一侧。没给就留在现在这一侧。 */
  base?: number;
  mm?: number;
  /** 直接指定方向和高低，不按上面的档位算。 */
  turn?: number;
  tilt?: number;
};
/** 给出要拍谁、多大、从哪拍，算镜头放在哪里。 */
export function solveCamera(
  stage: DirectorStage,
  index: number,
  aspect: number,
  wish: CameraWish
): StageCamera {
  const shot = stage.shots[index];
  const cast = people(stage);
  const one = personAt(shot, wish.subject);
  const group = one ? [one] : shot.people;
  const frame = SIZES.find(([name]) => name === wish.size)![1];
  const mm = wish.mm ?? (frame >= 2 ? 35 : frame >= 0.8 ? 50 : 85);
  const base = wish.base ?? 0;
  if (!group.length)
    return fromOrbit(
      { tx: 0, ty: Math.min(1, frame / 2), tz: -0.5 },
      base,
      TILT[wish.height ?? "eye"],
      (frame * mm) / sensor(aspect).h,
      mm
    );
  const middle = {
    x: group.reduce((sum, { from }) => sum + from.x, 0) / group.length,
    z: group.reduce((sum, { from }) => sum + from.z, 0) / group.length,
  };
  const top = Math.max(
    ...group.map(({ id, from }) => headTop(stage, cast.get(id)!, from))
  );
  let turn = wish.turn;
  if (turn === undefined) {
    const mark = one?.from;
    const partner =
      mark &&
      [...shot.people]
        .filter(({ id }) => id !== one!.id)
        .sort((a, b) => gap(a.from, mark) - gap(b.from, mark))[0]?.from;
    // 侧脸朝哪边，镜头就站在同一侧，不越过两人的连线。
    const face = one ? faceTurn(stage, shot, one.from) : 0;
    const toBase = angle(base - face);
    const side = toBase < 0 ? -1 : 1;
    if (!mark)
      turn =
        wish.angle === "side"
          ? base + 60
          : wish.angle === "back"
            ? base + 180
            : base;
    else if (wish.angle === "over" && partner)
      turn = toward(mark, partner) + side * 20;
    else if (wish.angle === "front") turn = face;
    else if (wish.angle === "side") turn = face + side * 90;
    else if (wish.angle === "back") turn = face + side * 165;
    else turn = face + side * Math.min(45, Math.abs(toBase));
  }
  let high: number = frame;
  if (group.length > 1) {
    const right = { x: Math.cos(turn * RAD), z: -Math.sin(turn * RAD) };
    const across = group.map(({ from }) => from.x * right.x + from.z * right.z);
    const span = Math.max(...across) - Math.min(...across) + 1;
    high = Math.max(high, span / aspect);
  }
  const ty = high > top * 1.15 ? top / 2 : top + high * 0.1 - high / 2;
  let distance = (high * mm) / sensor(aspect).h;
  if (group.length > 1) distance += 0.35;
  const tilt = wish.tilt ?? TILT[wish.height ?? "eye"];
  return fromOrbit(
    { tx: middle.x, ty: Math.max(0.1, ty), tz: middle.z },
    turn,
    tilt,
    Math.max(0.35, distance),
    mm
  );
}

/** 镜头现在主要拍谁：离画面中心最近、又在镜头前面的那个人。 */
export function mainSubject(
  stage: DirectorStage,
  shot: StageShot,
  aspect: number,
  camera = shot.camera
) {
  const cast = people(stage);
  const seen = shot.people
    .flatMap((item) => {
      const person = cast.get(item.id);
      if (!person) return [];
      const at = project(camera, aspect, {
        x: item.from.x,
        y: headTop(stage, person, item.from) - 0.15,
        z: item.from.z,
      });
      return at.depth > 0.2 ? [{ ...item, person, at }] : [];
    })
    .sort(
      (a, b) =>
        Math.hypot(a.at.x, a.at.y * 0.5) - Math.hypot(b.at.x, b.at.y * 0.5)
    );
  const main = seen[0];
  return main && Math.abs(main.at.x) < 1.2 ? main : undefined;
}
// 竖屏拍两个人要退远一点，只要人还占得满，就仍算全景。
const CUTS = [9, 4.8, 1.75, 1.12, 0.82, 0.55, 0.3];
function sizeName(frame: number): SizeName {
  const at = CUTS.findIndex((cut) => frame >= cut);
  return SIZES[at < 0 ? SIZES.length - 1 : at][0];
}
export type CameraRead = {
  size: SizeName;
  height: CameraHeight;
  /** 拍的是一群人时没有“某人的侧面”这一说。 */
  angle?: CameraAngle;
  subject?: string;
  /** 两个人以上一起拍时，画面里有谁。 */
  group: string[];
  frame: number;
};
/** 从镜头的位置反过来说它是什么景别、从哪拍。 */
export function readCamera(
  stage: DirectorStage,
  shot: StageShot,
  aspect: number,
  camera = shot.camera
): CameraRead {
  const { turn, tilt, distance } = orbitOf(camera);
  const main = mainSubject(stage, shot, aspect, camera);
  const depth = main?.at.depth ?? distance;
  const frame = frameHeight(depth, camera.mm, aspect);
  const height: CameraHeight =
    tilt > 60 ? "top" : tilt > 13 ? "high" : tilt < -9 ? "low" : "eye";
  const group =
    frame < 1.75
      ? []
      : shot.people
          .filter((item) => {
            const at = project(camera, aspect, {
              x: item.from.x,
              y: 1,
              z: item.from.z,
            });
            return at.depth > 0.2 && Math.abs(at.x) < 1;
          })
          .map(({ id }) => id);
  if (group.length > 1) return { size: sizeName(frame), height, group, frame };
  let view: CameraAngle = "front";
  if (main) {
    const off = Math.abs(angle(turn - faceTurn(stage, shot, main.from)));
    view =
      off < 22
        ? "front"
        : off < 70
          ? "threeQuarter"
          : off < 115
            ? "side"
            : "back";
    const blocker = shot.people.find((item) => {
      if (item.id === main.id || off > 70) return false;
      const person = stage.people.find(({ id }) => id === item.id);
      if (!person) return false;
      const at = project(camera, aspect, {
        x: item.from.x,
        y: headTop(stage, person, item.from) - 0.3,
        z: item.from.z,
      });
      return at.depth > 0.1 && at.depth < depth - 0.3 && Math.abs(at.x) < 1.5;
    });
    if (blocker) view = "over";
  }
  return {
    size: sizeName(frame),
    height,
    angle: view,
    subject: main?.id,
    group: [],
    frame,
  };
}

// ---------- 写回文字 ----------

export const nameOf = (stage: DirectorStage, id?: string) =>
  id === "camera"
    ? "镜头"
    : (stage.people.find((item) => item.id === id)?.name ??
      stage.props.find((item) => item.id === id)?.name);

/** 人在屋里的什么地方。按家具和旁边的人说，不按画面左右。 */
function placeText(
  stage: DirectorStage,
  shot: StageShot,
  id: string,
  mark: StageMark,
  end = false
) {
  const solid = stage.props.filter(
    ({ holder, shape }) => !holder && shape !== "item" && shape !== "wall"
  );
  const on = solid.find(
    (prop) =>
      ["bed", "sofa", "chair"].includes(prop.shape) && inside(prop, mark, 0.15)
  );
  const from = mark.x < -1.4 ? "靠左" : mark.x > 1.4 ? "靠右" : "";
  const deep = mark.z < -1.2 ? "靠里" : mark.z > 1.2 ? "靠外" : "";
  const spot = from || deep ? "房间" + from + deep : "房间中间";
  if (on) return on.name + "上";
  const beside = solid
    .map((prop) => ({
      prop,
      away: Math.max(0, gap(prop, mark) - (prop.w + prop.d) / 4),
    }))
    .sort((a, b) => a.away - b.away)[0];
  const others = shot.people
    .filter((item) => item.id !== id)
    .map((item) => ({
      name: nameOf(stage, item.id),
      away: gap(end ? (item.to ?? item.from) : item.from, mark),
    }))
    .sort((a, b) => a.away - b.away);
  const close = others[0];
  const next =
    close && close.away < 1.6
      ? close.away < 0.65
        ? "，紧挨着" + close.name
        : `，离${close.name}约${close.away.toFixed(1)}米`
      : "";
  return (
    (beside && beside.away < 0.9 ? beside.prop.name + "旁边" : spot) + next
  );
}
function facingText(
  stage: DirectorStage,
  shot: StageShot,
  id: string,
  mark: StageMark,
  camera: StageCamera
) {
  const targets = [
    ...shot.people
      .filter((item) => item.id !== id)
      .map(({ id: who, from }) => ({
        name: nameOf(stage, who),
        at: from as Spot,
        wide: 25,
      })),
    ...stage.props
      .filter(({ holder, shape }) => !holder && shape !== "wall")
      .map((prop) => ({ name: prop.name, at: prop as Spot, wide: 15 })),
  ]
    .map((item) => ({
      ...item,
      off: Math.abs(angle(toward(mark, item.at) - mark.turn)),
      away: gap(mark, item.at),
    }))
    .filter(({ off, wide, away }) => off < wide && away > 0.2 && away < 6)
    .sort((a, b) => (a.wide === b.wide ? a.off - b.off : b.wide - a.wide));
  if (targets[0]) return "面向" + targets[0].name;
  const off = angle(mark.turn - toward(mark, camera));
  const wide = Math.abs(off);
  if (wide < 25) return "面朝镜头";
  if (wide > 155) return "背对镜头";
  const side = off > 0 ? "右" : "左";
  return wide < 70
    ? "侧身朝画面" + side + "前方"
    : wide < 115
      ? "侧身朝画面" + side
      : "侧背朝画面" + side + "后方";
}
export type Side = "left" | "center" | "right" | "out";
/** 画面里的左、中、右。看不到就是画外。 */
export function screenSide(
  camera: StageCamera,
  aspect: number,
  at: { x: number; y: number; z: number }
): Side {
  const seen = project(camera, aspect, at);
  return !(seen.depth > 0.1) ||
    Math.abs(seen.x) > 1.08 ||
    Math.abs(seen.y) > 1.2
    ? "out"
    : seen.x < -0.2
      ? "left"
      : seen.x > 0.2
        ? "right"
        : "center";
}
export const SIDES: Record<Side, string> = {
  left: "画面左侧",
  center: "画面中间",
  right: "画面右侧",
  out: "画面外",
};
export type Told = {
  name: string;
  side: Side;
  position: string;
  facing: string;
  pose: string;
  look?: string;
};
export function tell(
  stage: DirectorStage,
  shot: StageShot,
  aspect: number,
  end: boolean
): Map<string, Told> {
  const cast = people(stage);
  const camera = end ? cameraEnd(shot) : shot.camera;
  return new Map(
    shot.people.flatMap((item) => {
      const person = cast.get(item.id);
      if (!person) return [];
      const mark = end ? (item.to ?? item.from) : item.from;
      const side = screenSide(camera, aspect, {
        x: mark.x,
        y: headTop(stage, person, mark) - 0.15,
        z: mark.z,
      });
      return [
        [
          item.id,
          {
            name: person.name,
            side,
            position: placeText(stage, shot, item.id, mark, end),
            facing: facingText(stage, shot, item.id, mark, camera),
            pose: POSES[mark.pose],
            look: nameOf(stage, mark.look),
          },
        ] as const,
      ];
    })
  );
}
/** 家具和东西在画面哪里、在谁手里。看不到的不说。 */
export function propText(
  stage: DirectorStage,
  shot: StageShot,
  aspect: number,
  prop: StageProp
) {
  const holder = prop.holder && personAt(shot, prop.holder);
  if (prop.holder && !holder) return;
  const spot = holder ? holder.from : prop;
  const side = screenSide(shot.camera, aspect, {
    x: spot.x,
    y: holder ? 1 : (prop.y ?? 0) + prop.h / 2,
    z: spot.z,
  });
  if (side === "out") return;
  return holder
    ? `${prop.name}在${nameOf(stage, prop.holder)}手里`
    : `${prop.name}在${SIDES[side]}`;
}

type State = NonNullable<VideoBoardShot["stateBefore"]>;
/** 换个人拿着，或者放下。两边手里的记录一起改，免得一件东西在两个人手里。 */
export function handProp(
  state: State,
  name: string,
  to: { holder: string | null; position?: string; state?: string }
): State {
  const prop = state.props.find((item) => item.name === name);
  if (!prop) return state;
  const mine = (value: string) =>
    value === prop.instanceId || value.includes(name);
  const taken = state.props
    .filter((item) => item !== prop && item.holder === to.holder)
    .map(({ hand }) => hand);
  const hand = !to.holder
    ? ("none" as const)
    : taken.includes("right") || taken.includes("both")
      ? ("left" as const)
      : ("right" as const);
  const { holders: _holders, ...rest } = prop;
  return {
    ...state,
    props: state.props.map((item) =>
      item === prop
        ? {
            ...rest,
            holder: to.holder,
            hand,
            position: to.position ?? (to.holder ? "手里" : "放在旁边"),
            state: to.state ?? prop.state,
          }
        : item
    ),
    characters: state.characters.map((actor) => {
      const next = { ...actor };
      for (const [key, side] of [
        ["leftHand", "left"],
        ["rightHand", "right"],
      ] as const) {
        const held = next[key];
        if (held === undefined) continue;
        const gains = actor.name === to.holder && hand === side;
        if (Array.isArray(held)) {
          const others = held.filter((value) => !mine(value));
          next[key] =
            gains && prop.instanceId ? [...others, prop.instanceId] : others;
        } else if (gains) next[key] = "拿着" + name;
        else if (mine(held)) next[key] = "空手";
      }
      return next;
    }),
  };
}
const MOVE_TEXT: Record<CameraMove, string> = {
  fixed: "固定",
  push: "缓推",
  pull: "缓拉",
  track: "横移",
  follow: "跟拍",
  orbit: "环绕",
  rise: "缓慢升高",
  sink: "缓慢降低",
  pan: "摇镜",
};
function movementText(stage: DirectorStage, shot: StageShot, aspect: number) {
  const { move } = shot;
  const text = MOVE_TEXT[move];
  if (move === "push" || move === "pull") {
    const from = readCamera(stage, shot, aspect).size;
    const to = readCamera(stage, shot, aspect, cameraEnd(shot)).size;
    return from === to ? text : `${text}，从${from}到${to}`;
  }
  if (move === "follow") {
    const walker = [...shot.people]
      .filter(({ to }) => to)
      .sort((a, b) => gap(b.from, b.to!) - gap(a.from, a.to!))[0];
    return walker ? `跟着${nameOf(stage, walker.id)}移动` : "横移跟拍";
  }
  return text;
}
function cameraText(stage: DirectorStage, shot: StageShot, aspect: number) {
  const read = readCamera(stage, shot, aspect);
  const who = nameOf(stage, read.subject);
  return {
    size: read.size,
    position: [
      read.height === "eye"
        ? "平视"
        : read.height === "low"
          ? "低机位仰拍"
          : read.height === "high"
            ? "高机位俯拍"
            : "正顶俯拍",
      read.group.length > 1 &&
        `拍到${read.group.map((id) => nameOf(stage, id)).join("、")}`,
      who &&
        read.angle &&
        read.height !== "top" &&
        (read.angle === "over"
          ? `过肩拍${who}`
          : `在${who}${ANGLES[read.angle]}`),
    ]
      .filter(Boolean)
      .join("，"),
    lens: shot.camera.mm + "mm",
    movement: movementText(stage, shot, aspect),
  };
}

/** 这一镜用一段话说清楚。给作者、创作 Agent 和首帧的提示词用。 */
export function stageSummary(
  stage: DirectorStage,
  index: number,
  ratio: string
) {
  const shot = stage.shots[index];
  const aspect = aspectOf(ratio);
  const start = tell(stage, shot, aspect, false);
  const camera = cameraText(stage, shot, aspect);
  return {
    people: [...start.values()].map(
      ({ name, side, position, facing, pose, look }) =>
        `${name}在${SIDES[side]}，${position}，${pose}，${facing}` +
        (look && !facing.includes(look) ? `，看着${look}` : "")
    ),
    walks: shot.people.flatMap(({ id, from, to }) =>
      to && gap(from, to) >= 0.15
        ? [
            `${nameOf(stage, id)}从${placeText(stage, shot, id, from)}走到${placeText(stage, shot, id, to, true)}`,
          ]
        : to && to.pose !== from.pose
          ? [`${nameOf(stage, id)}从${POSES[from.pose]}变成${POSES[to.pose]}`]
          : []
    ),
    camera: [camera.size, camera.position, camera.lens, camera.movement].join(
      "，"
    ),
  };
}

/** 连着站在同一处的相邻镜头一起改，换镜时人才不会跳。返回改好的新摆位。 */
export function setMark(
  stage: DirectorStage,
  index: number,
  id: string,
  next: StageMark | undefined,
  options: { end?: boolean; only?: boolean } = {}
): DirectorStage {
  const at = (shot?: StageShot) => shot && personAt(shot, id);
  const old = at(stage.shots[index]);
  if (!old) return stage;
  const same = (a?: StageMark, b?: StageMark) =>
    !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
  const shots = stage.shots.map((shot) => shot);
  const put = (i: number, patch: Partial<StageShot["people"][number]>) => {
    const { camera } = shots[i];
    const was = personAt(shots[i], id)?.from;
    // 别的镜头正近拍着这个人时，镜头跟过去，不然一挪就拍空了。
    if (i !== index && patch.from && was) {
      const main = mainSubject(stage, shots[i], 1);
      if (main?.id === id && frameHeight(main.at.depth, camera.mm, 1) < 1.9) {
        const dx = patch.from.x - was.x;
        const dz = patch.from.z - was.z;
        shots[i] = {
          ...shots[i],
          camera: {
            ...camera,
            x: round(camera.x + dx),
            z: round(camera.z + dz),
            tx: round(camera.tx + dx),
            tz: round(camera.tz + dz),
          },
        };
      }
    }
    shots[i] = {
      ...shots[i],
      people: shots[i].people.map((item) => {
        if (item.id !== id) return item;
        const merged = { ...item, ...patch };
        if (!merged.to) delete merged.to;
        return merged;
      }),
    };
  };
  const forward = (from: StageMark, to: StageMark) => {
    for (let i = index + 1; i < shots.length; i++) {
      const item = at(stage.shots[i]);
      if (!same(item?.from, from)) break;
      put(i, { from: to });
      if (item!.to) break;
    }
  };
  if (options.end) {
    put(index, { to: next });
    if (!options.only) forward(old.to ?? old.from, next ?? old.from);
  } else if (next) {
    put(index, { from: next });
    if (!options.only) {
      if (!old.to) forward(old.from, next);
      for (let i = index - 1; i >= 0; i--) {
        const item = at(stage.shots[i]);
        if (!item) break;
        if (!same(item.to ?? item.from, old.from)) break;
        put(i, item.to ? { to: next } : { from: next });
        if (item.to) break;
      }
    }
  }
  return { ...stage, shots };
}

const clean = (text: string, limit = 200) =>
  text.replace(/[@＠]|\[图\d+\]/gu, "").slice(0, limit);

/** 把改过的地方写回逐镜设置。没改的镜头和没改的项一字不动。 */
export function stageDirection(
  card: VideoBoardCard,
  before: DirectorStage,
  after: DirectorStage
): NonNullable<VideoBoardCard["direction"]> {
  const aspect = aspectOf(card.aspectRatio);
  const shots = after.shots.map(
    (_, i): VideoBoardShot => card.direction?.shots[i] ?? {}
  );
  const { stage: _stage, ...plain } = card;
  const drafted = draftStage(plain);
  /** 作者自己加的、挪过的、换人拿的东西。分镜里记着的道具另外改持有人。 */
  const added = (stage: DirectorStage, shot: StageShot, listed: Set<string>) =>
    stage.props
      .filter((prop) => {
        const first = drafted.props.find(({ name }) => name === prop.name);
        if (listed.has(prop.name)) return false;
        return (
          !first ||
          nameOf(stage, prop.holder) !== nameOf(drafted, first.holder) ||
          (!prop.holder && gap(first, prop) > 0.3)
        );
      })
      .flatMap((prop) => propText(stage, shot, aspect, prop) ?? []);
  const direction = after.shots.map((shot, i) => {
    const old = before.shots[i];
    const was = shots[i];
    if (!old) return was;
    const next: VideoBoardShot = { ...was };
    let changed = false;
    const a = cameraText(before, old, aspect);
    const b = cameraText(after, shot, aspect);
    // 人挪了、镜头没动时，景别和机位的原文不改。
    const filmed = (one: StageShot) =>
      JSON.stringify([one.camera, one.move, one.amount]);
    const refilmed = filmed(old) !== filmed(shot);
    for (const key of ["size", "position", "lens", "movement"] as const)
      if (a[key] !== b[key] && (refilmed || key === "movement")) {
        next[key] = clean(b[key]);
        changed = true;
      }
    if (was.axis === "A" || was.axis === "B") {
      const x = lineSide(old, before);
      const y = lineSide(shot, after);
      if (x && y && x !== y) {
        next.axis = was.axis === "A" ? "B" : "A";
        changed = true;
      }
    }
    const from = tell(before, old, aspect, false);
    const to = tell(after, shot, aspect, false);
    const endFrom = tell(before, old, aspect, true);
    const endTo = tell(after, shot, aspect, true);
    const walkedBefore = walkText(before, old);
    const walked = walkText(after, shot);
    // 别人挪动会让“离谁多远”跟着变，自己没动的不改站位。
    const own = new Set(
      shot.people.flatMap((item) => {
        const past = personAt(old, item.id);
        return JSON.stringify(past) === JSON.stringify(item) ? [] : [item.id];
      })
    );
    // 作者自己加的路人不在分镜人物表里，单独写一句。
    const listed = new Set(was.stateBefore?.characters.map(({ name }) => name));
    const moved = [...to].filter(([id, now]) => {
      if (was.stateBefore && !listed.has(now.name)) return false;
      const past = from.get(id);
      return (
        !past ||
        own.has(id) ||
        past.side !== now.side ||
        past.facing !== now.facing
      );
    });
    const patchState = (
      state: NonNullable<VideoBoardShot["stateBefore"]>,
      past: Map<string, Told>,
      now: Map<string, Told>,
      reason: boolean
    ) => ({
      ...state,
      characters: state.characters.map((actor) => {
        const found = [...now].find(([, told]) => told.name === actor.name);
        if (!found)
          return gone.has(actor.name)
            ? { ...actor, screenSide: "out" as const, position: "不在画面里" }
            : actor;
        const [id, told] = found;
        const last = past.get(id);
        const result = { ...actor };
        if (last?.side !== told.side) result.screenSide = told.side;
        if (own.has(id) && last?.position !== told.position)
          result.position = clean(told.position);
        if (last?.facing !== told.facing) result.facing = clean(told.facing);
        if (last?.pose !== told.pose) result.pose = told.pose;
        if (last?.look !== told.look && told.look) {
          result.gaze = clean("看着" + told.look);
          result.gazeTarget = clean(told.look, 100);
        }
        if (reason && walked.some((line) => line.startsWith(told.name)))
          result.movementReason = "导演台安排的走位";
        return result;
      }),
    });
    const gone = new Set(
      [...from].flatMap(([id, { name }]) => (to.has(id) ? [] : [name]))
    );
    const back = [...to].flatMap(([id, { name }]) =>
      from.has(id) ? [] : [name]
    );
    const plan = was.continuityPlan;
    if (plan && (gone.size || back.length)) {
      const speaking = new Set(
        plan.dialogueLines?.flatMap(({ delivery, speakerId }) =>
          delivery === "onscreen" ? [speakerId] : []
        )
      );
      const who = (name: string) => plan.cast.find((one) => one.name === name);
      // 这一镜要开口的人留在出镜名单里，页面会提醒作者。
      const left = [...gone].filter(
        (name) =>
          plan.visible.includes(name) &&
          name !== plan.speaker &&
          !speaking.has(who(name)?.id ?? "")
      );
      const visible = [
        ...plan.visible.filter((name) => !left.includes(name)),
        ...back.filter((name) => who(name) && !plan.visible.includes(name)),
      ];
      const picture = (name: string) =>
        card.references.flatMap((ref) =>
          ref.kind === "character" && ref.type === "image" && ref.name === name
            ? [ref.id]
            : []
        );
      if (JSON.stringify(visible) !== JSON.stringify(plan.visible)) {
        next.continuityPlan = { ...plan, visible };
        // 不出现的人不用带图，放回来时再带上。
        if (was.referenceIds) {
          const drop = new Set(left.flatMap(picture));
          next.referenceIds = [
            ...new Set([
              ...was.referenceIds.filter((id) => !drop.has(id)),
              ...back.flatMap((name) =>
                who(name) ? picture(name).slice(0, 1) : []
              ),
            ]),
          ];
        }
        changed = true;
      }
    }
    // 分镜里记着的道具，在台上换了人拿，交接状态跟着改。
    const handed = after.props.filter((prop) => {
      const past = before.props.find(({ id }) => id === prop.id);
      return past && past.holder !== prop.holder;
    });
    const hand = (state: State) =>
      handed.reduce(
        (now, prop) =>
          handProp(now, prop.name, {
            holder: nameOf(after, prop.holder) ?? null,
          }),
        state
      );
    const ends = JSON.stringify([...endFrom]) !== JSON.stringify([...endTo]);
    if (was.stateBefore && (moved.length || gone.size)) {
      next.stateBefore = patchState(was.stateBefore, from, to, false);
      changed = true;
    }
    if (ends && (was.stateAfter || (was.stateBefore && walked.length))) {
      const base = was.stateAfter ?? next.stateBefore!;
      next.stateAfter = patchState(
        base,
        was.stateAfter ? endFrom : to,
        endTo,
        true
      );
      changed = true;
    }
    if (
      handed.some(({ name }) =>
        was.stateBefore?.props.some((prop) => prop.name === name)
      )
    ) {
      next.stateBefore = hand(next.stateBefore!);
      if (next.stateAfter) next.stateAfter = hand(next.stateAfter);
      changed = true;
    }
    if ((moved.length || gone.size) && (!was.stateBefore || was.blocking)) {
      // 去掉说这几个人旧位置的句子，别的话留着。
      const names = [...moved.map(([, { name }]) => name), ...gone];
      const kept = (was.blocking ?? "")
        .split(/[。；\n]+/u)
        .filter(
          (part) =>
            part.trim() &&
            !(
              names.some((name) => part.includes(name)) &&
              /左|右|前|后|旁|边|站|坐|躺|蹲|跪|中间|面向|面朝|朝|背对/u.test(
                part
              )
            )
        );
      next.blocking = clean(
        [
          ...kept,
          ...moved.map(
            ([, { name, side, position, facing, pose }]) =>
              `${name}在${SIDES[side]}，${position}，${pose}，${facing}`
          ),
        ].join("；"),
        12000
      );
      changed = true;
    }
    const noted = new Set(was.stateBefore?.props.map(({ name }) => name));
    const extras = (
      told: Map<string, Told>,
      stage: DirectorStage,
      one: StageShot
    ) => [
      ...(was.stateBefore
        ? [...told.values()]
            .filter(({ name, side }) => side !== "out" && !listed.has(name))
            .map(
              ({ name, side, position, pose }) =>
                `${name}在${SIDES[side]}，${position}，${pose}`
            )
        : []),
      ...added(stage, one, noted),
    ];
    const others = extras(to, after, shot);
    if (
      JSON.stringify([walkedBefore, extras(from, before, old)]) !==
      JSON.stringify([walked, others])
    ) {
      const kept = (was.performance ?? "")
        .replace(/^走位：[^。]*。?/u, "")
        .replace(/^画面里还有：[^。]*。?/u, "");
      next.performance =
        clean(
          (walked.length ? `走位：${walked.join("，")}。` : "") +
            (others.length ? `画面里还有：${others.join("；")}。` : "") +
            kept,
          1200
        ) || undefined;
      changed = true;
    }
    if (!changed) return was;
    // 改过的镜头顺手补齐没写的机位，别只写一半。
    for (const key of ["size", "position", "lens", "movement"] as const)
      next[key] ||= clean(b[key]);
    return next;
  });
  return { shots: direction };
}
const walkText = (stage: DirectorStage, shot: StageShot) =>
  stageSummary({ ...stage, shots: [shot] }, 0, "9:16").walks;

/** 镜头在两人连线的哪一侧。离得太近或只有一个人时不算。 */
export function lineSide(
  shot: StageShot,
  stage: DirectorStage,
  pair?: string[],
  end = false
) {
  const ids = pair ?? shot.people.slice(0, 2).map(({ id }) => id);
  const [a, b] = ids.map((id) => {
    const item = personAt(shot, id);
    return end ? (item?.to ?? item?.from) : item?.from;
  });
  if (!a || !b || gap(a, b) < 0.3 || !stage.people.length) return 0;
  const camera = end ? cameraEnd(shot) : shot.camera;
  const cross = (b.x - a.x) * (camera.z - a.z) - (b.z - a.z) * (camera.x - a.x);
  const away = cross / gap(a, b);
  return Math.abs(away) < 0.25 ? 0 : Math.sign(away);
}

export type StageIssue = { shot: number; message: string; person?: string };
/** 一镜里的问题，只提醒，不挡。前后两镜接不接得上见 stage-cuts。 */
export function stageIssues(
  stage: DirectorStage,
  card: VideoBoardCard
): StageIssue[] {
  const aspect = aspectOf(card.aspectRatio);
  const seconds = stageSeconds(card, stage.shots.length);
  const lines = stageLines(card, stage.shots.length);
  const issues: StageIssue[] = [];
  stage.shots.forEach((shot, i) => {
    const add = (message: string, person?: string) =>
      issues.push({ shot: i, message, ...(person && { person }) });
    const told = tell(stage, shot, aspect, false);
    const plan = card.direction?.shots[i]?.continuityPlan;
    const ends = tell(stage, shot, aspect, true);
    for (const { id, name } of stage.people)
      if (!told.has(id) && plan?.visible.includes(name))
        add(`分镜写了这一镜要拍到${name}，现在台上没有。`, id);
    for (const [id, { name, side }] of told) {
      const item = personAt(shot, id)!;
      if (item.to && side !== "out" && ends.get(id)?.side === "out")
        add(`${name}走到一半就出画了。本来就要走出去的话，不用改。`, id);
      if (side === "out" && plan?.visible.includes(name))
        add(`${name}不在画面里，分镜写了要拍到。`, id);
      else if (
        side !== "out" &&
        Math.abs(project(shot.camera, aspect, { ...item.from, y: 1 }).x) > 0.86
      )
        add(`${name}贴着画面边，身子会被切掉一半。`, id);
      const speaks = lines[i].some(({ speaker }) => speaker === name);
      const off = Math.abs(
        angle(toward(item.from, shot.camera) - faceTurn(stage, shot, item.from))
      );
      if (
        speaks &&
        side !== "out" &&
        off > 115 &&
        !plan?.dialogueLines?.some(({ delivery }) => delivery !== "onscreen")
      )
        add(`${name}在说话，但背对镜头，看不到嘴。`, id);
      if (gap(item.from, shot.camera) < 0.45 && shot.camera.y < 2)
        add(`镜头离${name}太近，快贴到脸上了。`, id);
      if (item.to) {
        const speed = gap(item.from, item.to) / seconds[i];
        if (speed > (item.from.pose === "run" ? 5 : 1.9))
          add(
            `${name}要在 ${seconds[i]} 秒里走 ${gap(item.from, item.to).toFixed(1)} 米，太赶了。`,
            id
          );
      }
    }
    shot.people.forEach((a, n) =>
      shot.people.slice(n + 1).forEach((b) => {
        const late = gap(a.to ?? a.from, b.to ?? b.from);
        if (gap(a.from, b.from) < 0.32 || late < 0.32)
          add(
            `${nameOf(stage, a.id)}和${nameOf(stage, b.id)}挨得太近，身体会穿在一起。`,
            a.id
          );
      })
    );
    const last = stage.shots[i - 1];
    if (!last) return;
    const a = readCamera(stage, last, aspect, cameraEnd(last));
    const b = readCamera(stage, shot, aspect);
    const step = (name: SizeName) => SIZES.findIndex(([item]) => item === name);
    if (
      a.subject &&
      a.subject === b.subject &&
      Math.abs(step(a.size) - step(b.size)) < 2 &&
      Math.abs(
        angle(orbitOf(cameraEnd(last)).turn - orbitOf(shot.camera).turn)
      ) < 25
    )
      add("和上一镜拍同一个人，远近、角度都差不多，接起来像跳了一下。");
  });
  return issues;
}

// ---------- 作者一句话改一处，页面和创作 Agent 共用 ----------

export type PersonMove =
  | "closer"
  | "farther"
  | "left"
  | "right"
  | "swap"
  | "beside";
export type PersonChange = {
  who: string;
  /** 靠近或远离镜头、画面左右、挨着谁、和谁换位置。 */
  move?: PersonMove;
  target?: string;
  steps?: number;
  face?: string;
  pose?: Pose;
  /** 为真时改的是这一镜结束时的位置，也就是走过去。 */
  walk?: boolean;
  only?: boolean;
};
export function findNamed<T extends { id: string; name: string }>(
  items: T[],
  name = ""
) {
  const text = name.trim();
  return (
    items.find((item) => item.name === text) ??
    items.find(
      (item) => text && (item.name.includes(text) || text.includes(item.name))
    )
  );
}
export function changePerson(
  stage: DirectorStage,
  index: number,
  change: PersonChange
): DirectorStage {
  const shot = stage.shots[index];
  const person = findNamed(stage.people, change.who);
  const item = person && personAt(shot, person.id);
  if (!person || !item) throw new Error(`这一镜里没有“${change.who}”。`);
  const target =
    findNamed(stage.people, change.target) ??
    findNamed(stage.props, change.target);
  const near = target && lookSpot(stage, shot, target.id);
  if ((change.move === "beside" || change.move === "swap") && !near)
    throw new Error(`这一镜里没有“${change.target ?? ""}”，说不清挪到哪里。`);
  const start = change.walk ? (item.to ?? item.from) : item.from;
  const mark: StageMark = { ...start };
  const step = 0.5 * (change.steps ?? 1);
  const { turn } = orbitOf(shot.camera);
  const shift = (way: number) => {
    mark.x = round(clamp(mark.x + Math.sin(way * RAD) * step, -50, 50));
    mark.z = round(clamp(mark.z + Math.cos(way * RAD) * step, -50, 50));
  };
  let next = stage;
  if (change.move === "swap") {
    const other = target && personAt(shot, target.id);
    if (!other) throw new Error("只能和另一个人换位置。");
    const old = { x: item.from.x, z: item.from.z };
    next = setMark(
      next,
      index,
      other.id,
      {
        ...other.from,
        ...old,
        turn: toward(old, other.from),
      },
      change
    );
    mark.x = other.from.x;
    mark.z = other.from.z;
    mark.turn = toward(mark, old);
  } else if (change.move === "beside" && near) {
    const box = stage.props.find(({ id }) => id === target!.id);
    const keep = box ? Math.max(box.w, box.d) / 2 + 0.35 : 0.6;
    const way = gap(mark, near) > 0.05 ? toward(near, mark) : 90;
    mark.x = round(near.x + Math.sin(way * RAD) * keep);
    mark.z = round(near.z + Math.cos(way * RAD) * keep);
    if (!change.face) mark.turn = toward(mark, near);
  } else if (change.move === "closer" || change.move === "farther") {
    // 说了对着谁近一点，就朝那个人挪。没说就是朝镜头。
    const spot = near ?? shot.camera;
    const away = gap(mark, spot);
    const way = toward(mark, spot);
    if (change.move === "closer" && away - step < 0.45)
      throw new Error("已经很近了，再近就叠在一起了。");
    shift(change.move === "closer" ? way : way + 180);
  } else if (change.move)
    shift(change.move === "right" ? turn + 90 : turn - 90);
  if (change.pose) mark.pose = change.pose;
  if (change.face) {
    const face = change.face;
    delete mark.look;
    if (/镜头|正面/u.test(face)) {
      mark.turn = toward(mark, shot.camera);
      mark.look = "camera";
    } else if (/背/u.test(face))
      mark.turn = angle(toward(mark, shot.camera) + 180);
    else if (/^(?:画面)?左边?$/u.test(face)) mark.turn = angle(turn - 90);
    else if (/^(?:画面)?右边?$/u.test(face)) mark.turn = angle(turn + 90);
    else {
      const other =
        findNamed(stage.people, face) ?? findNamed(stage.props, face);
      const spot = other && lookSpot(next, next.shots[index], other.id);
      if (!spot) throw new Error(`这一镜里没有“${face}”，说不清朝哪边。`);
      mark.turn = toward(mark, spot);
      mark.look = other.id;
    }
  }
  return setMark(next, index, person.id, mark, {
    end: change.walk,
    only: change.only,
  });
}

/** 刚点“走到别处”时先给一个看得见、不撞人的终点，再让作者拖。 */
export function walkSpot(
  stage: DirectorStage,
  index: number,
  id: string,
  ratio: string
) {
  const shot = stage.shots[index];
  const { from } = personAt(shot, id)!;
  const score = (spot: { x: number; z: number }, far: number) => {
    // 镜头也在动时，按停下来那一刻看。
    const at = project(cameraEnd(shot), aspectOf(ratio), { ...spot, y: 1 });
    const near = Math.min(
      9,
      ...shot.people
        .filter((item) => item.id !== id)
        .map((item) => gap(item.to ?? item.from, spot))
    );
    return (
      (at.depth > 0.5 && Math.abs(at.x) < 0.75 ? 4 : 0) +
      (near > 0.6 ? 2 : 0) +
      far
    );
  };
  return [1.2, 0.8, 0.5]
    .flatMap((far) =>
      [90, -90, 0, 180, 45, -45, 135, -135].map((way) => {
        const spot = {
          x: round(from.x + Math.sin(way * RAD) * far),
          z: round(from.z + Math.cos(way * RAD) * far),
        };
        return { spot, score: score(spot, far) };
      })
    )
    .sort((a, b) => b.score - a.score)[0].spot;
}

/** 镜头要把这一镜里的人都拍进去时，用这个名字。 */
export const EVERYONE = "所有人";
export type CameraChange = {
  subject?: string;
  size?: SizeName;
  zoom?: "closer" | "farther";
  height?: CameraHeight | "lower" | "higher";
  angle?: CameraAngle;
  side?: "left" | "right";
  mm?: number;
  move?: CameraMove;
  amount?: number;
};
export function changeCamera(
  stage: DirectorStage,
  index: number,
  ratio: string,
  change: CameraChange
): DirectorStage {
  const aspect = aspectOf(ratio);
  const shot = stage.shots[index];
  const now = readCamera(stage, shot, aspect);
  const orbit = orbitOf(shot.camera);
  const all = change.subject === EVERYONE;
  const subject =
    change.subject && !all
      ? findNamed(stage.people, change.subject)?.id
      : undefined;
  if (change.subject && !all && !(subject && personAt(shot, subject)))
    throw new Error(`这一镜里没有“${change.subject}”。`);
  let camera = shot.camera;
  if (change.subject || change.size || change.angle) {
    const size = change.size ?? (all && now.frame < 1.75 ? "全景" : now.size);
    const wide = ["大远景", "远景", "全景"].includes(size);
    const lookAt = { x: shot.camera.tx, z: shot.camera.tz };
    camera = solveCamera(stage, index, aspect, {
      size,
      subject:
        subject ??
        (all || (wide && !change.angle)
          ? undefined
          : // 人已经出画时，就近找一个。
            (now.subject ??
            [...shot.people].sort(
              (a, b) => gap(a.from, lookAt) - gap(b.from, lookAt)
            )[0]?.id)),
      angle: change.angle,
      // 只换景别时方向不动。
      turn: change.subject || change.angle ? undefined : orbit.turn,
      base: orbit.turn,
      height: now.height,
      tilt: orbit.tilt,
      mm: change.mm,
    });
  } else if (change.mm)
    // 换焦段时跟着进退，人物在画面里差不多大。
    camera = fromOrbit(
      camera,
      orbit.turn,
      orbit.tilt,
      (orbit.distance * change.mm) / camera.mm,
      change.mm
    );
  const turned = orbitOf(camera);
  const tilt =
    change.height === "lower"
      ? Math.max(-45, turned.tilt - 15)
      : change.height === "higher"
        ? Math.min(85, turned.tilt + 15)
        : change.height
          ? TILT[change.height]
          : turned.tilt;
  const scale =
    change.zoom === "closer" ? 0.72 : change.zoom === "farther" ? 1.4 : 1;
  const way =
    turned.turn +
    (change.side === "right" ? 25 : change.side === "left" ? -25 : 0);
  if (change.height || change.zoom || change.side)
    camera = fromOrbit(
      camera,
      way,
      tilt,
      Math.max(0.35, turned.distance * scale),
      camera.mm
    );
  return {
    ...stage,
    shots: stage.shots.map((item, i) =>
      i === index
        ? {
            ...item,
            camera,
            move: change.move ?? item.move,
            amount: change.amount ?? item.amount,
          }
        : item
    ),
  };
}

/** 已经存过的摆位能不能接着用：镜头数变了要补齐，人物变了要补上。 */
export function openStage(
  card: VideoBoardCard,
  previous?: VideoBoardCard
): DirectorStage {
  const fresh = draftStage(card, previous);
  const saved = card.stage;
  if (!saved) return fresh;
  const people = [...saved.people];
  const ids = new Map<string, string>();
  for (const person of fresh.people) {
    const own = people.find(({ name }) => name === person.name);
    if (own) ids.set(person.id, own.id);
    else {
      const id = nextId(people, "p");
      people.push({ ...person, id });
      ids.set(person.id, id);
    }
  }
  const shots = fresh.shots.map((shot, i): StageShot => {
    const mine = saved.shots[i];
    const list = shot.people.map((item) => ({
      ...item,
      id: ids.get(item.id)!,
      from: { ...item.from, ...(item.from.look && { look: undefined }) },
    }));
    for (const item of list) if (!item.from.look) delete item.from.look;
    if (!mine) return { ...shot, people: list };
    return {
      ...mine,
      people: [
        ...mine.people,
        ...list.filter(
          ({ id }) =>
            !personAt(mine, id) && !saved.people.some((item) => item.id === id)
        ),
      ],
    };
  });
  return { ...saved, people, shots };
}

/** 动作名，给页面上的按钮和创作 Agent 共用。 */
export const moveLabel = (move: CameraMove) => MOVES[move];
