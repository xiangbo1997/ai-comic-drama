import { z } from "zod";

export const episodeSeconds = z.number().int().min(10).max(600);
export const SecondsRangeZ = z
  .object({ min: episodeSeconds, max: episodeSeconds })
  .refine(({ min, max }) => min < max);
export type SecondsRange = z.infer<typeof SecondsRangeZ>;
export type EpisodeTiming = { seconds: number; secondsRange?: SecondsRange };

export function timingGuidance(range: SecondsRange) {
  return `单集建议 ${range.min}–${range.max} 秒。按剧情、对白和表演留白合理浮动，允许更短或更长。秒数和字数只供参考，不能仅因估时超出范围而扣分、删台词或要求返修。制作前核对配音与画面。`;
}

export function timingLabel(spec: {
  targetEpisodeSeconds: number;
  secondsRange?: SecondsRange;
}) {
  return spec.secondsRange
    ? `建议 ${spec.secondsRange.min}–${spec.secondsRange.max} 秒`
    : `${spec.targetEpisodeSeconds} 秒`;
}

// 老任务的选择题和答案同一行，问题里也可能带示例区间。只读已核验的回答。
export function episodeTiming(
  message: string,
  submitted = false
): EpisodeTiming | undefined {
  if (!message) return;
  const normalized = message.normalize("NFKC").trim();
  if (normalized.startsWith("我的创作选择")) {
    if (!submitted) return;
    for (const line of normalized.split("\n").slice(1)) {
      const pair =
        line.match(/^(.+?[?。:])\s+(.+)$/u) ?? line.match(/^([^\s]+)\s+(.+)$/u);
      if (
        pair &&
        /时长|片长|多长|多少秒|几秒/u.test(pair[1]) &&
        !/镜头|单镜|开场|片头|片尾/u.test(pair[1])
      ) {
        const timing = parseTiming(pair[2], true);
        if (timing) return timing;
      }
    }
    return;
  }
  return parseTiming(normalized, false);
}

function parseTiming(
  message: string,
  answer: boolean
): EpisodeTiming | undefined {
  const text = message.replace(/\s+/gu, "");
  if (
    /[?吗]|能否|是否|还是|或者|可不可以|假如|如果|不要|不用|不选|取消|暂不|待定|先别|并非|不是|(?:第|镜头)\d*集/u.test(
      text
    )
  )
    return;
  // 只认故事的目标时长，不从开场、单镜、对白或全剧总时长推算单集。
  const targets: number[] = [];
  for (const clause of text.split(/[,。;!、]/u)) {
    const part = clause.replace(/(\d{2,3})s(?![a-z])/giu, "$1秒");
    const length = part.match(
      /(?:^|每集|单集|一集|短剧|故事|片长|时长|拍个|做个|拍一条|控制在|改为|改成)(?:大概|大约|约|为|在|固定|控制在|是)?(?:(\d{1,2}(?:\.\d+)?|[一二两三四五六七八九十])分(?:钟)?(?:(半)|(\d{1,2})秒)?|(\d{2,3})秒)(?=左右|上下|以内|的|家庭|短剧|完结|讲|吧|也|都|就|即可|就行|可以|$)/u
    );
    if (
      !length ||
      /镜头|单镜|开场|开头|片头|片尾|全剧|总时长|台词|对白|前\d|不做|改掉|别用|第\d+集/u.test(
        part
      )
    )
      continue;
    const [, minutes, half, remainder, plain] = length;
    if (
      Number(remainder) >= 60 ||
      (!plain && !part.includes("分钟") && !half && !remainder)
    )
      continue;
    const minuteCount =
      Number(minutes) ||
      "零一二三四五六七八九十".indexOf(minutes?.replace("两", "二"));
    const amount = plain
      ? Number(plain)
      : minuteCount * 60 + (half ? 30 : Number(remainder || 0));
    if (episodeSeconds.safeParse(amount).success) targets.push(amount);
  }
  if (targets.length === 1) return { seconds: targets[0] };
  if (targets.length > 1) return;
  const matches = [
    ...text.matchAll(
      /(?:^|[,。;!])(?:改为|改成|按|建议|控制在)?((?:每集|单集|一集|片长|时长)(?:的|时长|区间|范围|建议|控制在|约|为|固定|在|:|(?:我)?(?:之前|原先|此前)(?:给的|说的)(?:信息)?)*|固定)?(\d{2,3})(?:(?:秒|s)?[-–—~至到](\d{2,3}))?(秒|s)?(?=$|[,.。;!(]|弹性|左右|即可|为宜|就行)/giu
    ),
  ];
  if (matches.length !== 1) return;
  const [, scope, start, end, unit] = matches[0];
  if (!answer && (!unit || (!scope && matches[0].index !== 0))) return;
  const min = Number(start);
  if (!end)
    return (scope || answer) && episodeSeconds.safeParse(min).success
      ? { seconds: min }
      : undefined;
  const max = Number(end);
  if (!SecondsRangeZ.safeParse({ min, max }).success) return;
  // 兼容只接收单值的接口。中点不作为审核阈值。
  return { seconds: Math.round((min + max) / 2), secondsRange: { min, max } };
}

/** 整句认不出时再逐个分句看，例如前面还说了集数和剧情要求。 */
export function spokenTiming(message: string) {
  return (
    episodeTiming(message) ??
    message
      .split(/[,，。；]/u)
      .map((part) => episodeTiming(part))
      .find(Boolean)
  );
}

export function applyEpisodeTiming<T extends EpisodeTiming>(
  brief: T,
  timing?: EpisodeTiming
): T {
  if (!timing) return brief;
  const result = { ...brief, seconds: timing.seconds };
  if (timing.secondsRange) result.secondsRange = timing.secondsRange;
  else delete result.secondsRange;
  return result;
}
