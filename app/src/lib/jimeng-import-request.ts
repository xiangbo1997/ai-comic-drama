import { episodeNumber } from "./creation-conversation";

const episode =
  "(?:第([0-9]{1,3}|[一二三四五六七八九十]{1,3})集|本集|这一?集)?";
// 整句都在说导入才算，避免“写完剧本再导入即梦”跳过前面的工作。
const request = new RegExp(
  `^(?:请|麻烦)?(?:你)?(?:帮我|给我|帮忙)?(?:现在|继续|开始|接着|重新)?(?:把|将)?${episode}的?(?:(?:剧本|资产|分镜|素材|画板)[、和与]?)*(?:都|全部)?(?:一键)?(?:导入|导出|同步)(?:到|进|至)?${episode}(?:到|进)?即梦的?(?:短剧)?(?:画布)?(?:里面|里|中|上)?吧?[。！!]*$`,
  "u"
);

/** 识别“导入即梦”“把第2集导入即梦画布”。提问、否定和多件事合在一起的都不算。 */
export function jimengImportRequest(message: string) {
  const match = request.exec(message.normalize("NFKC").replace(/\s+/gu, ""));
  if (!match) return undefined;
  const number = match[1] ?? match[2];
  return number ? { episode: episodeNumber(number) } : {};
}

const collect = new RegExp(
  `^(?:请|麻烦)?(?:你)?(?:帮我|给我|帮忙)?(?:现在|继续|开始)?(?:把|将)?${episode}的?(?:从)?(?:取回|下载|拿回)?${episode}的?(?:在)?即梦(?:画布)?(?:里|上|中)?(?:生成|做好|完成)?(?:好)?的?(?:视频|成片|片段)(?:都|全部)?(?:取回来?|下载下?来?|拿回来?)?吧?[。！!]*$`,
  "u"
);

/** 识别“取回即梦视频”“把第2集即梦的视频取回来”。只说到视频、没说取回的不算。 */
export function jimengCollectRequest(message: string) {
  const value = message.normalize("NFKC").replace(/\s+/gu, "");
  const match = /取回|下载|拿回/u.test(value) ? collect.exec(value) : null;
  if (!match) return undefined;
  const number = match[1] ?? match[2];
  return number ? { episode: episodeNumber(number) } : {};
}
