import { z } from "zod";
import type { VideoBoardCard } from "./video-board";
import type { VideoBoardShot } from "./video-board-direction";

/**
 * Muse 编排只保存导演卡的派生计划。它不替换导演原稿，也不保存任何供应商回执。
 * 计划可从同一张卡重新计算，因此旧卡和旧回执无需迁移。
 */
const taskSchema = z
  .object({
    taskId: z.string().min(1).max(200),
    shotIndexes: z.array(z.number().int().nonnegative()).min(1).max(150),
    shotIds: z.array(z.string().min(1).max(200)).min(1).max(150),
    requestedSeconds: z.number().int().min(1).max(60),
    risk: z.enum(["low", "medium", "high"]),
    reason: z.string().min(1).max(500),
  })
  .strict();

export const museGenerationPlanSchema = z
  .object({
    version: z.literal(1),
    // 旧任务没有此标记，继续复算原提示词及订单快照。
    speechTiming: z.literal(true).optional(),
    mode: z.enum(["multi-shot-continuous", "single-shot"]),
    tasks: z.array(taskSchema).min(1).max(150),
    warnings: z.array(z.string().min(1).max(500)).max(450),
  })
  .strict();

export type MuseGenerationPlan = z.infer<typeof museGenerationPlanSchema>;
export type MuseGenerationTask = MuseGenerationPlan["tasks"][number];

import { resolveIdentity } from "./episode-identity";
import type { DialogueLine } from "./dialogue-contract";
import { actorPlacement, propPlacement } from "./shot-continuity";
import {
  MUSE_MIN_SECONDS,
  MUSE_MAX_SECONDS,
  MUSE_VIDEO_MAX_REFERENCES,
} from "./muse2api-settings";
import { reviewVideoBoardContinuity } from "./video-board-continuity";

export function museShotLines(
  shot: VideoBoardShot,
  shotId: string
): DialogueLine[] {
  const plan = shot.continuityPlan;
  if (plan?.dialogueLines?.length) return plan.dialogueLines;
  if (!plan?.dialogue) return [];
  const audio = shot.cues?.audio;
  const delivery =
    audio?.delivery === "offscreen" || audio?.delivery === "narration"
      ? audio.delivery
      : "onscreen";
  return [
    {
      id: shotId + "-1",
      sourceLine: plan.sourceLine ?? 0,
      originalLabel: plan.speaker ?? "",
      speakerId: plan.speakerId,
      text: plan.dialogue,
      delivery,
      lipSync: delivery === "onscreen",
      listenerIds: plan.visible.flatMap((name) => {
        const person = resolveIdentity(name, plan.cast);
        return person && person.id !== plan.speakerId ? [person.id] : [];
      }),
      startMs: audio?.speechStartMs ?? 0,
      endMs: audio?.speechEndMs ?? Math.round((shot.seconds ?? 0) * 1000),
    },
  ];
}
type Level = "low" | "medium" | "high";
const level = (high: boolean, medium: boolean): Level =>
  high ? "high" : medium ? "medium" : "low";
