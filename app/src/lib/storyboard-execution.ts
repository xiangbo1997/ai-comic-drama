import { locationIdentity } from "./assets/subject-evidence";
import {
  compareBoundary,
  newContinuityMemory,
  remember,
} from "./director-continuity";
import { resolveIdentity, type EpisodeIdentity } from "./episode-identity";
import {
  timedSpeechDelivery,
  type TimedShot,
  type TimedScene,
} from "./timed-storyboard";

export type ExecutionReference = {
  assetId: string;
  name: string;
  kind: string;
  mediaId?: string;
  look?: string;
};
export type RevisionContext = {
  cast: EpisodeIdentity[];
  references: ExecutionReference[];
};
type State = TimedShot["stateAfter"];
const soundLabels = {
  onscreen: "画内对白，仅说话人对口型",
  offscreen: "画外声，画内人物闭口",
  narration: "旁白，画内人物闭口",
  silent: "无人说话，全部闭口",
};
const sides = { left: "左", right: "右", center: "中", out: "画外" };
function stateText(state: State, visible: string[]) {
  if (!state) return "";
  return [
    ...state.characters
      .filter((c) => visible.includes(c.name))
      .map((c) =>
        [
          c.name,
          c.screenSide && sides[c.screenSide],
          c.position,
          c.pose,
          c.gaze !== "待确认" && "看向" + c.gaze,
        ]
          .filter(Boolean)
          .join(" ")
      ),
    ...state.props.map((p) =>
      [
        p.name,
        p.holders?.map((h) => h.name).join("与") || p.holder,
        p.hand === "left" ? "左手" : p.hand === "right" ? "右手" : "",
        p.position,
        p.state,
      ]
        .filter(Boolean)
        .join(" ")
    ),
  ].join("，");
}
function risk(shot: TimedShot) {
  const d = shot.direction;
  const reasons = [];
  if (!d || !shot.stateBefore || !shot.stateAfter) reasons.push("连戏依据待补");
  if ((d?.characters.length ?? 0) >= 3 || (shot.dialogueLines?.length ?? 0) > 1)
    reasons.push("多人表演或多轮对白");
  if (d?.beat === "outburst" || /特写/u.test(shot.shotSize))
    reasons.push("特写或情绪爆发需独立控制");
  if (
    shot.stateAfter?.props.some((p) => {
      const before = shot.stateBefore?.props.find((b) => b.name === p.name);
      return (
        p.handover ||
        p.holders?.length ||
        !before ||
        before.holder !== p.holder ||
        before.hand !== p.hand ||
        before.state !== p.state
      );
    }) ||
    /交给|递给|接过|松开|推回|握住|夺走|揣进/u.test(
      d?.performance ?? shot.action ?? ""
    )
  )
    reasons.push("道具或手部状态变化");
  if (
    d?.motion === "大" ||
    (d?.performance ?? shot.action ?? "")
      .split(/[，。；、,.;]/u)
      .filter(Boolean).length >= 4
  )
    reasons.push("多步动作或大幅运镜");
  return reasons;
}
function pickRef(name: string, kind: string, ctx: RevisionContext) {
  const key = kind === "location" ? locationIdentity(name).name : name;
  const matches = ctx.references.filter(
    (r) =>
      r.kind === kind &&
      (kind === "location" ? locationIdentity(r.name).name : r.name) === key
  );
  return matches.length === 1 ? matches[0] : undefined;
}
function compileShot(scene: TimedScene, shot: TimedShot, ctx: RevisionContext) {
  const d = shot.direction;
  const actor = (name: string) => resolveIdentity(name, ctx.cast);
  const visible = [
    ...new Set((d?.characters ?? []).map((c) => actor(c.name)?.name ?? c.name)),
  ];
  const notes: string[] = [];
  const refs: ExecutionReference[] = [];
  function add(name: string, kind: string) {
    const ref = pickRef(name, kind, ctx);
    if (ref && !refs.includes(ref)) refs.push(ref);
    if (!ref?.mediaId) notes.push(name + "未绑定可用主图");
    return [name, ref?.mediaId ? "@" + ref.mediaId : "主图待核", ref?.look]
      .filter(Boolean)
      .join(" ");
  }
  const location = add(scene.location, "location");
  const characters = visible.map((name) => add(name, "character"));
  const props = (d?.props ?? []).map((name) => add(name, "prop"));
  const speaker = shot.speaker && actor(shot.speaker);
  const delivery =
    d?.audio?.delivery ??
    timedSpeechDelivery(shot.speaker, shot.dialogue, visible, ctx.cast);
  const lines = shot.dialogueLines?.length
    ? shot.dialogueLines.map((line) => ({
        ...line,
        speakerId: actor(line.originalLabel)?.id,
      }))
    : shot.dialogue
      ? [
          {
            originalLabel: shot.speaker ?? "未署名",
            speakerId: speaker ? speaker.id : undefined,
            text: shot.dialogue,
            delivery,
            startMs: d?.audio?.speechStartMs,
            endMs: d?.audio?.speechEndMs,
          },
        ]
      : [];
  const speech =
    lines
      .map((line) => {
        const name = actor(line.originalLabel)?.name ?? line.originalLabel;
        if (!line.speakerId && line.delivery !== "narration")
          notes.push(name + "身份待核");
        if (line.delivery === "onscreen" && !visible.includes(name))
          notes.push(name + "画内发声与出镜名单不符");
        const window =
          line.startMs != null && line.endMs != null
            ? `镜内 ${line.startMs}–${line.endMs} ms`
            : "";
        return [
          window,
          name,
          soundLabels[line.delivery],
          "「" + line.text + "」",
        ]
          .filter(Boolean)
          .join(" ");
      })
      .join("。") || soundLabels.silent;
  const durationMs = shot.endMs - shot.startMs;
  if (!d?.lens) notes.push("焦距待补");
  if (!shot.stateBefore || !shot.stateAfter) notes.push("结构化首尾状态待核");
  if (durationMs > 10000) notes.push("超过 10 秒，需核对通道并确认拆镜");
  if (refs.length > 10) notes.push("参考数量超出 10 项，需筛选");
  const action = d?.performance || shot.action || shot.visual;
  const layers = [
    [location, shot.lighting].filter(Boolean).join("，"),
    [...characters, ...props].join("，") || "无已核实出镜对象",
    [
      shot.shotSize,
      d?.lens || "焦距待补",
      d?.cameraPosition,
      shot.camera,
      d?.composition || d?.characters.map((c) => c.name + c.framing).join("，"),
    ]
      .filter(Boolean)
      .join("，"),
    [
      stateText(shot.stateBefore, visible),
      action,
      speech,
      lines.length && "其余人物闭口，不抢话",
    ]
      .filter(Boolean)
      .join("。"),
    [
      d?.audio?.ambient,
      d?.audio?.sfx || shot.sound,
      "镜末 " +
        (stateText(shot.stateAfter, visible) ||
          shot.continuity ||
          d?.cut ||
          "待核"),
      "准确文字、金额及字幕交后期",
    ]
      .filter(Boolean)
      .join("。"),
  ];
  const reasons = risk(shot);
  return {
    sourceShotId: shot.id,
    durationMs,
    delivery,
    speakerId: shot.speakerId,
    lines,
    assetIds: refs.map((r) => r.assetId),
    references: refs,
    stateBefore: shot.stateBefore,
    stateAfter: shot.stateAfter,
    layers,
    prompt: layers.join("\n"),
    notes,
    reasons,
    mode: "single-shot" as "single-shot" | "multi-shot-continuous",
    reason: "",
    groupId: shot.id,
    offsetMs: 0,
  };
}
export type ExecutionShot = ReturnType<typeof compileShot>;

