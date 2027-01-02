import type { VideoBoardCard } from "./video-board";
import {
  blockPrompt,
  compileMuseTaskPrompt,
  eyelinePrompt,
  museShotLines,
  museSpeaker,
  planMuseGeneration,
  shotCleaner,
  spokenLine,
} from "./muse-task-planner";
import { resolveIdentity } from "./episode-identity";
import { eyeline, eyelinePosition } from "./eyeline";

/**
 * 同一份导演稿，按视频通道翻译成各自习惯的写法。
 * - seedance：多张参考图各写用途，按时间段写镜头。
 * - frame：只收一张起画图，画面里已有的外貌和布景不再重复。
 * Muse 有自己的编排，其他通道沿用通用写法。
 */
export type VideoPromptProfile = "seedance" | "frame";

const FRAME_PROTOCOLS = new Set([
  "runway",
  "kling",
  "luma",
  "minimax",
  "fal",
  "replicate",
  "flow2api",
  "proxy-unified",
  "openai",
]);

export function videoPromptProfile(
  protocol?: string | null
): VideoPromptProfile | undefined {
  if (protocol === "jimeng-cli") return "seedance";
  return protocol && FRAME_PROTOCOLS.has(protocol) ? "frame" : undefined;
}

/** 正文仍是 Muse 编排自动写的，才能从导演记录重写。作者改过的正文保留原文。 */
function machineWritten(card: VideoBoardCard) {
  if (!card.generationPlan || card.muse) return false;
  try {
    const tasks = planMuseGeneration(card)?.tasks;
    return (
      tasks?.length === 1 &&
      compileMuseTaskPrompt(card, tasks[0]) === card.prompt
    );
  } catch {
    return false;
  }
}

const second = (ms: number) => Math.round(ms / 100) / 10;

export function directedPrompt(
  card: VideoBoardCard,
  profile: VideoPromptProfile
) {
  const shots = card.direction?.shots;
  if (!shots?.length || !machineWritten(card)) return;
  // 第五版正文已经分块写好并带素材引用，即梦直接沿用。
  if (profile === "seedance" && blockPrompt(card)) return card.prompt;
  const ids = shots.map((_, i) => card.shotSources?.[i]?.shotId ?? "");
  const all = shots.flatMap((s, i) => museShotLines(s, ids[i]));
  const clean = shotCleaner(shots, all);
  let cursor = 0;
  const parts = shots.map((shot, i) => {
    const plan = shot.continuityPlan!;
    const start = cursor;
    cursor += Math.round((shot.seconds ?? 0) * 1000);
    const lines = museShotLines(shot, ids[i]);
    const movement = clean(shot.movement);
    const sight = eyelinePrompt(card) ? eyeline(shot).text : "";
    const speaker = lines.find((l) => l.delivery === "onscreen");
    const position = sight
      ? eyelinePosition(shot, speaker && museSpeaker(shot, speaker))
      : shot.position;
    const camera = [
      // 起画图已经定好首镜的景别和机位。
      ...(profile === "frame" && !i ? [] : [shot.size, position]),
      ...(profile === "seedance" ? [shot.lens, shot.composition] : []),
      /^(?:static|固定)$/iu.test(movement) ? "固定机位" : movement,
      ...(profile === "seedance" ? [shot.light] : []),
    ]
      .map((text) => clean(text))
      .filter(
        (text, n, list) => text && !list.slice(0, n).join().includes(text)
      )
      .join("，");
    const action = clean(plan.action) || clean(plan.visual);
    const performance = clean(
      shot.performance?.split(/，(?:表演\d|停顿\d|语速每秒)/u)[0]
    );
    const talking = new Set(
      lines.filter((l) => l.delivery === "onscreen").map((l) => l.speakerId)
    );
    const silent = plan.visible.filter(
      (name) => !talking.has(resolveIdentity(name, plan.cast)?.id)
    );
    const voice = lines.map((line) => {
      const who = museSpeaker(shot, line);
      return plan.audioMode === "post_dub"
        ? line.delivery === "onscreen"
          ? who + "按台词做口型，不发声：“" + line.text + "”"
          : ""
        : spokenLine(shot, line);
    });
    const sound = [shot.cues?.audio?.sfx, shot.cues?.audio?.ambient]
      .map((text) => clean(text))
      .filter((text) => text && !/^(?:无|没有)|配乐|音乐/u.test(text))
      .join("，");
    return (
      (shots.length > 1 || profile === "seedance"
        ? second(start) + "–" + second(cursor) + "秒："
        : "") +
      [
        (i ? "切到" : "") + camera,
        sight,
        action,
        performance && !action.includes(performance) ? performance : "",
        ...voice,
        silent.length ? silent.join("、") + "闭口" : "",
        sound && "现场声有" + sound,
      ]
        .filter((text): text is string => !!text)
        .map((text) => text.replace(/[。；]+$/u, ""))
        .join("。") +
      "。"
    );
  });
  return [
    profile === "frame" ? "从起始画面开始，人物和布景保持不变。" : "真人实拍。",
    ...parts,
    "没有配乐和字幕。动作做完后自然停住。",
  ].join("\n");
}
