import { z } from "zod";
import {
  EVERYONE,
  FURNITURE,
  SHAPES,
  STAGE_COLORS,
  angle,
  aspectOf,
  changeCamera,
  childHeight,
  clamp,
  findNamed,
  fromOrbit,
  gap,
  headTop,
  inside,
  lookSpot,
  moveNames,
  nameOf,
  nextId,
  orbitOf,
  personAt,
  poseNames,
  project,
  propText,
  readCamera,
  round,
  screenSide,
  seatBack,
  setMark,
  shapeNames,
  size,
  solid,
  solveCamera,
  tell,
  toward,
  type DirectorStage,
  type Shape,
  type SizeName,
  type StageMark,
  type StageProp,
  type Spot,
} from "./director-stage";

// ---------- 作者一句话说了什么 ----------

const name = z.string().trim().min(1).max(100);
const shot = z.number().int().min(1).max(150).optional();
const way = z.enum(["left", "right", "front", "back"]);
const place = {
  /** 画面左右和远近。front 靠近镜头。 */
  x: z.enum(["left", "center", "right"]).optional(),
  z: z.enum(["front", "middle", "back"]).optional(),
  /** 挨着谁或什么，在它的哪一边。 */
  near: name.optional(),
  side: way.optional(),
  /** 坐在、躺在、放在什么上面。 */
  on: name.optional(),
  /** 在现在的位置上往哪挪，挪几步。 */
  shift: way.optional(),
  steps: z.number().min(0.2).max(8).optional(),
};
type Place = {
  x?: "left" | "center" | "right";
  z?: "front" | "middle" | "back";
  near?: string;
  side?: z.infer<typeof way>;
  on?: string;
  shift?: z.infer<typeof way>;
  steps?: number;
};
/** 模型没说的常写成 null，当作没写。 */
const bare = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value).filter(
              ([, item]) => item !== null && item !== ""
            )
          )
        : value,
    schema
  );
export const sceneOrderSchema = bare(
  z.object({
    props: z
      .array(
        bare(
          z.object({
            do: z.enum(["add", "move", "remove"]),
            name,
            shape: z.enum(shapeNames).optional(),
            ...place,
            face: name.optional(),
            /** 拿在谁手里。 */
            holder: name.optional(),
            /** 作者没说，按地方补的。 */
            guess: z.boolean().optional(),
          })
        )
      )
      .max(20)
      .default([]),
    people: z
      .array(
        bare(
          z.object({
            do: z.enum(["place", "remove"]).default("place"),
            who: name,
            ...place,
            face: name.optional(),
            pose: z.enum(poseNames).optional(),
            walk: z.boolean().optional(),
            shot,
          })
        )
      )
      .max(20)
      .default([]),
    cameras: z
      .array(
        bare(
          z.object({
            shot,
            subject: name.optional(),
            size: z
              .enum([
                "大远景",
                "远景",
                "全景",
                "中景",
                "中近景",
                "近景",
                "特写",
                "大特写",
              ])
              .optional(),
            zoom: z.enum(["closer", "farther"]).optional(),
            height: z
              .enum(["low", "eye", "high", "top", "lower", "higher"])
              .optional(),
            angle: z
              .enum(["front", "threeQuarter", "side", "back", "over"])
              .optional(),
            side: z.enum(["left", "right"]).optional(),
            mm: z.number().min(12).max(300).optional(),
            move: z.enum(moveNames).optional(),
            amount: z.number().min(0.1).max(3).optional(),
          })
        )
      )
      .max(20)
      .default([]),
    /** 作者说了、这里做不到的，照原话。 */
    missing: z.array(z.string().trim().min(1).max(200)).max(10).default([]),
  })
);
export type SceneOrder = z.infer<typeof sceneOrderSchema>;

// ---------- 照着摆 ----------

