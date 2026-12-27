import { resolveIdentity } from "./episode-identity";
import { timedSpeechDelivery } from "./timed-storyboard";
import type { TimedDirectionState } from "./timed-storyboard-direction";
import type { VideoBoardShot } from "./video-board-direction";
import { handLabels } from "./shot-continuity";
import { inspectDialogueLines } from "./dialogue-contract";

export type ContinuityStatus = "PASS" | "PENDING" | "FAIL";
export type PlanIssue = {
  status: Exclude<ContinuityStatus, "PASS">;
  field: string;
  message: string;
  previousShotId?: string;
  reviewOnly?: "hand" | "axis";
};
export type ReportIssue = (
  status: PlanIssue["status"],
  field: string,
  message: string,
  previousShotId?: string,
  reviewOnly?: PlanIssue["reviewOnly"]
) => void;
type Actor = TimedDirectionState["characters"][number];
type Prop = TimedDirectionState["props"][number];
type RecordAt<T> = { value: T; shotId: string };
export type ContinuityMemory = {
  actors: Map<string, RecordAt<Actor>>;
  props: Map<string, RecordAt<Prop>>;
};
export const newContinuityMemory = (): ContinuityMemory => ({
  actors: new Map(),
  props: new Map(),
});
const known = (v: unknown) =>
  typeof v === "string"
    ? !!v.trim() &&
      !/^(?:未指定|未确认|待核对|待确认|未知|不详|待补|不明|unknown|[?？-]+)$/iu.test(
        v.trim()
      )
    : v != null;
const differs = (a: unknown, b: unknown) => known(a) && known(b) && a !== b;
const referenceSet = (value: unknown) =>
  Array.isArray(value) && value.length
    ? [...value].map(String).sort().join("|")
    : undefined;

// 只接受唯一的“持有人名的物品名”简称，不能按子串把手机、手机壳或两部手机混用。
function listedProp(
  props: Prop[],
  label: string,
  cast: NonNullable<VideoBoardShot["continuityPlan"]>["cast"]
) {
  const matches = props.filter((p) => {
    if (p.name === label) return true;
    const owner = p.name.split("的")[0];
    return (
      !!label &&
      p.name === owner + "的" + label &&
      !!resolveIdentity(owner, cast)
    );
  });
  return matches.length === 1;
}

export function inspectCast(
  shot: VideoBoardShot,
  issue: ReportIssue,
  durationMs = Math.round((shot.seconds ?? 0) * 1000)
) {
  const plan = shot.continuityPlan;
  if (!plan) {
    issue(
      "PENDING",
      "continuityPlan",
      "缺少导演人物和道具清单，请从分镜核对后重新导入。"
    );
    return;
  }
  const {
    cast,
    visible,
    speaker,
    dialogue,
    speakerId,
    dialogueLines,
    characterReferences,
  } = plan;
  const people = new Set<string>();
  for (const name of visible) {
    const actor = resolveIdentity(name, cast);
    if (!actor) issue("PENDING", "visible", name + " 的人物档案缺失或不唯一。");
    else if (people.has(actor.id))
      issue("FAIL", "visible", name + " 在同一镜头重复出镜，请核对称谓。");
    else people.add(actor.id);
  }
  if (characterReferences?.length) {
    const referenceActors = new Set<string>();
    for (const entry of characterReferences) {
      if (referenceActors.has(entry.characterId))
        issue(
          "FAIL",
          "characterReferences",
          `${entry.characterId} 的身份参考重复登记。`
        );
      referenceActors.add(entry.characterId);
      if (!entry.identityReferenceIds?.length)
        issue(
          "PENDING",
          "identityReferenceIds",
          `${entry.characterId} 缺少人物身份参考。`
        );
      if (!entry.costumeReferenceIds?.length)
        issue(
          "PENDING",
          "costumeReferenceIds",
          `${entry.characterId} 缺少同场服装参考。`
        );
      if (!entry.costumeId || !entry.appearanceState)
        issue(
          "PENDING",
          "appearanceState",
          `${entry.characterId} 缺少固定服装版本或外观状态。`
        );
      if (!cast.some((actor) => actor.id === entry.characterId))
        issue(
          "FAIL",
          "characterReferences",
          `${entry.characterId} 不在本镜人物档案中。`
        );
    }
    for (const actor of visible) {
      const person = resolveIdentity(actor, cast);
      if (person && !referenceActors.has(person.id))
        issue(
          "PENDING",
          "characterReferences",
          `${person.name} 缺少身份与同场服装的分离参考。`
        );
    }
  }
  if (dialogueLines?.length) {
    const lineIssues = inspectDialogueLines(dialogueLines, {
      durationMs,
      cast,
      visible,
    });
    for (const item of lineIssues) issue(item.status, item.field, item.message);
    const cueDelivery = shot.cues?.audio?.delivery;
    const lineDeliveries = new Set(dialogueLines.map((line) => line.delivery));
    if (cueDelivery && lineDeliveries.size === 1) {
      const [lineDelivery] = lineDeliveries;
      if (lineDelivery !== cueDelivery)
        issue(
          "FAIL",
          "delivery",
          `逐句对白标为${lineDelivery}，镜头声源却标为${cueDelivery}。`
        );
    } else if (cueDelivery && lineDeliveries.size > 1) {
      issue(
        "PENDING",
        "delivery",
        "多人对白包含不同声源类型，不能用单一镜头声源字段代替逐句记录。"
      );
    }
    // 逐句结构是多人对白的权威来源，不能再将整镜降级成单一 speaker 或静默。
    return;
  }
  const delivery = shot.cues?.audio?.delivery;
  if (!dialogue) {
    if (speakerId || speaker || (delivery && delivery !== "silent"))
      issue("PENDING", "dialogue", "缺少与声源对应的原句，请核对原稿。");
    return;
  }
  const person = resolveIdentity(speaker ?? "", cast);
  if (!person)
    issue(
      "PENDING",
      "speaker",
      "说话人「" + (speaker || "未署名") + "」没有唯一人物档案。"
    );
  else if (speakerId && speakerId !== person.id)
    issue(
      "FAIL",
      "speakerId",
      "原署名「" + speaker + "」对应" + person.name + "，与说话人编号不符。"
    );
  else if (!speakerId)
    issue("PENDING", "speakerId", "请绑定" + person.name + "的说话人编号。");
  const expected = timedSpeechDelivery(speaker, dialogue, visible, cast);
  if (!delivery) issue("PENDING", "delivery", "请明确画内、画外或旁白。");
  else if (
    (person || expected === "narration") &&
    expected !== delivery &&
    (people.size === visible.length || expected === "narration")
  ) {
    const labels = {
      onscreen: "画内对白",
      offscreen: "画外声",
      narration: "旁白",
      silent: "无对白",
    };
    issue(
      "FAIL",
      "delivery",
      (person?.name ?? speaker) +
        " 应为" +
        labels[expected] +
        "，原声源为" +
        labels[delivery] +
        "，请核对出镜和署名。"
    );
  }
}

