import {
  eyeline,
  eyelinePosition,
  faceText,
  lookText,
  samePerson,
} from "./eyeline";
import { resolveIdentity } from "./episode-identity";
import type { VideoBoardShot } from "./video-board-direction";

type State = NonNullable<VideoBoardShot["stateBefore"]>;
type Actor = State["characters"][number];
type Side = NonNullable<Actor["screenSide"]>;

const missing = (value?: string | null) =>
  !value?.trim() ||
  /^(?:未指定|未确认|待核对?|待确认|未知|不详|待补|不明|unknown|[?？-]+)$/iu.test(
    value.trim()
  );
const opposite: Partial<Record<Side, Side>> = { left: "right", right: "left" };

/** 同一场里每个人站在哪一侧、刚才谁在说话。按镜头顺序传下去，反打时左右不换。 */
export type Staging = { sides: Map<string, Side>; speakers: string[] };
export const newStaging = (): Staging => ({ sides: new Map(), speakers: [] });

/**
 * 补上缺的左右和视线，并把朝向、视线写成完整的短句。
 * 已经写明的不改，没有依据时留空。锁定镜头只用来延续左右。
 */
export function stageShot(
  original: VideoBoardShot,
  scene: Staging,
  locked = false
): VideoBoardShot {
  const plan = original.continuityPlan;
  if (!plan || !original.stateBefore) return original;
  const shot = structuredClone(original);
  const keyOf = (name: string) =>
    resolveIdentity(name, plan.cast)?.id ?? name.trim();
  const before = shot.stateBefore!;
  if (before.resetReason || before.axisChangeReason) scene.sides.clear();

  const said = [
    ...(plan.dialogueLines ?? [])
      .filter((line) => line.delivery !== "narration")
      .map((line) =>
        line.speakerId
          ? (plan.cast.find((c) => c.id === line.speakerId)?.name ??
            line.originalLabel)
          : line.originalLabel
      ),
    ...(!plan.dialogueLines?.length &&
    plan.speaker &&
    shot.cues?.audio?.delivery !== "narration"
      ? [plan.speaker]
      : []),
  ];
  const speaker = said[0];
  const shown = (name: string) =>
    plan.visible.some((n) => samePerson(shot, n, name));
  const last = [...scene.speakers]
    .reverse()
    .find((name) => speaker && !samePerson(shot, name, speaker));
  for (const name of said) scene.speakers.push(name);

  const side = (actor: Actor, people: Actor[], fallback?: Side) => {
    if (actor.screenSide) return actor.screenSide;
    const known = scene.sides.get(keyOf(actor.name)) ?? fallback;
    if (known) return known;
    if (people.length === 1) return;
    const taken = people.flatMap((p) =>
      p === actor ? [] : (p.screenSide ?? scene.sides.get(keyOf(p.name)) ?? [])
    );
    return (
      (people.length === 2 && taken.length ? opposite[taken[0]] : undefined) ??
      (["left", "right", "center"] as const).find((s) => !taken.includes(s))
    );
  };
  const look = (actor: Actor) => {
    if (!speaker) return;
    if (!samePerson(shot, actor.name, speaker)) return speaker;
    const others = plan.visible.filter((n) => !samePerson(shot, n, actor.name));
    // 多人时先看刚才说话的人，单人镜头看画外刚说话的人。
    return last && (!others.length || shown(last)) ? last : others[0];
  };

  for (const state of [shot.stateBefore, shot.stateAfter]) {
    if (!state) continue;
    for (const actor of state.characters) {
      const start =
        state === shot.stateAfter && !actor.movementReason
          ? before.characters.find((a) => samePerson(shot, a.name, actor.name))
          : undefined;
      const place = side(actor, state.characters, start?.screenSide);
      if (place && place !== "out") scene.sides.set(keyOf(actor.name), place);
      if (locked) continue;
      if (place) actor.screenSide = place;
      const aim = missing(actor.gaze)
        ? (actor.gazeTarget ?? start?.gaze ?? look(actor))
        : actor.gaze;
      if (aim) {
        actor.gaze = (lookText(aim) || aim).slice(0, 160);
        if (missing(actor.facing)) actor.facing = aim.slice(0, 150);
      }
      actor.facing = (faceText(actor.facing) || actor.facing)?.slice(0, 160);
    }
  }
  if (locked) return original;
  const { text } = eyeline(shot);
  if (text) {
    if (!shot.blocking?.includes(text))
      shot.blocking = [shot.blocking, text].filter(Boolean).join("\n");
    shot.position = eyelinePosition(shot, speaker);
  }
  return shot;
}
