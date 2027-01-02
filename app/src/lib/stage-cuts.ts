import {
  FURNITURE,
  POSES,
  angle,
  aspectOf,
  cameraEnd,
  faceTurn,
  findNamed,
  gap,
  handProp,
  lineSide,
  nameOf,
  orbitOf,
  personAt,
  poseOf,
  setMark,
  solid,
  stageShotCount,
  tell,
  type DirectorStage,
  type Pose,
  type StageMark,
} from "./director-stage";
import { saveStage } from "./stage-save";
import { applyScene, keepInView, sceneOrderSchema } from "./stage-scene";
import type { VideoBoardCard } from "./video-board";
import type { VideoBoardShot } from "./video-board-direction";
import { stageClip } from "./video-clip-assets";

/**
 * 相邻两镜接不接得上：站位、左右方向、视线、道具在谁手里。
 * 摆过站位的按摆位算，没摆过的按分镜里的交接状态算。缺哪一项就不猜。
 */
export type CutKind = "place" | "axis" | "look" | "prop";
export const CUT_LABELS: Record<CutKind, string> = {
  place: "站位",
  axis: "左右方向",
  look: "视线",
  prop: "道具",
};
/** 第几段第几镜，都从 0 数。 */
export type CutSpot = { clip: number; shot: number };
export type CutIssue = {
  /** 同一处问题改完再查，编号不变。 */
  id: string;
  kind: CutKind;
  from: CutSpot;
  to: CutSpot;
  cardId: string;
  /** 哪里接不上。 */
  message: string;
  /** 怎么改。 */
  advice: string;
  /** 能自动改。 */
  fixable: boolean;
};
type Found = Omit<CutIssue, "id" | "from" | "to" | "cardId"> & { who: string };
type State = NonNullable<VideoBoardShot["stateBefore"]>;
type Actor = State["characters"][number];
type Seen = {
  name: string;
  side?: "left" | "center" | "right" | "out";
  /** 在哪样家具那里。 */
  anchor?: string;
  pose?: Pose;
  look?: string;
  /** 往画面哪边看。1 是右，-1 是左。 */
  facing: number;
  shown: boolean;
  /** 写了为什么换地方。 */
  reason: boolean;
  mark?: StageMark;
};
type Edge = {
  card: VideoBoardCard;
  shot: VideoBoardShot;
  index: number;
  stage?: DirectorStage;
  state?: State;
  people: Map<string, Seen>;
};

const anchorOf = (text: string) =>
  FURNITURE.find(([pattern]) => pattern.test(text))?.[2];
const GROUPS: Pose[][] = [["sit", "sitTalk"], ["lie"], ["kneel"], ["squat"]];
const level = (pose: Pose) => GROUPS.findIndex((group) => group.includes(pose));
const facingOf = (actor: Actor) =>
  /画?面?右|向右|朝右/u.test(actor.facing)
    ? 1
    : /画?面?左|向左|朝左/u.test(actor.facing)
      ? -1
      : 0;

/** 这一镜开头或结尾，画面里每个人是什么样。 */
function edge(card: VideoBoardCard, index: number, end: boolean): Edge {
  const shot = card.direction?.shots[index] ?? {};
  const state = end ? (shot.stateAfter ?? shot.stateBefore) : shot.stateBefore;
  const plan = shot.continuityPlan;
  const names = [
    ...(plan?.cast.map(({ name }) => name) ?? []),
    ...(state?.characters.map(({ name }) => name) ?? []),
    ...(state?.props.map(({ name }) => name) ?? []),
  ];
  const shownBy = (name: string) => !plan || plan.visible.includes(name);
  const stage = card.stage?.shots[index] ? card.stage : undefined;
  const people = new Map<string, Seen>();
  const reasoned = (name: string) =>
    !!state?.characters.find((actor) => actor.name === name)?.movementReason;
  if (stage) {
    const one = stage.shots[index];
    const camera = end ? cameraEnd(one) : one.camera;
    const now = { ...one, camera };
    for (const [id, told] of tell(
      stage,
      one,
      aspectOf(card.aspectRatio),
      end
    )) {
      const item = personAt(one, id)!;
      const mark = end ? (item.to ?? item.from) : item.from;
      const turned = Math.sin(
        (angle(faceTurn(stage, now, mark) - orbitOf(camera).turn) * Math.PI) /
          180
      );
      people.set(told.name, {
        name: told.name,
        side: told.side,
        anchor: anchorOf(told.position.split("，")[0]),
        pose: mark.pose,
        look: nameOf(stage, mark.look),
        facing: Math.abs(turned) < 0.25 ? 0 : Math.sign(turned),
        shown: told.side !== "out" && shownBy(told.name),
        reason: reasoned(told.name),
        mark,
      });
    }
  } else
    for (const actor of state?.characters ?? []) {
      const looked = actor.gazeTarget ?? actor.gaze;
      const look = [...names]
        .sort((a, b) => b.length - a.length)
        .find((name) => name !== actor.name && looked.includes(name));
      people.set(actor.name, {
        name: actor.name,
        side: actor.screenSide,
        anchor: anchorOf(actor.position),
        pose: poseOf(actor.pose + actor.position),
        look: /避开|躲|不看|闭眼/u.test(looked) ? undefined : look,
        facing:
          facingOf(actor) ||
          (look && !/背/u.test(actor.facing)
            ? actor.screenSide === "left"
              ? 1
              : actor.screenSide === "right"
                ? -1
                : 0
            : 0),
        shown: actor.screenSide !== "out" && shownBy(actor.name),
        reason: !!actor.movementReason,
      });
    }
  return { card, shot, index, stage, state, people };
}