// 只从当前账号的资产重建身份。导演副本只补相同原镜的缺失状态，不替换表演、台词或时码。
export function compileScene(
  scene: TimedScene,
  ctx: RevisionContext,
  supplement?: TimedScene
) {
  const canonical = (name: string) =>
    resolveIdentity(name, ctx.cast)?.name ?? name;
  scene.characters = [...new Set(scene.characters.map(canonical))];
  const shots = scene.segments.flatMap((g) => g.shots);
  const extra = supplement?.segments.flatMap((g) => g.shots);
  const memory = newContinuityMemory();
  const rows: ExecutionShot[] = [];
  let group: ExecutionShot[] = [];
  for (const [index, shot] of shots.entries()) {
    if (shot.locked) throw Error(shot.id + " 已锁定，请解锁后重新生成候选。");
    const d = shot.direction;
    const visible = (d?.characters ?? []).map((c) => canonical(c.name));
    const source = extra?.[index];
    for (const field of ["stateBefore", "stateAfter"] as const) {
      const state = structuredClone(shot[field] ?? source?.[field]);
      if (!state) continue;
      const location = pickRef(scene.location, "location", ctx);
      state.locationId = location?.assetId;
      for (const person of state.characters) {
        const identity = resolveIdentity(person.name, ctx.cast);
        if (person.characterId && person.characterId !== identity?.id)
          throw Error(shot.id + " 人物编号已变化，请核对人物档案。");
        person.characterId = identity?.id;
        person.name = canonical(person.name);
      }
      shot[field] = state;
    }
    const castNames = new Set([
      ...visible,
      ...(shot.speaker ? [canonical(shot.speaker)] : []),
      ...(shot.dialogueLines ?? []).map((l) => canonical(l.originalLabel)),
      ...[shot.stateBefore, shot.stateAfter].flatMap((s) =>
        s
          ? [
              ...s.characters.map((c) => canonical(c.name)),
              ...s.props.flatMap((p) => [
                ...(p.holder ? [canonical(p.holder)] : []),
                ...(p.holders ?? []).map((h) => canonical(h.name)),
              ]),
            ]
          : []
      ),
    ]);
    const cast = ctx.cast.filter((c) => castNames.has(c.name));
    if (cast.length) shot.castIdentities = cast;
    const speakerId = shot.dialogue
      ? resolveIdentity(shot.speaker ?? "", cast)?.id
      : undefined;
    if (shot.speakerId && speakerId !== shot.speakerId)
      throw Error(shot.id + " 说话人身份已变化，请重新核对。");
    shot.speakerId = speakerId;
    if (d?.audio)
      d.audio.delivery = timedSpeechDelivery(
        shot.speaker,
        shot.dialogue,
        visible,
        cast
      );
    const row = compileShot(scene, shot, ctx);
    if (shot.stateBefore)
      compareBoundary(
        memory,
        shot.stateBefore,
        (_status, _key, message) => row.notes.push(message),
        "cut"
      );
    remember(memory, shot.stateAfter, shot.id);
    const prior = shots[index - 1];
    const groupMs = group.reduce((n, item) => n + item.durationMs, 0);
    const compatible =
      prior &&
      prior.direction &&
      d &&
      d.axisSide === prior.direction.axisSide &&
      prior.stateAfter?.continuityGroupId ===
        shot.stateBefore?.continuityGroupId &&
      prior.endMs === shot.startMs &&
      !row.reasons.length &&
      !row.notes.length &&
      group.length &&
      group.every((item) => !item.reasons.length && !item.notes.length) &&
      new Set([...group, row].flatMap((item) => item.assetIds)).size <= 10 &&
      new Set(
        [...group, row].flatMap((item) => item.lines.map((l) => l.speakerId))
      ).size <= 1 &&
      groupMs + row.durationMs <= 10000;
    if (!compatible) group = [];
    row.reason =
      row.reasons.join("、") ||
      (row.notes.length
        ? "待核事项需单独检查"
        : "没有满足时间、轴线和人物条件的相邻镜");
    if (group.length) {
      row.offsetMs = groupMs;
      row.groupId = group[0].groupId;
      for (const item of [...group, row]) {
        item.mode = "multi-shot-continuous";
        item.reason = "同场同轴，动作简单，发声与切点兼容";
      }
    }
    group.push(row);
    rows.push(row);
  }
  return rows;
}
