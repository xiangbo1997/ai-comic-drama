import { z } from "zod";
import type { TimedScene, TimedShot } from "./timed-storyboard";

const text = z.string().trim().min(1).max(600);
const characterPatch = z
  .object({
    name: text.max(100),
    anchorId: text.max(160).optional(),
    screenSide: z.enum(["left", "center", "right", "out"]).optional(),
    position: text.max(160).optional(),
    facing: text.max(200).optional(),
    gaze: text.max(200).optional(),
    gazeTarget: text.max(100).optional(),
    pose: text.max(200).optional(),
    leftHand: z
      .union([text.max(300), z.array(text.max(160)).max(50)])
      .optional(),
    rightHand: z
      .union([text.max(300), z.array(text.max(160)).max(50)])
      .optional(),
  })
  .strict();
const propPatch = z
  .object({
    name: text.max(100),
    holder: text.max(100).nullable().optional(),
    hand: z.enum(["left", "right", "both", "none", "unknown"]).optional(),
    position: text.max(160).optional(),
    state: text.max(200).optional(),
    handover: z.boolean().optional(),
  })
  .strict();
const statePatch = z
  .object({
    characters: z.array(characterPatch).max(50).optional(),
    props: z.array(propPatch).max(50).optional(),
  })
  .strict();

export const directorRepairEditSchema = z
  .object({
    id: text.max(160),
    lens: text.max(120).optional(),
    shotSize: text.max(120).optional(),
    composition: text.max(400).optional(),
    cameraPosition: text.max(400).optional(),
    stateBefore: statePatch.optional(),
    stateAfter: statePatch.optional(),
  })
  .strict();

export const directorRepairEditsSchema = z
  .array(directorRepairEditSchema)
  .min(1)
  .max(100);

export type DirectorRepairEdit = z.infer<typeof directorRepairEditSchema> & {
  stateBefore?: z.infer<typeof statePatch>;
  stateAfter?: z.infer<typeof statePatch>;
};

type RepairSceneContext = Pick<TimedScene, "id" | "anchor" | "axis">;

function isUnknown(value: unknown) {
  return unknownValue(value);
}

function sideFromFraming(value: string | undefined) {
  if (/左/u.test(value ?? "")) return "left" as const;
  if (/右/u.test(value ?? "")) return "right" as const;
  return "center" as const;
}

function lensFor(shot: TimedShot) {
  if (shot.direction?.lens && !isUnknown(shot.direction.lens))
    return shot.direction.lens;
  if (/大特写|特写/u.test(shot.shotSize)) return "85mm";
  if (/远景|全景/u.test(shot.shotSize)) return "35mm";
  return "50mm";
}

function visibleNames(shot: TimedShot) {
  return shot.direction?.characters?.map(({ name }) => name) ?? [];
}

function gazeFor(shot: TimedShot, name: string, names: string[]) {
  const speaker = shot.speaker?.trim();
  const other = names.find((item) => item !== name);
  if (speaker === name) return other ?? "画外前方";
  if (speaker && names.includes(speaker)) return speaker;
  return shot.direction?.focus?.trim() || other || "画外前方";
}

function handFor(
  shot: TimedShot,
  prop: NonNullable<TimedShot["stateBefore"]>["props"][number]
) {
  const text = [shot.action, shot.visual, shot.direction?.performance]
    .filter(Boolean)
    .join(" ");
  // 持有人、手别、道具要在同一动作短句中。不能用默认手别掩盖交接缺失。
  const holder = prop.holder;
  if (!holder || prop.holders) return undefined;
  const matches = text
    .split(/[，。；、,;.！!？?]/u)
    .filter((part) => part.includes(holder) && part.includes(prop.name));
  const left = matches.some((part) => part.includes("左手"));
  const right = matches.some((part) => part.includes("右手"));
  if (left === right) return undefined;
  return left ? ("left" as const) : ("right" as const);
}

function repairState(
  shot: TimedShot,
  state: TimedShot["stateBefore"],
  scene: RepairSceneContext
) {
  if (!state) return undefined;
  const names = visibleNames(shot);
  const framing = new Map(
    (shot.direction?.characters ?? []).map((item) => [item.name, item.framing])
  );
  return {
    characters: state.characters.map((actor) => ({
      name: actor.name,
      ...((!actor.anchorId || isUnknown(actor.anchorId)) && {
        anchorId: state.locationId ?? `scene-${scene.id}`,
      }),
      ...((!actor.screenSide || isUnknown(actor.screenSide)) && {
        screenSide: sideFromFraming(framing.get(actor.name)),
      }),
      ...((!actor.position || isUnknown(actor.position)) && {
        position: framing.get(actor.name) || scene.anchor.slice(0, 150),
      }),
      ...((!actor.facing || isUnknown(actor.facing)) && {
        facing: gazeFor(shot, actor.name, names),
      }),
      ...((!actor.gaze || isUnknown(actor.gaze)) && {
        gaze: gazeFor(shot, actor.name, names),
      }),
    })),
    props: state.props.map((prop) => ({
      name: prop.name,
      ...((!prop.hand || prop.hand === "unknown") && {
        hand: handFor(shot, prop),
      }),
    })),
  };
}

/**
 * 当模型返回的 JSON 被网关截断或夹带额外字段时，按当前导演稿生成最小安全补丁。
 * 只填写预检明确缺失的字段，不改镜号、台词、动作、时码或资产引用。
 */
