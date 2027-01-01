import { resolveIdentity } from "./episode-identity";
import type { VideoBoardShot } from "./video-board-direction";

type Actor = NonNullable<VideoBoardShot["stateBefore"]>["characters"][number];

const SIDE = { left: "画左", right: "画右", center: "画中", out: "画外" };
/** 起点就避开对方时，不写成互相看着。 */
const AVERTED =
  /避开|躲|不看|背对|背向|背朝|低头|闭眼|垂眼|垂目|移开|别开|别过/u;
/** 原稿要求对着镜头说话，例如直播、录像、证件照。 */
const TO_CAMERA =
  /(?:[看望盯瞪对朝向]|面向|直视|注视|凝视)(?:着|向|了)?[^，。；、\n]{0,3}镜头|直播|自拍|打破第四面墙/u;

const blank = (text?: string) =>
  !text?.trim() ||
  /^(?:(?:无|没有)[^，。；]{0,6}|自然|正常|保持(?:不变|原样|当前姿态)?|同上|不变|未指定|未确认|未知|待核对?|待核对|待确认|待补|不详|不明|unknown|[?？-]+)[。]?$/iu.test(
    text.trim()
  );

/** 只加方向动词，不改导演原意。看向镜头多为自动补空值，不当作反应。 */
export function lookText(value?: string) {
  const text = value?.trim();
  if (!text || blank(text) || /镜头/u.test(text)) return "";
  return /看|望[向着]|盯|瞥|瞄|[注目凝平俯仰环扫直对]视|视线|目光|眼神|眼睛|[抬垂闭眯斜]眼|低头|抬头|避开|扫过/u.test(
    text
  )
    ? text
    : /^[向朝]/u.test(text)
      ? "视线" + text
      : "看着" + text;
}

export function faceText(value?: string) {
  const text = value?.trim();
  if (!text || blank(text)) return "";
  return /[面朝向侧背]/u.test(text) ? text : "面向" + text;
}

/** 名字、别名或编号是否指同一个人。 */
export const samePerson = (shot: VideoBoardShot, a: string, b: string) => {
  if (a === b) return true;
  const cast = shot.continuityPlan?.cast ?? [];
  const id = resolveIdentity(a, cast)?.id;
  return !!id && id === resolveIdentity(b, cast)?.id;
};

/** 导演稿里写明这个人看着谁。只认点了名的人，不猜。 */
function target(shot: VideoBoardShot, actor: Actor) {
  const text = [actor.gazeTarget, actor.gaze].find((t) => !blank(t)) ?? "";
  if (!text || AVERTED.test(text)) return;
  const names = [
    ...(shot.continuityPlan?.cast ?? []).flatMap((c) =>
      [c.name, ...c.aliases].map((label) => ({ label, name: c.name }))
    ),
    ...(shot.stateBefore?.characters ?? []).map(({ name }) => ({
      label: name,
      name,
    })),
  ].sort((a, b) => b.label.length - a.label.length);
  return names.find(
    (n) => text.includes(n.label) && !samePerson(shot, n.name, actor.name)
  )?.name;
}

/** 本镜画面里的人，按入镜状态。 */
export const onscreenActors = (shot: VideoBoardShot) =>
  (shot.stateBefore?.characters ?? []).filter(
    (a) =>
      a.screenSide !== "out" &&
      shot.continuityPlan?.visible.some((n) => samePerson(shot, n, a.name))
  );

const facesCamera = (shot: VideoBoardShot) =>
  TO_CAMERA.test(
    [
      shot.continuityPlan?.action,
      shot.continuityPlan?.visual,
      shot.performance,
      ...(shot.stateBefore?.characters ?? []).flatMap((a) =>
        /直播|对着镜头|看着镜头/u.test(a.gaze ?? "") ? [a.gaze] : []
      ),
    ]
      .filter(Boolean)
      .join("\n")
  );

const bare = (text: string) =>
  text.replace(
    /^(?:视线|目光|眼神)?(?:[看望盯注凝][着向视]?|落在|低头看着)/u,
    ""
  );

/** 表演写明这一镜里看向了别处时，补上转过去的方向。只有状态变化才写。 */
function turned(shot: VideoBoardShot, actor: Actor, from: string) {
  const raw = shot.cues?.acting
    ?.find((x) => samePerson(shot, x.name, actor.name))
    ?.eye_direction?.split(/[，。；;,\n]/u)[0]
    .trim();
  const to = lookText(raw);
  if (!to || !/^(?:看|望|盯|注视|凝视)/u.test(to) || to.length > 16) return "";
  const goal = bare(to);
  return !goal || from.includes(goal) || goal.includes(bare(from) || goal)
    ? ""
    : to;
}

