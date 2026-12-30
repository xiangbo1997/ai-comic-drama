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
const tags = z.array(z.string().trim().min(1).max(60)).max(6);
export const StoryAngleZ = z.object({
  world: tags,
  conflict: tags,
  payoff: tags,
  avoid: tags,
  source: z.enum(["director", "author"]),
});
export type StoryAngle = z.infer<typeof StoryAngleZ>;
export const updateAngleMessage = "按新方向更新故事方案";
export const angleFields = {
  world: "题材",
  conflict: "冲突",
  payoff: "看点",
  avoid: "避开",
} as const;
export function describeAngle(angle: StoryAngle) {
  return (Object.keys(angleFields) as (keyof typeof angleFields)[])
    .flatMap((key) =>
      angle[key].length ? [angleFields[key] + "：" + angle[key].join("、")] : []
    )
    .join("。");
}

const name = z.string().trim().min(1).max(25);
export const StoryProposalZ = z.object({
  title: name,
  logline: detail,
  sellingPoint: detail.optional(),
  emotionalPromise: detail.optional(),
  angle: StoryAngleZ.optional(),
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
  '只返回一份 JSON，不加代码围栏。人物首位是主角，别名放在 aliases，勿重复建人。每集分段从 0 秒连续到 seconds，episode 从 1 开始。关键台词按“人物：台词”填写，默剧时 keyLines 为空。先检查主角做的选择、对手眼前的压力和结尾是否回应开场。结合全篇分别提炼卖点、从开场担心到终局回应的情绪承诺。每个标签都要在人物行动上有依据，冲突的方向选最符合原话的一种，在补充设定中说明。结构为 {"title":"片名","logline":"一句话看点","sellingPoint":"独特矛盾和抉择","emotionalPromise":"观众在意什么，如何得到回应","angle":{"world":["题材"],"conflict":["冲突"],"payoff":["期待看到的事"],"avoid":[],"source":"director"},"audience":"受众","style":"题材风格","seconds":120,"situation":"开场处境","conflict":"谁要什么，谁在阻止","ending":"结尾画面","characters":[{"name":"姓名","aliases":[],"relation":"关系","wants":"目标","fears":"怕失去什么","pressure":"眼前压力"}],"beats":[{"episode":1,"from":0,"to":12,"action":"可见行动","keyLines":["姓名：台词"],"change":"局面改变"}],"assumptions":[{"text":"补充设定","reason":"依据"}]}。';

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
  // 方向的来源由服务端根据作者真实提交设置。
  if (story.angle) story.angle.source = "director";
  const compact = (v: string) => v.normalize("NFKC").replace(/[\p{P}\s]/gu, "");
  const distinct = [story.situation, story.conflict, story.logline].map(
    compact
  );
  if (
    new Set(distinct).size !== distinct.length ||
    distinct.includes("") ||
    [story.situation, story.conflict].some((v) =>
      /\d+\s*[-–—~至到]\s*\d+\s*秒/u.test(v)
    )
  )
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
    ...(story.sellingPoint ? ["核心卖点：" + story.sellingPoint] : []),
    ...(story.emotionalPromise ? ["情绪承诺：" + story.emotionalPromise] : []),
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
    sellingPoints: story.sellingPoint ?? story.logline,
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
    emotionalPromise:
      story.emotionalPromise ?? [lead.fears, story.ending].join(" → "),
    storyType: story.angle?.world.join("、") || story.style,
    endingDirection: story.ending,
  };
}

export function storyChoiceMessage(index: number) {
  return "采用第 " + index + " 个故事方向";
}
export function readStoryOptions(
  raw: string,
  count: 2 | 3,
  episodes: number,
  mode: "normal" | "sparse" | "silent",
  seconds?: number
) {
  const { options } = z
    .object({ options: z.array(StoryProposalZ).length(count) })
    .parse(
      JSON.parse(
        raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu, "")
      )
    );
  const stories = options.map((option) =>
    readStoryProposal(JSON.stringify(option), episodes, mode, seconds)
  );
  const signatures = stories.map((story) => {
    const names = story.characters
      .flatMap((c) => [c.name, ...c.aliases])
      .sort((a, b) => b.length - a.length);
    return [story.conflict, story.ending]
      .map((value) =>
        names
          .reduce((text, name) => text.replaceAll(name, "某人"), value)
          .normalize("NFKC")
          .replace(/[\p{P}\s]/gu, "")
      )
      .join("\n");
  });
  if (new Set(signatures).size !== count)
    throw Error("options.conflict/ending");
  return stories;
}