export function fallbackDirectorRepairEdits(
  shots: readonly TimedShot[],
  scene: RepairSceneContext
): DirectorRepairEdit[] {
  return shots.map((shot) => ({
    id: shot.id,
    lens: lensFor(shot),
    shotSize: shot.shotSize || "中景",
    composition:
      shot.direction?.composition ||
      (shot.direction?.characters ?? [])
        .map(({ name, framing }) => `${name}${framing}`)
        .join("，") ||
      scene.anchor.slice(0, 300),
    cameraPosition:
      shot.direction?.cameraPosition ||
      shot.camera ||
      scene.anchor.slice(0, 300),
    stateBefore: repairState(shot, shot.stateBefore, scene),
    stateAfter: repairState(shot, shot.stateAfter, scene),
  }));
}

function unknownValue(value: unknown) {
  return (
    typeof value !== "string" ||
    !value.trim() ||
    /^(?:未指定|未确认|待核对|待确认|未知|不详|待补|不明|unknown|[?？-]+)$/iu.test(
      value.trim()
    )
  );
}

function stateIssues(
  boundary: string,
  state: TimedShot["stateBefore"],
  issues: string[]
) {
  if (!state) {
    issues.push(`${boundary}缺少导演状态`);
    return;
  }
  for (const actor of state.characters) {
    if (unknownValue(actor.anchorId))
      issues.push(`${boundary} ${actor.name} 需补空间锚点`);
    if (unknownValue(actor.position))
      issues.push(`${boundary} ${actor.name} 需补站位`);
    if (unknownValue(actor.screenSide))
      issues.push(`${boundary} ${actor.name} 需补画面方位`);
    if (unknownValue(actor.pose))
      issues.push(`${boundary} ${actor.name} 需补姿态`);
    if (unknownValue(actor.facing))
      issues.push(`${boundary} ${actor.name} 需补朝向`);
    if (unknownValue(actor.gaze))
      issues.push(`${boundary} ${actor.name} 需补视线`);
  }
  for (const prop of state.props) {
    if (unknownValue(prop.instanceId))
      issues.push(`${boundary} ${prop.name} 需补实物编号`);
    if (unknownValue(prop.position))
      issues.push(`${boundary} ${prop.name} 需补位置`);
    if (unknownValue(prop.state))
      issues.push(`${boundary} ${prop.name} 需补状态`);
    if (!prop.holders && (!prop.hand || prop.hand === "unknown"))
      issues.push(`${boundary} ${prop.name} 请指明持物手或明确未手持`);
  }
}

export function directorRepairIssues(shot: TimedShot) {
  const issues: string[] = [];
  if (!shot.direction) return [`${shot.id} 缺少导演方向`];
  if (unknownValue(shot.direction.lens)) issues.push("缺少焦段");
  if (unknownValue(shot.shotSize)) issues.push("缺少景别");
  if (unknownValue(shot.direction.composition)) issues.push("缺少构图");
  if (unknownValue(shot.direction.cameraPosition)) issues.push("缺少机位");
  stateIssues("入镜", shot.stateBefore, issues);
  stateIssues("镜末", shot.stateAfter, issues);
  return issues;
}

function applyStatePatch(
  state: NonNullable<TimedShot["stateBefore"]> | undefined,
  patch: NonNullable<DirectorRepairEdit["stateBefore"]> | undefined
) {
  if (!patch) return state;
  if (!state) throw Error("待修复镜头缺少导演状态，不能自动补写整段状态。");
  const characterNames = new Set(state.characters.map((actor) => actor.name));
  const propNames = new Set(state.props.map((prop) => prop.name));
  for (const actor of patch.characters ?? [])
    if (!characterNames.has(actor.name))
      throw Error(`找不到待修复人物 ${actor.name}`);
  for (const prop of patch.props ?? [])
    if (!propNames.has(prop.name)) throw Error(`找不到待修复道具 ${prop.name}`);
  return {
    ...state,
    characters: state.characters.map((actor) => {
      const patchActor = patch.characters?.find(
        (item) => item.name === actor.name
      );
      return patchActor ? { ...actor, ...patchActor } : actor;
    }),
    props: state.props.map((prop) => {
      const patchProp = patch.props?.find((item) => item.name === prop.name);
      return patchProp ? { ...prop, ...patchProp } : prop;
    }),
  };
}

export function applyDirectorRepair(
  scenes: readonly TimedScene[],
  rawEdits: readonly DirectorRepairEdit[]
) {
  const edits = directorRepairEditsSchema.parse(rawEdits);
  const next = structuredClone(scenes) as TimedScene[];
  const shots = next.flatMap((scene) =>
    scene.segments.flatMap((segment) => segment.shots)
  );
  const byId = new Map(shots.map((shot) => [shot.id, shot]));
  const seen = new Set<string>();
  for (const edit of edits) {
    if (seen.has(edit.id)) throw Error(`重复修复镜头 ${edit.id}`);
    seen.add(edit.id);
    const shot = byId.get(edit.id);
    if (!shot) throw Error(`找不到待修复镜头 ${edit.id}`);
    if (shot.locked) throw Error(`${edit.id} 已锁定，不能自动修复`);
    if (!shot.direction) throw Error(`${edit.id} 缺少导演方向，不能自动修复`);
    const before = JSON.stringify(shot);
    shot.direction = {
      ...shot.direction,
      ...(edit.lens && { lens: edit.lens }),
      ...(edit.composition && { composition: edit.composition }),
      ...(edit.cameraPosition && { cameraPosition: edit.cameraPosition }),
    };
    if (edit.shotSize) shot.shotSize = edit.shotSize;
    shot.stateBefore = applyStatePatch(shot.stateBefore, edit.stateBefore);
    shot.stateAfter = applyStatePatch(shot.stateAfter, edit.stateAfter);
    if (JSON.stringify(shot) === before)
      throw Error(`${edit.id} 没有可应用的导演修复字段`);
  }
  return next;
}
