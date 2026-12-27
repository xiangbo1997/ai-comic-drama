import type {
  TimedDirection,
  TimedDirectionState,
} from "./timed-storyboard-direction";

type Prop = TimedDirectionState["props"][number];
type Actor = TimedDirectionState["characters"][number];
type Axis = TimedDirection["axisSide"];
export type ContinuityNote = {
  kind: "axis" | "actor" | "prop" | "space";
  message: string;
};
export const handLabels = {
  left: "左手",
  right: "右手",
  both: "双手",
  none: "未手持",
  unknown: "待核对",
} as const;

// 以实例为准。旧稿无编号时只对唯一同名项进行比较，出框不代表道具消失。
function counterpart<T extends Pick<Prop, "instanceId" | "name">>(
  item: T,
  previous: T[],
  current: T[]
) {
  if (item.instanceId)
    return previous.find((other) => item.instanceId === other.instanceId);
  const matches = previous.filter((other) => other.name === item.name);
  if (
    matches.length === 1 &&
    !matches[0].instanceId &&
    current.filter((other) => other.name === item.name).length === 1
  )
    return matches[0];
}

function grip(prop: Prop) {
  if (!prop.hand || prop.hand === "unknown") return "";
  return handLabels[prop.hand];
}

export function propPlacement(prop: Prop) {
  return [
    prop.holders?.length && prop.holders.length > 0
      ? prop.holders.map((h) => h.name + handLabels[h.hand]).join("与") +
        (prop.holders.length > 1 ? "共持" : "持有")
      : prop.holder &&
        (prop.hand === "none"
          ? `归${prop.holder}，未手持`
          : `${prop.holder}${grip(prop)}持有`),
    prop.position,
    prop.state,
    prop.orientation,
    prop.isOpen === undefined ? "" : prop.isOpen ? "打开" : "闭合",
    prop.inUse === undefined ? "" : prop.inUse ? "使用中" : "未使用",
    prop.handover === undefined ? "" : prop.handover ? "已交接" : "未交接",
  ]
    .filter(Boolean)
    .join("，");
}

export function actorPlacement(actor: Actor) {
  return [
    actor.position,
    actor.facing,
    actor.gaze,
    actor.gazeTarget && `视线落在${actor.gazeTarget}`,
    actor.pose,
  ]
    .filter(Boolean)
    .join("，");
}

function knownChange(left: unknown, right: unknown) {
  return left !== undefined && right !== undefined && left !== right;
}

export function inspectShotCut(
  previous: { axis?: Axis; stateAfter?: TimedDirectionState },
  current: { axis?: Axis; stateBefore?: TimedDirectionState }
): ContinuityNote[] {
  const notes: ContinuityNote[] = [];
  const { axis: lastSide, stateAfter: last } = previous;
  const { axis: side, stateBefore: now } = current;
  if (
    lastSide &&
    side &&
    lastSide !== "neutral" &&
    side !== "neutral" &&
    lastSide !== side
  )
    notes.push({
      kind: "axis",
      message: `轴线从 ${lastSide} 侧切到 ${side} 侧，请核对过渡机位或过轴动作`,
    });
  if (!last || !now) return notes;
  for (const prop of now.props) {
    const old = counterpart(prop, last.props, now.props);
    if (!old) continue;
    const changedHand = grip(old) && grip(prop) && old.hand !== prop.hand;
    if (
      changedHand ||
      knownChange(old.orientation, prop.orientation) ||
      knownChange(old.isOpen, prop.isOpen) ||
      knownChange(old.inUse, prop.inUse) ||
      knownChange(old.handover, prop.handover) ||
      (old.position !== prop.position && old.holder === prop.holder)
    ) {
      notes.push({
        kind: "prop",
        message: `${prop.name} · 上镜 ${propPlacement(old)} · 本镜 ${propPlacement(prop)}`,
      });
    } else if (
      prop.holder !== old.holder ||
      prop.state !== old.state ||
      prop.position !== old.position
    ) {
      notes.push({
        kind: "prop",
        message: `${prop.name} · 上镜 ${old.holder ?? old.position}（${old.state}） · 本镜 ${prop.holder ?? prop.position}（${prop.state}）`,
      });
    }
  }
  for (const actor of now.characters) {
    const old = counterpart(actor, last.characters, now.characters);
    if (!old) continue;
    const changes = [
      old.position !== actor.position &&
        `站位 ${old.position} → ${actor.position}`,
      old.pose !== actor.pose && `姿态 ${old.pose} → ${actor.pose}`,
      old.facing !== actor.facing && `朝向 ${old.facing} → ${actor.facing}`,
      old.gaze !== actor.gaze && `视线 ${old.gaze} → ${actor.gaze}`,
      knownChange(old.gazeTarget, actor.gazeTarget) &&
        `视线目标 ${old.gazeTarget} → ${actor.gazeTarget}`,
    ].filter(Boolean);
    if (changes.length)
      notes.push({
        kind: "actor",
        message: `${actor.name} · ${changes.join("，")}`,
      });
  }
  for (const key of ["background", "light"] as const) {
    if (last[key] !== now[key])
      notes.push({
        kind: "space",
        message: `${key === "background" ? "背景" : "光线"} · 上镜 ${last[key]} · 本镜 ${now[key]}`,
      });
  }
  return notes;
}

// 这里检查计划内动作，不把推测写成实拍错误。
export function inspectShotState(
  before?: TimedDirectionState,
  after?: TimedDirectionState
): ContinuityNote[] {
  const notes: ContinuityNote[] = [];
  for (const [boundary, state] of [
    ["入镜", before],
    ["镜末", after],
  ] as const) {
    if (!state) continue;
    const hands = new Map<string, string>();
    const instances = new Set<string>();
    for (const prop of state.props) {
      const key = prop.instanceId
        ? "id:" + prop.instanceId
        : "name:" + prop.name;
      if (instances.has(key))
        notes.push({
          kind: "prop",
          message: `${boundary}的${prop.name}重复，请为不同实物设置不同实例编号。`,
        });
      instances.add(key);
      const hand = prop.hand;
      if (!hand || hand === "unknown" || hand === "none") continue;
      if (!prop.holder) {
        notes.push({
          kind: "prop",
          message: `${boundary}的${prop.name}指定了${grip(prop)}，请补持有人或改为未手持。`,
        });
        continue;
      }
      const sides: ("left" | "right")[] =
        hand === "both" ? ["left", "right"] : [hand];
      for (const side of sides) {
        const slot = JSON.stringify([prop.holder, side]);
        const occupied = hands.get(slot);
        if (occupied)
          notes.push({
            kind: "prop",
            message: `${boundary}时${prop.holder}${handLabels[side]}同时持有${occupied}和${prop.name}，请确认能否同握或先放下一件。`,
          });
        hands.set(slot, prop.name);
      }
    }
  }
  if (before && after) {
    for (const prop of after.props) {
      const old = counterpart(prop, before.props, after.props);
      if (
        old?.holder &&
        prop.holder &&
        old.holder !== prop.holder &&
        !prop.handover
      )
        notes.push({
          kind: "prop",
          message: `${prop.name}从${old.holder}转给${prop.holder}，请核对交接动作并标记镜末已交接。`,
        });
    }
  }
  return notes;
}
