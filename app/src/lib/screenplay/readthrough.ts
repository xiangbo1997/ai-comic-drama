import { SPEECH_RATE_MAX, SPEECH_RATE_PLAN } from "../speech-rate";
import { screenplayScenes } from "./scenes";
import { screenplayBody } from "./continuity";
import { getWritingAgentProfile } from "./writing-agents";

export type ReadthroughCheck = {
  channel: "pictures" | "sound";
  material: string;
  /** 编剧方向规定的问法。不带剧情和别的判断。 */
  question?: string;
};

export function readthroughChecks(
  text: string,
  silent: boolean,
  writingAgentId?: string
) {
  const tracks = readthrough(text, 0, silent);
  const checks: ReadthroughCheck[] = [
    { channel: "pictures", material: tracks.pictures },
  ];
  if (!silent) checks.push({ channel: "sound", material: tracks.sound });
  const questions = getWritingAgentProfile(writingAgentId)?.readthrough;
  return questions
    ? checks.map((check) => ({ ...check, question: questions[check.channel] }))
    : checks;
}

export function dialogueCapacity(
  seconds: number,
  actionOnlySeconds: number,
  pauseCount: number
) {
  const usable = Math.max(0, seconds - actionOnlySeconds - 0.55 * pauseCount);
  return {
    actionOnlySeconds,
    pauseCount,
    maxWords: Math.floor(usable * SPEECH_RATE_MAX),
    slowWords: Math.floor(usable * SPEECH_RATE_PLAN),
  };
}

// 两份材料按原文拆分，镜头、人物表与制作备注均不计入口播。
export function readthrough(
  text: string,
  seconds: number,
  silent = false,
  actionOnlySeconds = 0
) {
  const pictures: string[] = [],
    sound: string[] = [],
    notes: string[] = [];
  let count = 0,
    pauses = 0,
    consecutive = 0,
    previous = "",
    turns = 0;
  for (const scene of screenplayScenes(screenplayBody(text))) {
    previous = "";
    consecutive = 0;
    turns = 0;
    pictures.push(scene.heading);
    for (const line of scene.text
      .split(/\r?\n/)
      .slice(1)
      .map((x) => x.trim())) {
      if (!line) continue;
      const location = "第" + scene.scene + "场";
      const audio = line.match(/^[△▲]\s*((?:音效|音乐|环境音|声音)[：:].+)$/u);
      if (audio) {
        if (!silent) sound.push(audio[1]);
        continue;
      }
      if (/^(?:[△▲]|(?:动作|画面)[：:])/u.test(line)) {
        // 一行同时有动作和引号对白时，只取对白前的画面。引文必须能在原稿逐字核对。
        const visual = line
          .split(/[“「『"]|(?:说道?|喊道?|问道?|答道?)[：:]/u, 1)[0]
          .trim();
        if (visual.length > 1) pictures.push(visual);
        if (/意识到|心如刀割|想起了|感到非常/u.test(line))
          notes.push(location + "，可把心理描写改成表情或动作。");
        // 只提醒明确写了长时特写的动作。审读员仍要看原句和前后反应。
        if (
          /特写/u.test(visual) &&
          /大哭|嚎啕|痛哭|崩溃/u.test(visual) &&
          Array.from(
            visual.normalize("NFKC").matchAll(/(\d+(?:\.\d+)?)\s*秒/gu)
          ).some(([, duration]) => Number(duration) >= 15)
        )
          notes.push(
            location +
              "，长时间哭戏特写难保持一致，可以用克制的手部动作和对方反应承接。"
          );
        pauses += (line.match(/停顿|停了停|沉默/gu) ?? []).length;
        previous = "";
        consecutive = 0;
        turns = 0;
        continue;
      }
      const spoken = line.match(/^([^：:]{1,64})[：:]\s*(.+)$/u);
      if (
        !spoken ||
        /^(?:人物|出场人物|道具|制作注|拍摄注|镜头|时间|地点|字幕|场景|画面|动作|说明)/u.test(
          spoken[1]
        )
      )
        continue;
      if (silent) continue;
      const speaker = spoken[1].replace(/[（(].*$/u, "").trim();
      const words = spoken[2]
        .split(/[△▲]/u, 1)[0]
        .replace(/（[^）]*）|\([^)]*\)/gu, "")
        .trim();
      if (!speaker || !words) continue;
      sound.push(speaker + "：" + words);
      if (/^(?:音效|音乐|环境音|声音)/u.test(speaker)) continue;
      const length = words.match(/[\p{Script=Han}\d]|[A-Za-z]+/gu)?.length ?? 0;
      count += length;
      consecutive = previous === speaker ? consecutive + 1 : 1;
      previous = speaker;
      turns++;
      if (length > 20)
        notes.push(
          location + "，" + speaker + "有一句 " + length + " 字，可试读后拆短。"
        );
      if (consecutive === 4)
        notes.push(
          location + "，" + speaker + "连续说了四句，可以留一次反应。"
        );
      if (turns === 5)
        notes.push(location + "，五轮对白没有动作，可插入人物或道具变化。");
    }
  }
  const capacity = dialogueCapacity(seconds, actionOnlySeconds, pauses);
  if (count > capacity.maxWords)
    notes.push("按每秒四字估算，台词已超时，建议压缩。");
  else if (count > capacity.slowWords)
    notes.push("慢速朗读可能偏满，请试读长句。");
  return {
    pictures: pictures.join("\n"),
    sound: silent ? "" : sound.join("\n"),
    count,
    notes: [...new Set(notes)],
  };
}