const SEATS: Shape[] = ["sofa", "bed", "chair"];
const FLAT: Shape[] = ["door", "window", "wall"];
/** 没说放哪里时的常见位置。 */
const HOME: Partial<Record<Shape, Spot>> = {
  sofa: { x: 0, z: -1.6 },
  bed: { x: 0, z: -1.4 },
  counter: { x: 0, z: -0.6 },
  cabinet: { x: -2, z: -2 },
  door: { x: 1.6, z: -2 },
  window: { x: -0.8, z: -2.3 },
  wall: { x: 0, z: -2.6 },
  car: { x: 0, z: -2.5 },
};
const RAD = Math.PI / 180;
const shapeFor = (text: string): Shape =>
  shapeNames.find((key) => key !== "item" && text === SHAPES[key].label) ??
  FURNITURE.find(([pattern]) => pattern.test(text))?.[1] ??
  "item";
/** 转过的家具在左右、前后方向上各占多少。 */
function half(prop: StageProp) {
  const sin = Math.abs(Math.sin(prop.turn * RAD));
  const cos = Math.abs(Math.cos(prop.turn * RAD));
  return {
    x: (cos * prop.w + sin * prop.d) / 2,
    z: (sin * prop.w + cos * prop.d) / 2,
  };
}
const overlap = (a: StageProp, b: StageProp) => {
  const p = half(a);
  const q = half(b);
  return (
    Math.abs(a.x - b.x) < p.x + q.x + 0.05 &&
    Math.abs(a.z - b.z) < p.z + q.z + 0.05
  );
};