function grips(prop: Prop) {
  if (prop.holders) return prop.holders;
  if (
    !prop.holder ||
    prop.hand === "none" ||
    prop.hand === "unknown" ||
    !prop.hand
  )
    return [];
  return [{ name: prop.holder, hand: prop.hand }];
}
function gripText(prop: Prop) {
  if (prop.holders?.length === 0 || (!prop.holders && prop.hand === "none"))
    return "放置";
  return grips(prop)
    .map((h) => h.name + handLabels[h.hand])
    .sort()
    .join("、");
}

// 同义称谓只在检查副本中归一。镜内不见某人或物时，保留其最后一次已知位置。
function boundaryState(
  shot: VideoBoardShot,
  key: "stateBefore" | "stateAfter"
): TimedDirectionState | undefined {
  const value = shot[key];
  const offscreen =
    shot.continuityPlan?.[
      key === "stateBefore" ? "offscreenBefore" : "offscreenAfter"
    ];
  if (!value || !offscreen) return value;
  return {
    ...value,
    characters: [...value.characters, ...offscreen.characters],
    props: [...value.props, ...offscreen.props],
  };
}
function handText(value: unknown) {
  return typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.join("、")
      : "";
}
function isEmptyHand(value: unknown) {
  return /空手|未持|无物|没有/iu.test(handText(value));
}
function checkHands(
  state: TimedDirectionState,
  props: Prop[],
  missing: (message: string, note?: "hand") => void,
  fail: (message: string) => void
) {
  const strict = state.continuityVersion === 2;
  const occupied = new Map<string, Set<string>>();
  for (const prop of props) {
    for (const grip of grips(prop)) {
      const key = grip.name;
      const set = occupied.get(key) ?? new Set<string>();
      for (const hand of grip.hand === "both" ? ["left", "right"] : [grip.hand])
        set.add(hand);
      occupied.set(key, set);
    }
  }
  for (const actor of state.characters) {
    if (strict && (!known(actor.leftHand) || !known(actor.rightHand)))
      missing(actor.name + " 缺少左手或右手状态", "hand");
    for (const [side, value] of [
      ["left", actor.leftHand],
      ["right", actor.rightHand],
    ] as const) {
      if (value === undefined) continue;
      if (
        (isEmptyHand(value) || (Array.isArray(value) && !value.length)) &&
        occupied.get(actor.name)?.has(side)
      )
        fail(
          actor.name +
            " 的" +
            (side === "left" ? "左手" : "右手") +
            "标为未持物，但该手仍登记了道具"
        );
      if (Array.isArray(value)) {
        for (const instance of value)
          if (!props.some((prop) => prop.instanceId === instance))
            missing(
              actor.name +
                " 的" +
                (side === "left" ? "左手" : "右手") +
                "缺少对应实物状态"
            );
      }
    }
  }
}
// 同义称谓只在检查副本中归一。镜内不见某人或物时，保留其最后一次已知位置。
export function readBoundary(
  shot: VideoBoardShot,
  key: "stateBefore" | "stateAfter",
  issue: ReportIssue
) {
  const state = boundaryState(shot, key),
    plan = shot.continuityPlan;
  const side = key === "stateBefore" ? "入镜" : "镜末";
  const missing = (message: string, note?: "hand") =>
    issue("PENDING", key, side + " · " + message, undefined, note);
  const fail = (message: string) => issue("FAIL", key, side + " · " + message);
  if (!state) {
    missing("缺少导演预期状态，请补充人物、位置和持物情况。");
    return;
  }
  for (const [value, label] of [
    [state.locationId, "地点编号"],
    [state.continuityGroupId, "连续组"],
    [state.light, "光线"],
    [state.background, "背景"],
  ] as const)
    if (!known(value)) missing("缺少" + label);
  if (
    differs(plan?.locationId, state.locationId) ||
    differs(plan?.continuityGroupId, state.continuityGroupId)
  )
    fail("地点或连续组与导演原镜不一致。");
  const cast = plan?.cast ?? [];
  const who = (name: string) => {
    const entry = resolveIdentity(name, cast);
    if (!entry) missing(name + " 的身份不唯一或未绑定");
    return entry;
  };
  const seen = new Set<string>();
  const characters = state.characters.map((a) => {
    const entry = who(a.name);
    const id = entry?.id ?? a.characterId;
    if (entry && differs(a.characterId, entry.id))
      fail(a.name + " 的姓名与人物编号不一致。");
    if (a.instanceId && a.characterId && a.instanceId !== a.characterId)
      fail(a.name + " 的角色实例与人物编号不一致。");
    if (!known(a.characterId)) missing(a.name + " 缺少人物编号");
    if (id && seen.has(id)) fail(a.name + " 的人物编号重复。");
    if (id) seen.add(id);
    const missingActorFields = [
      !known(a.anchorId) && "空间锚点",
      !known(a.position) && "站位",
      !known(a.screenSide) && "画面方位",
      !known(a.pose) && "姿态",
      !known(a.facing) && "朝向",
      !known(a.gaze) && "视线",
    ].filter((field): field is string => Boolean(field));
    if (missingActorFields.length)
      missing(a.name + " 需补" + missingActorFields.join("、"));
    if (a.identityReferenceIds || a.costumeReferenceIds) {
      if (!a.identityReferenceIds?.length)
        missing(a.name + " 缺少人物身份参考");
      if (!a.costumeReferenceIds?.length) missing(a.name + " 缺少同场服装参考");
      if (!known(a.costumeId) || !known(a.appearanceState))
        missing(a.name + " 缺少固定服装版本或外观状态");
    }
    return {
      ...a,
      name: entry?.name ?? a.name,
      characterId: id,
      ...(a.gazeTarget && {
        gazeTarget: resolveIdentity(a.gazeTarget, cast)?.name ?? a.gazeTarget,
      }),
    };
  });
  for (const label of plan?.visible ?? []) {
    const character = resolveIdentity(label, cast);
    if (character && !seen.has(character.id)) missing(label + " 缺少人物状态");
  }
  const instances = new Set<string>(),
    hands = new Map<string, string>();
  const props = state.props.map((p) => {
    if (!known(p.instanceId)) missing(p.name + " 缺少实物编号");
    else if (instances.has(p.instanceId!)) fail(p.name + " 的实物编号重复。");
    else instances.add(p.instanceId!);
    if (!known(p.position) || !known(p.state))
      missing(p.name + " 需补位置和状态");
    if (
      p.holders &&
      (p.holder || (p.hand && p.hand !== "unknown" && p.hand !== "none"))
    )
      fail(p.name + " 同时使用单人和多人持有记录。");
    if (!p.holders) {
      if (!p.hand || p.hand === "unknown")
        missing(p.name + " 请指明持物手或明确未手持", "hand");
      else if (p.hand !== "none" && !p.holder) missing(p.name + " 缺少持有人");
    }
    const owners = new Set<string>();
    const holders = grips(p).map((h) => {
      const name = who(h.name)?.name ?? h.name;
      if (owners.has(name)) fail(p.name + " 的持有人" + name + "重复。");
      owners.add(name);
      for (const hand of h.hand === "both"
        ? (["left", "right"] as const)
        : [h.hand]) {
        const slot = name + ":" + hand;
        if (hands.has(slot))
          missing(
            name +
              handLabels[hand] +
              "同时持有" +
              hands.get(slot) +
              "和" +
              p.name +
              "，请核实能否同握",
            "hand"
          );
        hands.set(slot, p.name);
      }
      return { ...h, name };
    });
    return { ...p, holders: p.holders || holders.length ? holders : undefined };
  });
  checkHands(
    state,
    props,
    (message) => missing(message),
    (message) => fail(message)
  );
  for (const label of plan?.props ?? [])
    if (!listedProp(props, label, cast)) missing(label + " 缺少实物状态");
  return { ...state, characters, props };
}