const lengthMs = (s: VideoBoardShot) => Math.round((s.seconds ?? 0) * 1000);
function speechMs(shot: VideoBoardShot, line: DialogueLine) {
  const p = shot.continuityPlan;
  const units = line.text.match(/[\p{Script=Han}0-9]|[a-z]+/giu)?.length ?? 0;
  return (
    Math.ceil((1000 * units) / (p?.speechRate ?? 4)) +
    (line.text.match(/[，、,:：；;。！？!?…]/gu)?.length ?? 0) * 130
  );
}
export function museShotAssessment(shot: VideoBoardShot) {
  const p = shot.continuityPlan,
    lines = museShotLines(shot, "");
  const people = p?.visible.length ?? 0,
    speakers = new Set(lines.map((x) => x.speakerId || x.originalLabel)).size;
  const props = Math.max(
    p?.props.length ?? 0,
    shot.stateBefore?.props.length ?? 0,
    shot.stateAfter?.props.length ?? 0
  );
  const action =
    p?.action || shot.performance?.split(/，(?:表演|停顿|语速)/u)[0] || "";
  const actions = action
    .split(/[，；、。\n]|然后|接着|再/u)
    .filter((x) => x.trim()).length;
  const hands =
    /递给|递出|接过|交接|收回|转交|退回|接住|按回|抽回|翻页|松手|握住|握手|放下|拿起|砸进|捏住/u.test(
      action
    ) ||
    [shot.stateBefore, shot.stateAfter].some((st) =>
      st?.props.some((x) => x.handover || x.holders?.length)
    );
  const intense =
    shot.cues?.beat === "outburst" ||
    !!shot.cues?.acting?.some((x) => x.emotion_intensity >= 0.8) ||
    /颤声|痛哭|崩溃|怒吼/u.test(shot.performance ?? "");
  const motion = level(hands || actions >= 3 || intense, actions > 1);
  const camera = level(
    /环绕|甩|急推|跟跑|大幅|越轴/u.test(shot.movement ?? ""),
    /推|拉|摇|移|跟|升|降/u.test(shot.movement ?? "")
  );
  const lipSync = level(
    speakers > 1 || lines.length > 1,
    lines.some((l) => l.lipSync)
  );
  const continuity = level(
    people >= 3 ||
      props >= 2 ||
      !!shot.stateBefore?.axisChangeReason ||
      (!!p && p.visible.some((x) => !resolveIdentity(x, p.cast))),
    people > 1 || props > 0
  );
  const reasons: string[] = [];
  if (motion === "high")
    reasons.push(
      hands ? "关键手部或道具动作" : intense ? "强情绪表演" : "连续动作较多"
    );
  if (camera === "high") reasons.push("复杂运镜");
  if (lipSync === "high") reasons.push("多轮对白");
  if (continuity === "high") reasons.push("人物、道具或轴线容易混淆");
  const spoken =
    p?.measuredSpeechMs ??
    lines.reduce(
      (total, l) => Math.max(total, l.startMs) + speechMs(shot, l),
      0
    );
  const performance =
    p?.performanceMs ??
    (actions ? Math.max(hands ? 1500 : 0, actions * 550) : 0);
  const requiredMs =
    Math.max(
      spoken,
      performance,
      camera === "high" ? 1800 : camera === "medium" ? 750 : 0
    ) + (p?.pauseMs ?? 0);
  if (requiredMs > lengthMs(shot))
    reasons.push(
      "时长不足，预计至少 " + requiredMs / 1000 + " 秒，请回导演稿延长或拆镜"
    );
  const risk = level(
    !!reasons.length,
    [motion, camera, lipSync, continuity].includes("medium")
  );
  return {
    risk,
    reasons,
    requiredMs,
    people,
    speakers,
    props,
    actions,
    motion,
    lipSync,
    camera,
    continuity,
  };
}

export function planMuseGeneration(
  card: VideoBoardCard
): MuseGenerationPlan | undefined {
  const shots = card.direction?.shots;
  if (!shots?.length || !shots.every((s) => s.continuityPlan)) return;
  const ids = shots.map(
    (_, i) => card.shotSources?.[i]?.shotId ?? "shot-" + (i + 1)
  );
  const scores = shots.map(museShotAssessment);
  const checks = reviewVideoBoardContinuity([card]);
  const warnings: string[] = [];
  const tasks: MuseGenerationTask[] = [];
  for (const [i, s] of shots.entries()) {
    const score = scores[i],
      id = ids[i];
    if (score.reasons.length)
      warnings.push(id + " · " + score.reasons.join("，"));
    const prev = shots[i - 1],
      last = tasks.at(-1);
    const trial = [...(last?.shotIndexes ?? []), i];
    const lines = trial.flatMap((j) => museShotLines(shots[j], ids[j]));
    const total = trial.reduce((t, j) => t + lengthMs(shots[j]), 0);
    const refs = new Set(trial.flatMap((j) => shots[j].referenceIds ?? []));
    const match =
      prev &&
      prev.axis === s.axis &&
      prev.stateAfter?.locationId &&
      prev.stateAfter.locationId === s.stateBefore?.locationId &&
      prev.stateAfter.continuityGroupId === s.stateBefore?.continuityGroupId &&
      !s.stateBefore?.resetReason &&
      checks[i]?.status === "PASS" &&
      prev.continuityPlan?.audioMode === s.continuityPlan?.audioMode;
    const join =
      last &&
      match &&
      last.risk !== "high" &&
      score.risk !== "high" &&
      lines.length <= 1 &&
      new Set(trial.flatMap((j) => shots[j].continuityPlan!.visible)).size <=
        2 &&
      total <= MUSE_MAX_SECONDS * 1000 &&
      refs.size +
        (card.muse?.media.length ?? 0) +
        Number(!!card.predecessorCardId) <=
        MUSE_VIDEO_MAX_REFERENCES;
    const seconds = Math.max(
      MUSE_MIN_SECONDS,
      Math.ceil((join ? total : lengthMs(s)) / 1000)
    );
    if (seconds > MUSE_MAX_SECONDS)
      warnings.push(id + " 超出 Muse 上限，请导演拆镜");
    if (join) {
      last.shotIndexes.push(i);
      last.shotIds.push(id);
      last.requestedSeconds = seconds;
      if (score.risk === "medium") last.risk = score.risk;
      last.reason = "同一空间和轴线，接点通过核对，至多一轮对白";
    } else
      tasks.push({
        taskId: card.id + ":task:" + (tasks.length + 1),
        shotIndexes: [i],
        shotIds: [id],
        requestedSeconds: seconds,
        risk: score.risk,
        reason: score.reasons.join("，") || "保留独立切点",
      });
  }
  return {
    version: 1,
    speechTiming: true,
    // 模式表达执行策略。单镜头的低风险任务也沿用连续模式，便于后续追加同场镜头。
    mode:
      tasks.length === 1 && tasks[0].risk !== "high"
        ? "multi-shot-continuous"
        : "single-shot",
    tasks,
    warnings,
  };
}