/** 按作者的话改摆位。做不到的那一件记下来，其余照做。 */
export function applyScene(
  before: DirectorStage,
  index: number,
  ratio: string,
  order: SceneOrder
): { stage: DirectorStage; missing: string[]; guessed: string[] } {
  const aspect = aspectOf(ratio);
  const missing = [...order.missing];
  const guessed: string[] = [];
  let stage = before;
  // 左右按画面算。镜头斜着时按它大致在哪一面，不让桌椅跟着歪。
  const flip = Math.abs(orbitOf(stage.shots[index].camera).turn) > 90 ? -1 : 1;
  // 竖屏画面窄，东西摆紧一点，人才不会拍得太小。
  const narrow = aspect < 1 ? 0.75 : 1;
  const WAYS = {
    left: { x: -flip, z: 0 },
    right: { x: flip, z: 0 },
    front: { x: 0, z: flip },
    back: { x: 0, z: -flip },
  };
  const attempt = (said: string, work: () => void) => {
    try {
      work();
    } catch (error) {
      missing.push(error instanceof Error ? error.message : said);
    }
  };
  const putProp = (prop: StageProp) => {
    stage = {
      ...stage,
      props: stage.props.some(({ id }) => id === prop.id)
        ? stage.props.map((item) => (item.id === prop.id ? prop : item))
        : [...stage.props, prop],
    };
  };
  const newProp = (text: string, shape = shapeFor(text)): StageProp => {
    if (stage.props.length >= 60)
      throw new Error(`东西太多了，“${text}”没放下。`);
    return {
      id: nextId(stage.props, "o"),
      name: text,
      shape,
      ...flat(HOME[shape] ?? { x: 0, z: shape === "item" ? 0.5 : -0.1 }),
      ...(shape === "window" && { y: 0.9 }),
      turn: flip < 0 ? 180 : 0,
      ...size(shape),
    };
  };
  const flat = (spot: Spot) => ({
    x: round(spot.x * flip * narrow),
    z: round(spot.z * flip),
  });
  /** 说到的人或东西在哪。常见家具台上没有时顺手加上。 */
  const find = (text: string) => {
    const person = findNamed(stage.people, text);
    if (person) {
      const at =
        personAt(stage.shots[index], person.id)?.from ??
        stage.shots.flatMap((one) => personAt(one, person.id)?.from ?? [])[0];
      if (at) return { id: person.id, at: at as Spot };
    }
    let prop =
      findNamed(stage.props, text) ??
      stage.props.find(
        ({ shape }) => shape !== "item" && shape === shapeFor(text)
      );
    if (!prop) {
      const known = FURNITURE.find(
        ([pattern, , label]) => pattern.test(text) || label === text
      );
      if (!known) throw new Error(`没找到“${text}”，说不清摆在哪里。`);
      prop = clear(newProp(known[2], known[1]), -1);
      putProp(prop);
    }
    const held = prop.holder && personAt(stage.shots[index], prop.holder)?.from;
    return { id: prop.id, at: (held || prop) as Spot, prop };
  };
  const blocked = (prop: StageProp) =>
    solid(prop)
      ? stage.props.filter(
          (other) =>
            other.id !== prop.id && solid(other) && overlap(other, prop)
        )
      : [];
  /** 家具不叠在一起，就近让开，先往 dir 那边让。 */
  const clear = (prop: StageProp, dir: number) => {
    if (!blocked(prop).length) return prop;
    for (let far = 0.25; far <= 4; far += 0.25)
      for (const [x, z] of [
        [dir, 0],
        [0, -flip],
        [-dir, 0],
        [0, flip],
      ]) {
        const next = {
          ...prop,
          x: round(prop.x + x * far),
          z: round(prop.z + z * far),
        };
        if (!blocked(next).length) return next;
      }
    return prop;
  };
  /** 作者说了放哪里的留在那里，挡着的那几样往里让，坐在上面的人一起。 */
  const yieldTo = (prop: StageProp) => {
    for (const other of blocked(prop)) {
      const next = { ...other };
      for (let n = 0; n < 16 && overlap(next, prop); n++)
        next.z = round(next.z - flip * 0.25);
      putProp(next);
      carry(other, { x: 0, z: next.z - other.z });
    }
  };
  /** 挨着另一样东西。没说哪一边时找一边空着的。 */
  const beside = (
    target: { at: Spot; prop?: StageProp; id: string },
    own: { x: number; z: number },
    side: Place["side"],
    from?: Spot,
    self?: string
  ) => {
    const box =
      target.prop && !target.prop.holder ? half(target.prop) : { x: 0, z: 0 };
    const extra = target.prop ? 0.15 : 0.35;
    const spots = (side ? [side] : (["right", "left", "front"] as const)).map(
      (key) => ({
        x: round(target.at.x + WAYS[key].x * (box.x + own.x + extra)),
        z: round(target.at.z + WAYS[key].z * (box.z + own.z + extra)),
      })
    );
    const free = spots.filter(
      (spot) =>
        !stage.shots[index].people.some(
          (item) => item.id !== self && gap(item.from, spot) < 0.5
        ) &&
        !stage.props.some(
          (prop) =>
            prop.id !== target.id && solid(prop) && inside(prop, spot, 0.15)
        )
    );
    const list = free.length ? free : spots;
    // 门窗贴着墙，人站在它前面。
    if (target.prop && FLAT.includes(target.prop.shape) && !side)
      return spots[2];
    return from
      ? [...list].sort((a, b) => gap(a, from) - gap(b, from))[0]
      : list[0];
  };
  const step = (spot: Spot, { shift, steps = 1 }: Place): Spot =>
    shift
      ? {
          x: round(clamp(spot.x + WAYS[shift].x * 0.5 * steps, -50, 50)),
          z: round(clamp(spot.z + WAYS[shift].z * 0.5 * steps, -50, 50)),
        }
      : spot;
  const zone = (
    { x, z }: Place,
    now: Spot,
    far: { x: number; front: number; back: number }
  ): Spot => ({
    x: x ? { left: -far.x, center: 0, right: far.x }[x] * flip : now.x,
    z: z ? { front: far.front, middle: 0, back: far.back }[z] * flip : now.z,
  });

  const setProp = (ask: SceneOrder["props"][number]) =>
    attempt(ask.name, () => {
      // 已经有一张桌子时再说“桌子在中间”，是挪它，不是再来一张。
      const old =
        ask.do === "add"
          ? stage.props.find(({ name }) => name === ask.name)
          : (findNamed(stage.props, ask.name) ??
            stage.props.find(
              ({ shape }) => shape !== "item" && shape === shapeFor(ask.name)
            ));
      if (ask.do === "remove") {
        if (!old) throw new Error(`台上没有“${ask.name}”。`);
        stage = {
          ...stage,
          props: stage.props.filter((prop) => prop !== old),
          shots: stage.shots.map((one) => ({
            ...one,
            people: one.people.map((item) => ({
              ...item,
              from: unlook(item.from, old.id),
              ...(item.to && { to: unlook(item.to, old.id) }),
            })),
          })),
        };
        return;
      }
      const fresh = !old;
      let prop = old ? { ...old } : newProp(ask.name, ask.shape);
      if (ask.holder) {
        const person = findNamed(stage.people, ask.holder);
        if (!person)
          throw new Error(`没找到“${ask.holder}”，${ask.name}没人拿。`);
        putProp({ ...prop, holder: person.id });
        return;
      }
      const spoken = ask.x || ask.z || ask.near || ask.on || ask.shift;
      if (prop.holder && spoken) {
        const held = personAt(stage.shots[index], prop.holder)?.from;
        const { holder: _holder, ...rest } = prop;
        prop = { ...rest, ...(held && { x: held.x, z: held.z }) };
      }
      const last = { x: prop.x, z: prop.z };
      if (ask.on) {
        const { prop: base } = find(ask.on);
        if (!base) throw new Error(`“${ask.name}”没法放在${ask.on}上。`);
        const used = stage.props.filter(
          (item) =>
            item.id !== prop.id &&
            item.shape === "item" &&
            !item.holder &&
            inside(base, item)
        ).length;
        Object.assign(prop, {
          x: round(base.x + [0, 0.3, -0.3, 0.15, -0.15][used % 5]),
          z: base.z,
          y: round((base.y ?? 0) + base.h),
        });
      } else if (ask.near) {
        const target = find(ask.near);
        Object.assign(
          prop,
          beside(target, half(prop), ask.side, undefined, prop.id)
        );
        if (prop.shape === "item") delete prop.y;
      } else if (ask.x || ask.z) {
        // 只说了左右时，原来的远近不变。
        const now = fresh && !ask.z ? { x: 0, z: prop.z } : prop;
        Object.assign(
          prop,
          zone(ask, ask.x ? now : { ...now, x: prop.x }, {
            x: (FLAT.includes(prop.shape) ? 2 : 1.7) * narrow,
            front: 1.2,
            back: -1.9,
          })
        );
      }
      Object.assign(prop, step(prop, ask));
      if (ask.face) {
        const camera = /镜头|正面/u.test(ask.face);
        const spot = camera ? stage.shots[index].camera : find(ask.face).at;
        prop.turn = camera ? (flip < 0 ? 180 : 0) : toward(prop, spot);
      }
      const asked = ask.x || ask.z || ask.near || ask.shift;
      if (fresh && !asked) prop = clear(prop, flip);
      putProp(prop);
      if (asked) yieldTo(prop);
      if (fresh && ask.guess) guessed.push(prop.name);
      const moved = { x: prop.x - last.x, z: prop.z - last.z };
      if (!fresh && (moved.x || moved.z)) carry(old!, moved);
      if (solid(prop)) makeRoom(prop);
    });
  /** 桌上的东西、沙发上的人跟着家具一起挪。 */
  function carry(old: StageProp, by: Spot) {
    const go = <T extends Spot>(spot: T): T => ({
      ...spot,
      x: round(spot.x + by.x),
      z: round(spot.z + by.z),
    });
    stage = {
      ...stage,
      props: stage.props.map((item) =>
        item.shape === "item" && item.y && !item.holder && inside(old, item)
          ? go(item)
          : item
      ),
    };
    if (!SEATS.includes(old.shape)) return;
    const sat = (mark: StageMark) =>
      ["sit", "sitTalk", "lie"].includes(mark.pose) && inside(old, mark, 0.15);
    stage = {
      ...stage,
      shots: stage.shots.map((one) => ({
        ...one,
        people: one.people.map((item) => ({
          ...item,
          from: sat(item.from) ? go(item.from) : item.from,
          ...(item.to && { to: sat(item.to) ? go(item.to) : item.to }),
        })),
      })),
    };
  }
  /** 家具放到了人站的地方，人往两边让。 */
  function makeRoom(prop: StageProp) {
    if (SEATS.includes(prop.shape)) return;
    const out = (mark: StageMark): StageMark => {
      if (!inside(prop, mark, 0.1)) return mark;
      const dir = mark.x < prop.x ? -1 : 1;
      return { ...mark, x: round(prop.x + dir * (half(prop).x + 0.35)) };
    };
    stage = {
      ...stage,
      shots: stage.shots.map((one) => ({
        ...one,
        people: one.people.map((item) => ({
          ...item,
          from: out(item.from),
          ...(item.to && { to: out(item.to) }),
        })),
      })),
    };
  }

  // 拿在手里、挨着人放的，等人站好再摆。
  const names = [
    ...order.people.map(({ who }) => who),
    ...stage.people.map((person) => person.name),
  ];
  const later = (ask: SceneOrder["props"][number]) =>
    !!ask.holder || (!!ask.near && names.includes(ask.near));
  for (const ask of order.props) if (!later(ask)) setProp(ask);

  const at = (shot?: number) => (shot ? shot - 1 : index);
  const within = (shot?: number) => {
    if (at(shot) >= stage.shots.length)
      throw new Error(`这一段只有 ${stage.shots.length} 个镜头。`);
    return at(shot);
  };
  const placed: { id: string; i: number; walk?: boolean; x?: Place["x"] }[] =
    [];
  const faces: (() => void)[] = [];
  for (const ask of order.people)
    attempt(ask.who, () => {
      const i = within(ask.shot);
      let person = findNamed(stage.people, ask.who);
      if (ask.do === "remove") {
        if (!person) throw new Error(`台上没有“${ask.who}”。`);
        const { id } = person;
        stage = {
          ...stage,
          shots: stage.shots.map((one, n) =>
            ask.shot && n !== i
              ? one
              : { ...one, people: one.people.filter((item) => item.id !== id) }
          ),
        };
        return;
      }
      if (!person) {
        if (stage.people.length >= 20)
          throw new Error(`人太多了，“${ask.who}”没放下。`);
        const used = new Set(stage.people.map(({ color }) => color));
        person = {
          id: nextId(stage.people, "p"),
          name: ask.who,
          color: (STAGE_COLORS.find(([value]) => !used.has(value)) ??
            STAGE_COLORS[0])[0],
          height: childHeight(ask.who),
        };
        stage = { ...stage, people: [...stage.people, person] };
      }
      const { id } = person;
      const had = personAt(stage.shots[i], id);
      const start: StageMark = (had && ((ask.walk && had.to) || had.from)) ?? {
        x: 0,
        z: 0,
        turn: flip < 0 ? 180 : 0,
        pose: "stand",
      };
      const mark: StageMark = { ...start };
      const others = () =>
        (personAt(stage.shots[i], id)
          ? stage.shots[i].people.filter((item) => item.id !== id)
          : stage.shots[i].people
        ).map((item) => (ask.walk ? (item.to ?? item.from) : item.from));
      if (ask.pose) mark.pose = ask.pose;
      let dir = ask.x === "left" || ask.shift === "left" ? -flip : flip;
      let seat: StageProp | undefined;
      const sits = ["sit", "sitTalk", "lie"].includes(mark.pose);
      if (ask.on) {
        seat = find(ask.on).prop;
        if (!seat) throw new Error(`${ask.who}没法在${ask.on}上。`);
        if (!ask.pose && SEATS.includes(seat.shape) && !sits) mark.pose = "sit";
      } else if (ask.near) {
        const target = find(ask.near);
        if (target.id === id) throw new Error(`没说清${ask.who}在哪里。`);
        Object.assign(
          mark,
          beside(target, { x: 0.25, z: 0.25 }, ask.side, had?.from, id)
        );
        dir = mark.x < target.at.x ? -1 : 1;
      } else if (ask.x || ask.z)
        Object.assign(
          mark,
          zone(ask, had ? mark : { x: 0, z: 0 }, {
            x: 0.9,
            front: 0.9,
            back: -1.3,
          })
        );
      Object.assign(mark, step(mark, ask));
      const moved = !had || ask.x || ask.z || ask.near || ask.on || ask.shift;
      // 坐下要有座位。附近有空的就坐过去，没有就添一把椅子。
      if (["sit", "sitTalk", "lie"].includes(mark.pose) && !seat) {
        const near = stage.props
          .filter(
            (prop) =>
              SEATS.includes(prop.shape) &&
              !prop.holder &&
              (mark.pose !== "lie" || prop.shape !== "chair") &&
              (inside(prop, mark, 0.45) ||
                (prop.shape === "chair" && gap(prop, mark) < 1)) &&
              !(
                prop.shape === "chair" &&
                others().some((other) => inside(prop, other, 0.15))
              )
          )
          .sort((a, b) => gap(a, mark) - gap(b, mark))[0];
        seat = near;
      }
      const table = stage.props.find(
        (prop) => prop.shape === "table" && gap(prop, mark) < 1.8
      );
      if (seat && SEATS.includes(seat.shape)) {
        // 同一张沙发坐几个人，挨着坐开。
        const back = seatBack(seat.shape, mark.pose === "lie" ? "躺" : "");
        const room = Math.max(0, seat.w / 2 - 0.3);
        const start = ask.x
          ? { left: -room, center: 0, right: room }[ask.x] * flip
          : 0;
        const along = (n: number) => ({
          x: round(
            seat!.x +
              Math.cos(seat!.turn * RAD) * n +
              Math.sin(seat!.turn * RAD) * back
          ),
          z: round(
            seat!.z -
              Math.sin(seat!.turn * RAD) * n +
              Math.cos(seat!.turn * RAD) * back
          ),
        });
        const spot =
          [start, 0, -0.55, 0.55, room, -room]
            .filter((n) => Math.abs(n) <= room + 0.01)
            .map(along)
            .find(
              (spot) => !others().some((other) => gap(other, spot) < 0.5)
            ) ?? along(start);
        Object.assign(mark, spot);
        mark.turn = seat.turn;
      } else {
        if (seat) Object.assign(mark, { x: seat.x, z: seat.z });
        if (moved)
          for (
            let n = 0;
            n < 30 &&
            (others().some((other) => gap(other, mark) < 0.6) ||
              stage.props.some(
                (prop) =>
                  prop.id !== seat?.id &&
                  solid(prop) &&
                  inside(prop, mark, sits ? 0.4 : 0.2)
              ));
            n++
          )
            mark.x = round(mark.x + dir * 0.15);
        if (["sit", "sitTalk"].includes(mark.pose)) {
          const chair = newProp("椅子", "chair");
          chair.turn = table ? toward(mark, table) : flip < 0 ? 180 : 0;
          chair.x = round(
            mark.x - Math.sin(chair.turn * RAD) * seatBack("chair", "")
          );
          chair.z = round(
            mark.z - Math.cos(chair.turn * RAD) * seatBack("chair", "")
          );
          putProp(chair);
          mark.turn = chair.turn;
        }
      }
      if (had) {
        // 这个人在别的镜头里站在同一处时一起挪，换镜时不会跳。
        stage = setMark(stage, i, id, mark, {
          end: ask.walk,
          only: !!ask.shot && !ask.walk,
        });
      } else
        stage = {
          ...stage,
          shots: stage.shots.map((one, n) =>
            personAt(one, id) || (ask.shot && n !== i)
              ? one
              : { ...one, people: [...one.people, { id, from: mark }] }
          ),
        };
      placed.push({ id, i, walk: ask.walk, x: ask.x });
      faces.push(() => turnTo(id, i, ask.face, !!moved, ask.walk));
    });
  for (const ask of order.props) if (later(ask)) setProp(ask);
  for (const face of faces) attempt("", face);
  /** 等大家都站好再转身，才不会朝着空地。 */
  function turnTo(
    id: string,
    i: number,
    face: string | undefined,
    moved: boolean,
    walk?: boolean
  ) {
    const one = stage.shots[i];
    const item = personAt(one, id);
    if (!item) return;
    const now = walk ? (item.to ?? item.from) : item.from;
    const mark = { ...now };
    let aim: number | undefined;
    if (face) {
      delete mark.look;
      if (/背对|背向|背朝/u.test(face))
        aim = angle(toward(mark, one.camera) + 180);
      else if (/^(?:镜头|正面)$/u.test(face)) {
        aim = toward(mark, one.camera);
        mark.look = "camera";
      } else if (/^(?:画面)?左边?$/u.test(face)) aim = angle(-90 * flip);
      else if (/^(?:画面)?右边?$/u.test(face)) aim = angle(90 * flip);
      else {
        const target = find(face);
        aim = toward(mark, target.at);
        mark.look = target.id;
      }
    } else if (moved) {
      const spot =
        lookSpot(stage, one, mark.look) ??
        one.people
          .filter((other) => other.id !== id)
          .map(({ from }) => from)
          .sort((a, b) => gap(a, mark) - gap(b, mark))[0];
      if (spot && gap(spot, mark) > 0.05) aim = toward(mark, spot);
    }
    if (aim === undefined) return;
    const seat = ["sit", "sitTalk", "lie"].includes(mark.pose)
      ? stage.props.find(
          (prop) =>
            SEATS.includes(prop.shape) &&
            !prop.holder &&
            inside(prop, mark, 0.2)
        )
      : undefined;
    mark.turn = !seat
      ? aim
      : mark.pose === "lie"
        ? seat.turn
        : angle(seat.turn + clamp(angle(aim - seat.turn), -35, 35));
    stage = setMark(stage, i, id, mark, { end: walk });
  }
  // 没点到名、一直看着他的人，也跟着转过去。
  const shifted = new Set(placed.map(({ id }) => id));
  stage.shots.forEach((one, i) => {
    for (const item of one.people) {
      const { look } = item.from;
      if (shifted.has(item.id) || !look || !shifted.has(look)) continue;
      turnTo(item.id, i, nameOf(stage, look), true);
    }
  });

  const shotBy = new Set<number>();
  for (const { shot, ...change } of order.cameras)
    attempt("镜头", () => {
      const i = within(shot);
      const subject =
        change.subject &&
        (/所有人|大家|两个人|两人|全部|一起/u.test(change.subject)
          ? EVERYONE
          : change.subject);
      stage = changeCamera(stage, i, ratio, {
        ...change,
        ...(subject && { subject }),
      });
      if (change.subject || change.size || change.angle) shotBy.add(i);
    });
  stage = {
    ...stage,
    shots: stage.shots.map((_, i) => keepInView(before, stage, i, ratio)),
  };
  /** 几个人一起拍时，说了“桌子在中间”画面就对着它，再退到谁也不贴着画面边。 */
  function centre() {
    const one = stage.shots[index];
    if (readCamera(stage, one, aspect).group.length < 2) return;
    const middle = stage.props.find(
      ({ name, holder }) =>
        !holder &&
        order.props.some((ask) => ask.x === "center" && ask.name === name)
    );
    let { camera } = one;
    const { turn, tilt, distance } = orbitOf(camera);
    if (middle) {
      const right = { x: Math.cos(turn * RAD), z: -Math.sin(turn * RAD) };
      const off =
        (middle.x - camera.tx) * right.x + (middle.z - camera.tz) * right.z;
      camera = fromOrbit(
        {
          tx: camera.tx + off * right.x,
          ty: camera.ty,
          tz: camera.tz + off * right.z,
        },
        turn,
        tilt,
        distance,
        camera.mm
      );
    }
    for (
      let far = 1;
      far < 2 &&
      one.people.some(
        ({ from }) =>
          Math.abs(project(camera, aspect, { ...from, y: 1 }).x) > 0.75
      );
      far += 0.05
    )
      camera = fromOrbit(camera, turn, tilt, distance * far, camera.mm);
    stage = {
      ...stage,
      shots: stage.shots.map((item, i) =>
        i === index ? { ...item, camera } : item
      ),
    };
  }
  // 说了“坐左边”，拍出来就要在左边。镜头原来斜着时转回正面。
  const wrong = placed.some(({ id, i, walk, x }) => {
    if (i !== index || walk || !x || x === "center" || shotBy.has(i))
      return false;
    const { side } = tell(stage, stage.shots[i], aspect, false).get(id)!;
    return side !== x && side !== "out";
  });
  if (wrong) {
    const one = stage.shots[index];
    const read = readCamera(stage, one, aspect);
    const camera = solveCamera(stage, index, aspect, {
      size: read.group.length > 1 ? read.size : widest(read.size),
      height: read.height,
      turn: flip < 0 ? 180 : 0,
    });
    stage = {
      ...stage,
      shots: stage.shots.map((item, i) =>
        i === index ? { ...item, camera } : item
      ),
    };
  }
  if (placed.length || order.props.some(({ x }) => x === "center")) centre();
  return { stage, missing: [...new Set(missing)], guessed };
}
const widest = (name: SizeName): SizeName =>
  ["大远景", "远景", "全景"].includes(name) ? name : "全景";