/** 两段摆位是不是同一个房间：共同的家具都在原处，坐标才能直接比。 */
function sameRoom(a: Edge, b: Edge) {
  if (!a.stage || !b.stage) return false;
  if (a.card === b.card) return true;
  const shared = a.stage.props.flatMap((prop) => {
    const other = b.stage!.props.find(({ name }) => name === prop.name);
    return solid(prop) && other && solid(other) ? [gap(prop, other)] : [];
  });
  return shared.length > 0 && shared.every((away) => away < 0.5);
}

/** 换了场、换了地方，或者写明隔了一段时间的，不用接上。 */
function continuous(
  before: VideoBoardCard,
  after: VideoBoardCard,
  a: Edge,
  b: Edge
) {
  if (b.state?.resetReason) return false;
  const places = [a.state?.locationId, b.state?.locationId];
  if (places[0] && places[1] && places[0] !== places[1]) return false;
  if (before === after) return true;
  const from = before.shotSources?.[a.index];
  const to = after.shotSources?.[b.index];
  if (from && to)
    return from.episodeId === to.episodeId && from.sceneId === to.sceneId;
  return (
    after.predecessorCardId === before.id ||
    (!!places[0] && places[0] === places[1]) ||
    sameRoom(a, b)
  );
}

const TURNS =
  /转头|回头|扭头|转身|转向|抬头|抬眼|低头|垂眼|移开|看向|望向|看了|瞥|扫|避开/u;
const HANDS =
  /递|交给|接过|接住|拿|抢|夺|塞|放下|放在|放到|搁|收|掏|捡|端|抓|扔|掉|还给|取|举/u;
const RANK = { left: 0, center: 1, right: 2, out: 1 };

