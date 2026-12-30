import { z } from "zod";
import { episodeSeconds } from "./creation-duration";

const detail = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine(
    (s) => !/(请在.{0,20}确认|待确认|^沿用|以.{0,20}为准)/u.test(s),
    "请填写具体故事内容"
  );
const name = z.string().trim().min(1).max(25);
export const StoryProposalZ = z.object({
  title: name,
  logline: detail,
  audience: z.string().trim().min(1).max(100),
  style: z.string().trim().min(1).max(50),
  seconds: episodeSeconds,
  situation: detail,
  conflict: detail,
  ending: detail,
  characters: z
    .array(
      z.object({
        name,
        aliases: z.array(name).max(8).default([]),
        relation: detail,
        wants: detail,
        fears: detail,
        pressure: detail,
      })
    )
    .min(1)
    .max(12),
  beats: z
    .array(
      z.object({
        episode: z.number().int().min(1).max(20).default(1),
        from: z.number().int().min(0).max(599),
        to: z.number().int().min(1).max(600),
        action: detail,
        keyLines: z.array(detail).max(4),
        change: detail,
      })
    )
    .min(1)
    .max(120),
  assumptions: z.array(z.object({ text: detail, reason: detail })).max(5),
});
export type StoryProposal = z.infer<typeof StoryProposalZ>;
export const proposalFormat =
  '只返回一份 JSON，不加代码围栏。人物首位是主角，别名放在 aliases，勿重复建人。每集分段从 0 秒连续到 seconds，episode 从 1 开始。关键台词按“人物：台词”填写，默剧时 keyLines 为空。先检查主角做的选择、对手眼前的压力和结尾是否回应开场。结构为 {"title":"片名","logline":"一句话看点","audience":"受众","style":"题材风格","seconds":120,"situation":"开场处境","conflict":"谁要什么，谁在阻止","ending":"结尾画面","characters":[{"name":"姓名","aliases":[],"relation":"关系","wants":"目标","fears":"怕失去什么","pressure":"眼前压力"}],"beats":[{"episode":1,"from":0,"to":12,"action":"可见行动","keyLines":["姓名：台词"],"change":"局面改变"}],"assumptions":[{"text":"补充设定","reason":"依据"}]}。';

export function readStoryProposal(
  raw: string,
  episodes: number,
  mode: "normal" | "sparse" | "silent",
  seconds?: number
) {
  const story = StoryProposalZ.parse(
    JSON.parse(
      raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu, "")
    )
  );
  const names = new Set<string>();
  for (const c of story.characters) {
    for (const n of new Set([c.name, ...c.aliases])) {
      if (names.has(n)) throw Error("characters");
      names.add(n);
    }
  }
  if (story.situation === story.conflict || story.conflict === story.logline)
    throw Error("conflict");
  if (seconds && story.seconds !== seconds) throw Error("seconds");
  if (story.beats.some((b) => b.episode > episodes)) throw Error("episode");
  for (let ep = 1; ep <= episodes; ep++) {
    let end = 0;
    let lines = 0;
    for (const b of story.beats.filter((b) => b.episode === ep)) {
      if (b.from !== end || b.to <= b.from) throw Error("beats.from");
      end = b.to;
      for (const line of b.keyLines) {
        const match = line.match(/^([^：:]+)[：:]\s*\S/u);
        if (!match || !names.has(match[1].trim()))
          throw Error("beats.keyLines");
        lines++;
      }
    }
    if (end !== story.seconds) throw Error("beats.to");
    if ((mode === "silent") !== (lines === 0)) throw Error("beats.keyLines");
  }
  return story;
}
export function presentStory(story: StoryProposal) {
  return [
    "《" + story.title + "》",
    "一句话看点：" + story.logline,
    ...story.characters.map(
      (c) =>
        c.name +
        "（" +
        c.relation +
        "）：" +
        c.wants +
        "，" +
        c.fears +
        "。" +
        c.pressure
    ),
    ...story.beats.map(
      (b) =>
        (b.from === 0 ? "第" + b.episode + "集\n" : "") +
        b.from +
        "—" +
        b.to +
        " 秒：" +
        [b.action, ...b.keyLines, b.change].join(" ")
    ),
    "结尾：" + story.ending,
    ...(story.assumptions.length
      ? [
          "我替你定的：" +
            story.assumptions
              .map((a) => a.text + "（" + a.reason + "）")
              .join("；"),
        ]
      : []),
  ].join("\n");
}
export function storyFields(story: StoryProposal) {
  const lead = story.characters[0];
  return {
    coreIdea: story.logline,
    protagonistSituation: story.situation,
    sellingPoints: story.beats
      .map((b) => b.change)
      .slice(0, 3)
      .join("；"),
    background: story.characters
      .map((c) => c.name + "：" + c.pressure)
      .join("\n")
      .slice(0, 2000),
    coreConflict: story.conflict,
    protagonistGoal: lead.wants,
    mainCharacters: story.characters
      .map(
        (c) =>
          c.name +
          (c.aliases.length ? "（" + c.aliases.join("、") + "）" : "") +
          "：" +
          [c.relation, c.wants, c.fears].join("，")
      )
      .join("\n")
      .slice(0, 2000),
    opposingForce:
      story.characters
        .slice(1)
        .map((c) => c.name + "：" + c.pressure)
        .join("\n")
        .slice(0, 2000) || lead.pressure,
    developmentDirection: story.beats
      .map((b) => [b.action, ...b.keyLines, b.change].join(" "))
      .join("\n")
      .slice(0, 2000),
    emotionalPromise: story.beats.at(-1)!.change,
    storyType: story.style,
    endingDirection: story.ending,
  };
}