function unlook(mark: StageMark, id: string): StageMark {
  if (mark.look !== id) return mark;
  const { look: _look, ...rest } = mark;
  return rest;
}

/** 人挪了以后，原来拍得到的人出了画，镜头跟过去，景别和方向不变。 */
export function keepInView(
  before: DirectorStage,
  after: DirectorStage,
  index: number,
  ratio: string
) {
  const shot = after.shots[index];
  const old = before.shots[index];
  if (!old || JSON.stringify(shot.camera) !== JSON.stringify(old.camera))
    return shot;
  const aspect = aspectOf(ratio);
  const seen = (stage: DirectorStage, one: typeof shot, id: string) => {
    const mark = personAt(one, id)?.from;
    const person = stage.people.find((item) => item.id === id);
    return (
      !!mark &&
      !!person &&
      screenSide(one.camera, aspect, {
        ...mark,
        y: headTop(stage, person, mark) - 0.15,
      }) !== "out"
    );
  };
  const lost = shot.people.some(
    ({ id }) =>
      !seen(after, shot, id) &&
      (personAt(old, id) ? seen(before, old, id) : true)
  );
  if (!lost) return shot;
  const read = readCamera(before, old, aspect);
  const turn = orbitOf(shot.camera).turn;
  return {
    ...shot,
    camera: solveCamera(after, index, aspect, {
      size: read.size,
      subject:
        read.group.length > 1 || !personAt(shot, read.subject)
          ? undefined
          : read.subject,
      turn,
      tilt: orbitOf(shot.camera).tilt,
      mm: shot.camera.mm,
    }),
  };
}

/** 台上有哪些东西、在画面哪里。 */
export function sceneProps(stage: DirectorStage, index: number, ratio: string) {
  return stage.props.map(
    (prop) =>
      propText(stage, stage.shots[index], aspectOf(ratio), prop) ??
      `${prop.name}不在画面里`
  );
}