function compare(a: Edge, b: Edge): Found[] {
  const found: Found[] = [];
  const acted = [
    a.shot.continuityPlan?.action,
    a.shot.performance,
    b.shot.continuityPlan?.action,
    b.shot.performance,
  ]
    .filter(Boolean)
    .join("\n");
  const room = sameRoom(a, b);
  const both = [...a.people.values()].flatMap((was) => {
    const now = b.people.get(was.name);
    return now ? [{ was, now }] : [];
  });
  const jumped = new Set<string>();

  for (const { was, now } of both) {
    // 有一镜拍不到这个人，观众看不出他挪了。
    if (!was.shown || !now.shown || now.reason) continue;
    const far =
      room && was.mark && now.mark ? gap(was.mark, now.mark) > 0.6 : false;
    const spot =
      !room && !!was.anchor && !!now.anchor && was.anchor !== now.anchor;
    const pose =
      !!was.pose && !!now.pose && level(was.pose) !== level(now.pose);
    if (!far && !spot && !pose) continue;
    jumped.add(now.name);
    const at = ({ anchor, pose }: Seen) => {
      const seated = !!pose && level(pose) >= 0;
      const how = !pose ? "" : seated ? POSES[pose][0] : "站";
      if (!anchor) return how && how + "着";
      const on = seated && /床|沙发|椅/u.test(anchor);
      return `${how}在${anchor}${on ? "上" : "旁边"}`;
    };
    const [x, y] = [at(was), at(now)];
    found.push({
      kind: "place",
      who: now.name,
      message:
        x !== y && (pose || (was.anchor && now.anchor))
          ? `${now.name}上一镜${x}，这一镜一开始${y}。`
          : `${now.name}换镜时突然换了地方。`,
      advice: `让${now.name}这一镜接着上一镜的位置和姿势。真要换地方，就在上一镜里走过去。`,
      fixable: true,
    });
  }

  const excused = !!b.state?.axisChangeReason;
  const seen = both.filter(
    ({ was, now }) => was.shown && now.shown && was.side && now.side
  );
  let crossed = "";
  if (!excused && !jumped.size) {
    for (const [i, one] of seen.entries())
      for (const two of seen.slice(i + 1)) {
        const x = RANK[one.was.side!] - RANK[two.was.side!];
        const y = RANK[one.now.side!] - RANK[two.now.side!];
        if (x * y < 0)
          crossed ||= `${one.now.name}和${two.now.name}在画面里的左右反过来了。`;
      }
    // 一镜只拍到一个人时，看镜头站在两人连线的哪一边。
    const pair = both.slice(0, 2).map(({ now }) => now.name);
    if (!crossed && pair.length === 2) {
      const line = ({ stage, index }: Edge, end: boolean) => {
        const ids = pair.flatMap(
          (name) => stage?.people.find((one) => one.name === name)?.id ?? []
        );
        return stage && ids.length === 2
          ? lineSide(stage.shots[index], stage, ids, end)
          : 0;
      };
      if (a.stage && b.stage) {
        if (line(a, true) * line(b, false) < 0)
          crossed = `镜头跨到了${pair.join("和")}的另一侧，左右会反过来。`;
      } else {
        const flip = seen.find(
          ({ was, now }) =>
            RANK[was.side!] + RANK[now.side!] === 2 && was.side !== now.side
        );
        if (flip)
          crossed = `${flip.now.name}上一镜在画面${flip.was.side === "left" ? "左" : "右"}边，这一镜到了${flip.now.side === "left" ? "左" : "右"}边。`;
      }
    }
    if (!crossed) {
      // 一镜拍一个人，两人对着说话：一个往右看，另一个就该往左看。
      const alone = (one: Edge) => {
        const list = [...one.people.values()].filter(({ shown }) => shown);
        return list.length === 1 ? list[0] : undefined;
      };
      const [x, y] = [alone(a), alone(b)];
      if (
        x &&
        y &&
        x.name !== y.name &&
        x.look === y.name &&
        y.look === x.name &&
        x.facing &&
        x.facing === y.facing
      )
        crossed = `${x.name}和${y.name}对着说话，拍出来却都朝画面${x.facing > 0 ? "右" : "左"}边看。`;
    }
  }
  if (crossed)
    found.push({
      kind: "axis",
      who: "",
      message: crossed,
      advice:
        "把这一镜的镜头挪回两人的同一侧。故意换边的话，中间加一个能看到镜头绕过去的画面。",
      fixable: b.stage
        ? both.length > 1
        : seen.some(({ now }) => now.side !== "center") ||
          [...b.people.values()].some(({ facing }) => facing),
    });

  for (const { was, now } of both) {
    if (!was.shown || !now.shown || jumped.has(now.name)) continue;
    if (!was.look || !now.look || was.look === now.look) continue;
    if (acted.includes(now.name) && TURNS.test(acted)) continue;
    found.push({
      kind: "look",
      who: now.name,
      message: `${now.name}上一镜看着${was.look}，这一镜一开始看着${now.look}。`,
      advice: `让${now.name}这一镜开头还看着${was.look}。要转过去看${now.look}，就写上转头。`,
      fixable: !b.stage || !!findAt(b, was.look),
    });
  }

  const holders = (prop: State["props"][number]) =>
    prop.holders?.length
      ? prop.holders
          .map(({ name }) => name)
          .sort()
          .join("和")
      : prop.holder;
  const held = (one: Edge) => {
    const list = new Map(
      one.state?.props.map((prop) => [
        prop.instanceId ?? prop.name,
        { name: prop.name, holder: holders(prop), prop },
      ])
    );
    // 作者在台上另外加的东西，分镜里没有记。
    for (const prop of one.stage?.props ?? [])
      if (
        prop.shape === "item" &&
        ![...list.values()].some(({ name }) => name === prop.name)
      )
        list.set(prop.name, {
          name: prop.name,
          holder: nameOf(one.stage!, prop.holder) ?? null,
          prop: undefined as never,
        });
    return list;
  };
  const past = held(a);
  for (const [key, now] of held(b)) {
    const was =
      past.get(key) ?? [...past.values()].find(({ name }) => name === now.name);
    if (!was || was.holder === now.holder) continue;
    if (now.prop?.handover || now.prop?.movementReason) continue;
    if (HANDS.test(acted) && acted.includes(now.name)) continue;
    const at = (holder: string | null) =>
      holder ? `在${holder}手里` : "没人拿着";
    found.push({
      kind: "prop",
      who: now.name,
      message: `${now.name}上一镜${at(was.holder)}，这一镜${at(now.holder)}。`,
      advice: was.holder
        ? `让${now.name}这一镜还在${was.holder}手里。真要${now.holder ? `交给${now.holder}` : "放下"}，就在上一镜写上这个动作。`
        : `让${now.name}这一镜先放着。真要拿起来，就在上一镜写上这个动作。`,
      fixable: true,
    });
  }
  return found;
}
const findAt = ({ stage, index }: Edge, name: string) => {
  const person = stage && findNamed(stage.people, name);
  if (person && personAt(stage.shots[index], person.id)) return person;
  return stage && findNamed(stage.props, name);
};