export type Eyeline = {
  /** 写进视频提示词的一句话，含本镜内的视线变化。没有可写的关系时为空。 */
  text: string;
  /** 只写镜头开始那一刻，给起画图用。 */
  start: string;
  /** 人多放不下时的短句，只留看着别人的人。 */
  brief: string;
  /** 两人同在画面里并互相看着。 */
  facing: boolean;
  /** 画面里只有一人，正对画外的人说话或注视。 */
  outward: boolean;
};

/**
 * 画面里谁在左右、面朝谁、看着谁。
 * 只写“某某正面”时，模型会让人物正对镜头，和说话的对象没有交流。
 */
export function eyeline(shot: VideoBoardShot): Eyeline {
  const none = {
    text: "",
    start: "",
    brief: "",
    facing: false,
    outward: false,
  };
  const people = onscreenActors(shot);
  if (!people.length || facesCamera(shot)) return none;
  const at = (a: Actor) => (a.screenSide ? "在" + SIDE[a.screenSide] : "");
  const shown = (name: string) =>
    people.find((p) => samePerson(shot, p.name, name));
  const looks = people.map((a) => ({ a, to: target(shot, a) }));
  if (people.length === 2 && looks.every((l) => l.to && shown(l.to))) {
    const [a, b] = people;
    const sides = at(a) && at(b) && a.screenSide !== b.screenSide;
    const text =
      (sides
        ? a.name + at(a) + "，" + b.name + at(b)
        : a.name + "和" + b.name + "相对站位") +
      "，两人面对面，看着对方，不看镜头";
    return { facing: true, outward: false, text, start: text, brief: text };
  }
  const describe = (moving: boolean) =>
    looks.flatMap(({ a, to }) => {
      const then = (from: string) => {
        const next = moving ? turned(shot, a, from) : "";
        return next ? "，再" + next : "";
      };
      const place = a.name + at(a);
      if (to) {
        const other = shown(to);
        // 对方在画外时写明哪一侧，反打才对得上。
        const where = other
          ? other.screenSide
            ? SIDE[other.screenSide] + "的"
            : ""
          : a.screenSide === "left"
            ? "画右外的"
            : a.screenSide === "right"
              ? "画左外的"
              : "画外的";
        return [
          people.length > 2
            ? place + "看着" + (other ? "" : where) + to + then(to)
            : place + "，面朝" + where + to + "，看着" + to + then(to),
        ];
      }
      const look = lookText(a.gazeTarget) || lookText(a.gaze);
      const next = then(look);
      if (!look && !next) return [];
      return [
        place +
          (at(a) && people.length < 3 ? "，" : "") +
          (next ? (look ? "先" + look + next : next.slice(2)) : look),
      ];
    });
  const opening = describe(false);
  const lines = describe(true);
  if (!lines.length) return none;
  const named = looks.flatMap(({ a, to }) =>
    to ? [a.name + at(a) + "看着" + to] : []
  );
  return {
    facing: false,
    outward: people.length === 1 && !!looks[0].to,
    text: lines.join("；") + "，不看镜头",
    start: opening.length ? opening.join("；") + "，不看镜头" : "",
    brief: named.length ? named.join("；") + "，不看镜头" : "",
  };
}

/**
 * “某某正面”会变成看镜头。两人对视时改成从对方肩后拍，单人对画外的人时改成斜前方。
 * 导演写了过肩、侧面等机位时保持原文。
 */
export function eyelinePosition(shot: VideoBoardShot, subject?: string) {
  const position = shot.position?.trim();
  if (!position || !/正面|正对|正前/u.test(position)) return position;
  if (/过肩|肩|侧|斜/u.test(position)) return position;
  const { facing, outward } = eyeline(shot);
  const people = onscreenActors(shot);
  if (outward) return people[0].name + "斜前方";
  if (!facing || !subject) return position;
  const who = people.find((a) => samePerson(shot, a.name, subject));
  const other = people.find((a) => a !== who);
  return who && other
    ? "从" + other.name + "肩后拍" + who.name + "，" + other.name + "只露肩背"
    : position;
}
