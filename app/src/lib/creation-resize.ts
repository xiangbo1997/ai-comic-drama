import { episodeNumber } from "./creation-conversation";

/** 一句话改集数（文档 A20 第 2 条）。集数只从作者原话里读。 */
export type EpisodeResize = {
  count: number;
  /** 点了确认按钮。 */
  confirmed: boolean;
  /** 原话已经要求动手，目标判断的格式读不出来时可以照做。 */
  go: boolean;
};

const change =
  "改成|改为|改到|变成|压缩成|压成|缩成|合成|合并成|只要|总共|一共|就是";
const prefix = new RegExp(
  `(${change}|分成|分为|拆成|扩成|扩到|写成|做成|是|写|做|要|改)$`,
  "u"
);
const question =
  /[吗嘛?？]|么$|要不要|能不能|可不可以|是否|是不是|好不好|如果|要是|假如/u;
const hold = /先别|别改|不要改|不用改|先不|先讨论|先聊|暂时不|别动手/u;

const confirmPattern = /^按 (\d{1,2}) 集、每集约 \d+ 秒重写，原稿留在历史里$/u;
export const confirmResizeMessage = (count: number, seconds: number) =>
  `按 ${count} 集、每集约 ${seconds} 秒重写，原稿留在历史里`;

export function episodeResize(
  message: string,
  current: number
): EpisodeResize | undefined {
  const confirm = message.trim().match(confirmPattern);
  if (confirm) {
    const count = Number(confirm[1]);
    return count >= 1 && count <= 20
      ? { count, confirmed: true, go: true }
      : undefined;
  }
  const text = message
    .normalize("NFKC")
    .replace(/[^\S\n]+/gu, "")
    .replace(/上下(?=[两二2]集)|上中下(?=[三3]集)/gu, "");
  if (hold.test(text)) return;
  const counts = new Set<number>();
  for (const clause of text.match(/[^,。;!?\n]+[,。;!?\n]?/gu) ?? []) {
    if (question.test(clause)) continue;
    for (const found of clause.matchAll(
      /(\d{1,3}|[一二两三四五六七八九十]{1,3})集(?!的?(?:分镜|视频|画面|图|素材|内容|结尾|开头|衔接|区别|价格|费用|片段)|之间|都|里|中|内|[到至~-])/gu
    )) {
      const before = clause.slice(0, found.index);
      const verb = before.match(prefix)?.[1];
      const count = episodeNumber(found[1]);
      if (!verb || !count || count > 20) continue;
      const lead = before.slice(0, -verb.length);
      // “再写两集”说的是往下写，“这是两集”说的是别的东西。
      if (
        (["写", "做", "要", "改"].includes(verb) &&
          /(?:再|先|多|接着|继续|后面|另外|还|又|不|别)$/u.test(lead)) ||
        (verb === "是" && /[这那不]$/u.test(lead)) ||
        /[不别]$/u.test(lead) ||
        // 一集的说法多半在讲每集时长。集数变少要说得很明确。
        ((count < current || count === 1) &&
          !new RegExp(`^(?:${change})$`, "u").test(verb))
      )
        continue;
      counts.add(count);
    }
  }
  const [count] = counts;
  if (counts.size !== 1 || count === current) return;
  return {
    count,
    confirmed: false,
    go: /接着|继续|开始|写|做|改成|改为|分成|分为|拆成/u.test(text),
  };
}

const heading =
  /^[\s#*【]*第\s*(\d{1,3}|[一二两三四五六七八九十]{1,3})\s*集/gmu;
const rejected =
  /(?:不要|不用|别用|换|不喜欢|推翻|重来|重新想).{0,8}(?:方案|方向|故事)/u;

/** 一段话里从第 1 集起逐集写明的分集方案有几集。太少或只是提到时返回空。 */
export function plannedEpisodes(text: string, least = 2) {
  const episodes = new Set(
    [...text.matchAll(heading)].map((m) => episodeNumber(m[1]))
  );
  const count = episodes.size;
  return count >= least &&
    count <= 20 &&
    Array.from({ length: count }, (_, i) => i + 1).every((n) =>
      episodes.has(n)
    ) &&
    text.length >= count * 60
    ? count
    : undefined;
}

const UNSAVED = "这份方案还没有存进剧本";
/** 聊天里给了分集方案却没有开写时，先说没存，再给一个照着写的按钮（文档 A21 第 5 条）。 */
export function unsavedPlan(text: string, current: number, seconds: number) {
  const count = plannedEpisodes(text);
  if (
    !count ||
    text.length < count * 150 ||
    !/方案|分集/u.test(text) ||
    text.includes(UNSAVED)
  )
    return;
  return {
    text: `${UNSAVED}，剧本现在还是 ${current} 集。想用就点“按这份方案写 ${count} 集”，旧稿会留在历史里。\n${text}`,
    suggestion: {
      label: `按这份方案写 ${count} 集`,
      message: confirmResizeMessage(count, seconds),
    },
  };
}

/** 导演最近给过的同样集数的方案，从新到旧找。作者后来不要的不用。 */
export function episodePlan(
  turns: { author: string; director?: string }[],
  count: number,
  message: string
) {
  const later = [message];
  for (const { author, director } of turns.slice(0, 6)) {
    if (later.some((text) => rejected.test(text))) return;
    const text = (director ?? "")
      .replace(/^(?:(?:这次还没有开始写|这份方案还没有存进剧本)[^\n]*\n)+/u, "")
      .trim();
    if (plannedEpisodes(text, 1) === count) return { text, author };
    later.push(author);
  }
}

const MARK = "【改集数后的最新要求】";
const LIMIT = 20_000;
/** 原要求保留在前面，再次改集数时替换上一次的最新要求。 */
export function resizedRequirements(input: {
  requirements: string;
  count: number;
  seconds: number;
  words: string[];
  plan?: string;
  scripts: string;
}) {
  const head = [
    input.requirements.split(MARK)[0].trim(),
    `${MARK}\n这部作品改成共 ${input.count} 集，每集约 ${input.seconds} 秒。上文的集数、时长和剧情与下面不一致时，以下面为准。`,
    "作者原话：" + [...new Set(input.words)].join("\n"),
    input.plan
      ? `导演按这个要求给过的 ${input.count} 集方案。照它分集，保留每集的起因、经过、结尾和有用的台词：`
      : `原来的正文只作参考。沿用人物、关键动作和好台词，重新安排成 ${input.count} 集，每集都要有新的推进和结尾：`,
  ].join("\n\n");
  const room = LIMIT - head.length - 2;
  return room < 200
    ? undefined
    : head + "\n\n" + (input.plan ?? input.scripts).slice(0, room);
}