type Cut = { from: CutSpot; to: CutSpot };
/** 一集从头到尾每一处换镜。 */
const cutsOf = (cards: readonly VideoBoardCard[]): Cut[] => {
  const spots = cards.flatMap((card, clip) =>
    Array.from({ length: stageShotCount(card) }, (_, shot) => ({ clip, shot }))
  );
  return spots.slice(1).map((to, i) => ({ from: spots[i], to }));
};
function inspect(cards: readonly VideoBoardCard[], { from, to }: Cut) {
  const before = cards[from.clip];
  const after = cards[to.clip];
  const a = edge(before, from.shot, true);
  const b = edge(after, to.shot, false);
  if (!continuous(before, after, a, b)) return [];
  return compare(a, b).map(
    ({ who, ...issue }): CutIssue => ({
      ...issue,
      id: [after.id, to.shot, issue.kind, who].join("/"),
      from,
      to,
      cardId: after.id,
    })
  );
}
export const cutIssues = (cards: readonly VideoBoardCard[]) =>
  cutsOf(cards).flatMap((cut) => inspect(cards, cut));

/** 哪两镜。同一段里的不重复说第几段。 */
export const cutName = ({ from, to }: Pick<CutIssue, "from" | "to">) =>
  `第 ${from.clip + 1} 段第 ${from.shot + 1} 镜接${from.clip === to.clip ? "" : `第 ${to.clip + 1} 段`}第 ${to.shot + 1} 镜`;

// ---------- 自动改 ----------

/** 改这一镜开头的状态，后面一直没变的地方跟着改。 */
function patchStates(
  card: VideoBoardCard,
  index: number,
  change: (state: State, old: State) => State
) {
  const shots = (card.direction?.shots ?? []).map((shot) => ({ ...shot }));
  const old = shots[index]?.stateBefore;
  if (!old) return card.direction;
  for (let i = index; i < shots.length; i++)
    for (const key of ["stateBefore", "stateAfter"] as const) {
      const state = shots[i][key];
      if (state) shots[i][key] = change(state, old);
    }
  return { shots };
}
const swapSides = (text: string) =>
  text.replace(
    /(画面?|[朝向])([左右])/gu,
    (_, head: string, side: string) => head + (side === "左" ? "右" : "左")
  );

/** 把镜头翻到两人连线的另一侧。人不动，远近和高低不变。 */
function mirror(
  stage: DirectorStage,
  index: number,
  pair: [string, string]
): DirectorStage | undefined {
  const shot = stage.shots[index];
  const [a, b] = pair.map((id) => personAt(shot, id)?.from);
  if (!a || !b || gap(a, b) < 0.3) return;
  const along = { x: (b.x - a.x) / gap(a, b), z: (b.z - a.z) / gap(a, b) };
  const over = (x: number, z: number) => {
    const t = (x - a.x) * along.x + (z - a.z) * along.z;
    return {
      x: Math.round((2 * (a.x + along.x * t) - x) * 100) / 100,
      z: Math.round((2 * (a.z + along.z * t) - z) * 100) / 100,
    };
  };
  const { camera } = shot;
  const at = over(camera.x, camera.z);
  const to = over(camera.tx, camera.tz);
  return {
    ...stage,
    shots: stage.shots.map((one, i) =>
      i === index
        ? { ...one, camera: { ...camera, ...at, tx: to.x, tz: to.z } }
        : one
    ),
  };
}