const placement = { left: "画左", right: "画右", center: "画中", out: "画外" };
function stateText(state: VideoBoardShot["stateBefore"]) {
  if (!state) return "待核";
  return (
    [
      ...state.characters.map((c) => {
        const hand = (value: typeof c.leftHand) =>
          Array.isArray(value) ? value.join("、") || "空手" : value;
        return [
          c.name,
          c.screenSide && placement[c.screenSide],
          actorPlacement(c),
          hand(c.leftHand) && "左手" + hand(c.leftHand),
          hand(c.rightHand) && "右手" + hand(c.rightHand),
        ]
          .filter(Boolean)
          .join("，");
      }),
      ...state.props.map((p) => p.name + " " + propPlacement(p)),
    ].join("；") || state.background
  );
}
export function postTextForShot(shot: VideoBoardShot) {
  const p = shot.continuityPlan;
  return [
    ...new Set([
      ...(p?.postText ?? []),
      ...[p?.visual, p?.action, shot.performance].flatMap(
        (v) =>
          v?.match(
            /(?:字幕|题字|屏幕显示|纸上写着|金额为|票面写着|显示文字)[^。；\n]*/gu
          ) ?? []
      ),
    ]),
  ];
}
export function museSpeaker(shot: VideoBoardShot, line: DialogueLine) {
  return (
    shot.continuityPlan?.cast.find((c) => c.id === line.speakerId)?.name ??
    line.originalLabel
  );
}
export function compileMuseTaskPrompt(
  card: VideoBoardCard,
  task: MuseGenerationTask
) {
  let cursor = 0;
  const parts = task.shotIndexes.map((i, k) => {
    const s = card.direction!.shots[i],
      p = s.continuityPlan!,
      lines = museShotLines(s, task.shotIds[k]);
    const start = cursor;
    cursor += lengthMs(s);
    const refs = card.references.filter(
      (r) => r.type === "image" && s.referenceIds?.includes(r.id)
    );
    const audio = s.cues?.audio;
    const post = p.audioMode === "post_dub";
    const mute = lines.length
      ? lines
          .map((l) => {
            const who = museSpeaker(s, l),
              on = l.delivery === "onscreen";
            const silent = p.visible.filter(
              (name) => !on || resolveIdentity(name, p.cast)?.id !== l.speakerId
            );
            const cue =
              l.delivery === "narration" ? "旁白" : on ? "画内" : "画外";
            return [
              card.generationPlan?.speechTiming
                ? "片内 " +
                  (start + l.startMs) / 1000 +
                  "–" +
                  (start + l.endMs) / 1000 +
                  " 秒"
                : "",
              who +
                cue +
                (post
                  ? on
                    ? "只做口型，不发声"
                    : "不发声"
                  : (l.lipSync ? "口型同步" : "不跟读") + "「" + l.text + "」"),
              silent.length ? silent.join("、") + "闭口" : "",
            ]
              .filter(Boolean)
              .join("，");
          })
          .join("；")
      : "所有出镜人物闭口，无对白或旁白";
    const clean = (text?: string) => {
      let value = text ?? "";
      for (const omit of [...postTextForShot(s), ...lines.map((l) => l.text)])
        if (omit) value = value.replaceAll(omit, "");
      return value
        .replace(/(?:字幕|屏幕显示|纸上写着|金额为|票面写着)[^。；\n]*/gu, "")
        .replace(/^[，。；\s]+|[，；\s]+$/gu, "")
        .trim();
    };
    const before = clean(stateText(s.stateBefore)),
      after = clean(stateText(s.stateAfter));
    const performance =
      s.performance?.split(/，(?:表演\d|停顿\d|语速每秒)/u)[0];
    const visible =
      [...new Set([clean(p.action), clean(performance)].filter(Boolean))].join(
        "，"
      ) || clean(p.visual);
    const ambient = [
      ...new Set(
        [
          clean(audio?.ambient),
          clean(audio?.sfx),
          !audio && clean(p.sound),
        ].filter(Boolean)
      ),
    ].join("，");
    return [
      "分镜" +
        (k + 1) +
        "（" +
        s.seconds +
        "秒，" +
        start / 1000 +
        "–" +
        cursor / 1000 +
        "秒）" +
        [
          s.size,
          s.lens,
          s.position,
          s.composition,
          s.movement,
          s.focus && "焦点" + clean(s.focus),
          s.light,
        ]
          .filter(Boolean)
          .join("，"),
      "本镜资产：" + refs.map((r) => r.alias + " " + r.name).join("，"),
      "入镜：" + before,
      visible && "动作：" + visible,
      "人声：" + mute,
      "环境与动作声：" + (ambient || "仅保留现场声"),
      "镜末：" + (after === before ? "保持入镜位置、视线和持物状态" : after),
    ]
      .filter(Boolean)
      .join("\n");
  });
  const post =
    card.direction!.shots[task.shotIndexes[0]].continuityPlan?.audioMode ===
    "post_dub";
  return [
    "真人实拍，" +
      (task.shotIndexes.length > 1 ? "多镜头连续生成" : "单镜头独立生成") +
      "，共" +
      parts.length +
      "镜。" +
      (post ? "只录环境声，人物不发声。" : "保留原生音轨，台词各说一次。") +
      "不加字幕，纸张和屏幕不生成可读字。",
    ...parts,
    task.requestedSeconds * 1000 > cursor
      ? "余时保持末镜落点，不重复动作和台词。"
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// 独立生成卡由原镜按顺序投影，未关联的素材仍留在项目库和历史版。
export function museTaskCards(
  card: VideoBoardCard,
  independent = false
): VideoBoardCard[] {
  const plan = planMuseGeneration(card);
  if (!plan) return [card];
  const shots = card.direction!.shots;
  if (card.shotSources?.length !== shots.length)
    throw Error("请先补齐导演原镜号");
  const groups = independent
    ? shots.map((_, i) => [i])
    : plan.tasks.map((t) => t.shotIndexes);
  if (
    groups.length > 1 &&
    (card.muse?.media.length || card.muse?.endImageId || card.muse?.mode)
  )
    throw Error("请先核对并移除整段专用附件及尾图，再逐镜绑定。");
  return groups.map((indexes, k) => {
    const direction = { shots: indexes.map((i) => shots[i]) };
    const sources = indexes.map((i) => card.shotSources![i]);
    const id = groups.length === 1 ? card.id : crypto.randomUUID();
    const next: VideoBoardCard = {
      ...card,
      id,
      version: groups.length === 1 ? card.version : undefined,
      title:
        groups.length === 1
          ? card.title
          : card.title.slice(0, 110) + " · " + sources[0].shotId.slice(0, 42),
      duration: Math.max(
        MUSE_MIN_SECONDS,
        Math.ceil(direction.shots.reduce((t, s) => t + lengthMs(s), 0) / 1000)
      ),
      direction,
      shotSources: sources,
      predecessorCardId: k ? undefined : card.predecessorCardId,
      startImageReferenceId: k ? undefined : card.startImageReferenceId,
    };
    next.generationPlan = planMuseGeneration(next);
    next.prompt = compileMuseTaskPrompt(next, next.generationPlan!.tasks[0]);
    return next;
  });
}

export function museExecutionIssue(
  card: Pick<VideoBoardCard, "direction" | "shotSources" | "duration" | "muse">,
  refs: VideoBoardCard["references"]
) {
  const shots = card.direction?.shots;
  if (!shots || !shots.length || shots.length !== card.shotSources?.length)
    return "缺少完整的导演镜号。";
  const speakers = new Set<string>();
  for (const [i, s] of shots.entries()) {
    const origin = card.shotSources[i],
      p = s.continuityPlan;
    const prefix = origin.shotId + " · ";
    if (!p || origin.endMs - origin.startMs !== lengthMs(s))
      return prefix + "导演时码与原镜不一致，请回分镜核对。";
    const optionalLens =
      origin.episodeId === "1" &&
      origin.sceneId === "1-1" &&
      /^1-1\/S[1-9]$/u.test(origin.shotId);
    if ((!s.lens && !optionalLens) || !s.composition || !s.position || !s.size)
      return (
        prefix +
        (optionalLens
          ? "请补充景别、构图及机位。"
          : "请补充焦距、景别、构图及机位。")
      );
    const score = museShotAssessment(s);
    if (score.requiredMs > lengthMs(s)) return prefix + score.reasons.at(-1);
    const lines = museShotLines(s, origin.shotId);
    if (
      p.dialogue &&
      p.dialogueLines?.length &&
      p.dialogueLines.map((l) => l.text).join("") !== p.dialogue
    )
      return prefix + "逐句对白与原稿不符，请回分镜确认。";
    for (const [j, l] of lines.entries()) {
      if (!l.speakerId || !l.sourceLine)
        return prefix + "缺少原稿行号或发言身份。";
      speakers.add(l.speakerId);
      if (l.delivery !== "onscreen" && l.lipSync)
        return prefix + "画外声和旁白不能要求画内跟读。";
      if (
        (j && lines[j - 1].endMs > l.startMs) ||
        l.endMs - l.startMs <
          ((lines.length === 1 && p.measuredSpeechMs) || speechMs(s, l))
      )
        return prefix + "对白窗口不足或重叠，请核对实读时长。";
    }
    const used = refs.filter((r) => s.referenceIds?.includes(r.id));
    for (const name of p.visible) {
      const actor = resolveIdentity(name, p.cast);
      const match = used.filter(
        (r) => r.kind === "character" && r.assetId === actor?.id && r.mediaId
      );
      if (!actor || !match.length)
        return prefix + name + " 缺少已绑定的身份参考图。";
      const required = p.characterReferences?.find(
        (r) => r.characterId === actor.id
      );
      for (const set of [
        required?.identityReferenceIds,
        required?.costumeReferenceIds,
      ])
        if (
          set?.length &&
          !match.some((r) =>
            set.some(
              (id) => r.mediaId === id || r.revisionId === id || r.id === id
            )
          )
        )
          return prefix + name + " 身份或服装图版本不符。";
    }
    for (const r of used) {
      if (
        r.kind === "character" &&
        !p.visible.some(
          (name) => resolveIdentity(name, p.cast)?.id === r.assetId
        )
      )
        return prefix + "请移除未入镜人物的图片。";
      if (r.kind === "location" && r.assetId !== s.stateBefore?.locationId)
        return prefix + "场景参考图与地点不符。";
    }
    if (
      s.stateBefore?.continuityVersion === 2 &&
      !used.some((r) => r.kind === "location" && r.mediaId)
    )
      return prefix + "请补场景空间参考图。";
  }
  if (speakers.size > 1) return "请将不同说话人的对白分开生成。";
  for (const media of card.muse?.media ?? []) {
    if (media.kind !== "audio") continue;
    if (
      shots.some((s) => s.continuityPlan?.audioMode === "post_dub") ||
      !media.role ||
      !shots.some((s) =>
        speakers.has(
          resolveIdentity(media.role!, s.continuityPlan!.cast)?.id ?? ""
        )
      )
    )
      return "请只为当前发言角色绑定原生声音参考，后配时移除声音样本。";
  }
  return null;
}
