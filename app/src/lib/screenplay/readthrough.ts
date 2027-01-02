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

// 只在引号外识别发声提示，避免把屏幕中的「他说：」当成演员对白。
// 每个片段必须是原稿中的连续文字，不能把隔着对白的两个动作拼成一句。
function visualFragments(line: string) {
  const parts: string[] = [];
  const speech =
    /(?:说|喊|问|答|叫|念|读|吼|嚷|低语|嘀咕|开口|耳语|回应|旁白|画外音|台词|对白)(?:道|出|着|了?一[句声])?\s*[：:]\s*/u;
  const quotes = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|[“「『"]/gu;
  let start = 0,
    cursor = 0;
  for (const match of line.matchAll(quotes)) {
    const prefix = line.slice(cursor, match.index);
    const cue = speech.exec(prefix);
    if (cue && prefix.slice(cue.index + cue[0].length).trim()) {
      parts.push(line.slice(start, cursor + cue.index));
      return parts;
    }
    const spoken =
      cue ||
      /(?:说|喊|问|答|叫|念|读|声道|笑道|低语|嘀咕|开口|耳语|吼|嚷|回应|补了句|来了一句)(?:道|出|着|了?一[句声])?\s*[，,：:]?\s*$/u.test(
        prefix
      ) ||
      // 动作后直接冒号引出人声时，除非有画面或书写依据，否则不带入台词。
      (/[：:]\s*$/u.test(prefix) &&
        !/(?:屏|字|纸|牌|单|签|栏|消息|信息|通知|提示|标题|内容|写|印|刻|显|露出|特写|画面|镜头)[^。！？；]*$/u.test(
          prefix
        ));
    const end = match.index + match[0].length;
    if (spoken || match[0].length === 1) {
      parts.push(line.slice(start, cue ? cursor + cue.index : match.index));
      if (match[0].length === 1) return parts;
      start = end;
    }
    cursor = end;
  }
  const rest = speech.exec(line.slice(cursor));
  parts.push(line.slice(start, rest ? cursor + rest.index : undefined));
  return parts;
}

// 只用于比对历史调用的输入摘要，不作为新审读的材料。
export function previousPictureCheck(
  text: string,
  writingAgentId?: string
): ReadthroughCheck {
  const material = tracksFor(text, 0, true, 0, (line) =>
    line.split(/[“「『"]|(?:说道?|喊道?|问道?|答道?)[：:]/u, 1)
  ).pictures;
  const questions = getWritingAgentProfile(writingAgentId)?.readthrough;
  return {
    channel: "pictures",
    material,
    ...(questions && { question: questions.pictures }),
  };
}

// 两份材料按原文拆分，镜头、人物表与制作备注均不计入口播。
export function readthrough(
  text: string,
  seconds: number,
  silent = false,
  actionOnlySeconds = 0
) {
  return tracksFor(text, seconds, silent, actionOnlySeconds, visualFragments);
}

function tracksFor(
  text: string,
  seconds: number,
  silent: boolean,
  actionOnlySeconds: number,
  extract: (line: string) => string[]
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
        const fragments = extract(line)
          .map((s) => s.trim())
          .filter((s) => s.length > 1);
        pictures.push(...fragments);
        const visual = fragments.join("\n");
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