function mendOne(
  cards: readonly VideoBoardCard[],
  issue: CutIssue
): { card: VideoBoardCard; kept: boolean } | undefined {
  const card = cards[issue.to.clip];
  const index = issue.to.shot;
  const a = edge(cards[issue.from.clip], issue.from.shot, true);
  const b = edge(card, index, false);
  const who = issue.id.split("/").slice(3).join("/");
  const save = (stage?: DirectorStage) =>
    stage && saveStage(card, card.stage!, stage);
  const write = (change: (state: State, old: State) => State) =>
    stageClip(card, { direction: patchStates(card, index, change) });

  if (issue.kind === "prop") {
    const was =
      a.state?.props.find(({ name }) => name === who) ??
      a.stage?.props.find(({ name }) => name === who);
    if (!was) return;
    const holder =
      "shape" in was ? (nameOf(a.stage!, was.holder) ?? null) : was.holder;
    const listed = b.state?.props.find(({ name }) => name === who);
    const item = b.stage?.props.find(({ name }) => name === who);
    // 台上的持有人管整段，只有从第一镜接起时才能一起换。
    let stage = b.stage;
    if (stage && item && index === 0) {
      const person = holder && findNamed(stage.people, holder);
      const { holder: _holder, ...rest } = item;
      stage = {
        ...stage,
        props: stage.props.map((prop) =>
          prop === item
            ? { ...rest, ...(person && { holder: person.id }) }
            : prop
        ),
      };
    }
    if (!listed) return index === 0 ? save(stage) : undefined;
    const same = (prop?: State["props"][number]) =>
      prop?.holder === listed.holder;
    const direction = patchStates(card, index, (state) => {
      const now = state.props.find(({ name }) => name === who);
      if (!now || !same(now)) return state;
      if (!("shape" in was) && was.holders?.length)
        return {
          ...state,
          props: state.props.map((prop) =>
            prop === now
              ? {
                  ...now,
                  holder: null,
                  hand: undefined,
                  holders: was.holders,
                  position: was.position,
                }
              : prop
          ),
        };
      return handProp(state, who, {
        holder,
        ...(!("shape" in was) && {
          position: was.position,
          state: was.state,
        }),
      });
    });
    return stageClip(card, { direction, ...(stage && { stage }) });
  }

  if (issue.kind === "axis") {
    if (b.stage) {
      const pair = [...a.people.keys()]
        .filter((name) => b.people.has(name))
        .flatMap(
          (name) => b.stage!.people.find((one) => one.name === name)?.id ?? []
        );
      return pair.length < 2
        ? undefined
        : save(mirror(b.stage, index, [pair[0], pair[1]]));
    }
    const shots = (card.direction?.shots ?? []).map((shot, i) => {
      if (i !== index) return shot;
      const turn = (state?: State) =>
        state && {
          ...state,
          characters: state.characters.map((actor) => ({
            ...actor,
            position: swapSides(actor.position),
            facing: swapSides(actor.facing),
            ...(actor.screenSide === "left" && {
              screenSide: "right" as const,
            }),
            ...(actor.screenSide === "right" && {
              screenSide: "left" as const,
            }),
          })),
        };
      return {
        ...shot,
        ...(a.shot.axis && a.shot.axis !== "neutral" && { axis: a.shot.axis }),
        ...(shot.stateBefore && { stateBefore: turn(shot.stateBefore) }),
        ...(shot.stateAfter && { stateAfter: turn(shot.stateAfter) }),
        ...(shot.blocking && { blocking: swapSides(shot.blocking) }),
      };
    });
    return stageClip(card, { direction: { shots } });
  }

  const was = a.people.get(who);
  const now = b.people.get(who);
  if (!was || !now) return;
  const source = a.state?.characters.find(({ name }) => name === who);
  if (b.stage) {
    const id = b.stage.people.find(({ name }) => name === who)!.id;
    const target = was.look && findAt(b, was.look)?.id;
    if (issue.kind === "look" || (was.mark && sameRoom(a, b))) {
      let mark: StageMark =
        issue.kind === "look" ? { ...now.mark! } : { ...was.mark! };
      const { look: _look, ...rest } = mark;
      mark = { ...rest, ...(target && { look: target }) };
      if (issue.kind === "look") {
        if (!target) return;
        const turned = applyScene(
          b.stage,
          index,
          card.aspectRatio,
          sceneOrderSchema.parse({ people: [{ who, face: was.look }] })
        );
        return turned.missing.length ? undefined : save(turned.stage);
      }
      const stage = setMark(b.stage, index, id, mark);
      return save({
        ...stage,
        shots: stage.shots.map((_, i) =>
          keepInView(b.stage!, stage, i, card.aspectRatio)
        ),
      });
    }
    // 两段的房间摆得不一样，就按“在哪样家具那里”接上。
    const seat = was.pose && level(was.pose) >= 0;
    const moved = applyScene(
      b.stage,
      index,
      card.aspectRatio,
      sceneOrderSchema.parse({
        people: [
          {
            who,
            ...(was.anchor &&
              (was.anchor !== now.anchor || seat) &&
              (seat && /床|沙发|椅/u.test(was.anchor)
                ? { on: was.anchor }
                : { near: was.anchor })),
            ...(was.pose && { pose: was.pose }),
          },
        ],
      })
    );
    return moved.missing.length ? undefined : save(moved.stage);
  }
  return write((state, old) => {
    const first = old.characters.find(({ name }) => name === who)!;
    return {
      ...state,
      characters: state.characters.map((actor) => {
        if (actor.name !== who) return actor;
        const next = { ...actor };
        const keep = <K extends keyof Actor>(key: K, value?: Actor[K]) => {
          // 后面自己又变了的，不跟着改。
          if (actor[key] !== first[key]) return;
          if (value === undefined) delete next[key];
          else next[key] = value;
        };
        if (issue.kind === "look") {
          keep("gaze", source?.gaze ?? `看着${was.look}`);
          keep("gazeTarget", source?.gazeTarget ?? was.look);
          if (source) keep("facing", source.facing);
        } else {
          keep(
            "position",
            source?.position ??
              (was.anchor ? `${was.anchor}旁边` : first.position)
          );
          keep(
            "pose",
            source?.pose ?? (was.pose ? POSES[was.pose] : first.pose)
          );
          if (source?.anchorId) keep("anchorId", source.anchorId);
        }
        return next;
      }),
    };
  });
}

