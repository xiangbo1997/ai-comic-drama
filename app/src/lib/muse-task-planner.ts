import { eyeline, eyelinePosition, faceText, lookText } from "./eyeline";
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
    shootingUnit: z.literal(true).optional(),
    // 2 起带入可见表演、镜末变化和现场声，3 改用“谁是哪张图里的人”和正面说法。
    // 4 补上人物左右、朝向和视线，5 改成三块写法并把素材写进句子。旧卡保留自己的版本，按原写法复算。
    promptVersion: z
      .union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)])
      .optional(),
    // 两人一问一答放进一段。提交前按同样条件复算，不能单凭标记放行。
    dialoguePair: z.literal(true).optional(),
    mode: z.enum(["multi-shot-continuous", "single-shot"]),
    tasks: z.array(taskSchema).min(1).max(150),
    warnings: z.array(z.string().min(1).max(500)).max(450),
  })
  .strict();

export type MuseGenerationPlan = z.infer<typeof museGenerationPlanSchema>;
export type MuseGenerationTask = MuseGenerationPlan["tasks"][number];

import { resolveIdentity } from "./episode-identity";
import type { DialogueLine } from "./dialogue-contract";
import { SPEECH_RATE_MAX } from "./speech-rate";
import { actorPlacement, propPlacement } from "./shot-continuity";
import {
  MUSE_MIN_SECONDS,
  MUSE_MAX_SECONDS,
  MUSE_VIDEO_MAX_REFERENCES,
  MUSE_GROUPING_MAX_MS,
  MUSE_GROUPING_MAX_SHOTS,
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
    Math.ceil((1000 * units) / (p?.speechRate ?? SPEECH_RATE_MAX)) +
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

/**
 * 第五版起，分镜的一段就是一条，同一场戏的几镜一次拍完。段长由分镜设置决定，
 * 这里只管一条里放得下什么。依据见 docs/modules/06-video-board.md「一场戏连续拍」。
 */
const TAKE_MAX_SHOTS = 8;
const TAKE_MAX_SPEAKERS = 2;
const TAKE_SHOT_MAX_MS = 12000;

// 旧的两人同段写法，只用来复算已保存的计划。
const PAIR_MAX_MS = 10000;
const PAIR_MAX_SHOTS = 3;
const isPilotShot = (source?: NonNullable<VideoBoardCard["shotSources"]>[0]) =>
  source?.episodeId === "1" &&
  source.sceneId === "1-1" &&
  /^1-1\/S[1-9]$/u.test(source.shotId);

// 每镜一句画内原声，正好两人说话。首场试拍九镜另有逐镜核对，不在此合并。
function isDialoguePair(
  card: VideoBoardCard,
  indexes: number[],
  ids: string[]
) {
  const shots = indexes.map((i) => card.direction!.shots[i]);
  const lines = indexes.map((i) =>
    museShotLines(card.direction!.shots[i], ids[i])
  );
  if (
    shots.length < 2 ||
    shots.length > PAIR_MAX_SHOTS ||
    shots.reduce((t, s) => t + lengthMs(s), 0) > PAIR_MAX_MS ||
    shots.some((s) => s.continuityPlan?.audioMode === "post_dub") ||
    indexes.some((i) => isPilotShot(card.shotSources?.[i])) ||
    lines.some((l) => l.length !== 1 || l[0].delivery !== "onscreen") ||
    lines.some(([l]) => !l.speakerId) ||
    new Set(lines.map(([l]) => l.speakerId)).size !== 2
  )
    return false;
  try {
    pairPrompt(
      card,
      indexes,
      indexes.map((i) => ids[i])
    );
    return true;
  } catch {
    return false;
  }
}

/** 哪些相连的镜头放进一条。先求条数最少，再求长短接近，切点只落在两镜之间。 */
function takeGroups(card: VideoBoardCard, ids: string[]): number[][] {
  const shots = card.direction!.shots;
  const draft: VideoBoardCard = {
    ...card,
    generationPlan: {
      version: 1,
      speechTiming: true,
      shootingUnit: true,
      promptVersion: 5,
      mode: "multi-shot-continuous",
      tasks: [],
      warnings: [],
    },
  };
  const breaks = shots.map((s, i) => {
    const from = shots[i - 1]?.stateAfter,
      to = s.stateBefore;
    const differ = (a?: string, b?: string) => !!a && !!b && a !== b;
    return (
      !i ||
      !!to?.resetReason ||
      differ(from?.locationId, to?.locationId) ||
      differ(from?.continuityGroupId, to?.continuityGroupId) ||
      shots[i - 1].continuityPlan?.audioMode !== s.continuityPlan?.audioMode
    );
  });
  const fits = (from: number, to: number) => {
    const indexes = shots.slice(from, to).map((_, k) => from + k);
    if (indexes.length === 1) return true;
    const group = indexes.map((i) => shots[i]);
    const total = group.reduce((t, s) => t + lengthMs(s), 0);
    const speakers = new Set(
      indexes.flatMap((i) =>
        museShotLines(shots[i], ids[i]).map((l) => l.speakerId)
      )
    );
    const pictures = new Set(group.flatMap((s) => s.referenceIds ?? [])).size;
    if (
      indexes.length > TAKE_MAX_SHOTS ||
      total > MUSE_MAX_SECONDS * 1000 ||
      indexes.slice(1).some((i) => breaks[i]) ||
      group.some((s) => lengthMs(s) > TAKE_SHOT_MAX_MS) ||
      speakers.size > TAKE_MAX_SPEAKERS ||
      pictures +
        (card.muse?.media.length ?? 0) +
        Number(from > 0 || !card.startImageReferenceId) >
        MUSE_VIDEO_MAX_REFERENCES
    )
      return false;
    try {
      takePrompt(
        draft,
        {
          taskId: card.id,
          shotIndexes: indexes,
          shotIds: indexes.map((i) => ids[i]),
          requestedSeconds: Math.ceil(total / 1000),
          risk: "low",
          reason: "试排",
        },
        true
      );
      return true;
    } catch {
      return false;
    }
  };
  const best: { count: number; spread: number; from: number }[] = [
    { count: 0, spread: 0, from: 0 },
  ];
  for (let to = 1; to <= shots.length; to++)
    for (let from = to - 1; from >= Math.max(0, to - TAKE_MAX_SHOTS); from--) {
      if (!fits(from, to)) break;
      const total = shots.slice(from, to).reduce((t, s) => t + lengthMs(s), 0);
      const next = {
        count: best[from].count + 1,
        spread: best[from].spread + total ** 2,
        from,
      };
      const now = best[to];
      if (
        !now ||
        next.count < now.count ||
        (next.count === now.count && next.spread < now.spread)
      )
        best[to] = next;
    }
  const groups: number[][] = [];
  for (let to = shots.length; to > 0; to = best[to].from)
    groups.unshift(
      shots.slice(best[to].from, to).map((_, k) => best[to].from + k)
    );
  return groups;
}

export function planMuseGeneration(
  card: VideoBoardCard,
  shootingUnit = !!card.generationPlan?.shootingUnit,
  dialoguePair = !!card.generationPlan?.dialoguePair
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
  let paired = false;
  const takes =
    shootingUnit &&
    !dialoguePair &&
    (!card.generationPlan || (card.generationPlan.promptVersion ?? 0) >= 5)
      ? takeGroups(card, ids)
      : undefined;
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
    const pair =
      dialoguePair &&
      shootingUnit &&
      !s.stateBefore?.axisChangeReason &&
      isDialoguePair(card, trial, ids);
    const join = takes
      ? last && takes.some((g) => g[0] !== i && g.includes(i))
      : last &&
        match &&
        (pair ||
          !shootingUnit ||
          (total <= MUSE_GROUPING_MAX_MS &&
            trial.length <= MUSE_GROUPING_MAX_SHOTS &&
            prev.position === s.position &&
            prev.size === s.size &&
            prev.movement === s.movement &&
            prev.lens === s.lens &&
            !!prev.continuityPlan?.action?.trim() &&
            prev.continuityPlan.action === s.continuityPlan?.action &&
            !s.stateBefore?.axisChangeReason)) &&
        last.risk !== "high" &&
        score.risk !== "high" &&
        (pair || lines.length <= 1) &&
        new Set(trial.flatMap((j) => shots[j].continuityPlan!.visible)).size <=
          2 &&
        total <= MUSE_MAX_SECONDS * 1000 &&
        refs.size +
          (card.muse?.media.length ?? 0) +
          Number(
            !!card.predecessorCardId ||
              (shootingUnit && !card.startImageReferenceId)
          ) <=
          MUSE_VIDEO_MAX_REFERENCES;
    const seconds = Math.max(
      MUSE_MIN_SECONDS,
      Math.ceil((join ? total : lengthMs(s)) / 1000)
    );
    if (seconds > MUSE_MAX_SECONDS)
      warnings.push(id + " 超出 Muse 上限，请导演拆镜");
    if (last && join) {
      last.shotIndexes.push(i);
      last.shotIds.push(id);
      last.requestedSeconds = seconds;
      if (score.risk === "medium" && last.risk === "low")
        last.risk = score.risk;
      if (score.risk === "high") last.risk = score.risk;
      last.reason = takes
        ? "同一场戏，几镜连着一次拍完"
        : pair
          ? "同一空间和轴线，两人一问一答，每镜一句"
          : "同一空间和轴线，接点通过核对，至多一轮对白";
      paired ||= !!pair;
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
    ...(shootingUnit && { shootingUnit: true as const }),
    ...(paired && { dialoguePair: true as const }),
    ...(card.generationPlan
      ? card.generationPlan.promptVersion && {
          promptVersion: card.generationPlan.promptVersion,
        }
      : {
          promptVersion: shootingUnit && !paired ? (5 as const) : (4 as const),
        }),
    // 模式表达执行策略。单镜头的低风险任务也沿用连续模式，便于后续追加同场镜头。
    mode:
      tasks.length === 1 &&
      (tasks[0].risk !== "high" || (takes && tasks[0].shotIndexes.length > 1))
        ? "multi-shot-continuous"
        : "single-shot",
    tasks,
    warnings,
  };
}

/** 第三版起用“谁是哪张图里的人”的写法。 */
export const naturalPrompt = (card: VideoBoardCard) =>
  (card.generationPlan?.promptVersion ?? 0) >= 3;
/** 第四版起写明人物左右、朝向和视线。 */
export const eyelinePrompt = (card: VideoBoardCard) =>
  (card.generationPlan?.promptVersion ?? 0) >= 4;

/** 第五版拍摄单元按“场景与落位、镜头序列、声音要求”三块写，素材写进句子。 */
export const blockPrompt = (card: Pick<VideoBoardCard, "generationPlan">) =>
  !!card.generationPlan?.shootingUnit &&
  (card.generationPlan?.promptVersion ?? 0) >= 5;

const placement = { left: "画左", right: "画右", center: "画中", out: "画外" };
type StateActor = NonNullable<
  VideoBoardShot["stateBefore"]
>["characters"][number];
const blank = (text?: string) =>
  !text?.trim() ||
  /^(?:(?:无|没有)[^，。；]{0,6}|自然|正常|保持(?:不变|原样|当前姿态)?|同上|不变|未知|未指定|待核对?|待确认|待补|不明|unknown)[。]?$/iu.test(
    text.trim()
  );
const actorLook = (actor?: StateActor) =>
  lookText(actor?.gazeTarget) || lookText(actor?.gaze);
export function labelledPlacement(actor: StateActor) {
  return [actor.position, faceText(actor.facing), actorLook(actor), actor.pose]
    .filter(Boolean)
    .join("，");
}

const sameActor = (
  a: string,
  b: string,
  cast: Parameters<typeof resolveIdentity>[1]
) => {
  if (a === b) return true;
  const id = resolveIdentity(a, cast)?.id;
  return !!id && id === resolveIdentity(b, cast)?.id;
};

/** 只取导演稿已有的可见表演。说话者或动作主体在前文已有描述，仅补表情或肢体。 */
function visiblePerformance(
  shots: VideoBoardShot[],
  lines: DialogueLine[],
  clean: (text?: string) => string,
  sight = "",
  full = false
) {
  const cast = shots.flatMap((s) => s.continuityPlan?.cast ?? []);
  const people = [
    ...new Set(shots.flatMap((s) => s.continuityPlan?.visible ?? [])),
  ];
  const uniqueCast = [...new Map(cast.map((c) => [c.id, c])).values()];
  const idOf = (name: string) => resolveIdentity(name, uniqueCast)?.id;
  const speaking = new Set(
    lines.filter((l) => l.delivery === "onscreen").map((l) => l.speakerId)
  );
  const action = shots.map((s) => s.continuityPlan?.action ?? "").join("，");
  const position = (name: string) => {
    const at = action.indexOf(name);
    return at < 0 ? Infinity : at;
  };
  const subject = [...people].sort((a, b) => position(a) - position(b))[0];
  const isMain = (name: string) =>
    speaking.size
      ? speaking.has(idOf(name))
      : name === subject && position(name) < Infinity;
  const clause = (text?: string) =>
    blank(text)
      ? ""
      : clean(text)
          .split(/[，。；;,\n]/u)[0]
          .trim();
  const cue = (name: string) => {
    const match = (item: { name: string }) =>
      sameActor(item.name, name, uniqueCast);
    const acting = shots.map((s) => s.cues?.acting?.find(match)).find((a) => a);
    const state = shots[0].stateBefore?.characters.find(match);
    if (state?.screenSide === "out") return "";
    const main = isMain(name);
    const turn = main ? "" : lookText(clause(acting?.eye_direction));
    const seated = sight.includes(name + "在") || sight.includes(name + "看");
    // 站位句写过的人，只补导演另写的眼神变化。
    const look = seated
      ? turn && !sight.includes(turn)
        ? turn
        : ""
      : main
        ? ""
        : turn || clean(actorLook(state));
    const detail = full
      ? [acting?.facial_expression, acting?.body_language]
          .flatMap((text) => clean(text).split(/[，。；;,\n]/u))
          .map((text) => text.trim())
          .filter(
            (text, i, all) =>
              !blank(text) && !action.includes(text) && all.indexOf(text) === i
          )
          .slice(0, 3)
          .join("，")
      : clause(acting?.facial_expression) || clause(acting?.body_language);
    const text = [look, detail].filter(Boolean).join("，");
    return (
      text && name + (text.startsWith(name) ? text.slice(name.length) : text)
    );
  };
  const heard = new Set(lines.flatMap((l) => l.listenerIds));
  const listeners = people
    .filter((name) => !isMain(name))
    .sort((a, b) => Number(heard.has(idOf(b)!)) - Number(heard.has(idOf(a)!)));
  return {
    main: people.filter(isMain).map(cue).filter(Boolean),
    reactions: listeners.map(cue).filter(Boolean).slice(0, 2),
  };
}

function stateText(
  state: VideoBoardShot["stateBefore"],
  place: (actor: StateActor) => string = actorPlacement
) {
  if (!state) return "待核";
  return (
    [
      ...state.characters.map((c) => {
        const hand = (value: typeof c.leftHand) =>
          Array.isArray(value) ? value.join("、") || "空手" : value;
        return [
          c.name,
          c.screenSide && placement[c.screenSide],
          place(c),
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
      ...(p?.evidenceLayers?.map((l) => l.text) ?? []),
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
/** 说话人的年龄段和性别，如“老年女声”。旧卡没有记录时为空，提示词保持原样。 */
export const speakerVoice = (shot: VideoBoardShot, line: DialogueLine) =>
  line.delivery === "narration"
    ? undefined
    : shot.continuityPlan?.voices?.find((v) => v.characterId === line.speakerId)
        ?.text;
/**
 * 官方指南：同时给声音样本和音色形容词时，Muse 会听形容词，不听样本。
 * 绑定了样本的人去掉年龄音色，只留普通话。没绑样本的人照旧写。
 */
export function withoutSampledVoices(card: VideoBoardCard, text: string) {
  const samples = card.muse?.media.filter((m) => m.kind === "audio") ?? [];
  if (!samples.length) return text;
  for (const { continuityPlan: plan } of card.direction?.shots ?? [])
    for (const voice of plan?.voices ?? []) {
      const actor = plan!.cast.find((c) => c.id === voice.characterId);
      const sampled = samples.some(
        ({ role }) =>
          !role ||
          role === actor?.name ||
          resolveIdentity(role, plan!.cast)?.id === voice.characterId
      );
      if (actor && sampled)
        text = text.replaceAll(
          actor.name + "用" + voice.text + "、普通话说",
          actor.name + "用普通话说"
        );
    }
  return text;
}
/** 首次出现时写明谁是哪张图里的人，之后只用名字。同一人的多张图写在一起。 */
function bindReferences(card: VideoBoardCard, shots: VideoBoardShot[]) {
  const groups = new Map<string, { kind?: string; name: string; at: string }>();
  for (const r of card.references) {
    if (
      r.type !== "image" ||
      !shots.some((s) => s.referenceIds?.includes(r.id))
    )
      continue;
    const key = (r.kind ?? "") + ":" + r.name;
    const group = groups.get(key);
    if (group) group.at += " 和 " + r.alias;
    else groups.set(key, { kind: r.kind, name: r.name, at: r.alias });
  }
  return [...groups.values()]
    .map(({ kind, name, at }) =>
      kind === "character"
        ? name + "是 " + at + " 里的人"
        : kind === "location"
          ? "场景是 " + at + " 里的" + name
          : (kind === "prop" ? "道具" : "") + name + "以 " + at + " 为准"
    )
    .join("，");
}

/** concise 用于返工：只写必需内容，给修改意见让出字数。 */
export function compileMuseTaskPrompt(
  card: VideoBoardCard,
  task: MuseGenerationTask,
  concise = false
) {
  if (card.generationPlan?.shootingUnit)
    return card.generationPlan.dialoguePair && task.shotIndexes.length > 1
      ? pairPrompt(card, task.shotIndexes, task.shotIds, concise)
      : shootingPrompt(card, task, concise);
  const detailed = !!card.generationPlan?.promptVersion;
  const natural = naturalPrompt(card);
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
            if (natural && !post)
              return (
                "片内 " +
                (start + l.startMs) / 1000 +
                "–" +
                (start + l.endMs) / 1000 +
                " 秒，" +
                spokenLine(s, l) +
                (silent.length ? "，" + silent.join("、") + "闭口" : "")
              );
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
    const place = detailed ? labelledPlacement : actorPlacement;
    const before = clean(stateText(s.stateBefore, place)),
      after = clean(stateText(s.stateAfter, place));
    const seen = detailed && visiblePerformance([s], lines, clean);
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
      !natural &&
        "本镜资产：" + refs.map((r) => r.alias + " " + r.name).join("，"),
      "入镜：" + before,
      visible && "动作：" + visible,
      "人声：" + mute,
      seen &&
        (seen.main.length || seen.reactions.length) &&
        "表演：" + [...seen.main, ...seen.reactions].join("；"),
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
      (detailed &&
      task.shotIndexes.every((i) =>
        /^(?:无|不|没有)/u.test(
          card.direction!.shots[i].cues?.audio?.music?.trim() ?? ""
        )
      )
        ? "不加配乐。"
        : "") +
      (natural
        ? "画面没有字幕，纸张和屏幕保持空白。"
        : "不加字幕，纸张和屏幕不生成可读字。"),
    natural &&
      bindReferences(
        card,
        task.shotIndexes.map((i) => card.direction!.shots[i])
      ),
    ...parts,
    task.requestedSeconds * 1000 > cursor
      ? natural
        ? "剩余时间停在最后一镜的状态。"
        : "余时保持末镜落点，不重复动作和台词。"
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function spokenLine(shot: VideoBoardShot, line: DialogueLine) {
  const who = museSpeaker(shot, line);
  const voice = speakerVoice(shot, line);
  if (line.delivery === "narration")
    return "旁白用普通话说：“" + line.text + "”";
  return (
    (line.delivery === "offscreen" ? "画外的" : "") +
    who +
    "用" +
    (voice ? voice + "、" : "") +
    "普通话说：“" +
    line.text +
    "”" +
    (line.delivery === "onscreen" ? "，口型同步" : "")
  );
}

// 长对白只按能容纳原句的自然停顿切开。最后一段沿用原镜号，保证后镜的明确前驱仍可核对。
function splitPerformance(card: VideoBoardCard) {
  const source = card.shotSources?.[0],
    shot = card.direction?.shots[0];
  const plan = shot?.continuityPlan;
  const fail = () => {
    throw Error("单个镜头太长，请先按动作或换气点拆分。");
  };
  if (
    !source ||
    !shot ||
    !plan ||
    source.locked ||
    !shot.stateBefore ||
    !shot.stateAfter ||
    source.endMs - source.startMs !== lengthMs(shot) ||
    card.muse?.media.length ||
    card.muse?.mode ||
    card.muse?.endImageId ||
    source.shotId.length > 180 ||
    museShotAssessment(shot).motion === "high"
  )
    return fail();
  const lines = museShotLines(shot, source.shotId);
  if (
    !lines.length ||
    lines.some((l) => l.speakerId !== lines[0].speakerId) ||
    lines.map((l) => l.text).join("") !== plan.dialogue ||
    plan.measuredSpeechMs
  )
    return fail();
  const parts: DialogueLine[] = [];
  for (const line of lines) {
    const clauses = line.text
      .split(/(?<=[，。！？；、,.!?;])/u)
      .filter(Boolean);
    if (line.endMs - line.startMs <= 10000) {
      parts.push(line);
      continue;
    }
    let offset = 0;
    for (const [index, text] of clauses.entries()) {
      const startMs =
        line.startMs +
        Math.round((offset * (line.endMs - line.startMs)) / line.text.length);
      offset += text.length;
      const endMs =
        line.startMs +
        Math.round((offset * (line.endMs - line.startMs)) / line.text.length);
      parts.push({
        ...line,
        id: line.id + "-" + (index + 1),
        text,
        startMs,
        endMs,
      });
    }
  }
  const batches: { start: number; end: number; lines: DialogueLine[] }[] = [];
  for (const part of parts) {
    const current = batches.at(-1);
    if (!current || part.endMs - current.start > 10000) {
      const start = current?.end ?? 0;
      if (part.endMs - start > 10000) return fail();
      batches.push({ start, end: part.endMs, lines: [part] });
    } else {
      current.lines.push(part);
      current.end = part.endMs;
    }
  }
  const last = batches.at(-1);
  if (
    !last ||
    batches.length < 2 ||
    lengthMs(shot) - last.start > 10000 ||
    last.end > lengthMs(shot)
  )
    return fail();
  last.end = lengthMs(shot);
  const result: VideoBoardCard[] = [];
  for (const [i, batch] of batches.entries()) {
    const next = structuredClone(card);
    const segment = next.direction!.shots[0],
      p = segment.continuityPlan!;
    const s = next.shotSources![0];
    const ending = i === batches.length - 1;
    next.id = crypto.randomUUID();
    next.version = undefined;
    next.title =
      (card.title || source.shotId).slice(0, 120) + " · 对白 " + (i + 1);
    next.generationPlan = undefined;
    next.duration = Math.max(4, Math.ceil((batch.end - batch.start) / 1000));
    s.originalShotId = source.shotId;
    s.shotId = ending ? source.shotId : source.shotId + "-part-" + (i + 1);
    s.startMs = source.startMs + batch.start;
    s.endMs = source.startMs + batch.end;
    segment.seconds = (batch.end - batch.start) / 1000;
    if (!ending) {
      segment.stateAfter = structuredClone(shot.stateBefore);
      p.pauseMs = 0;
    }
    if (i) {
      p.previousShotId = result[i - 1].shotSources![0].shotId;
      // 只接一次尾帧。更长的独白从已确认的定妆、场景图重新起画。
      next.predecessorCardId = result[i - 1].predecessorCardId
        ? undefined
        : result[i - 1].id;
      next.startImageReferenceId = undefined;
    }
    if (p.evidenceLayers) {
      p.evidenceLayers = p.evidenceLayers.flatMap((layer) => {
        const startMs = Math.max(layer.startMs, batch.start) - batch.start;
        const endMs = Math.min(layer.endMs, batch.end) - batch.start;
        return endMs > startMs ? [{ ...layer, startMs, endMs }] : [];
      });
    }
    p.dialogueLines = batch.lines.map((l) => ({
      ...l,
      startMs: l.startMs - batch.start,
      endMs: l.endMs - batch.start,
    }));
    p.dialogue = p.dialogueLines.map((l) => l.text).join("");
    if (segment.cues?.audio) {
      segment.cues.audio.speechStartMs = p.dialogueLines[0].startMs;
      segment.cues.audio.speechEndMs = p.dialogueLines.at(-1)!.endMs;
    }
    if (museShotAssessment(segment).requiredMs > lengthMs(segment))
      return fail();
    next.generationPlan = planMuseGeneration(next, true);
    next.prompt = compileMuseTaskPrompt(next, next.generationPlan!.tasks[0]);
    result.push(next);
  }
  return result;
}

// 独立生成卡由原镜按顺序投影，未关联的素材仍留在项目库和历史版。
export function museTaskCards(
  card: VideoBoardCard,
  independent = false,
  shootingUnit = !!card.generationPlan?.shootingUnit,
  dialoguePair = !!card.generationPlan?.dialoguePair
): VideoBoardCard[] {
  // 重新编排按当前规则分条，不沿用旧计划的分法。
  const plan = planMuseGeneration(
    { ...card, generationPlan: undefined },
    shootingUnit,
    dialoguePair
  );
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
  return groups.flatMap((indexes, k) => {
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
      // 重新编排采用当前提示词写法，不沿用旧计划的版本。
      generationPlan: undefined,
      shotSources: sources,
      predecessorCardId: k ? undefined : card.predecessorCardId,
      startImageReferenceId: k ? undefined : card.startImageReferenceId,
    };
    if (
      shootingUnit &&
      indexes.length === 1 &&
      lengthMs(direction.shots[0]) > (dialoguePair ? 10000 : TAKE_SHOT_MAX_MS)
    )
      return splitPerformance(next);
    next.generationPlan = planMuseGeneration(next, shootingUnit, dialoguePair);
    next.prompt = compileMuseTaskPrompt(next, next.generationPlan!.tasks[0]);
    return next;
  });
}

export function museExecutionIssue(
  card: Pick<
    VideoBoardCard,
    | "direction"
    | "shotSources"
    | "duration"
    | "muse"
    | "generationPlan"
    | "promptEdited"
  >,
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
    const optionalLens = isPilotShot(origin);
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
    // 作者在句子里点名要的图，不再按原来的出镜名单拦下。
    for (const r of card.promptEdited ? [] : used) {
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
  // 同段的条件在编译时已按计划复算，此处只认第五版和带标记的计划。
  if (
    speakers.size >
    (blockPrompt(card) || card.generationPlan?.dialoguePair
      ? TAKE_MAX_SPEAKERS
      : 1)
  )
    return "请将不同说话人的对白分开生成。";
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

export const MUSE_UNIT_PROMPT_MAX = 400;
/** 作者自己改的字照发，只挡明显写多了的。第五版写全布景、站位和声音，放宽到 600 字，同一条里每多一镜加 300 字。 */
export const museUnitPromptLimit = (
  card: Pick<VideoBoardCard, "direction" | "generationPlan" | "promptEdited">
) =>
  card.promptEdited
    ? 3000
    : blockPrompt(card)
      ? 600 + 300 * Math.max(0, (card.direction?.shots.length ?? 1) - 1)
      : MUSE_UNIT_PROMPT_MAX;
/** 拍摄单元一次最长几秒。几镜一条时由分镜设置决定，只受模型上限约束。 */
export const museUnitMaxSeconds = (
  card: Pick<VideoBoardCard, "direction" | "generationPlan">
) =>
  !blockPrompt(card)
    ? 10
    : (card.direction?.shots.length ?? 1) > 1
      ? MUSE_MAX_SECONDS
      : TAKE_SHOT_MAX_MS / 1000;
type ShootingDetail = Partial<
  Record<
    | "movement"
    | "ending"
    | "reaction"
    | "main"
    | "sfx"
    | "reaction2"
    | "focus"
    | "performance"
    | "ambient",
    string
  >
>;

// 提交时别名会换成 @Image 槽位，并附起画和多视图说明，先为它们留出字数。
function submissionOverhead(
  card: VideoBoardCard,
  shots: VideoBoardShot[],
  natural = naturalPrompt(card)
) {
  const images = card.references.filter(
    (r) =>
      r.type === "image" &&
      (r.id === card.startImageReferenceId ||
        shots.some((s) => s.referenceIds?.includes(r.id)))
  );
  const media = card.muse?.media ?? [];
  // 第三版按每个说话人都带声音样本预留，之后挂上或移除样本时正文不变。
  const voices = new Set(
    shots.flatMap((s) =>
      s.continuityPlan?.audioMode === "post_dub"
        ? []
        : museShotLines(s, "").map((l) => museSpeaker(s, l))
    )
  );
  return (
    28 +
    (images.some((r) => r.imageLayout) ? 28 : 0) +
    images.reduce((n, r) => n + Math.max(0, 9 - (r.alias?.length ?? 0)), 0) +
    (natural
      ? [...voices].reduce((n, name) => n + name.length + 14, 0) +
        media.filter((m) => m.kind !== "audio").length * 40
      : media.length * 40)
  );
}

/** 按画面影响排序。空项不写，也不从其他字段推测。 */
function shootingDetails(
  shots: VideoBoardShot[],
  lines: DialogueLine[],
  actions: string[],
  clean: (text?: string) => string,
  sight: string,
  full = false
): [keyof ShootingDetail, string][] {
  const first = shots[0],
    last = shots.at(-1)!;
  const rawMove = clean(first.movement);
  const movement = blank(rawMove)
    ? ""
    : /^(?:static|固定)$/iu.test(rawMove)
      ? "固定机位"
      : /^tracking$/iu.test(rawMove)
        ? "平稳跟拍"
        : /切/u.test(rawMove)
          ? ""
          : rawMove;
  const focus = clean(first.focus);
  const { main, reactions } = visiblePerformance(
    shots,
    lines,
    clean,
    sight,
    full
  );
  const before = first.stateBefore,
    after = last.stateAfter;
  const cast = first.continuityPlan?.cast ?? [];
  const ending = [
    ...(after?.characters ?? []).flatMap((actor) => {
      const start = before?.characters.find((a) =>
        sameActor(a.name, actor.name, cast)
      );
      if (!start) return [];
      if (actor.screenSide === "out")
        return start.screenSide === "out" ? [] : [actor.name + "已离开画面"];
      const moved =
        start.position !== actor.position ||
        start.screenSide !== actor.screenSide;
      const place = moved
        ? [actor.screenSide && placement[actor.screenSide], actor.position]
        : [];
      const look = actorLook(actor);
      const text = [...place, look !== actorLook(start) && look]
        .filter(Boolean)
        .join("，");
      return text ? [actor.name + text] : [];
    }),
    ...(after?.props ?? []).flatMap((prop) => {
      const start = before?.props.find((p) =>
        prop.instanceId
          ? p.instanceId === prop.instanceId
          : p.name === prop.name
      );
      const text = propPlacement(prop);
      return start && text && text !== propPlacement(start)
        ? [prop.name + "，" + text]
        : [];
    }),
  ]
    .map(clean)
    .filter(Boolean)
    .join("；");
  const performance = clean(
    (full ? stageNotes(first).rest : first.performance)?.split(
      /，(?:表演\d|停顿\d|语速每秒)/u
    )[0]
  );
  const action = actions.join("，");
  const audio = first.cues?.audio;
  const sound = (text?: string) => {
    const value = clean(text);
    return blank(value) || /配乐|音乐|BGM/iu.test(value) ? "" : value;
  };
  return [
    ["movement", movement],
    ["ending", ending && "镜末，" + ending + "。"],
    ["reaction", reactions[0] ?? ""],
    ["main", main.join("。")],
    ["sfx", sound(audio ? audio.sfx : first.continuityPlan?.sound)],
    ["reaction2", reactions[1] ?? ""],
    ["focus", blank(focus) || /焦点/u.test(movement) ? "" : "焦点在" + focus],
    [
      "performance",
      blank(performance) || action.includes(performance)
        ? ""
        : performance.replace(action, "").replace(/^[，。；\s]+/u, ""),
    ],
    ["ambient", sound(audio?.ambient)],
  ];
}

// 台词、屏幕文字和剪辑用语不进画面描述。
export function shotCleaner(shots: VideoBoardShot[], lines: DialogueLine[]) {
  return (input?: string) => {
    let text = input ?? "";
    for (const omit of [
      ...shots.flatMap(postTextForShot),
      ...lines.map((l) => l.text),
    ])
      if (omit) text = text.replaceAll(omit, "");
    return text
      .replace(
        /[^，。；\n]*(?:承接\s*S\d+|\d+\s*(?:毫秒|ms)|切镜|拼接|镜号|后期字幕)[^，。；\n]*/giu,
        ""
      )
      .replace(/^[，。；\s]+|[，；\s]+$/gu, "")
      .trim();
  };
}

const naturalEnding = (spoken: boolean) =>
  "人物造型、服装和房间布局前后一致。声音只有" +
  (spoken ? "对白和" : "") +
  "现场声，没有配乐和字幕。动作做完后自然停住。";

/** 两人一问一答，每镜各写时间、机位、动作和台词。放不下时先略去机位细节，仍超限就不合并。 */
function pairPrompt(
  card: VideoBoardCard,
  indexes: number[],
  ids: string[],
  concise = false
) {
  const shots = indexes.map((i) => card.direction!.shots[i]);
  const lines = shots.flatMap((s, i) => museShotLines(s, ids[i]));
  const clean = shotCleaner(shots, lines);
  const light = clean(shots[0].light ?? shots[0].stateBefore?.light);
  // 各镜关系相同时只写一次，并要求切镜后左右不变。
  const sight = eyelinePrompt(card)
    ? shots.map((s) => eyeline(s).text)
    : shots.map(() => "");
  const shared = !!sight[0] && sight.every((text) => text === sight[0]);
  const render = (full: boolean) => {
    let cursor = 0;
    return [
      "真人实拍，共" + shots.length + "镜，直接切换。",
      bindReferences(card, shots) + "。",
      light,
      shared && sight[0] + "。切镜后左右位置不变。",
      ...shots.map((s, i) => {
        const plan = s.continuityPlan!;
        const start = cursor;
        cursor += lengthMs(s);
        const action = clean(plan.action) || clean(plan.visual);
        if (!action) throw Error("缺少可拍的动作，请重新规划本段。");
        const [line] = museShotLines(s, ids[i]);
        const silent = plan.visible.filter(
          (name) => resolveIdentity(name, plan.cast)?.id !== line.speakerId
        );
        const position = eyelinePrompt(card)
          ? eyelinePosition(s, museSpeaker(s, line))
          : s.position;
        const camera = [s.size, position, full && s.lens, full && s.movement]
          .map((text) => clean(text || undefined))
          .filter((text) => text && !blank(text) && !/切/u.test(text))
          .join("，");
        return (
          "第" +
          (i + 1) +
          "镜，" +
          Math.round(start / 100) / 10 +
          "–" +
          Math.round(cursor / 100) / 10 +
          "秒，" +
          [camera, !shared && sight[i], action].filter(Boolean).join("。") +
          "。" +
          spokenLine(s, line) +
          (silent.length ? "，" + silent.join("、") + "闭口听" : "") +
          "。"
        );
      }),
      shots.some((s) => s.continuityPlan?.evidenceLayers?.length)
        ? "单据正面朝向镜头，保持无字底板平稳、无遮挡。"
        : "",
      naturalEnding(true),
    ]
      .filter(Boolean)
      .join("\n");
  };
  const limit = MUSE_UNIT_PROMPT_MAX - submissionOverhead(card, shots, true);
  const full = concise ? "" : render(true);
  const prompt = full && full.length <= limit ? full : render(false);
  if (prompt.length > limit) throw Error("两人对白较长，需要拆分后再拍。");
  return prompt;
}

// 编排版本随卡冻结。旧卡继续按原编译器复算，不能用上线后的默认值替换已确认正文。
function shootingPrompt(
  card: VideoBoardCard,
  task: MuseGenerationTask,
  concise = false
) {
  if (blockPrompt(card))
    return task.shotIndexes.length > 1
      ? takePrompt(card, task, concise)
      : blockUnitPrompt(card, task, concise);
  const shots = task.shotIndexes.map((i) => card.direction!.shots[i]);
  const first = shots[0];
  const lines = shots.flatMap((s, i) => museShotLines(s, task.shotIds[i]));
  const clean = shotCleaner(shots, lines);
  const natural = naturalPrompt(card);
  const actors = [...new Set(shots.flatMap((s) => s.continuityPlan!.visible))];
  const actions = [
    ...new Set(
      shots
        .map(
          (s) =>
            clean(s.continuityPlan?.action) || clean(s.continuityPlan?.visual)
        )
        .filter(Boolean)
    ),
  ];
  if (!actions.length) throw Error("缺少可拍的动作，请重新规划本段。");
  const voice = shots.flatMap((s, i) =>
    museShotLines(s, task.shotIds[i]).map((l) => {
      const who = museSpeaker(s, l);
      if (s.continuityPlan!.audioMode === "post_dub")
        return l.lipSync ? who + "按原句做口型，不发声" : "所有人闭口";
      const silent = actors.filter(
        (n) =>
          l.delivery !== "onscreen" ||
          resolveIdentity(n, s.continuityPlan!.cast)?.id !== l.speakerId
      );
      if (natural)
        return (
          spokenLine(s, l) +
          (silent.length ? "，" + silent.join("、") + "闭口" : "")
        );
      return (
        who +
        (l.delivery === "onscreen"
          ? "画内口型同步"
          : l.delivery === "narration"
            ? "旁白"
            : "画外声") +
        "，普通话说一次：“" +
        l.text +
        "”" +
        (silent.length ? "，" + silent.join("、") + "闭口" : "")
      );
    })
  );
  const names = card.references
    .filter(
      (r) =>
        r.type === "image" && shots.some((s) => s.referenceIds?.includes(r.id))
    )
    .map((r) => r.alias + " " + r.name);
  const detailed = !!card.generationPlan?.promptVersion && !concise;
  const onscreen = lines.find((l) => l.delivery === "onscreen");
  const position = eyelinePrompt(card)
    ? eyelinePosition(first, onscreen && museSpeaker(first, onscreen))
    : first.position;
  const staging = eyelinePrompt(card) ? eyeline(first) : undefined;
  let sight = staging?.text ?? "";
  const render = (extra: ShootingDetail = {}) =>
    [
      (detailed || natural
        ? "真人实拍，一镜到底。"
        : "真人实拍，同一机位连续拍摄。") +
        (actors.length
          ? "画面中只有" + actors.join("、") + "。"
          : "保持空镜。"),
      natural ? bindReferences(card, shots) : names.join("，"),
      [
        first.size,
        first.lens,
        position,
        extra.movement,
        extra.focus,
        first.light ?? first.stateBefore?.light,
      ]
        .map(clean)
        .filter(Boolean)
        .join("，"),
      sight && sight + "。",
      actions.join("，"),
      extra.performance,
      shots.some((s) => s.continuityPlan?.evidenceLayers?.length)
        ? "单据正面朝向镜头，保持无字底板平稳、无遮挡。"
        : "",
      voice.join("。") || "无对白，所有人闭口。",
      [extra.main, extra.reaction, extra.reaction2]
        .filter(Boolean)
        .map((text) => text + "。")
        .join(""),
      extra.ending,
      extra.sfx && "现场声有" + extra.sfx + "。",
      extra.ambient && "环境底声是" + extra.ambient + "。",
      natural
        ? naturalEnding(
            lines.length > 0 && first.continuityPlan!.audioMode !== "post_dub"
          )
        : "保持人物发型、服装、房间布局与道具归属一致。只保留现场声，不加配乐和字幕，不复刻分栏。动作结束后自然停留，不重复台词或动作。",
    ]
      .filter(Boolean)
      .join("\n");
  const room = MUSE_UNIT_PROMPT_MAX - submissionOverhead(card, shots);
  // 人多放不下时，先保住道具归属和镜末变化，站位句只留说话和互相看着的人。
  if (staging) {
    const ending = new Map(
      shootingDetails(shots, lines, actions, clean, sight)
    );
    const needed = {
      movement: ending.get("movement"),
      ending: ending.get("ending"),
    };
    if (render(needed).length > room) sight = staging.brief;
    if (render().length > room) sight = "";
  }
  let prompt = render();
  if (detailed) {
    // 加不下就略去补充项。原本能提交的镜头不会因为补细节而超限。
    const chosen: ShootingDetail = {};
    for (const [key, text] of shootingDetails(
      shots,
      lines,
      actions,
      clean,
      sight
    )) {
      if (!text) continue;
      const next = render({ ...chosen, [key]: text });
      if (next.length > room) continue;
      chosen[key] = text;
      prompt = next;
    }
  }
  if (prompt.length > MUSE_UNIT_PROMPT_MAX)
    throw Error("本段动作或对白较长，需要拆分后再拍。");
  return prompt;
}

/** 导演只让手入画时，写明是谁的手。有人在画内说话时不算。 */
export function handsOnly(shot: VideoBoardShot) {
  const names = shot.continuityPlan?.visible ?? [];
  if (names.length !== 1 || shot.cues?.audio?.delivery === "onscreen") return;
  const part = shot.blocking?.match(
    /(?:仅|只)(?:有|拍|见|露出?|入画|出现)*(?:她|他)?的?([左右双]手|手部|手)(?:入画|出镜|入镜)?(?=$|[，。；\s])/u
  )?.[1];
  return part && names[0] + "的" + (part === "手部" ? "手" : part);
}

/** 画面说明里动作没写过的短句。大半内容重复的不再写一遍。 */
function freshClauses(text: string, written: string) {
  const pairs = (value: string) =>
    [...value].slice(1).map((c, i) => [...value][i] + c);
  let known = written;
  return text
    .split(/[，。；;\n]/u)
    .map((part) => part.trim())
    .filter((part) => {
      const all = pairs(part);
      if (
        blank(part) ||
        all.length < 2 ||
        all.filter((pair) => known.includes(pair)).length * 2 >= all.length
      )
        return false;
      known += "，" + part;
      return true;
    })
    .join("，");
}

/** 名字第一次出现时带上它的参考图，台词里的名字不算。正文没写到的补在第一块。 */
function mentionAssets(
  card: VideoBoardCard,
  shots: VideoBoardShot[],
  body: string,
  heading: string
) {
  const groups = new Map<
    string,
    { kind?: string; names: string[]; at: string }
  >();
  for (const r of card.references) {
    if (
      r.type !== "image" ||
      !shots.some((s) => s.referenceIds?.includes(r.id))
    )
      continue;
    const actor =
      r.kind === "character"
        ? shots
            .flatMap((s) => s.continuityPlan?.cast ?? [])
            .find((c) => c.id === r.assetId || sameActor(c.name, r.name, [c]))
        : undefined;
    const key = (r.kind ?? "") + ":" + (actor?.name ?? r.name);
    const group = groups.get(key);
    if (group) group.at += " 和 " + r.alias;
    else
      groups.set(key, {
        kind: r.kind,
        names: [...new Set([actor?.name ?? r.name, r.name])],
        at: r.alias,
      });
  }
  // 一次扫完再插入，长名字优先，插进去的引用不会被当成名字。
  const wanted = [...groups.values()]
    .flatMap((group) => group.names.map((name) => ({ name, group })))
    .sort((a, b) => b.name.length - a.name.length);
  const done = new Set<unknown>();
  let text = "";
  let quoted = false;
  for (let i = 0; i < body.length; ) {
    if (body[i] === "“") quoted = true;
    if (body[i] === "”") quoted = false;
    const hit = quoted
      ? undefined
      : wanted.find(({ name }) => body.startsWith(name, i));
    if (!hit) {
      text += body[i++];
      continue;
    }
    text += hit.name + (done.has(hit.group) ? "" : "（" + hit.group.at + "）");
    done.add(hit.group);
    i += hit.name.length;
  }
  const rest = [...groups.values()].filter((group) => !done.has(group));
  return rest.length
    ? text.replace(
        "\n" + heading,
        "\n" +
          rest
            .map(({ names, at }) => names[0] + "以" + at + "为准。")
            .join("") +
          "\n" +
          heading
      )
    : text;
}

const sentence = (text?: string | false) =>
  text ? text.replace(/[，。；\s]+$/gu, "") + "。" : "";
// 系统补的“仅保留现场声”不是导演写的声音。
const boiler = (text?: string) =>
  text && /^仅保留|不重复台词/u.test(text) ? "" : text;
/** 没有单独设计灯光的镜头，用场景状态里的光线，不把占位的话发给模型。 */
const shotLight = (shot: VideoBoardShot, clean: (text?: string) => string) =>
  clean(
    !shot.light || /^沿用/u.test(shot.light)
      ? shot.stateBefore?.light
      : shot.light
  );
/** 作者在导演台安排的走位和加的路人，写在表演开头。单独取出来，先保住。 */
function stageNotes(shot: VideoBoardShot) {
  const [, walk = "", others = "", rest = ""] =
    shot.performance?.match(
      /^(?:走位：([^。]*)。?)?(?:画面里还有：([^。]*)。?)?([\s\S]*)$/u
    ) ?? [];
  return { walk, others, rest };
}
const inFrame = (names: string[], others = "") =>
  [names.join("、"), others].filter(Boolean).join("，还有");
/** 人物开场在哪、什么姿势。站位句已写朝向和视线的人不再写一遍，免得两处说法打架。 */
function actorPlace(
  actor: StateActor,
  sight: string,
  clean: (text?: string) => string
) {
  const where = [
    actor.position,
    actor.pose,
    ...(sight.includes(actor.name)
      ? []
      : [faceText(actor.facing), actorLook(actor)]),
  ]
    .map(clean)
    .filter((text, i, all) => !blank(text) && all.indexOf(text) === i);
  return where.length ? actor.name + "，" + where.join("，") : "";
}

/** 同一场戏的几镜一次拍完。布景和人物位置写一次，逐镜写谁入画、机位、动作和台词。 */
function takePrompt(
  card: VideoBoardCard,
  task: MuseGenerationTask,
  concise: boolean
) {
  const shots = task.shotIndexes.map((i) => card.direction!.shots[i]);
  const first = shots[0];
  const lines = shots.flatMap((s, i) => museShotLines(s, task.shotIds[i]));
  const clean = shotCleaner(shots, lines);
  const dub = first.continuityPlan!.audioMode === "post_dub";
  const light = shotLight(first, clean);
  const place = card.references.find(
    (r) =>
      r.type === "image" &&
      r.kind === "location" &&
      shots.some((s) => s.referenceIds?.includes(r.id))
  )?.name;
  const scenes = shots.map((s, i) => {
    const plan = s.continuityPlan!;
    const own = museShotLines(s, task.shotIds[i]);
    const action = clean(plan.action) || clean(plan.visual);
    if (!action) throw Error("缺少可拍的动作，请重新规划本段。");
    const hands = handsOnly(s);
    const staging = eyeline(s);
    const details = new Map(
      shootingDetails([s], own, [action], clean, staging.text, true)
    );
    const speaker = own.find((l) => l.delivery === "onscreen");
    const camera = [
      s.size,
      s.lens,
      eyelinePosition(s, speaker && museSpeaker(s, speaker)),
    ]
      .map((text) => clean(text || undefined))
      .filter(Boolean)
      .join("，");
    const quiet = (line?: DialogueLine) =>
      hands
        ? []
        : plan.visible.filter(
            (name) =>
              line?.delivery !== "onscreen" ||
              resolveIdentity(name, plan.cast)?.id !== line.speakerId
          );
    const closed = (names: string[]) =>
      names.length ? names.join("、") + "闭口" : "";
    const voice = own.length
      ? own
          .map((l) =>
            dub
              ? l.lipSync
                ? museSpeaker(s, l) + "按原句做口型，不发声"
                : closed(plan.visible)
              : [spokenLine(s, l), closed(quiet(l))].filter(Boolean).join("，")
          )
          .join("。")
      : closed(quiet());
    return { s, plan, own, action, hands, staging, details, camera, voice };
  });
  // 人和前一次出现时不在一处、姿势变了，才在这一镜再写一次。
  const last = new Map<string, StateActor[]>();
  const moved = scenes.map(({ s, plan, staging, hands }) => {
    const now = (s.stateBefore?.characters ?? []).filter(
      (a) =>
        !hands &&
        a.screenSide !== "out" &&
        plan.visible.some((n) => sameActor(n, a.name, plan.cast))
    );
    const text = now
      .filter((a) => {
        const past = last.get(a.name);
        return (
          past &&
          (["position", "pose"] as const).some(
            (key) => !blank(a[key]) && past.every((b) => b[key] !== a[key])
          )
        );
      })
      .map((a) => actorPlace(a, staging.text, clean))
      .filter(Boolean)
      .join("；");
    for (const a of now)
      last.set(a.name, [
        a,
        ...(s.stateAfter?.characters ?? []).filter((b) => b.name === a.name),
      ]);
    return text;
  });
  // 每个人、每件道具只在第一次出现时写位置。
  const seen = new Set<string>();
  const people = scenes
    .flatMap(({ s, plan, staging, hands }) =>
      hands
        ? []
        : (s.stateBefore?.characters ?? []).flatMap((a) => {
            if (
              seen.has(a.name) ||
              a.screenSide === "out" ||
              !plan.visible.some((n) => sameActor(n, a.name, plan.cast))
            )
              return [];
            seen.add(a.name);
            return [actorPlace(a, staging.text, clean)];
          })
    )
    .filter(Boolean)
    .join("；");
  const props = new Map<string, string>();
  for (const { s } of scenes)
    for (const p of s.stateBefore?.props ?? [])
      if (!props.has(p.instanceId ?? p.name))
        props.set(
          p.instanceId ?? p.name,
          p.name + "，" + clean(propPlacement(p))
        );
  const heading = "【镜头序列】";
  type Key =
    | keyof ShootingDetail
    | "people"
    | "objects"
    | "decor"
    | "visual"
    | "sight"
    | "place"
    | "walk"
    | "others"
    | "light";
  const render = (extra: Map<string, string>) => {
    const at = (key: Key, i = 0) => extra.get(key + i);
    const sounds = scenes.flatMap((_, i) =>
      at("sfx", i) ? ["镜头 " + (i + 1) + " " + at("sfx", i)] : []
    );
    return mentionAssets(
      card,
      shots,
      [
        "真人实拍，共 " +
          shots.length +
          " 镜，是同一场戏，按顺序直接切换，动作和声音连着走。",
        "【场景与落位】",
        sentence([place, at("decor"), light].filter(Boolean).join("，")),
        sentence(at("people")),
        sentence(at("objects")),
        "切镜后人物左右和位置不变，写明改变的除外。",
        heading,
        ...scenes.map(
          ({ s, plan, action, hands, camera, voice }, i) =>
            "镜头 " +
            (i + 1) +
            "（约 " +
            Math.round(lengthMs(s) / 100) / 10 +
            " 秒）：" +
            [
              sentence(
                [
                  i && camera === scenes[i - 1].camera
                    ? "机位不变，接着拍"
                    : camera,
                  at("movement", i),
                  at("focus", i),
                ]
                  .filter(Boolean)
                  .join("，")
              ),
              hands
                ? "只拍到" + hands + "，不拍脸，没有其他人。"
                : plan.visible.length || at("others", i)
                  ? "画面里只有" + inFrame(plan.visible, at("others", i)) + "。"
                  : "空镜，没有人。",
              sentence(at("place", i)),
              sentence(at("walk", i)),
              sentence(at("light", i)),
              sentence(at("sight", i)),
              sentence(action),
              sentence(at("visual", i)),
              sentence(at("performance", i)),
              plan.evidenceLayers?.length
                ? "单据正面朝向镜头，保持无字底板平稳、无遮挡。"
                : "",
              sentence(voice),
              sentence(at("main", i)),
              sentence(at("reaction", i)),
              sentence(at("reaction2", i)),
              sentence(at("ending", i)),
            ].join("")
        ),
        "【声音要求】",
        (dub && lines.length
          ? "人物不发声，只录现场声"
          : lines.length
            ? "只有对白和现场声，每句台词只说一次"
            : "没有对白，只有现场声") + "，没有配乐和字幕。",
        sentence(sounds.length > 0 && "现场声：" + sounds.join("；")),
        sentence(at("ambient") && "环境底声是" + at("ambient")),
        "人物造型、服装和房间布局前后一致。最后一镜动作做完后自然停住。",
      ]
        .filter(Boolean)
        .join("\n"),
      heading
    );
  };
  const each = (
    key: Key,
    pick: (scene: (typeof scenes)[number], i: number) => string | undefined
  ) => scenes.map((scene, i) => ({ key: key + i, options: [pick(scene, i)] }));
  const detail = (key: keyof ShootingDetail, faces = false) =>
    each(key, ({ details, hands }) =>
      faces && hands ? "" : boiler(details.get(key))
    );
  const whole = (key: Key, text?: string) => [
    { key: key + "0", options: [text] },
  ];
  // 先保住站位、视线和运镜，再按对画面的影响补细节。放不下的整项略去。
  const must = [
    ...each("walk", ({ s }) => clean(stageNotes(s).walk)),
    ...each("others", ({ s, hands }) =>
      hands ? "" : clean(stageNotes(s).others)
    ),
    ...scenes.map(({ staging, hands }, i) => ({
      key: "sight" + i,
      options: hands ? [] : [staging.text, staging.brief],
    })),
    ...detail("movement"),
    ...each("light", ({ s }, i) => {
      const own = shotLight(s, clean);
      return i && own && own !== light ? own : "";
    }),
    ...whole("people", people),
    ...each("place", (_, i) => moved[i]),
  ];
  const more = [
    ...detail("main", true),
    ...detail("reaction", true),
    ...detail("ending"),
    ...detail("sfx"),
    ...whole("objects", [...props.values()].join("；")),
    ...whole(
      "decor",
      freshClauses(
        clean(first.stateBefore?.background),
        (place ?? "") + "，" + light
      )
    ),
    ...each("visual", ({ plan, action, details }) =>
      freshClauses(
        clean(plan.visual),
        [action, details.get("main"), details.get("reaction"), light].join("，")
      )
    ),
    ...detail("focus"),
    ...detail("reaction2", true),
    ...each("performance", ({ details, action }) =>
      freshClauses(details.get("performance") ?? "", action)
    ),
    ...whole(
      "ambient",
      scenes.map(({ details }) => details.get("ambient")).find(Boolean)
    ),
  ];
  const limit = 600 + 300 * (shots.length - 1);
  const room = limit - submissionOverhead(card, shots) - card.references.length;
  const chosen = new Map<string, string>();
  let prompt = render(chosen);
  for (const { key, options } of concise ? must : [...must, ...more])
    for (const option of options) {
      if (!option) continue;
      const next = render(new Map(chosen).set(key, option));
      if (next.length > room) continue;
      chosen.set(key, option);
      prompt = next;
      break;
    }
  if (prompt.length > limit)
    throw Error("本段动作或对白较长，需要拆分后再拍。");
  return prompt;
}

/** 第五版。三块各写一次，人物、场景和道具在句子里带上参考图。 */
function blockUnitPrompt(
  card: VideoBoardCard,
  task: MuseGenerationTask,
  concise: boolean
) {
  const shots = task.shotIndexes.map((i) => card.direction!.shots[i]);
  const first = shots[0];
  const plan = first.continuityPlan!;
  const before = first.stateBefore;
  const lines = shots.flatMap((s, i) => museShotLines(s, task.shotIds[i]));
  const clean = shotCleaner(shots, lines);
  const actors = [...new Set(shots.flatMap((s) => s.continuityPlan!.visible))];
  const actions = [
    ...new Set(
      shots
        .map(
          (s) =>
            clean(s.continuityPlan?.action) || clean(s.continuityPlan?.visual)
        )
        .filter(Boolean)
    ),
  ];
  if (!actions.length) throw Error("缺少可拍的动作，请重新规划本段。");
  const action = actions.join("，");
  const dub = plan.audioMode === "post_dub";
  const hands = shots.length === 1 ? handsOnly(first) : undefined;
  const onscreen = lines.find((l) => l.delivery === "onscreen");
  const staging = eyeline(first);
  const voice = shots.flatMap((s, i) =>
    museShotLines(s, task.shotIds[i]).map((l) => {
      if (dub)
        return l.lipSync
          ? museSpeaker(s, l) + "按原句做口型，不发声"
          : "所有人闭口";
      const silent = actors.filter(
        (n) =>
          l.delivery !== "onscreen" ||
          resolveIdentity(n, s.continuityPlan!.cast)?.id !== l.speakerId
      );
      return (
        spokenLine(s, l) +
        (silent.length && !hands ? "，" + silent.join("、") + "闭口" : "")
      );
    })
  );
  const place = card.references.find(
    (r) =>
      r.type === "image" &&
      r.kind === "location" &&
      first.referenceIds?.includes(r.id)
  )?.name;
  const light = shotLight(first, clean);
  const decor = freshClauses(
    clean(before?.background),
    (place ?? "") + "，" + light
  );
  const people = hands
    ? ""
    : (before?.characters ?? [])
        .filter(
          (a) =>
            a.screenSide !== "out" &&
            actors.some((n) => sameActor(n, a.name, plan.cast))
        )
        .map((a) => actorPlace(a, staging.text, clean))
        .filter(Boolean)
        .join("；");
  const objects = (before?.props ?? [])
    .map((p) => p.name + "，" + clean(propPlacement(p)))
    .join("；");
  const seconds = task.requestedSeconds;
  const heading = "【镜头序列】";
  type Extra = ShootingDetail &
    Partial<
      Record<
        "people" | "objects" | "decor" | "visual" | "sight" | "walk" | "others",
        string
      >
    >;
  const render = (extra: Extra) =>
    mentionAssets(
      card,
      shots,
      [
        "真人实拍，一镜到底。",
        "【场景与落位】",
        sentence([place, extra.decor, light].filter(Boolean).join("，")),
        hands
          ? "只拍到" + hands + "，不拍脸，没有其他人。"
          : actors.length || extra.others
            ? "画面中只有" + inFrame(actors, extra.others) + "。"
            : "保持空镜。",
        sentence(extra.people),
        sentence(extra.sight),
        sentence(extra.objects),
        heading,
        "镜头 1（约 " +
          seconds +
          " 秒）：" +
          [
            sentence(
              [
                first.size,
                first.lens,
                eyelinePosition(
                  first,
                  onscreen && museSpeaker(first, onscreen)
                ),
                extra.movement,
                extra.focus,
              ]
                .map(clean)
                .filter(Boolean)
                .join("，")
            ),
            sentence(extra.walk),
            sentence(action),
            sentence(extra.visual),
            sentence(extra.performance),
            shots.some((s) => s.continuityPlan?.evidenceLayers?.length)
              ? "单据正面朝向镜头，保持无字底板平稳、无遮挡。"
              : "",
            sentence(voice.join("。")),
            sentence(extra.main),
            sentence(extra.reaction),
            sentence(extra.reaction2),
            sentence(extra.ending),
          ].join(""),
        "【声音要求】",
        (dub && lines.length
          ? "人物不发声，只录现场声"
          : lines.length
            ? "只有对白和现场声"
            : hands || !actors.length
              ? "没有对白，只有现场声"
              : "没有对白，所有人闭口，只有现场声") + "，没有配乐和字幕。",
        sentence(extra.sfx && "现场声有" + extra.sfx),
        sentence(extra.ambient && "环境底声是" + extra.ambient),
        "人物造型、服装和房间布局前后一致。动作做完后自然停住。",
      ]
        .filter(Boolean)
        .join("\n"),
      heading
    );
  const limit = museUnitPromptLimit(card);
  const room = limit - submissionOverhead(card, shots) - card.references.length;
  const details = new Map(
    shootingDetails(shots, lines, actions, clean, staging.text, true)
  );
  const moving = details.get("movement");
  const visual = freshClauses(
    shots.map((s) => clean(s.continuityPlan?.visual)).join("，"),
    [action, details.get("main"), details.get("reaction"), light].join("，")
  );
  // 先保住站位和视线，再按对画面的影响补细节。放不下的整项略去。
  const notes = stageNotes(first);
  const order: [keyof Extra, string | undefined][] = [
    ["walk", clean(notes.walk)],
    ["others", hands ? "" : clean(notes.others)],
    ["sight", hands ? "" : staging.text],
    ["movement", moving],
    ["ending", details.get("ending")],
    ["main", hands ? "" : details.get("main")],
    ["reaction", hands ? "" : details.get("reaction")],
    ["sfx", boiler(details.get("sfx"))],
    ["objects", objects],
    ["people", people],
    ["decor", decor],
    ["visual", visual],
    ["focus", details.get("focus")],
    ["reaction2", hands ? "" : details.get("reaction2")],
    ["performance", freshClauses(details.get("performance") ?? "", action)],
    ["ambient", details.get("ambient")],
  ];
  const chosen: Extra = {};
  let prompt = render(chosen);
  for (const [key, text] of concise ? order.slice(0, 5) : order) {
    const options = key === "sight" ? [text, staging.brief] : [text];
    for (const option of options) {
      if (!option || (hands && key === "sight")) continue;
      const next = render({ ...chosen, [key]: option });
      if (next.length > room) continue;
      chosen[key] = option;
      prompt = next;
      break;
    }
  }
  if (prompt.length > limit)
    throw Error("本段动作或对白较长，需要拆分后再拍。");
  return prompt;
}
