import type { VideoCompositionPreflight } from "./video-composition-preflight";

export type ClipQuote = {
  id: string;
  title: string;
  number: number;
  seconds: number;
  /** 空表示还不能拍，原因在 issue。 */
  credits: number | null;
  issue?: string;
  /** 不拦着拍，但同意前要看到的提醒。 */
  notes: string[];
};

/** 把核对结果整理成作者能看懂的报价。页面和创作 Agent 用同一份。 */
export function clipQuotes(
  preflight: VideoCompositionPreflight,
  cards: { id: string; title: string; number: number; duration: number }[]
): ClipQuote[] {
  const general = preflight.blockers.find(({ shotId }) => !shotId)?.message;
  return cards.map(({ id, title, number, duration }) => {
    const own = preflight.blockers.filter(({ shotId }) => shotId === id);
    const plain = (message: string) =>
      message.startsWith(`${title}：`)
        ? message.slice(title.length + 1)
        : message;
    const pending = own.filter(({ message }) => /连戏待确认/u.test(message));
    // 拍过旧版、上次没拍成，都不影响再拍一条。
    const stops = own.filter(
      (item) =>
        !pending.includes(item) &&
        !["STALE_RESULT", "GENERATION_FAILED"].includes(item.code)
    );
    const price = preflight.estimatedCreditsByShot[id] ?? null;
    const issue =
      general ??
      (stops[0] && plain(stops[0].message)) ??
      (price === null ? "价钱没算出来，请检查视频模型的设置。" : undefined);
    return {
      id,
      title,
      number,
      seconds: duration,
      credits: issue ? null : price,
      ...(issue && { issue }),
      notes: [
        ...(pending.length
          ? ["人物站位和机位还没核对，会按现在的写法拍。"]
          : []),
        ...(preflight.cards.find((card) => card.id === id)?.wordingNotes ?? []),
      ],
    };
  });
}

const list = (numbers: number[]) => numbers.join("、");
/** 报价下面的同意按钮。写明第几段和多少积分，服务端按原话核对，不经过模型。 */
export const shootConsent = (
  episode: number,
  clips: number[],
  credits: number
) => `同意花 ${credits} 积分拍第 ${episode} 集第 ${list(clips)} 段`;

export function readShootConsent(message: string) {
  const found =
    /^同意花 (\d{1,7}) 积分拍第 (\d{1,3}) 集第 (\d{1,3}(?:、\d{1,3})*) 段$/u.exec(
      message.trim().replace(/[。！!]$/u, "")
    );
  return found
    ? {
        credits: Number(found[1]),
        episode: Number(found[2]),
        clips: [...new Set(found[3].split("、").map(Number))],
      }
    : undefined;
}

/** 看片和按建议改的按钮。固定写法直接执行，不经过模型。 */
export const reviewRequest = (episode: number, clips?: number[]) =>
  `看看第 ${episode} 集${clips?.length ? `第 ${list(clips)} 段` : ""}拍得怎么样`;
/** 先按看片建议改好文字，再报价。 */
export const notesRequest = (episode: number, clips: number[]) =>
  `按看片建议改第 ${episode} 集第 ${list(clips)} 段，先报价`;

const clipsIn = (text?: string) =>
  text ? [...new Set(text.split("、").map(Number))] : undefined;
export function readReviewRequest(message: string) {
  const text = message.trim().replace(/[。！!]$/u, "");
  const look =
    /^看看第 (\d{1,3}) 集(?:第 (\d{1,3}(?:、\d{1,3})*) 段)?拍得怎么样$/u.exec(
      text
    );
  const apply =
    /^按看片建议改第 (\d{1,3}) 集第 (\d{1,3}(?:、\d{1,3})*) 段，先报价$/u.exec(
      text
    );
  const found = look ?? apply;
  return found
    ? {
        apply: !!apply,
        episode: Number(found[1]),
        clips: clipsIn(found[2]),
      }
    : undefined;
}
