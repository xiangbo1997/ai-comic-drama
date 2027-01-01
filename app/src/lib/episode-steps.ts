import { directorEpisode } from "./creation-conversation";

/**
 * 进度卡和回执里接着做下一步的按钮（文档 F0.4）。按钮发出的是写给人看的原话，
 * 服务端按固定规则识别，不经过模型，也不代表同意花费。
 */
export type EpisodeStep =
  | "storyboard"
  | "images"
  | "film"
  | "tighten"
  | "keep_length"
  | "one_side";

const sentences = {
  storyboard: (n: number) => `接着做第 ${n} 集的分镜`,
  images: (n: number) => `准备第 ${n} 集的参考图，先报价`,
  film: (n: number) => `把第 ${n} 集一路做到成片`,
  tighten: (n: number) => `把第 ${n} 集分镜收紧到目标时长`,
  keep_length: (n: number) => `第 ${n} 集就按现在的分镜时长做`,
};
export const stepMessage = (step: keyof typeof sentences, episode: number) =>
  sentences[step](episode);
export const oneSideMessage = (episode: number, name: string, side: string) =>
  `把第 ${episode} 集分镜里的${name}统一在${side}`;

export function readStep(
  message: string
): { step: EpisodeStep; episode: number } | undefined {
  const text = message.trim().replace(/[。！!]$/u, "");
  const episode = Number(/第 (\d{1,4}) 集/u.exec(text)?.[1]);
  if (!episode) return;
  for (const [step, sentence] of Object.entries(sentences))
    if (sentence(episode) === text)
      return { step: step as EpisodeStep, episode };
  if (/^把第 \d{1,4} 集分镜里的.{1,40}统一在[左右](?:手腕|肩)$/u.test(text))
    return { step: "one_side", episode };
}

/** 作者点名第几集时返回集号。“这一集”由打开的页面决定。 */
export const namedEpisode = (message: string) => directorEpisode(message);

/** 明确要连着做的说法。没有说到时一集一集做。 */
export const wantsEveryEpisode = (message: string) =>
  /全部|所有|每一?集|各集|全剧|整部|全集|一口气|\d\s*(?:到|至|[-~～—])\s*(?:第\s*)?\d+\s*集|前\s*[\d两二三四五六七八九十]+\s*集|[\d两二三四五六七八九十]+\s*集\s*(?:都|全)/u.test(
    message
  );