export function remember(
  memory: ContinuityMemory,
  state: TimedDirectionState | undefined,
  shotId: string
) {
  for (const value of state?.characters ?? [])
    if (value.characterId)
      memory.actors.set(value.characterId, { value, shotId });
  for (const value of state?.props ?? [])
    if (value.instanceId) memory.props.set(value.instanceId, { value, shotId });
}

// 跨镜的状态变化必须有切点依据。镜内可以表演，但无动作的转移、换位不得悄悄落成事实。
export function compareBoundary(
  memory: ContinuityMemory,
  now: TimedDirectionState,
  issue: ReportIssue,
  mode: "cut" | "axis" | "action" | "still",
  action?: string
) {
  const inside = mode === "action" || mode === "still";
  function compare(
    from: string,
    kind: string,
    name: string,
    label: string,
    a: unknown,
    b: unknown
  ) {
    if (!differs(a, b)) return;
    issue(
      "FAIL",
      kind,
      name +
        " 的" +
        label +
        "从「" +
        a +
        "」变成「" +
        b +
        "」，请核对" +
        (inside ? "本镜动作" : "前镜末与入镜状态") +
        "。",
      from
    );
  }
  for (const a of now.characters) {
    const last = a.characterId && memory.actors.get(a.characterId);
    if (!last) continue;
    const old = last.value;
    const check = (label: string, x: unknown, y: unknown) =>
      compare(last.shotId, "characters", a.name, label, x, y);
    check("身份", old.name, a.name);
    check("服装", old.costumeId, a.costumeId);
    check(
      "身份参考",
      referenceSet(old.identityReferenceIds),
      referenceSet(a.identityReferenceIds)
    );
    check(
      "服装参考",
      referenceSet(old.costumeReferenceIds),
      referenceSet(a.costumeReferenceIds)
    );
    if (mode === "action") {
      if (
        (differs(old.anchorId, a.anchorId) ||
          differs(old.position, a.position)) &&
        !known(a.movementReason)
      ) {
        issue(
          "PENDING",
          "characters",
          a.name + " 的实地位置变化，请在镜末注明走位依据。"
        );
      }
      continue;
    }
    check("空间锚点", old.anchorId, a.anchorId);
    check("站位", old.position, a.position);
    if (inside) continue;
    check("姿态", old.pose, a.pose);
    check("朝向", old.facing, a.facing);
    check("视线目标", old.gazeTarget, a.gazeTarget);
    if (mode !== "axis" && !(known(old.gazeTarget) && known(a.gazeTarget))) {
      check("视线", old.gaze, a.gaze);
      if (
        old.screenSide !== "out" &&
        a.screenSide !== "out" &&
        !(old.screenSide === "center" || a.screenSide === "center")
      )
        check("画面方位", old.screenSide, a.screenSide);
    }
  }
  for (const p of now.props) {
    const last = p.instanceId && memory.props.get(p.instanceId);
    if (!last) continue;
    const old = last.value;
    const check = (label: string, x: unknown, y: unknown) =>
      compare(last.shotId, "props", p.name, label, x, y);
    check("实物身份", old.name, p.name);
    if (mode === "action") {
      const changesHands = differs(gripText(old), gripText(p));
      const changesPlace = differs(old.position, p.position);
      // 有别的表演任务不代表本件道具已经交接。缺动作关联时要求导演给出依据。
      if (
        (changesHands || changesPlace) &&
        !known(p.movementReason) &&
        !p.handover &&
        !action?.includes(p.name)
      )
        issue(
          "PENDING",
          "props",
          p.name + " 的持有或位置变化没有关联动作，请核对交接或补镜末移动依据。"
        );
      continue;
    }
    check("持有人和手别", gripText(old), gripText(p));
    check("位置", old.position, p.position);
    check("开合", old.isOpen, p.isOpen);
    check("使用状态", old.inUse, p.inUse);
    check("朝向", old.orientation, p.orientation);
    check("状态", old.state, p.state);
  }
}