/**
 * 把接不上的改好，总是改后一镜，从前往后。改一处带出来的新问题一起改。
 * 没给 ids 就全部改。locked 里的段（从 0 数）不动，比如已经拍好的。
 */
export function mendCuts(
  cards: VideoBoardCard[],
  ids?: readonly string[],
  locked: ReadonlySet<number> = new Set()
): {
  cards: VideoBoardCard[];
  /** 改好的。 */
  done: CutIssue[];
  /** 要改却没改成的。 */
  left: CutIssue[];
  /** 动过哪几段，从 0 数。 */
  changed: number[];
  /** 这几段的整段文字是作者亲手写的，没有动。 */
  kept: number[];
} {
  let now = [...cards];
  const first = cutIssues(cards);
  const known = new Set(first.map(({ id }) => id));
  const wanted = (issue: CutIssue) =>
    !ids || ids.includes(issue.id) || !known.has(issue.id);
  const kept = new Set<number>();
  for (const cut of cutsOf(cards)) {
    if (locked.has(cut.to.clip)) continue;
    const tried = new Set<string>();
    for (let n = 0; n < 8; n++) {
      const issue = inspect(now, cut).find(
        (item) => item.fixable && wanted(item) && !tried.has(item.id)
      );
      if (!issue) break;
      tried.add(issue.id);
      const mended = mendOne(now, issue);
      if (!mended) continue;
      const next = now.map((card, i) =>
        i === issue.to.clip ? mended.card : card
      );
      // 改了没用就退回去。
      if (inspect(next, cut).some(({ id }) => id === issue.id)) continue;
      now = next;
      if (mended.kept) kept.add(issue.to.clip);
    }
  }
  const last = cutIssues(now);
  const after = new Set(last.map(({ id }) => id));
  const asked = first.filter(wanted);
  return {
    cards: now,
    done: asked.filter(({ id }) => !after.has(id)),
    left: last.filter(wanted),
    changed: now.flatMap((card, i) => (card === cards[i] ? [] : [i])),
    kept: [...kept],
  };
}

/** 只看这一段，连同它和上一段之间。 */
export function clipCuts(card: VideoBoardCard, previous?: VideoBoardCard) {
  const cards = [...(previous ? [previous] : []), card];
  return {
    cards,
    issues: cutIssues(cards).filter(({ to }) => to.clip === cards.length - 1),
  };
}
